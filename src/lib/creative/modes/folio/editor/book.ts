import { dictionariesReady } from '../../../services/hyphenationDictionaries'
import { createDocumentMeta } from '../../../core/document'
import type { CreativeDocumentStore } from '../../../core/persistence'
import { CreativeSession } from '../../../core/session'
import { FolioLayout } from '../layout/layout'
import type { Generated } from '../model/longTypes'
import { applyFolioPatch } from '../model/patch'
import { paginate } from '../model/spreads'
import { FOLIO_DOCUMENT_KIND, FOLIO_MODE_ID, type FolioPayload } from '../model/types'
import type { FolioEditor } from './editor'
import { updateGenerated, type Source } from './generate'
import { setSetup } from './pages'
import { takenStyles } from './styles'

/**
 * A book (29.11): the publications of a project that are read one after the
 * other. It is a document of its own, which names them in order, says which of
 * them the styles come from, and whether the pages are numbered through.
 *
 * It holds none of their pages. Numbering it writes where each begins into each,
 * and synchronising it writes the styles of the source into the others; the one
 * being worked on is changed through its editor, so that it can be undone.
 */

export const BOOK_KIND = 'folio.book'
export const BOOK_SCHEMA = 1

export interface FolioBook {
  id: string
  title: string
  documents: readonly string[]
  /** The publication whose styles the others take. */
  source: string | null
  continuous: boolean
}

const strings = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))] : [])

export async function loadBooks(store: CreativeDocumentStore, projectId: string): Promise<FolioBook[]> {
  const out: FolioBook[] = []
  for (const meta of await store.listProject(projectId)) {
    if (meta.kind !== BOOK_KIND) continue
    const raw = ((await store.payload(meta.id))?.raw ?? {}) as Partial<Record<keyof FolioBook, unknown>>
    const documents = strings(raw.documents)
    out.push({ id: meta.id, title: meta.title, documents, source: typeof raw.source === 'string' && documents.includes(raw.source) ? raw.source : (documents[0] ?? null), continuous: raw.continuous !== false })
  }
  return out.sort((a, b) => (a.title < b.title ? -1 : 1))
}

export async function saveBook(store: CreativeDocumentStore, projectId: string, book: Omit<FolioBook, 'id'> & { id?: string }, now = Date.now()): Promise<FolioBook> {
  const old = book.id ? await store.meta(book.id) : undefined
  const meta = { ...(old ?? createDocumentMeta({ kind: BOOK_KIND, modeId: FOLIO_MODE_ID, projectId, title: book.title, payloadSchema: BOOK_SCHEMA }, now)), title: book.title, modifiedAt: now }
  const { documents, continuous } = book
  const source = book.source && documents.includes(book.source) ? book.source : (documents[0] ?? null)
  await store.put({ meta, payload: { documents, source, continuous } })
  return { id: meta.id, title: meta.title, documents, source, continuous }
}

/** The book the publication worked on is in. */
export const bookOf = (editor: FolioEditor, books: readonly FolioBook[]): FolioBook | null => books.find((b) => editor.documentId && b.documents.includes(editor.documentId)) ?? null

export interface BookRow {
  id: string
  title: string
  /** The numbers of its first and last page; nothing when it cannot be read. */
  pages: { first: string; last: string; from: number; to: number; count: number } | null
}

/** Another publication of the project, as it was saved; the one being worked on, as it is. */
async function payloadOf(editor: FolioEditor, id: string): Promise<{ title: string; payload: FolioPayload; session: CreativeSession<FolioPayload> | null } | null> {
  if (id === editor.documentId) return editor.payload && { title: editor.title, payload: editor.payload, session: null }
  const meta = await editor.documents.meta(id).catch(() => undefined)
  if (!meta || meta.kind !== FOLIO_DOCUMENT_KIND || meta.projectId !== editor.projectId) return null
  const opened = await CreativeSession.open(id, { store: editor.documents }).catch(() => null)
  return opened?.ok ? { title: meta.title, payload: opened.session.payload as FolioPayload, session: opened.session as CreativeSession<FolioPayload> } : null
}

export async function bookRows(editor: FolioEditor, book: FolioBook): Promise<BookRow[]> {
  const out: BookRow[] = []
  for (const id of book.documents) {
    const d = await payloadOf(editor, id)
    const pages = d && paginate(d.payload).pages
    out.push({ id, title: d?.title ?? '', pages: pages ? { first: pages[0].label, last: pages[pages.length - 1].label, from: pages[0].number, to: pages[pages.length - 1].number, count: pages.length } : null })
  }
  return out
}

export interface BookResult {
  changed: number
  /** The titles, or ids, of those that could not be read or written. */
  failed: string[]
}

/** Change publications of a book: the open one as a step of its own, the others as they are kept. */
async function change(editor: FolioEditor, ids: readonly string[], make: (p: FolioPayload, id: string) => FolioPayload | null, own: (p: FolioPayload, id: string) => boolean): Promise<BookResult> {
  const result: BookResult = { changed: 0, failed: [] }
  for (const id of ids) {
    const d = await payloadOf(editor, id)
    if (!d) {
      result.failed.push(id)
      continue
    }
    if (!d.session) {
      if (own(d.payload, id)) result.changed++
      continue
    }
    const next = make(d.payload, id)
    if (!next || next === d.payload) continue
    try {
      d.session.commit(next)
      await d.session.save(Date.now())
      result.changed++
    } catch {
      result.failed.push(d.title)
    }
  }
  return result
}

/** Number the pages through: each publication begins where the one before it ended. */
export async function numberBook(editor: FolioEditor, book: FolioBook): Promise<BookResult> {
  if (!book.continuous) return { changed: 0, failed: [] }
  let next: number | null = null
  const follow = (p: FolioPayload) => {
    const start: number = next ?? p.setup.startNumber
    const made = start === p.setup.startNumber ? p : { ...p, setup: { ...p.setup, startNumber: start } }
    const { pages } = paginate(made)
    next = pages[pages.length - 1].number + 1
    return { made, start }
  }
  return change(editor, book.documents, (p) => follow(p).made, (p) => {
    const { made, start } = follow(p)
    return made !== p && setSetup(editor, { startNumber: start }, editor.text.book)
  })
}

/** Give every publication the styles of the one they come from: those of the same name or id are made the same, and the rest are left. */
export async function syncBook(editor: FolioEditor, book: FolioBook): Promise<BookResult> {
  const from = book.source ? await payloadOf(editor, book.source) : null
  if (!from) return { changed: 0, failed: book.source ? [book.source] : [] }
  const patch = (p: FolioPayload) => takenStyles(p, from.payload, 'replace').patch
  const differs = (a: FolioPayload, b: FolioPayload) => (['styles', 'objectStyles', 'tableStyles', 'cellStyles'] as const).some((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]))
  const apply = (p: FolioPayload) => {
    const q = patch(p)
    const next = q ? applyFolioPatch(p, q) : p
    return differs(p, next) ? next : null
  }
  return change(editor, book.documents.filter((id) => id !== book.source), apply, (p) => !!apply(p) && editor.apply(patch(p), editor.text.book))
}

/** The publications of the book the one being worked on is in, laid out to be read: for a table of contents or an index of all of it. */
export async function bookSources(editor: FolioEditor, _g?: Generated): Promise<readonly Source[] | null> {
  const book = bookOf(editor, await loadBooks(editor.documents, editor.projectId))
  return book && sourcesIn(editor, book)
}

/** The publications of a book, in order and laid out, each as it is now: the open one as it is being edited. */
export async function sourcesIn(editor: FolioEditor, book: Pick<FolioBook, 'documents'>): Promise<Source[]> {
  const out: Source[] = []
  for (const id of book.documents) {
    const d = await payloadOf(editor, id)
    if (!d) continue
    if (!d.session) {
      out.push({ payload: editor.payload!, layout: editor.layout })
      continue
    }
    const layout = new FolioLayout()
    layout.tell({ ...editor.layout.speech.facts, title: d.title })
    layout.update(d.payload)
    layout.finish()
    if (await dictionariesReady()) {
      layout.forget()
      layout.finish()
    }
    out.push({ payload: d.payload, layout })
    // the screen has its turn between one publication and the next
    await new Promise((r) => setTimeout(r))
  }
  return out
}

/** Make contents, index and endnotes again, and let references say what they lead to: all of them, as one step. */
export const updateAll = (editor: FolioEditor): Promise<number> => updateGenerated(editor, editor.phrases, (g) => bookSources(editor, g))

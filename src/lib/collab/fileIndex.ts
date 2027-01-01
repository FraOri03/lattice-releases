import type * as Y from 'yjs'
import { messages } from '@/lib/i18n/catalogs'
import { preferredLocale } from '@/lib/i18n/localePreference'

/**
 * The files a project's room knows of (45.1).
 *
 * A document's text, a file's code and a board's cards have lived in the room
 * since Phase 8; that the document EXISTS did not. A file made by one person was
 * a record in their browser's vault and nowhere else, so nobody else ever saw a
 * file to open. This list is what tells them. (Decks have one of their own,
 * `lib/pitch/deckIndex`, which this one is modelled on.)
 *
 * One root map. For each file, several keys rather than one record, because
 * different people write different parts of it at the same moment:
 *
 *  - `<kind>:<id>` — the digest: what follows from the content, moved by editing;
 *  - `<kind>:<id>:<field>` — each thing somebody decides: a title, a folder;
 *  - `<kind>:<id>:trash` — the last word on whether it is in the trash.
 *
 * As one record, an edit saved a second after somebody else's rename undoes it.
 * What is personal — a star, a collapsed folder — is not in it.
 *
 * Pure: the store and the room are `RealtimeFileSync`'s.
 */

export const FILE_INDEX = 'projectFiles'

export type FileKind = 'note' | 'doc' | 'code' | 'sheet' | 'asset' | 'folder' | 'board'
export type FileCollection = 'notes' | 'docs' | 'codeDocs' | 'sheetDocs' | 'assets' | 'folders' | 'boards'
type Shape = 'string' | 'number' | 'object' | 'strings' | 'objects' | 'rows'

interface KindSpec {
  kind: FileKind
  collection: FileCollection
  /** What a record of this kind is before anything is known about it. */
  blank: Record<string, unknown>
  digest: Record<string, Shape>
  decided: Record<string, Shape>
  /** Whether the kind's `updatedAt` says which copy is newer. */
  dated: boolean
}

const filed = { title: 'string', tags: 'strings', folderId: 'string' } as const
const dates = { createdAt: 'number', updatedAt: 'number' } as const

/** What a nameless file is called: read when one is made, in the language of that moment. */
const names = () => messages[preferredLocale()].untitled

export const FILE_KINDS: readonly KindSpec[] = [
  // before what is filed in them
  { kind: 'folder', collection: 'folders', dated: false, blank: { get name() { return messages[preferredLocale()].sidebar.newFolder }, category: 'documents', order: 0, collapsed: false, createdAt: 0, updatedAt: 0 }, digest: { category: 'string', createdAt: 'number' }, decided: { name: 'string', order: 'number' } },
  { kind: 'note', collection: 'notes', dated: true, blank: { get title() { return names().note }, content: '', tags: [], createdAt: 0, updatedAt: 0 }, digest: dates, decided: filed },
  {
    kind: 'doc', collection: 'docs', dated: true,
    blank: { get title() { return names().doc }, type: 'rich-document', createdAt: 0, updatedAt: 0, linkedAssets: [], outgoingLinks: [], snippet: '', wordCount: 0, outline: [], tags: [], metadata: {} },
    digest: { ...dates, linkedAssets: 'strings', outgoingLinks: 'strings', snippet: 'string', wordCount: 'number', outline: 'objects', charCount: 'number', linkCount: 'number', imageCount: 'number', blockCount: 'number', lastEdit: 'object', sourceAssetId: 'string' },
    decided: { ...filed, page: 'object' },
  },
  {
    kind: 'code', collection: 'codeDocs', dated: true,
    blank: { get title() { return names().code }, type: 'code', language: 'plaintext', extension: 'txt', createdAt: 0, updatedAt: 0, snippet: '', lineCount: 0, size: 0, outgoingLinks: [], tags: [], metadata: {} },
    digest: { ...dates, snippet: 'string', lineCount: 'number', size: 'number', outgoingLinks: 'strings', sourceAssetId: 'string' },
    decided: { ...filed, language: 'string', extension: 'string' },
  },
  {
    kind: 'sheet', collection: 'sheetDocs', dated: true,
    blank: { get title() { return names().sheet }, type: 'sheet', createdAt: 0, updatedAt: 0, sheetNames: [], cellCount: 0, preview: [], snippet: '', tags: [], metadata: {} },
    digest: { ...dates, sheetNames: 'strings', cellCount: 'number', preview: 'rows', snippet: 'string', sourceAssetId: 'string' },
    decided: filed,
  },
  {
    kind: 'asset', collection: 'assets', dated: false,
    blank: { get name() { return names().file }, kind: 'other', ext: '', mime: '', size: 0, originalName: '', importedAt: 0, assetPath: '', importPath: '' },
    digest: { kind: 'string', ext: 'string', mime: 'string', size: 'number', sha256: 'string', remote: 'object', originalName: 'string', importedAt: 'number', assetPath: 'string', importPath: 'string', contentReport: 'object', ai: 'object', notConverted: 'string' },
    decided: { name: 'string', folderId: 'string', altText: 'string' },
  },
  // its name and its cards are `RealtimeBoardSync`'s
  { kind: 'board', collection: 'boards', dated: false, blank: {}, digest: {}, decided: { folderId: 'string' } },
]

const SPECS = new Map(FILE_KINDS.map((s) => [s.kind, s]))
export const specOf = (kind: FileKind): KindSpec => SPECS.get(kind)!

export interface FileTrash {
  /** When it was put in the trash, or taken out of it. */
  at: number
  in: boolean
  by?: string
  /** Deleted for good: every device lets go of its copy. */
  gone?: boolean
}

export interface FileEntry {
  kind: FileKind
  id: string
  digest: Record<string, unknown>
  /** A field somebody has decided on; `undefined` is a decision too (no folder). */
  decided: Record<string, unknown>
  trash: FileTrash | null
}

/** A vault record, as this module reads one. */
export type FileRecord = Record<string, unknown> & { id: string; projectId?: string }

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function fits(v: unknown, shape: Shape): boolean {
  switch (shape) {
    case 'string':
      return typeof v === 'string'
    case 'number':
      return typeof v === 'number' && Number.isFinite(v)
    case 'object':
      return isRec(v)
    case 'strings':
      return Array.isArray(v) && v.every((x) => typeof x === 'string')
    case 'objects':
      return Array.isArray(v) && v.every(isRec)
    case 'rows':
      return Array.isArray(v) && v.every((r) => Array.isArray(r) && r.every((x) => typeof x === 'string'))
  }
}

export const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

export const fileIndex = (content: Y.Doc): Y.Map<unknown> => content.getMap(FILE_INDEX)

/** The file an index key is about. */
export function fileOfKey(key: string): { kind: FileKind; id: string } | null {
  const [kind, id] = key.split(':')
  return SPECS.has(kind as FileKind) && id ? { kind: kind as FileKind, id } : null
}

/** One file of the list, or null. Other people's clients write here, so every field's shape is checked. */
export function readFile(index: Y.Map<unknown>, kind: FileKind, id: string): FileEntry | null {
  const base = `${kind}:${id}`
  const spec = specOf(kind)
  const t = index.get(`${base}:trash`)
  const trash: FileTrash | null = isRec(t)
    ? { at: typeof t.at === 'number' ? t.at : 0, in: t.in === true, ...(typeof t.by === 'string' ? { by: t.by } : {}), ...(t.gone === true ? { gone: true } : {}) }
    : null
  const raw = index.get(base)
  if (!isRec(raw)) return trash?.gone ? { kind, id, digest: {}, decided: {}, trash } : null
  const digest: Record<string, unknown> = {}
  for (const [field, shape] of Object.entries(spec.digest)) if (fits(raw[field], shape)) digest[field] = raw[field]
  const decided: Record<string, unknown> = {}
  for (const [field, shape] of Object.entries(spec.decided)) {
    const v = index.get(`${base}:${field}`)
    if (v === null) decided[field] = undefined
    else if (fits(v, shape)) decided[field] = v
  }
  return { kind, id, digest, decided, trash }
}

export function listFiles(index: Y.Map<unknown>): FileEntry[] {
  const seen = new Set<string>()
  const out: FileEntry[] = []
  for (const key of index.keys()) {
    const file = fileOfKey(key)
    if (!file || seen.has(`${file.kind}:${file.id}`)) continue
    seen.add(`${file.kind}:${file.id}`)
    const entry = readFile(index, file.kind, file.id)
    if (entry) out.push(entry)
  }
  return out
}

/** What a record says that the list keeps, the digest and the decisions apart. */
export function digestOf(kind: FileKind, record: FileRecord): Record<string, unknown> {
  return Object.fromEntries(Object.keys(specOf(kind).digest).filter((f) => record[f] !== undefined).map((f) => [f, record[f]]))
}

/** The digests differ in more than the moment they were taken. */
export function digestMoved(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const { updatedAt: _a, ...x } = a
  const { updatedAt: _b, ...y } = b
  return Object.keys({ ...x, ...y }).some((f) => !same(x[f], y[f]))
}

/** The fields somebody decided on that differ between two records. */
export function decidedBetween(kind: FileKind, before: FileRecord, now: FileRecord): string[] {
  return Object.keys(specOf(kind).decided).filter((f) => !same(before[f], now[f]))
}

/** Write a file's digest, some of its decisions, or both. Each key only when it says something new. Inside the caller's transaction. */
export function writeFile(index: Y.Map<unknown>, kind: FileKind, record: FileRecord, parts: { digest?: boolean; decided?: readonly string[] }): void {
  const base = `${kind}:${record.id}`
  if (parts.digest) {
    const digest = digestOf(kind, record)
    if (!same(index.get(base), digest)) index.set(base, digest)
  }
  for (const field of parts.decided ?? []) {
    const v = record[field] ?? null
    const was = index.get(`${base}:${field}`)
    if (was === undefined && v === null) continue
    if (!same(was, v)) index.set(`${base}:${field}`, v)
  }
}

export function writeTrash(index: Y.Map<unknown>, kind: FileKind, id: string, trash: FileTrash): void {
  index.set(`${kind}:${id}:trash`, trash)
}

/** Deleted for good: only that is left of it, so a device that still has it lets go. */
export function forgetFile(index: Y.Map<unknown>, kind: FileKind, id: string, at: number): void {
  for (const key of [...index.keys()]) if (key === `${kind}:${id}` || key.startsWith(`${kind}:${id}:`)) index.delete(key)
  writeTrash(index, kind, id, { at, in: true, gone: true })
}

/** The record this device should have for an entry: `mine` corrected, or a new one. The same object when it says so already. */
export function recordOf(entry: FileEntry, projectId: string, mine: FileRecord | undefined): FileRecord {
  const spec = specOf(entry.kind)
  const trash = entry.trash?.in ? { deletedAt: entry.trash.at, deletedBy: entry.trash.by } : entry.trash || !mine ? { deletedAt: undefined, deletedBy: undefined } : {}
  const next: FileRecord = { ...(mine ?? { ...structuredClone(spec.blank), id: entry.id, projectId }), ...entry.digest, ...entry.decided, ...trash }
  if (!mine) return next
  return Object.keys(next).every((f) => same(next[f], mine[f])) ? mine : next
}

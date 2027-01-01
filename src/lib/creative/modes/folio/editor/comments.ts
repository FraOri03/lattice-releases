import type { CommentThread } from '@/types/collab'
import type { Rect } from '../../../object/bounds'
import { transformRect } from '../../../object/bounds'
import { anchorAt, creativeAnchorOf, type CreativeCommentAnchor } from '../../../services/comments'
import { plainText } from '../../../services/richText'
import { placeIn, placeOf } from '../../../services/sharedText'
import { range } from '../../../services/textEdit'
import { requestPanel } from '../../../shell/panelRequests'
import { toScreen } from '../../../shell/viewport'
import { flowSelection } from '../../../services/textFlow'
import type { Point } from '../../../object/transform'
import { pageAt, type PlacedPage } from '../model/spreads'
import type { FolioPayload } from '../model/types'
import type { FolioEditor } from './editor'
import { hitFrame } from './frames'
import { goToText } from './long'
import { columnPlace } from './story'

/**
 * Comments on a publication (29.14): what a new one is about, and where each is
 * now that the text has run on.
 *
 * | on | is kept by | and when that goes |
 * |---|---|---|
 * | words | the letters they begin and end at, in the shared text; and what they said | it is looked for again by what it said; or it is *detached* |
 * | a frame | the frame, and where on it | detached |
 * | a page, or a part of it | the page, wherever it is moved to | detached |
 *
 * A detached comment is shown where it was, broken, and says so: it is not put
 * on other words that happen to be there now. Bring back what it was on — undo
 * does — and it is on it again.
 */

export type CommentPlace = 'text' | 'frame' | 'page' | 'area' | 'point' | 'orphaned'

export interface PlacedComment {
  thread: CommentThread
  /** The number on its pin. */
  n: number
  on: CommentPlace
  /** On the pasteboard. */
  x: number
  y: number
  width: number
  height: number
  /** The words it is on, line by line; none when they are in text that does not fit. */
  lines: readonly Rect[]
  text: { storyId: string; from: number; to: number } | null
  /** The number of the page it is on. */
  page: string | null
}

/** How much of the words is kept to find them again. */
const QUOTE = 300

/** Where the words a comment is on are now. */
export function resolveWords(editor: FolioEditor, a: NonNullable<CreativeCommentAnchor['text']>): { storyId: string; from: number; to: number } | null {
  const story = editor.payload?.stories[a.storyId]
  if (!story) return null
  const text = editor.company.textOf(a.storyId)
  if (text && a.from && a.to) {
    const [from, to] = [placeOf(text, a.from), placeOf(text, a.to)]
    if (from !== null && to !== null && from < to) return { storyId: a.storyId, from, to }
  }
  // written before the text was shared, or deleted and put back: by what it says, nearest to where it was
  const words = plainText(story.content)
  let best = -1
  for (let i = words.indexOf(a.quote); i >= 0 && a.quote; i = words.indexOf(a.quote, i + 1)) if (best < 0 || Math.abs(i - a.start) < Math.abs(best - a.start)) best = i
  return best < 0 ? null : { storyId: a.storyId, from: best, to: best + Math.max(a.quote.length, a.quote.length < QUOTE ? 0 : a.end - a.start) }
}

/** The lines a stretch of text is on, on the pasteboard. */
export function linesOf(editor: FolioEditor, storyId: string, from: number, to: number): Rect[] {
  const flow = editor.layout.flowAround(storyId, to)
  if (!flow) return []
  const out: Rect[] = []
  for (const r of flowSelection(flow.flow, flow.said.shown(from), flow.said.shown(to))) {
    const place = columnPlace(editor, storyId, r.column)
    if (place) out.push(transformRect(place.at.matrix, { x: place.x + r.x, y: place.y + r.y, width: Math.max(1, r.width), height: r.height }))
  }
  // words that begin a line also touch the end of the one before, which shows as a sliver
  if (out.length > 1 && out[0].width < out[0].height * 0.3) out.shift()
  return out
}

const NOWHERE = { width: 0, height: 0, lines: [] as readonly Rect[], text: null }

function place(editor: FolioEditor, a: CreativeCommentAnchor): Omit<PlacedComment, 'thread' | 'n'> {
  const { pages } = editor.layout
  const label = (p: Point): string | null => pageAt(pages, p.x, p.y)?.label ?? null
  const orphaned = { ...NOWHERE, on: 'orphaned' as const, x: a.x, y: a.y, page: null }
  if (a.text) {
    const at = resolveWords(editor, a.text)
    if (!at) return orphaned
    const lines = linesOf(editor, at.storyId, at.from, at.to)
    const [first] = lines
    if (!first) return { ...orphaned, on: 'text', text: at }
    return { on: 'text', x: first.x, y: first.y, width: first.width, height: first.height, lines, text: at, page: label(first) }
  }
  const page = a.objectId ? pages.byId.get(a.objectId) : undefined
  const box: Rect | null = page ? { x: page.x, y: page.y, width: page.width, height: page.height } : a.objectId ? editor.boundsOf([a.objectId]) : null
  if (a.objectId && !box) return orphaned
  const at = box ? { x: box.x + (a.u ?? 0.5) * box.width, y: box.y + (a.v ?? 0.5) * box.height } : { x: a.x, y: a.y }
  if (a.width && a.height) return { ...NOWHERE, on: 'area', ...at, width: a.width, height: a.height, page: page?.label ?? label(at) }
  return { ...NOWHERE, on: page ? 'page' : a.objectId ? 'frame' : 'point', ...at, page: page?.label ?? label(at) }
}

const PLACED = new WeakMap<FolioEditor, { key: readonly unknown[]; list: readonly PlacedComment[] }>()

/** Every comment, numbered in the order they were made. While a master is open the pages are not there, and nor are they. */
export function placedComments(editor: FolioEditor, resolved = editor.company.showResolved): readonly PlacedComment[] {
  const { threads } = editor.company
  if (!threads.length || !editor.payload || editor.scope.kind !== 'document') return []
  const key: readonly unknown[] = [threads, editor.payload as FolioPayload, editor.shown, editor.layout.stats.composed, editor.company.shared]
  let have = PLACED.get(editor)
  if (!have || have.key.some((k, i) => k !== key[i])) {
    const list = threads.flatMap((thread, i) => {
      const a = creativeAnchorOf(thread)
      return a ? [{ thread, n: i + 1, ...place(editor, a) }] : []
    })
    PLACED.set(editor, (have = { key: [threads, editor.payload, editor.shown, editor.layout.stats.composed, editor.company.shared], list }))
  }
  return resolved ? have.list : have.list.filter((c) => !c.thread.resolved)
}

/** What a comment made now is about: the words selected, the part of a page dragged over, the frame or the page pointed at — or, with nothing pointed at, the frame selected or the page worked on. */
export function newAnchor(editor: FolioEditor, at: Point | null = null, area: Rect | null = null): CreativeCommentAnchor | null {
  const { documentId, textEdit: te } = editor
  if (!documentId || !editor.payload || editor.scope.kind !== 'document') return null
  const [from, to] = te ? range(te.caret) : [0, 0]
  if (te && to > from && !area && !at) {
    const words = plainText(editor.payload.stories[te.storyId].content).slice(from, to)
    const text = editor.company.textOf(te.storyId)
    const [line] = linesOf(editor, te.storyId, from, to)
    const near = line ?? editor.boundsOf([te.frameId]) ?? { x: 0, y: 0 }
    return { documentId, documentTitle: editor.title, x: near.x, y: near.y, text: { storyId: te.storyId, start: from, end: to, quote: words.slice(0, QUOTE), ...(text ? { from: placeIn(text, from), to: placeIn(text, to, true) } : {}) } }
  }
  const onPage = (page: PlacedPage, q: Point) => ({ objectId: page.page.id, objectName: page.label, u: (q.x - page.x) / page.width, v: (q.y - page.y) / page.height })
  const { pages } = editor.layout
  if (area && area.width > 0 && area.height > 0) {
    const page = pageAt(pages, area.x + area.width / 2, area.y + area.height / 2)
    return { ...anchorAt(documentId, area, null, area, editor.title), ...(page ? onPage(page, area) : {}) }
  }
  const [chosen] = editor.selection()
  const hit = at ? hitFrame(editor, at) : null
  const id = hit?.id ?? (at ? null : chosen?.frame.id)
  const bounds = id ? editor.boundsOf([id]) : null
  if (id && bounds) return anchorAt(documentId, at ?? { x: bounds.x + bounds.width, y: bounds.y }, { objectId: id, name: editor.locate(id)?.frame.name ?? '', bounds }, null, editor.title)
  const page = at ? pageAt(pages, at.x, at.y) : editor.currentPage
  const q = at ?? (page ? { x: page.x + page.width / 2, y: page.y + 24 } : null)
  if (!q) return null
  return { ...anchorAt(documentId, q, null, null, editor.title), ...(page ? onPage(page, q) : {}) }
}

/** Say something about it. Not an edit of the publication: nothing to save, nothing to undo. */
export function addComment(editor: FolioEditor, body: string, anchor: CreativeCommentAnchor): CommentThread | null {
  const { comments } = editor.company
  const thread = editor.documentId && comments ? comments.add(editor.projectId, editor.documentId, body, anchor) : null
  if (thread) focusComment(editor, thread.id)
  return thread
}

/** Open a comment; with `reveal`, go to what it is about. */
export function focusComment(editor: FolioEditor, id: string | null, reveal = false): void {
  editor.company.focused = id
  const c = id && reveal ? placedComments(editor, true).find((x) => x.thread.id === id) : null
  if (c?.text) goToText(editor, c.text.storyId, c.text.from, c.text.to)
  else if (c) {
    const page = pageAt(editor.layout.pages, c.x, c.y)
    if (page) editor.currentPageId = page.page.id
    const a = creativeAnchorOf(c.thread)
    if (c.on === 'frame' && a?.objectId) editor.select([a.objectId])
    const v = editor.viewport
    editor.setViewport({ ...v, x: c.x + c.width / 2 - v.width / v.scale / 2, y: c.y + c.height / 2 - v.height / v.scale / 2 })
  }
  editor.touch()
}

/** The pin under the pointer: a disc up and to the right of the spot it points at. */
export function commentAt(editor: FolioEditor, p: Point): string | null {
  for (const c of [...placedComments(editor)].reverse()) {
    const at = toScreen(editor.viewport, c)
    if (Math.hypot(p.x - at.x - 9, p.y - at.y + 9) <= 11) return c.thread.id
  }
  return null
}

/** Read a comment where the others are. */
export function openComment(editor: FolioEditor, id: string): void {
  focusComment(editor, id)
  requestPanel({ panelId: 'core.comments' })
}

/** From one comment to the next, in the order of the pages. */
export function stepComment(editor: FolioEditor, by: 1 | -1): boolean {
  const list = [...placedComments(editor)].sort((a, b) => a.y - b.y || a.x - b.x)
  if (!list.length) return editor.say('noComments'), false
  const at = list.findIndex((c) => c.thread.id === editor.company.focused)
  const next = list[at < 0 ? (by > 0 ? 0 : list.length - 1) : (at + by + list.length) % list.length]
  focusComment(editor, next.thread.id, true)
  return true
}

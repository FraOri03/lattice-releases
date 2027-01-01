import { create } from 'zustand'
import type { Edge } from '@xyflow/react'
import { useStore } from '@/store/useStore'
import type { Board, BoardNode, CardData } from '@/types/model'
import { boardWatch } from './boardWatch'
import { orderSectionsFirst, refreshSectionChildren } from './sections'

/**
 * Undo and redo for the board: what this person did here, in this session.
 *
 * An entry is what changed, card by card and connection by connection — not a
 * picture of the board. Other people edit the same board while this one does,
 * and putting back a picture would take their work with it. So undoing writes
 * only the fields the entry changed, and reaches everybody the way any edit
 * does: the store changes and `RealtimeBoardSync` sends the difference.
 *
 * One gesture is one entry. A drag is dozens of changes and a drop into a
 * section two more; typing a caption is one per letter. They are folded
 * together by what they are about and how close they come.
 */

/** Entries kept per board. */
const LIMIT = 100
/** Changes this close belong to one gesture (a drop, and the section it lands in). */
const SAME_GESTURE_MS = 40
/** Pushing a card with the arrows, or typing in one field, for this long is one entry. */
const SAME_EDIT_MS = 1000
/** An entity made this long before its card was made for the card. */
const MADE_FOR_IT_MS = 1500

interface Change<T> {
  /** What it was, and what it is; `null` where it was not there. */
  before: T | null
  after: T | null
  /** Where it stood, to go back to the same depth. */
  index: number
}

/** A file made with its card (a new note, a new document): it goes, and comes back, with it. */
interface Made {
  kind: 'note' | 'doc' | 'sheet' | 'present' | 'code'
  id: string
}

interface Entry {
  nodes: Map<string, Change<BoardNode>>
  edges: Map<string, Change<Edge>>
  made: Made[]
  /** What the edit is about, for folding; empty when it never folds by it. */
  about: string
  at: number
}

/** How a selection, a measurement and a drag in progress are kept out of it. */
const PASSING = new Set(['selected', 'dragging', 'resizing', 'measured'])

const LINKS = { note: ['noteId', 'notes'], doc: ['docId', 'docs'], sheet: ['sheetId', 'sheetDocs'], present: ['presentId', 'presentDocs'], code: ['codeId', 'codeDocs'] } as const

function movedFields(a: object, b: object): string[] {
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => !PASSING.has(k) && !alike(x[k], y[k]))
}

/** The same value, or two points and two records that say the same thing. */
function alike(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  return JSON.stringify(a) === JSON.stringify(b)
}

function changes<T extends { id: string }>(before: readonly T[], after: readonly T[]): Map<string, Change<T>> {
  const out = new Map<string, Change<T>>()
  if (before === after) return out
  const was = new Map(before.map((n, index) => [n.id, { n, index }]))
  after.forEach((n, index) => {
    const old = was.get(n.id)
    was.delete(n.id)
    if (!old) out.set(n.id, { before: null, after: n, index })
    else if (old.n !== n && movedFields(old.n, n).length) out.set(n.id, { before: old.n, after: n, index: old.index })
  })
  for (const [id, { n, index }] of was) out.set(id, { before: n, after: null, index })
  return out
}

/** Two entries as one. A thing that was made and unmade in between was never there. */
function fold<T>(first: Map<string, Change<T>>, then: Map<string, Change<T>>): Map<string, Change<T>> {
  const out = new Map(first)
  for (const [id, c] of then) {
    const prev = out.get(id)
    if (!prev) out.set(id, c)
    else if (!prev.before && !c.after) out.delete(id)
    else out.set(id, { before: prev.before, after: c.after, index: prev.index })
  }
  return out
}

/** The one card and the one field this is about, when typing or pushing with the arrows is what it was. */
function subject(nodes: Map<string, Change<BoardNode>>, edges: Map<string, Change<Edge>>): string {
  const about: string[] = []
  for (const [id, { before, after }] of nodes) {
    if (!before || !after) return ''
    for (const field of movedFields(before, after)) {
      if (field === 'position') about.push(`${id}.position`)
      else if (field !== 'data') return ''
      else
        for (const key of movedFields(before.data, after.data)) {
          const text = key === 'section' ? movedFields(before.data.section ?? {}, after.data.section ?? {}).join() : key
          if (!['title', 'caption', 'url'].includes(text)) return ''
          about.push(`${id}.${key}`)
        }
    }
  }
  for (const [id, { before, after }] of edges) {
    if (!before || !after || movedFields(before, after).join() !== 'label') return ''
    about.push(`${id}.label`)
  }
  return about.sort().join()
}

/** The empty files these new cards were made with. */
function madeWith(nodes: Map<string, Change<BoardNode>>): Made[] {
  const s = useStore.getState()
  const now = Date.now()
  const out: Made[] = []
  for (const { before, after } of nodes.values()) {
    if (before || !after) continue
    for (const [kind, [link, slice]] of Object.entries(LINKS) as [Made['kind'], (typeof LINKS)[Made['kind']]][]) {
      const id = after.data[link]
      const file = id ? s[slice][id] : undefined
      if (id && file && now - file.createdAt < MADE_FOR_IT_MS) out.push({ kind, id })
    }
  }
  return out
}

interface BoardHistory {
  past: Record<string, Entry[]>
  future: Record<string, Entry[]>
}

export const useBoardHistory = create<BoardHistory>(() => ({ past: {}, future: {} }))

/** A drag or a resize still going: it is one entry, whatever happens until it ends. */
let gesture: string | null = null

function record(before: Board, after: Board): void {
  const nodes = changes(before.nodes, after.nodes)
  const edges = changes(before.edges, after.edges)
  const held = after.nodes.some((n) => n.dragging || (n as { resizing?: boolean }).resizing)
  const continues = gesture === after.id
  gesture = held ? after.id : null

  const { past, future } = useBoardHistory.getState()
  const list = past[after.id] ?? []
  const last = list.at(-1)
  const now = Date.now()
  if (!nodes.size && !edges.size) {
    // the pointer came up where it was: the section it was dropped into is next
    if (continues && !held && last) last.at = now
    return
  }
  const about = held || continues ? '' : subject(nodes, edges)
  const same = !!last && (continues || now - last.at < SAME_GESTURE_MS || (!!about && about === last.about && now - last.at < SAME_EDIT_MS))
  const entry: Entry = same
    ? { nodes: fold(last.nodes, nodes), edges: fold(last.edges, edges), made: [...last.made, ...madeWith(nodes)], about: continues ? '' : last.about, at: now }
    : { nodes, edges, made: madeWith(nodes), about, at: now }
  const kept = same ? list.slice(0, -1) : list
  useBoardHistory.setState({
    past: { ...past, [after.id]: entry.nodes.size || entry.edges.size ? [...kept, entry].slice(-LIMIT) : kept },
    future: { ...future, [after.id]: [] },
  })
}

/** Nothing left of a file, so taking it away with its card loses nothing. */
function isEmpty({ kind, id }: Made): boolean {
  const s = useStore.getState()
  switch (kind) {
    case 'note':
      return !s.notes[id]?.content.trim()
    case 'doc':
      return !s.docs[id]?.wordCount && !s.docs[id]?.blockCount
    case 'sheet':
      return !s.sheetDocs[id]?.cellCount
    case 'present':
      return !s.presentDocs[id] || s.presentDocs[id].updatedAt - s.presentDocs[id].createdAt < 50
    case 'code':
      return !s.codeDocs[id]?.size
  }
}

/** Cards elsewhere that show it: then it is not only this card's. */
function isShownElsewhere({ kind, id }: Made, except: ReadonlySet<string>): boolean {
  const link = LINKS[kind][0]
  return Object.values(useStore.getState().boards).some((b) => b.nodes.some((n) => n.data[link] === id && !except.has(n.id)))
}

/** The file a card shows is there to be shown. */
function hasItsFile(d: CardData): boolean {
  const s = useStore.getState()
  const live = (map: Record<string, { deletedAt?: number }>, id?: string) => !id || (!!map[id] && !map[id].deletedAt)
  return live(s.notes, d.noteId) && live(s.docs, d.docId) && live(s.sheetDocs, d.sheetId) && live(s.presentDocs, d.presentId) && live(s.codeDocs, d.codeId) && live(s.assets, d.assetId)
}

/** `now`, with the fields that differ between `from` and `to` as `to` has them. */
function moveFields<T extends object>(now: T, from: object, to: object): T {
  const next = { ...now } as Record<string, unknown>
  const target = to as Record<string, unknown>
  for (const field of movedFields(from, to)) {
    if (field === 'data') next.data = moveFields((now as Record<string, object>).data, (from as Record<string, object>).data, target.data as object)
    else if (target[field] === undefined) delete next[field]
    else next[field] = target[field]
  }
  return next as T
}

function apply<T extends { id: string }>(items: T[], moves: Map<string, Change<T>>, back: boolean, allowed: (item: T) => boolean): T[] {
  let out = items
  const missing: { item: T; index: number }[] = []
  for (const [id, c] of moves) {
    const from = back ? c.after : c.before
    const to = back ? c.before : c.after
    const here = out.some((n) => n.id === id)
    if (!to) out = out.filter((n) => n.id !== id)
    else if (here && from) out = out.map((n) => (n.id === id ? moveFields(n, from, to) : n))
    // changed since by somebody who then deleted it: it stays deleted
    else if (!here && !from && allowed(to)) missing.push({ item: Object.fromEntries(Object.entries(to).filter(([k]) => !PASSING.has(k))) as T, index: c.index })
  }
  if (missing.length) {
    out = [...out]
    for (const { item, index } of missing.sort((a, b) => a.index - b.index)) out.splice(Math.min(index, out.length), 0, item)
  }
  return out
}

function step(boardId: string, back: boolean): boolean {
  const { past, future } = useBoardHistory.getState()
  const from = (back ? past : future)[boardId] ?? []
  const entry = from.at(-1)
  const s = useStore.getState()
  if (!entry || !s.boards[boardId]) return false
  gesture = null

  const cards = new Set(entry.nodes.keys())
  if (!back) for (const m of entry.made) if (s[LINKS[m.kind][1]][m.id]?.deletedAt) s.restoreFromTrash(m.kind, m.id)

  useStore.setState((state) => {
    const board = state.boards[boardId]
    let nodes = apply(board.nodes, entry.nodes, back, (n) => hasItsFile(n.data))
    const ids = new Set(nodes.map((n) => n.id))
    // a card whose section somebody else has deleted stands on the board itself
    nodes = nodes.map((n) => {
      if (!n.parentId || ids.has(n.parentId)) return n
      const { parentId: _gone, ...rest } = n
      return { ...rest, hidden: false }
    })
    const edges = apply(board.edges, entry.edges, back, () => true).filter((link) => ids.has(link.source) && ids.has(link.target))
    return { boards: { ...state.boards, [boardId]: { ...board, nodes: refreshSectionChildren(orderSectionsFirst(nodes)), edges } } }
  })

  if (back) for (const m of entry.made) if (isEmpty(m) && !isShownElsewhere(m, cards)) useStore.getState().moveToTrash(m.kind, m.id)

  const to = (back ? future : past)[boardId] ?? []
  const next = { [back ? 'past' : 'future']: { ...(back ? past : future), [boardId]: from.slice(0, -1) }, [back ? 'future' : 'past']: { ...(back ? future : past), [boardId]: [...to, { ...entry, about: '', at: 0 }] } }
  useBoardHistory.setState(next)
  return true
}

/** Take back the last thing done on the board. False when there is nothing. */
export const undoBoard = (boardId: string): boolean => step(boardId, true)
/** Do it again. */
export const redoBoard = (boardId: string): boolean => step(boardId, false)

export const useCanUndo = (boardId: string): boolean => useBoardHistory((s) => !!s.past[boardId]?.length)
export const useCanRedo = (boardId: string): boolean => useBoardHistory((s) => !!s.future[boardId]?.length)

export function forgetBoardHistory(): void {
  gesture = null
  useBoardHistory.setState({ past: {}, future: {} })
}

boardWatch.edited = record

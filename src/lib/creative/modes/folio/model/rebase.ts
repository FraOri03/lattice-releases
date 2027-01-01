import type { HistoryState } from '../../../services/history'
import { plainText, richLength, type RichText, type SpanAttributes } from '../../../services/richText'
import type { TextMove } from '../../../services/sharedText'
import { sameValue } from '../../../services/sharedFields'
import { batch, invertFolioPatch, sliceSpans, type DocFields, type FolioPatch } from './patch'
import { mergedDoc, mergedObject, mergedStory, type DocField } from './shared'
import type { FolioObject, FolioPayload, FolioStory } from './types'

/**
 * One person's steps, over a publication somebody else has changed since
 * (29.14).
 *
 * A step names what it changed from and to, whole. Taken back as it was written,
 * it would take back with it all that others did to the same frame, and put
 * words where the text no longer is. So before a step is applied it is made to
 * say only what it changed, on what is there now ({@link rebasePatch}); and the
 * places in a text the steps of the history name are kept up with every change
 * that arrives ({@link rebaseHistory}).
 */

/** The step, on a publication that is not the one it was made on. Nothing, when what it changed is not there any more. */
export function rebasePatch(p: FolioPayload, patch: FolioPatch): FolioPatch | null {
  switch (patch.op) {
    case 'batch': {
      // what a part puts in, the ones after it may stand on
      const made = new Set<string>()
      return batch(
        patch.patches.map((q) => {
          const r = one(p, q, made)
          if (r?.op === 'insert') for (const o of r.objects) made.add(o.id)
          return r
        }),
      )
    }
    default:
      return one(p, patch, new Set())
  }
}

function one(p: FolioPayload, patch: FolioPatch, made: ReadonlySet<string>): FolioPatch | null {
  const { objects } = p.tree
  switch (patch.op) {
    case 'batch':
      return rebasePatch(p, patch)
    case 'insert': {
      const own = new Set(patch.objects.map((o) => o.id))
      // a frame of a page somebody has taken out has nowhere to go back to
      const list = patch.objects.filter((o) => o.parentId === null || objects[o.parentId] || own.has(o.parentId) || made.has(o.parentId))
      return list.length ? { op: 'insert', objects: list } : null
    }
    case 'remove': {
      const list = patch.objects.flatMap((o) => (objects[o.id] ? [objects[o.id]] : made.has(o.id) ? [o] : []))
      return list.length ? { op: 'remove', objects: list } : null
    }
    case 'update': {
      const before: FolioObject[] = []
      const after: FolioObject[] = []
      patch.after.forEach((o, i) => {
        const now = objects[o.id]
        if (!now && !made.has(o.id)) return
        const next = now ? mergedObject(now, patch.before[i], o) : o
        if (next.parentId !== null && !objects[next.parentId] && !made.has(next.parentId)) return
        before.push(now ?? patch.before[i])
        after.push(next)
      })
      return after.length ? { op: 'update', before, after } : null
    }
    case 'stories': {
      const before: Record<string, FolioStory | null> = {}
      const after: Record<string, FolioStory | null> = {}
      for (const [id, to] of Object.entries(patch.after)) {
        const from = patch.before[id] ?? null
        const now = p.stories[id] ?? null
        before[id] = now
        after[id] = to && from && now ? mergedStory(now, from, to) : to
      }
      return { op: 'stories', before, after }
    }
    case 'text': {
      const content = p.stories[patch.storyId]?.content
      if (!content) return null
      const at = Math.min(patch.at, Math.max(0, richLength(content) - 1))
      const there = sliceSpans(content, at, at + richLength(patch.before))
      return { op: 'text', storyId: patch.storyId, at, before: there, after: setOtherwise(there, patch.before, patch.after) ?? patch.after }
    }
    case 'doc': {
      const before: Record<string, unknown> = {}
      const after: Record<string, unknown> = {}
      for (const k of Object.keys(patch.after) as DocField[]) {
        before[k] = p[k]
        after[k] = mergedDoc<unknown>(k, p[k], patch.before[k], patch.after[k])
      }
      return { op: 'doc', before: before as DocFields, after: after as DocFields }
    }
  }
}

/** Where the step only set the same words otherwise: that, done to how they are set now. */
function setOtherwise(there: RichText, before: RichText, after: RichText): RichText | null {
  const text = plainText(before)
  if (text !== plainText(after) || text !== plainText(there) || sameValue(there, before)) return null
  const edges = new Set<number>()
  for (const list of [there, before, after]) {
    let at = 0
    for (const s of list) edges.add((at += s.insert.length))
  }
  const cuts = [...edges].sort((a, b) => a - b)
  return cuts.map((to, i) => {
    const from = cuts[i - 1] ?? 0
    const [now, was, is] = [there, before, after].map((l) => (sliceSpans(l, from, to)[0]?.attributes ?? {}) as Record<string, unknown>)
    const attributes = { ...now }
    for (const k of new Set([...Object.keys(was), ...Object.keys(is)])) {
      if (sameValue(was[k], is[k])) continue
      if (is[k] === undefined) delete attributes[k]
      else attributes[k] = is[k]
    }
    return Object.keys(attributes).length ? { insert: text.slice(from, to), attributes: attributes as SpanAttributes } : { insert: text.slice(from, to) }
  })
}

/* ------------------------------ the history, kept up with the text ------------------------------ */

type TextPatch = Extract<FolioPatch, { op: 'text' }>

/** A change of text as the history will come to it: what it put there, and what was there. */
interface Piece {
  at: number
  has: RichText
  other: RichText
}

/** One piece and one change by somebody else: the piece where it is now, and the change as it is once the piece is undone. */
function pass(piece: Piece, m: TextMove): { pieces: Piece[]; moves: TextMove[] } {
  const length = richLength(piece.has)
  const put = richLength(piece.other)
  const end = m.at + m.removed
  if (end <= piece.at) return { pieces: [{ ...piece, at: piece.at + m.added - m.removed }], moves: [m] }
  if (m.at >= piece.at + length) return { pieces: [piece], moves: [{ ...m, at: m.at + put - length }] }
  const alike = plainText(piece.has) === plainText(piece.other)
  const a = Math.max(0, m.at - piece.at)
  const b = Math.min(length, end - piece.at)
  const [left, right] = [sliceSpans(piece.has, 0, a), sliceSpans(piece.has, b, Infinity)]
  const [left2, right2] = alike ? [sliceSpans(piece.other, 0, a), sliceSpans(piece.other, b, Infinity)] : [piece.other, []]
  const start = Math.min(piece.at, m.at)
  const pieces: Piece[] = []
  if (a > 0 && right.length && m.added) pieces.push({ at: start, has: left, other: left2 }, { at: start + a + m.added, has: right, other: right2 })
  else pieces.push({ at: a > 0 ? start : start + m.added, has: [...left, ...right], other: [...left2, ...right2] })
  if (alike) return { pieces: pieces.filter((x) => x.has.length), moves: [m] }
  const before = Math.max(0, piece.at - m.at)
  const past = Math.max(0, end - piece.at - length)
  const moves: TextMove[] = before ? [{ at: m.at, removed: before, added: m.added }] : [{ at: piece.at + put, removed: past, added: m.added }]
  if (before && past) moves.push({ at: m.at + m.added + put, removed: past, added: 0 })
  return { pieces: pieces.filter((x) => x.has.length || x.other.length), moves }
}

/** The piece without what it has the same on both sides: an edit names whole spans, and somebody else's words may be in the part it left alone. */
function narrow(piece: Piece): Piece {
  const { has, other } = piece
  const common = (from: 'start' | 'end', most: number) => {
    const step = from === 'start' ? 1 : -1
    let [i, j] = from === 'start' ? [0, 0] : [has.length - 1, other.length - 1]
    let [x, y] = [0, 0]
    let n = 0
    while (n < most && has[i] && other[j]) {
      const [a, b] = [has[i], other[j]]
      if (!sameValue(a.attributes ?? {}, b.attributes ?? {})) break
      const at = (s: string, k: number) => s.charCodeAt(step > 0 ? k : s.length - 1 - k)
      while (n < most && x < a.insert.length && y < b.insert.length && at(a.insert, x) === at(b.insert, y)) x++, y++, n++
      if (x < a.insert.length && y < b.insert.length) break
      if (x >= a.insert.length) (i += step), (x = 0)
      if (y >= b.insert.length) (j += step), (y = 0)
    }
    return n
  }
  const [length, put] = [richLength(has), richLength(other)]
  const head = common('start', Math.min(length, put))
  const tail = common('end', Math.min(length, put) - head)
  return head || tail ? { at: piece.at + head, has: sliceSpans(has, head, length - tail), other: sliceSpans(other, head, put - tail) } : piece
}

/** A step and the changes others made since, `done` when it is one to be undone: the step on the text as it is, and those changes on the text without it. */
function carried(patch: FolioPatch, storyId: string, moves: TextMove[], done: boolean): { patch: FolioPatch | null; moves: TextMove[] } {
  if (!moves.length) return { patch, moves }
  if (patch.op === 'batch') {
    const list = done ? [...patch.patches].reverse() : [...patch.patches]
    const out: (FolioPatch | null)[] = []
    for (const q of list) {
      const r = carried(q, storyId, moves, done)
      moves = r.moves
      out.push(r.patch)
    }
    return { patch: batch(done ? out.reverse() : out), moves }
  }
  // the whole text was put there by it, or taken away: before that there is nothing the changes could be of
  if (patch.op === 'stories' && storyId in patch.after && patch.before[storyId]?.content !== patch.after[storyId]?.content) return { patch, moves: [] }
  if (patch.op !== 'text' || patch.storyId !== storyId) return { patch, moves }
  let pieces: Piece[] = [narrow({ at: patch.at, has: done ? patch.after : patch.before, other: done ? patch.before : patch.after })]
  const rest: TextMove[] = []
  for (const m of moves) {
    // the last piece first: it is what is undone first
    let through = [m]
    let next: Piece[] = []
    for (const piece of [...pieces].reverse()) {
      let own = [piece]
      const left: TextMove[] = []
      for (const t of through) {
        const r = own.length === 1 ? pass(own[0], t) : { pieces: own, moves: [t] }
        own = r.pieces
        left.push(...r.moves)
      }
      through = left
      next = [...own, ...next]
    }
    pieces = next
    rest.push(...through)
  }
  const made = pieces.map((x): TextPatch => ({ op: 'text', storyId, at: x.at, before: done ? x.other : x.has, after: done ? x.has : x.other }))
  // a step still to be made goes from the end of the text to its start, so that each part is where it says when its turn comes
  return { patch: batch(done ? made : made.reverse()), moves: rest }
}

/** A step not yet made, over changes others made to texts since it was thought of. */
export function overMoves(patch: FolioPatch, moves: ReadonlyMap<string, readonly TextMove[] | null>): FolioPatch | null {
  let p: FolioPatch | null = patch
  for (const [id, list] of moves) if (p && list?.length) p = carried(p, id, [...list], false).patch
  return p
}

const NOTHING: FolioPatch = { op: 'batch', patches: [] }

/** The history, after others changed a text: each step where its words are now. */
export function rebaseHistory(history: HistoryState, storyId: string, moves: readonly TextMove[]): HistoryState {
  const over = (list: HistoryState['past'], done: boolean) => {
    let left = [...moves]
    return [...list]
      .reverse()
      .map((e) => {
        if (!left.length) return e
        const r = carried(e.patch as FolioPatch, storyId, left, done)
        left = r.moves
        if (r.patch === e.patch) return e
        const patch = r.patch ?? NOTHING
        return { ...e, patch, inverse: invertFolioPatch(patch) }
      })
      .reverse()
  }
  return { past: over(history.past, true), future: over(history.future, false) }
}

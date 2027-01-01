import { insertMany, removeMany, treeFromObjects, updateObjects } from '../../../object/tree'
import { normalizeRich, richLength, sameAttributes, type RichText, type TextSpan } from '../../../services/richText'
import type { FolioObject, FolioPayload, FolioStory, FolioTree } from './types'

/**
 * Folio's patches — what one undo step is.
 *
 * Every patch carries both sides, so inverting one is a swap and never a
 * recomputation. A text edit is the exception in *shape* and not in kind: it
 * names the spans that were replaced and what replaced them, not the story, so
 * a keystroke in the text of a five-hundred-page book costs the history the
 * paragraph it was typed in. Where they are is counted in characters, so that a
 * step can still be taken back after somebody else has written before it
 * (`rebase.ts`).
 */

export type DocFields = Partial<Pick<FolioPayload, 'setup' | 'styles' | 'objectStyles' | 'tableStyles' | 'cellStyles' | 'color' | 'print' | 'long' | 'structure'>>

export type FolioPatch =
  | { op: 'insert'; objects: readonly FolioObject[] }
  | { op: 'remove'; objects: readonly FolioObject[] }
  | { op: 'update'; before: readonly FolioObject[]; after: readonly FolioObject[] }
  | { op: 'stories'; before: Readonly<Record<string, FolioStory | null>>; after: Readonly<Record<string, FolioStory | null>> }
  | { op: 'text'; storyId: string; at: number; before: RichText; after: RichText }
  | { op: 'doc'; before: DocFields; after: DocFields }
  | { op: 'batch'; patches: readonly FolioPatch[] }

function withStories(stories: FolioPayload['stories'], side: Readonly<Record<string, FolioStory | null>>): FolioPayload['stories'] {
  const next: Record<string, FolioStory> = { ...stories }
  for (const [id, story] of Object.entries(side)) {
    if (story) next[id] = story
    else delete next[id]
  }
  return next
}

function put(tree: FolioTree, objects: readonly FolioObject[]): FolioTree {
  const moved = objects.some((o) => {
    const was = tree.objects[o.id]
    return was && (was.parentId !== o.parentId || was.order !== o.order)
  })
  if (!moved) return updateObjects(tree, objects)
  // a move changes the shape: rebuild the tree so its child index is exact
  const all = { ...tree.objects }
  for (const o of objects) if (all[o.id]) all[o.id] = o
  return treeFromObjects(Object.values(all))
}

/** Put spans in place of `length` characters. Every span but the ones there, and the ones they run together with, is the object it was. */
export function replaceSpans(content: RichText, at: number, length: number, spans: RichText): RichText {
  const cut = (i: number, from: number): TextSpan[] => {
    const s = content[i]
    return from >= s.insert.length ? [] : [from ? { ...s, insert: s.insert.slice(from) } : s]
  }
  let i = 0
  let from = 0
  while (i < content.length && from + content[i].insert.length <= at) from += content[i++].insert.length
  const head = i < content.length && at > from ? [...content.slice(0, i), { ...content[i], insert: content[i].insert.slice(0, at - from) }] : content.slice(0, i)
  const end = at + length
  let j = i
  let to = from
  while (j < content.length && to + content[j].insert.length <= end) to += content[j++].insert.length
  const tail = j < content.length ? [...cut(j, end - to), ...content.slice(j + 1)] : []
  const window = [...head.slice(-1), ...spans, ...tail.slice(0, 1)]
  const runOn = (a: TextSpan, b: TextSpan | undefined) => (a.insert.length > 1 && a.insert.includes('\n')) || (!!b && a.insert !== '\n' && b.insert !== '\n' && sameAttributes(a.attributes, b.attributes))
  if (tail.length && !window.some((s, k) => runOn(s, window[k + 1]))) return [...head, ...spans, ...tail]
  const made = normalizeRich(window)
  if (tail.length && !tail[0].insert.endsWith('\n')) made.pop()
  const known = (s: TextSpan, was: TextSpan | undefined) => (was && s.insert === was.insert && sameAttributes(s.attributes, was.attributes) ? was : s)
  if (made.length) made[0] = known(made[0], head[head.length - 1])
  if (made.length > 1) made[made.length - 1] = known(made[made.length - 1], tail[0])
  return [...head.slice(0, -1), ...made, ...tail.slice(1)]
}

export function applyFolioPatch(payload: FolioPayload, patch: FolioPatch): FolioPayload {
  switch (patch.op) {
    case 'insert': {
      const fresh = patch.objects.filter((o) => !payload.tree.objects[o.id])
      return fresh.length ? { ...payload, tree: insertMany(payload.tree, fresh) } : payload
    }
    case 'remove':
      return { ...payload, tree: removeMany(payload.tree, patch.objects.map((o) => o.id)).tree }
    case 'update':
      return { ...payload, tree: put(payload.tree, patch.after) }
    case 'stories':
      return { ...payload, stories: withStories(payload.stories, patch.after) }
    case 'text': {
      const story = payload.stories[patch.storyId]
      if (!story) return payload
      const content = replaceSpans(story.content, patch.at, richLength(patch.before), patch.after)
      return { ...payload, stories: { ...payload.stories, [story.id]: { ...story, content } } }
    }
    case 'doc':
      return { ...payload, ...patch.after }
    case 'batch':
      return patch.patches.reduce(applyFolioPatch, payload)
  }
}

export function invertFolioPatch(patch: FolioPatch): FolioPatch {
  switch (patch.op) {
    case 'insert':
      return { op: 'remove', objects: patch.objects }
    case 'remove':
      return { op: 'insert', objects: patch.objects }
    case 'update':
      return { op: 'update', before: patch.after, after: patch.before }
    case 'stories':
      return { op: 'stories', before: patch.after, after: patch.before }
    case 'text':
      return { ...patch, before: patch.after, after: patch.before }
    case 'doc':
      return { op: 'doc', before: patch.after, after: patch.before }
    case 'batch':
      return { op: 'batch', patches: [...patch.patches].reverse().map(invertFolioPatch) }
  }
}

/** Several patches as one step; `null` when there is nothing to do. */
export function batch(patches: readonly (FolioPatch | null | undefined)[]): FolioPatch | null {
  const list = patches.filter((p): p is FolioPatch => !!p)
  if (!list.length) return null
  return list.length === 1 ? list[0] : { op: 'batch', patches: list }
}

const sameIds = (a: readonly FolioObject[], b: readonly FolioObject[]) => a.length === b.length && a.every((o, i) => o.id === b[i].id)

/**
 * Two patches, one after the other, as one. Edits of the same thing become one
 * edit of it, so a minute of typing is a patch the size of what was typed, and
 * not one for every key: the history holds it, and undo runs through it.
 */
export function foldPatches(a: FolioPatch, b: FolioPatch): FolioPatch {
  const parts = (p: FolioPatch) => (p.op === 'batch' ? p.patches : [p])
  const out = [...parts(a)]
  for (const q of parts(b)) {
    const last = out[out.length - 1]
    const one = last && foldTwo(last, q)
    if (one) out[out.length - 1] = one
    else out.push(q)
  }
  return batch(out)!
}

/** The spans of some characters of a text; the ones that are whole are the same objects. */
export function sliceSpans(spans: RichText, from: number, to: number): TextSpan[] {
  const out: TextSpan[] = []
  let at = 0
  for (const s of spans) {
    const [a, b] = [Math.max(0, from - at), Math.min(s.insert.length, to - at)]
    if (a < b) out.push(a === 0 && b === s.insert.length ? s : { ...s, insert: s.insert.slice(a, b) })
    at += s.insert.length
  }
  return out
}

function foldTwo(a: FolioPatch, b: FolioPatch): FolioPatch | null {
  if (a.op === 'update' && b.op === 'update' && sameIds(a.after, b.after)) return { op: 'update', before: a.before, after: b.after }
  if (a.op === 'doc' && b.op === 'doc') return { op: 'doc', before: { ...b.before, ...a.before }, after: { ...a.after, ...b.after } }
  if (a.op !== 'text' || b.op !== 'text' || a.storyId !== b.storyId) return null
  // both name spans of the text as it was between them; what is between two that do not touch, neither knows
  const aEnd = a.at + richLength(a.after)
  const bEnd = b.at + richLength(b.before)
  if (b.at > aEnd || bEnd < a.at) return null
  return {
    op: 'text',
    storyId: a.storyId,
    at: Math.min(a.at, b.at),
    before: [...sliceSpans(b.before, 0, a.at - b.at), ...a.before, ...sliceSpans(b.before, aEnd - b.at, Infinity)],
    after: [...sliceSpans(a.after, 0, b.at - a.at), ...b.after, ...sliceSpans(a.after, bEnd - a.at, Infinity)],
  }
}

/** Replace objects, naming what they were. Objects the tree does not hold, or already holds as they are, are left out. */
export function updateIn(tree: FolioTree, after: readonly FolioObject[]): FolioPatch | null {
  const changed = after.filter((o) => tree.objects[o.id] && tree.objects[o.id] !== o)
  return changed.length ? { op: 'update', before: changed.map((o) => tree.objects[o.id]), after: changed } : null
}

const sameSpan = (a: TextSpan, b: TextSpan) => a === b || (a.insert === b.insert && JSON.stringify(a.attributes ?? null) === JSON.stringify(b.attributes ?? null))

/** What of a story's spans changed between two contents. */
export function textPatch(storyId: string, before: RichText, after: RichText): FolioPatch | null {
  let head = 0
  const most = Math.min(before.length, after.length)
  while (head < most && sameSpan(before[head], after[head])) head++
  let tail = 0
  while (tail < most - head && sameSpan(before[before.length - 1 - tail], after[after.length - 1 - tail])) tail++
  if (head === before.length && head === after.length) return null
  return { op: 'text', storyId, at: richLength(before.slice(0, head)), before: before.slice(head, before.length - tail), after: after.slice(head, after.length - tail) }
}

/** The ids of the objects a patch touches: what a history entry names, and what is selected after an undo. */
export function touchedObjects(patch: FolioPatch, into = new Set<string>()): Set<string> {
  switch (patch.op) {
    case 'insert':
    case 'remove':
      for (const o of patch.objects) into.add(o.id)
      break
    case 'update':
      for (const o of patch.after) into.add(o.id)
      break
    case 'batch':
      for (const p of patch.patches) touchedObjects(p, into)
      break
  }
  return into
}

/** What one side of a change holds that the other does not: the rest is the same objects, kept once. */
function apart(a: unknown, b: unknown): number {
  if (a === b || a === undefined) return 0
  if (typeof a !== 'object' || a === null) return typeof a === 'string' ? a.length + 2 : 8
  if (Array.isArray(a)) {
    const other = Array.isArray(b) ? b : []
    const kept = new Set<unknown>(other)
    const named = new Map(other.flatMap((x) => (x && typeof x === 'object' && 'id' in x ? [[x.id, x] as const] : [])))
    return a.reduce<number>((n, x) => (kept.has(x) ? n + 8 : n + 8 + apart(x, x && typeof x === 'object' && 'id' in x ? named.get(x.id) : undefined)), 0)
  }
  const other = (b && typeof b === 'object' && !Array.isArray(b) ? b : {}) as Record<string, unknown>
  let n = 16
  for (const [k, v] of Object.entries(a)) if (v !== other[k]) n += k.length + 8 + apart(v, other[k])
  return n
}

/** What keeping a change costs (its inverse holds the same objects). A cell of a large table is a cell, not two tables. */
export function patchBytes(patch: FolioPatch): number {
  switch (patch.op) {
    case 'batch':
      return patch.patches.reduce((n, q) => n + patchBytes(q), 0)
    case 'insert':
    case 'remove':
      return apart(patch.objects, null)
    default:
      return apart(patch.before, patch.after) + apart(patch.after, patch.before)
  }
}

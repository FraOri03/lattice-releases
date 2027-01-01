import { richLength, type ChangeMark, type RichText, type SpanAttributes, type TextSpan } from '../../../services/richText'
import { batch, sliceSpans, textPatch, type FolioPatch } from './patch'
import type { FolioPayload } from './types'

/**
 * Changes to the text marked, to be accepted or not (29.14).
 *
 * The decision #187 asks for: what is *written* is followed letter by letter,
 * as in a word processor, because that is what an editor and an author pass
 * back and forth; how it is set and what stands on the pages is followed by
 * versions, compared (`compare.ts`), because a frame moved twice and coloured
 * once is not a list of changes anybody can accept one by one.
 *
 * What is deleted stays in the text, marked, and out of the pages: they always
 * show what would be printed with every change accepted. So nothing about a
 * publication under review is approximate — not where its lines break, nor how
 * many pages it is.
 */

/** Changes by one person this close are one. */
const TOGETHER_MS = 10 * 60_000

const sameMark = (a: ChangeMark | undefined, b: ChangeMark | undefined) => !!a && !!b && a.by === b.by && a.at === b.at && a.name === b.name

function unmarked(a: SpanAttributes | undefined): SpanAttributes {
  const { added: _a, removed: _r, ...rest } = a ?? {}
  return rest
}
const span = (insert: string, attributes: SpanAttributes): TextSpan => (Object.keys(attributes).length ? { insert, attributes } : { insert })
const text = (spans: RichText) => spans.map((s) => s.insert).join('')

/** The part of an edit that changed words: how much is the same before it and after it. */
function changed(before: RichText, after: RichText): { head: number; tail: number } {
  const [a, b] = [text(before), text(after)]
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  return { head, tail }
}

function markAt(content: RichText, at: number, mark: ChangeMark): ChangeMark {
  // written on from one's own last words, it is the same change
  for (const s of [...sliceSpans(content, at - 1, at), ...sliceSpans(content, at, at + 1)]) {
    for (const m of [s.attributes?.added, s.attributes?.removed]) if (m && m.by === mark.by && Math.abs(mark.at - m.at) < TOGETHER_MS) return m
  }
  return mark
}

/** An edit as it is made while changes are followed; or, with no `mark`, as it is made while they are not: what is typed among marked words is not itself marked. */
export function followed(p: FolioPayload, patch: FolioPatch, mark: ChangeMark | null): FolioPatch | null {
  if (patch.op === 'batch') return batch(patch.patches.map((q) => followed(p, q, mark)))
  if (patch.op !== 'text') return patch
  const story = p.stories[patch.storyId]
  const { before, after } = patch
  if (!story || text(before) === text(after)) return patch
  const { head, tail } = changed(before, after)
  const [out, put] = [sliceSpans(before, head, richLength(before) - tail), sliceSpans(after, head, richLength(after) - tail)]
  const around = [sliceSpans(after, 0, head), sliceSpans(after, richLength(after) - tail, Infinity)]
  if (!mark || story.generated) {
    if (!put.some((s) => s.attributes?.added || s.attributes?.removed)) return patch
    // letters changed for as many others — capitals — are the same text still
    if (richLength(out) === richLength(put)) return patch
    return { ...patch, after: [...around[0], ...put.map((s) => span(s.insert, unmarked(s.attributes))), ...around[1]] }
  }
  const own = markAt(story.content, patch.at + head, mark)
  const written = put.map((s) => span(s.insert, { ...unmarked(s.attributes), added: own }))
  // one's own words not yet accepted go as if they had never been written
  const kept = out.flatMap((s): TextSpan[] => (s.attributes?.added?.by === mark.by ? [] : s.attributes?.removed ? [s] : [span(s.insert, { ...s.attributes, removed: own })]))
  const next = [...around[0], ...written, ...kept, ...around[1]]
  return textPatch(patch.storyId, before, next) && { ...patch, after: next }
}

/* ------------------------------ the changes there are ------------------------------ */

export interface TextChange {
  storyId: string
  kind: 'added' | 'removed'
  from: number
  to: number
  words: string
  mark: ChangeMark
}

const FOUND = new WeakMap<RichText, readonly TextChange[]>()
const NONE: readonly TextChange[] = []

/** The changes of a text waiting to be decided on, in its order. */
export function changesIn(storyId: string, content: RichText): readonly TextChange[] {
  let out = FOUND.get(content)
  if (out) return out
  let found: TextChange[] | null = null
  let at = 0
  for (const s of content) {
    const to = at + s.insert.length
    for (const kind of ['added', 'removed'] as const) {
      const mark = s.attributes?.[kind]
      if (!mark) continue
      const last = [...(found ?? NONE)].reverse().find((c) => c.kind === kind)
      if (last && last.to === at && sameMark(last.mark, mark)) {
        last.to = to
        last.words += s.insert
      } else (found ??= []).push({ storyId, kind, from: at, to, words: s.insert, mark })
    }
    at = to
  }
  FOUND.set(content, (out = found ?? NONE))
  return out
}

/** Decide on changes: the ones accepted become the text, the ones refused never were. */
export function decide(p: FolioPayload, changes: readonly TextChange[], accept: boolean): FolioPatch | null {
  const byStory = new Map<string, TextChange[]>()
  for (const c of changes) byStory.set(c.storyId, [...(byStory.get(c.storyId) ?? []), c])
  return batch(
    [...byStory].map(([storyId, list]) => {
      const { content } = p.stories[storyId]
      const cuts = [...new Set([0, ...list.flatMap((c) => [c.from, c.to]), richLength(content)])].sort((a, b) => a - b)
      const next: TextSpan[] = []
      cuts.slice(1).forEach((to, i) => {
        const from = cuts[i]
        const of = list.filter((c) => c.from <= from && c.to >= to)
        for (const s of sliceSpans(content, from, to)) {
          if (!of.length) {
            next.push(s)
            continue
          }
          const { added, removed, ...rest } = s.attributes ?? {}
          const gone = of.some((c) => (c.kind === 'added') !== accept)
          if (gone) continue
          const left: SpanAttributes = { ...rest }
          if (added && !of.some((c) => c.kind === 'added')) left.added = added
          if (removed && !of.some((c) => c.kind === 'removed')) left.removed = removed
          next.push(span(s.insert, left))
        }
      })
      return textPatch(storyId, content, next)
    }),
  )
}

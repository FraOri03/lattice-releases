import * as Y from 'yjs'
import { normalizeRich, type RichText, type SpanAttributes, type TextSpan } from './richText'

/**
 * A long text shared letter by letter (29.14): a `Y.Text`, whose two writers
 * both keep their words.
 *
 * An edit is written where it is and nowhere else, whatever the length of the
 * text; and a text read back keeps the spans that did not change, because it is
 * by them that a paragraph is known not to need setting again.
 */

/** A stretch of a text replaced: at `at`, `removed` characters gone and `added` put in their place. */
export interface TextMove {
  at: number
  removed: number
  added: number
}

const PARAGRAPH = 'p.'

/** A paragraph's attributes one by one, so that one person's indent and another's alignment both stay. */
function flat(a: SpanAttributes | undefined): Record<string, unknown> {
  const { p, ...rest } = a ?? {}
  const out: Record<string, unknown> = { ...rest }
  for (const [k, v] of Object.entries(p ?? {})) if (v !== undefined) out[PARAGRAPH + k] = v
  return out
}

function folded(a: Record<string, unknown> | undefined): SpanAttributes | undefined {
  if (!a) return undefined
  const out: Record<string, unknown> = {}
  let p: Record<string, unknown> | null = null
  // in one order, whoever wrote them
  for (const k of Object.keys(a).sort()) {
    if (a[k] === null || a[k] === undefined) continue
    if (k.startsWith(PARAGRAPH)) (p ??= {})[k.slice(PARAGRAPH.length)] = a[k]
    else out[k] = a[k]
  }
  if (p) out.p = p
  return Object.keys(out).length ? (out as SpanAttributes) : undefined
}

const stable = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x))

interface Char {
  ch: string
  key: string
  a: Record<string, unknown>
}

function charsOf(spans: RichText): Char[] {
  const out: Char[] = []
  for (const s of spans) {
    const a = flat(s.attributes)
    const key = stable(a)
    for (let i = 0; i < s.insert.length; i++) out.push({ ch: s.insert[i], key, a })
  }
  return out
}

export function fillText(text: Y.Text, content: RichText): void {
  let at = 0
  for (const s of content) {
    text.insert(at, s.insert, structuredClone(flat(s.attributes)))
    at += s.insert.length
  }
}

/** The stretches of `b` alike in what they say of their characters, and of the ones they replace. */
function runs(b: readonly Char[], alike: (i: number, j: number) => boolean): [number, number][] {
  const out: [number, number][] = []
  for (let i = 0; i < b.length; ) {
    let j = i + 1
    while (j < b.length && alike(i, j)) j++
    out.push([i, j])
    i = j
  }
  return out
}

/** Write `before` replaced by `after`, `at` characters into the text: only the characters that differ, and only what of them does. */
export function replaceText(text: Y.Text, at: number, before: RichText, after: RichText): void {
  const a = charsOf(before)
  const b = charsOf(after)
  let head = 0
  while (head < a.length && head < b.length && a[head].ch === b[head].ch && a[head].key === b[head].key) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail].ch === b[b.length - 1 - tail].ch && a[a.length - 1 - tail].key === b[b.length - 1 - tail].key) tail++
  const gone = a.slice(head, a.length - tail)
  const made = b.slice(head, b.length - tail)
  const from = Math.min(at + head, text.length)
  if (gone.length === made.length && gone.every((c, i) => c.ch === made[i].ch)) {
    // the same words, set otherwise: whoever types among them keeps what they type
    for (const [i, j] of runs(made, (x, y) => made[x].key === made[y].key && gone[x].key === gone[y].key)) {
      if (made[i].key === gone[i].key) continue
      const change: Record<string, unknown> = {}
      for (const k of new Set([...Object.keys(gone[i].a), ...Object.keys(made[i].a)])) if (stable(gone[i].a[k] ?? null) !== stable(made[i].a[k] ?? null)) change[k] = structuredClone(made[i].a[k] ?? null)
      text.format(from + i, j - i, change)
    }
    return
  }
  const removed = Math.min(gone.length, text.length - from)
  if (removed) text.delete(from, removed)
  let to = from
  for (const [i, j] of runs(made, (x, y) => made[x].key === made[y].key)) {
    const words = made.slice(i, j).map((c) => c.ch).join('')
    text.insert(to, words, structuredClone(made[i].a))
    to += words.length
  }
}

const sameSpan = (a: TextSpan, b: TextSpan) => a.insert === b.insert && stable(flat(a.attributes)) === stable(flat(b.attributes))

/** The text as spans; the ones of `known` it still has are the same objects. */
export function readText(text: Y.Text, known?: RichText): RichText {
  const read = normalizeRich(
    (text.toDelta() as { insert?: unknown; attributes?: Record<string, unknown> }[]).flatMap((d): TextSpan[] => {
      if (typeof d.insert !== 'string') return []
      const attributes = folded(d.attributes)
      return [attributes ? { insert: d.insert, attributes } : { insert: d.insert }]
    }),
  )
  if (!known) return read
  let head = 0
  while (head < read.length && head < known.length && sameSpan(read[head], known[head])) head++
  if (head === read.length && head === known.length) return known
  let tail = 0
  while (tail < read.length - head && tail < known.length - head && sameSpan(read[read.length - 1 - tail], known[known.length - 1 - tail])) tail++
  // between the first change and the last there may be much that did not
  const left = new Map<string, TextSpan[]>()
  for (const s of known.slice(head, known.length - tail)) {
    const key = s.insert + SEP + stable(flat(s.attributes))
    const list = left.get(key)
    if (list) list.push(s)
    else left.set(key, [s])
  }
  const middle = read.slice(head, read.length - tail).map((s) => left.get(s.insert + SEP + stable(flat(s.attributes)))?.shift() ?? s)
  return [...known.slice(0, head), ...middle, ...known.slice(known.length - tail)]
}
const SEP = '\u001F'

/** What a remote change did to a text, stretch by stretch, each counted in the text the ones before it left. */
export function movesOf(event: Y.YTextEvent): TextMove[] {
  const out: TextMove[] = []
  let at = 0
  for (const d of event.delta) {
    if (d.retain) at += d.retain
    else if (d.delete) {
      const last = out[out.length - 1]
      if (last && last.at + last.added === at) last.removed += d.delete
      else out.push({ at, removed: d.delete, added: 0 })
    } else if (typeof d.insert === 'string') {
      const last = out[out.length - 1]
      if (last && last.at + last.added === at) last.added += d.insert.length
      else out.push({ at, removed: 0, added: d.insert.length })
      at += d.insert.length
    }
  }
  return out
}

/** Where a place in a text is after a change to it. `after`: it keeps to what is before it, and does not move on when words are put in right there. */
export function movedBy(offset: number, moves: readonly TextMove[], after = false): number {
  let n = offset
  for (const m of moves) {
    if (n < m.at || (n === m.at && (after || !m.added || m.removed))) continue
    n = n >= m.at + m.removed ? n - m.removed + m.added : m.at
  }
  return n
}

/* ------------------------------ places that keep to the words ------------------------------ */

/** A place in a shared text by the letter it is at, wherever that goes. `before`: by the one before it. */
export function placeIn(text: Y.Text, offset: number, before = false): string {
  // as JSON, which the document editor reads too: Yjs's own bytes would be code in the first load for this alone
  return JSON.stringify(Y.createRelativePositionFromTypeIndex(text, Math.max(0, Math.min(offset, text.length)), before ? -1 : 0))
}

/** Where such a place is now; `null` when the letter was never in this text. */
export function placeOf(text: Y.Text, place: string): number | null {
  try {
    const at = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(JSON.parse(place)), text.doc!)
    return at && at.type === text ? at.index : null
  } catch {
    return null
  }
}

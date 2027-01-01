import type { CharacterAttributes, ParagraphAttributes } from './typeStyles.js'

/**
 * Styled text, as a list of spans (26.8) — the content model of every text
 * object in the suite.
 *
 * ## A delta, because it has to merge
 *
 * The content is what Yjs's `Y.Text` holds and hands back: runs of characters
 * each with a flat attribute map. Choosing the representation the CRDT
 * already speaks is what makes concurrent typing in one text object converge
 * without a translation layer to get wrong. Character attributes are keys of
 * the map; a character style is `cs`. **Paragraph** attributes live on the
 * paragraph's terminating `\n` (`p`, and a paragraph style `ps`) — so
 * splitting a paragraph copies them, and merging two keeps the first's.
 *
 * Invariants (`normalizeRich` restores them): the text ends with `\n`;
 * no span is empty; neighbours never have equal attributes; `p`/`ps` appear
 * only on `\n`. Offsets are UTF-16 code units, as the caret and HarfBuzz
 * count them.
 */

export interface SpanAttributes extends Partial<CharacterAttributes> {
  /** Character style id. */
  cs?: string
  /** What stands for this character (29.11), if it is a place for words its environment gives: a note's call, a reference, a mark. */
  field?: TextField
  /** The conditions it is shown under: hidden while none of them is on. */
  when?: readonly string[]
  /** Where it leads: an address, or a place its environment knows. */
  link?: string
  /** Written, or deleted, by somebody whose change is waiting to be accepted (29.14). */
  added?: ChangeMark
  removed?: ChangeMark
  /** Paragraph attributes — on a paragraph's `\n` only. */
  p?: Partial<ParagraphAttributes>
  /** Paragraph style id — on a paragraph's `\n` only. */
  ps?: string
}

/** Whose a change to a text is, and when it was made. */
export interface ChangeMark {
  /** The person's id, and their name as it was then. */
  by: string
  name: string
  at: number
}

/** Something in the text on a character of its own ({@link FIELD}). What it says, or that it says nothing, its environment decides. */
export interface TextField {
  kind: string
  id: string
}

export interface TextSpan {
  insert: string
  attributes?: SpanAttributes
}

export type RichText = readonly TextSpan[]

export const EMPTY_RICH: RichText = [{ insert: '\n' }]

export function plainText(rt: RichText): string {
  let s = ''
  for (const span of rt) s += span.insert
  return s
}

export function richLength(rt: RichText): number {
  let n = 0
  for (const span of rt) n += span.insert.length
  return n
}

export function sameAttributes(a: SpanAttributes | undefined, b: SpanAttributes | undefined): boolean {
  return JSON.stringify(sortKeys(a ?? {})) === JSON.stringify(sortKeys(b ?? {}))
}

function sortKeys(o: object): object {
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(o).sort()) {
    const v = (o as Record<string, unknown>)[k]
    if (v === undefined) continue
    out[k] = v && typeof v === 'object' && !Array.isArray(v) ? sortKeys(v as object) : v
  }
  return out
}

function charOnly(a: SpanAttributes | undefined): SpanAttributes | undefined {
  if (!a) return undefined
  const { p: _p, ps: _ps, ...rest } = a
  return Object.keys(rest).length ? rest : undefined
}

function clean(a: SpanAttributes | undefined): SpanAttributes | undefined {
  if (!a) return undefined
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(a)) if (v !== undefined && v !== null) out[k] = v
  return Object.keys(out).length ? (out as SpanAttributes) : undefined
}

/** The character an object in the text stands on, and the one a field does. */
const OBJECT_CHARACTER = '\uFFFC'
export const FIELD = '\uE0F4'

/** What stands on a character of its own: nothing typed beside it, or copied from it, is it too. */
function standing(insert: string, attributes: SpanAttributes, key: 'object' | 'field', character: string): TextSpan[] {
  const { [key]: own, ...rest } = attributes
  const plain = clean(rest)
  const at = insert.indexOf(character)
  const parts: [string, SpanAttributes | undefined][] = at < 0 ? [[insert, plain]] : [[insert.slice(0, at), plain], [character, { ...rest, [key]: own }], [insert.slice(at + 1), plain]]
  return parts.filter(([s]) => s).map(([s, a]) => (a ? { insert: s, attributes: a } : { insert: s }))
}

/** Restore the invariants: split at newlines, strip paragraph keys from characters, merge, end with `\n`. */
export function normalizeRich(rt: RichText): TextSpan[] {
  const pieces: TextSpan[] = []
  for (const span of rt) {
    if (!span.insert) continue
    const parts = span.insert.split(/(\n)/)
    for (const part of parts) {
      if (!part) continue
      const attributes = part === '\n' ? clean(span.attributes) : clean(charOnly(span.attributes))
      if (attributes?.object && part !== OBJECT_CHARACTER) {
        pieces.push(...standing(part, attributes, 'object', OBJECT_CHARACTER))
        continue
      }
      if (attributes?.field && part !== FIELD) {
        pieces.push(...standing(part, attributes, 'field', FIELD))
        continue
      }
      pieces.push(attributes ? { insert: part, attributes } : { insert: part })
    }
  }
  if (!pieces.length || !pieces[pieces.length - 1].insert.endsWith('\n')) pieces.push({ insert: '\n' })
  const out: TextSpan[] = []
  for (const piece of pieces) {
    const last = out[out.length - 1]
    // newlines stay separate: each carries its own paragraph
    if (last && piece.insert !== '\n' && !last.insert.endsWith('\n') && sameAttributes(last.attributes, piece.attributes)) {
      out[out.length - 1] = last.attributes ? { insert: last.insert + piece.insert, attributes: last.attributes } : { insert: last.insert + piece.insert }
    } else out.push(piece)
  }
  return out
}

/** Plain text as rich text, every character with the same attributes. */
export function richFromPlain(text: string, attributes?: SpanAttributes, paragraph?: Pick<SpanAttributes, 'p' | 'ps'>): TextSpan[] {
  const body = text.endsWith('\n') ? text : `${text}\n`
  const spans: TextSpan[] = []
  for (const part of body.split(/(\n)/)) {
    if (!part) continue
    const attrs = part === '\n' ? clean({ ...(attributes ?? {}), ...(paragraph ?? {}) }) : clean(attributes)
    spans.push(attrs ? { insert: part, attributes: attrs } : { insert: part })
  }
  return normalizeRich(spans)
}

/** Each character's attributes, as a flat list — for edits, which are rare and small. */
function explode(rt: RichText): { ch: string; a: SpanAttributes | undefined }[] {
  const out: { ch: string; a: SpanAttributes | undefined }[] = []
  for (const span of rt) for (let i = 0; i < span.insert.length; i++) out.push({ ch: span.insert[i], a: span.attributes })
  return out
}

function implode(chars: { ch: string; a: SpanAttributes | undefined }[]): TextSpan[] {
  return normalizeRich(chars.map((c) => (c.a ? { insert: c.ch, attributes: c.a } : { insert: c.ch })))
}

/** The terminator of the paragraph containing `index`: the first `\n` at or after it. */
function terminatorAt(text: string, index: number): number {
  const at = text.indexOf('\n', Math.max(0, index))
  return at < 0 ? text.length - 1 : at
}

/** The character attributes a character typed at `index` takes: its predecessor's, in the same paragraph. */
export function typingAttributes(rt: RichText, index: number): SpanAttributes | undefined {
  let next: SpanAttributes | undefined
  let offset = 0
  for (const span of rt) {
    const end = offset + span.insert.length
    // the character before, unless it ends another paragraph
    if (index > offset && index <= end && span.insert[index - 1 - offset] !== '\n') return charOnly(span.attributes)
    if (index >= offset && index < end) {
      next = span.attributes
      break
    }
    offset = end
  }
  // at a paragraph's start: the paragraph's first character, else its terminator's
  return charOnly(next)
}

/**
 * Insert text. New characters take `attributes`, or the typing attributes at
 * the caret; a new `\n` takes the paragraph attributes of the paragraph it
 * splits, so both halves keep its style.
 */
export function insertRich(rt: RichText, index: number, text: string, attributes?: SpanAttributes): TextSpan[] {
  if (!text) return normalizeRich(rt)
  const chars = explode(rt)
  const at = Math.max(0, Math.min(index, chars.length - 1))
  const plain = chars.map((c) => c.ch).join('')
  const terminator = chars[terminatorAt(plain, at)]
  const para = terminator?.a ? { p: terminator.a.p, ps: terminator.a.ps } : {}
  const typed = attributes ? charOnly(attributes) : typingAttributes(rt, at)
  const inserted = [...text].flatMap((ch) =>
    [...ch].length === 1 && ch.length === 2 ? [{ ch: ch[0], a: typed }, { ch: ch[1], a: typed }] : [{ ch, a: ch === '\n' ? clean({ ...(typed ?? {}), ...para }) : typed }],
  )
  // joined, not spread into a call: a pasted chapter has more characters than a call takes arguments
  return implode([...chars.slice(0, at), ...inserted, ...chars.slice(at)])
}

/**
 * Delete `[from, to)`. The final `\n` is never deleted. When paragraph breaks
 * go, the merged paragraph keeps the first paragraph's attributes.
 */
export function deleteRich(rt: RichText, from: number, to: number): TextSpan[] {
  const chars = explode(rt)
  const a = Math.max(0, Math.min(from, to))
  const b = Math.min(chars.length - 1, Math.max(from, to))
  if (b <= a) return implode(chars)
  const removed = chars.slice(a, b)
  const firstBreak = removed.find((c) => c.ch === '\n')
  chars.splice(a, b - a)
  if (firstBreak) {
    const plain = chars.map((c) => c.ch).join('')
    const t = terminatorAt(plain, a)
    const keep = chars[t]
    chars[t] = { ch: '\n', a: clean({ ...charOnly(keep.a), p: firstBreak.a?.p, ps: firstBreak.a?.ps }) }
  }
  return implode(chars)
}

/**
 * Set character attributes on `[from, to)`. A key set to `null` is cleared
 * (the characters fall back to their styles for it).
 */
export function formatRich(
  rt: RichText,
  from: number,
  to: number,
  change: { [K in keyof SpanAttributes]?: SpanAttributes[K] | null },
): TextSpan[] {
  const chars = explode(rt)
  const a = Math.max(0, Math.min(from, to))
  const b = Math.min(chars.length, Math.max(from, to))
  for (let i = a; i < b; i++) {
    const next: Record<string, unknown> = { ...(chars[i].a ?? {}) }
    for (const [k, v] of Object.entries(change)) {
      if (k === 'p' || k === 'ps') continue
      if (v === null) delete next[k]
      else if (v !== undefined) next[k] = k === 'features' ? { ...((next.features as object) ?? {}), ...(v as object) } : v
    }
    chars[i] = { ch: chars[i].ch, a: clean(next as SpanAttributes) }
  }
  return implode(chars)
}

/** Set paragraph attributes (and style) on every paragraph `[from, to)` touches. */
export function formatParagraphs(
  rt: RichText,
  from: number,
  to: number,
  change: { p?: Partial<ParagraphAttributes>; ps?: string | null; clearP?: boolean | readonly (keyof ParagraphAttributes)[] },
): TextSpan[] {
  const chars = explode(rt)
  const plain = chars.map((c) => c.ch).join('')
  const first = terminatorAt(plain, Math.min(from, to))
  const last = terminatorAt(plain, Math.max(from, to) - (to > from ? 1 : 0))
  for (let i = first; i <= Math.max(first, last); i++) {
    if (chars[i]?.ch !== '\n') continue
    const cur = chars[i].a ?? {}
    const had = change.clearP === true ? undefined : Array.isArray(change.clearP) ? Object.fromEntries(Object.entries(cur.p ?? {}).filter(([k]) => !(change.clearP as readonly string[]).includes(k))) : cur.p
    const p = change.p ? { ...(had ?? {}), ...change.p } : had
    const ps = change.ps === undefined ? cur.ps : change.ps === null ? undefined : change.ps
    chars[i] = { ch: '\n', a: clean({ ...cur, p: p && Object.keys(p).length ? p : undefined, ps }) }
  }
  return implode(chars)
}

export interface RichParagraph {
  /** Offsets of the paragraph's text, without its `\n`. */
  start: number
  end: number
  text: string
  /** Character runs over `[start, end)`, offsets global. */
  runs: { start: number; end: number; attributes: SpanAttributes | undefined }[]
  p: Partial<ParagraphAttributes> | undefined
  ps: string | undefined
  /** The terminator's own attributes: an empty paragraph's characters look like it. */
  terminator: SpanAttributes | undefined
}

export function richParagraphs(rt: RichText): RichParagraph[] {
  const out: RichParagraph[] = []
  let offset = 0
  let current: RichParagraph = { start: 0, end: 0, text: '', runs: [], p: undefined, ps: undefined, terminator: undefined }
  for (const span of normalizeRich(rt)) {
    if (span.insert === '\n') {
      current.end = offset
      current.p = span.attributes?.p
      current.ps = span.attributes?.ps
      current.terminator = span.attributes
      out.push(current)
      offset += 1
      current = { start: offset, end: offset, text: '', runs: [], p: undefined, ps: undefined, terminator: undefined }
      continue
    }
    current.runs.push({ start: offset, end: offset + span.insert.length, attributes: span.attributes })
    current.text += span.insert
    offset += span.insert.length
  }
  return out
}

/** The paragraphs `[from, to]` touches, of a text already in order: without reading the rest of a long one. */
export function paragraphsAt(rt: RichText, from: number, to: number): RichParagraph[] {
  let offset = 0
  let base = 0
  let first = 0
  let last = rt.length
  for (let i = 0; i < last; i++) {
    const { insert } = rt[i]
    offset += insert.length
    if (insert !== '\n') continue
    if (offset <= from) {
      base = offset
      first = i + 1
    } else if (offset > to) last = i + 1
  }
  if (first >= last) return []
  return richParagraphs(rt.slice(first, last)).map((p) => ({ ...p, start: p.start + base, end: p.end + base, runs: p.runs.map((r) => ({ ...r, start: r.start + base, end: r.end + base })) }))
}

/**
 * What `[from, to)` has in common: each key's value when every character
 * agrees, `undefined` for keys that differ. A collapsed range reads the typing
 * attributes.
 */
export function commonAttributes(rt: RichText, from: number, to: number): { attributes: SpanAttributes; mixed: Set<string> } {
  const a = Math.max(0, Math.min(from, to))
  const b = Math.min(richLength(rt) - 1, Math.max(from, to))
  if (b <= a) return { attributes: typingAttributes(rt, a) ?? {}, mixed: new Set() }
  // by spans, and each way of writing once: a story may have a million characters and three ways of writing
  const written = new Set<SpanAttributes | undefined>()
  const breaks = new Set<SpanAttributes | undefined>()
  let offset = 0
  for (const { insert, attributes } of rt) {
    const [start, end] = [Math.max(a, offset), Math.min(b, offset + insert.length)]
    offset += insert.length
    if (end <= start) {
      if (offset >= b) break
      continue
    }
    const part = insert.length === end - start ? insert : insert.slice(start - offset + insert.length, end - offset + insert.length)
    if (part.includes('\n')) breaks.add(attributes)
    if (part.length > 1 ? /[^\n]/.test(part) : part !== '\n') written.add(attributes)
  }
  const list = [...(written.size ? written : breaks)] as (Record<string, unknown> | undefined)[]
  const keys = new Set(list.flatMap((x) => Object.keys(charOnly(x) ?? {})))
  const attributes: Record<string, unknown> = {}
  const mixed = new Set<string>()
  for (const k of keys) {
    const first = JSON.stringify(list[0]?.[k] ?? null)
    if (list.every((x) => JSON.stringify(x?.[k] ?? null) === first)) {
      const v = list[0]?.[k]
      if (v !== undefined) attributes[k] = v
    } else mixed.add(k)
  }
  return { attributes: attributes as SpanAttributes, mixed }
}

/** The rich text of `[from, to)`, for the clipboard. */
export function sliceRich(rt: RichText, from: number, to: number): TextSpan[] {
  const chars = explode(rt).slice(Math.min(from, to), Math.max(from, to))
  return chars.map((c) => (c.a ? { insert: c.ch, attributes: c.a } : { insert: c.ch }))
}

/** Insert rich text (a paste that keeps its styling). */
export function insertRichSpans(rt: RichText, index: number, spans: RichText): TextSpan[] {
  const chars = explode(rt)
  const at = Math.max(0, Math.min(index, chars.length - 1))
  return implode([...chars.slice(0, at), ...explode(spans), ...chars.slice(at)])
}

const WORD = /[\p{L}\p{N}_'’]/u

/** The word around `index`, for a double-click. */
export function wordAt(text: string, index: number): [number, number] {
  let a = index
  let b = index
  while (a > 0 && WORD.test(text[a - 1])) a--
  while (b < text.length && WORD.test(text[b])) b++
  return [a, b]
}

/** The next word boundary in a direction, for Ctrl+arrow. */
export function nextWordBoundary(text: string, index: number, dir: 1 | -1): number {
  let i = index
  if (dir > 0) {
    while (i < text.length && !WORD.test(text[i])) i++
    while (i < text.length && WORD.test(text[i])) i++
  } else {
    while (i > 0 && !WORD.test(text[i - 1])) i--
    while (i > 0 && WORD.test(text[i - 1])) i--
  }
  return i
}

/** Step one grapheme-ish unit: a surrogate pair is one caret step. */
export function stepChar(text: string, index: number, dir: 1 | -1): number {
  if (dir > 0) {
    if (index >= text.length) return text.length
    const c = text.charCodeAt(index)
    return c >= 0xd800 && c <= 0xdbff ? Math.min(text.length, index + 2) : index + 1
  }
  if (index <= 0) return 0
  const c = text.charCodeAt(index - 1)
  return c >= 0xdc00 && c <= 0xdfff ? Math.max(0, index - 2) : index - 1
}

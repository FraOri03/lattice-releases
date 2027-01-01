import { divide, readException } from './hyphenation'
import type { ShapedParagraph } from './richLayout'
import type { ParagraphAttributes } from './typeStyles'

/**
 * Where the lines of a paragraph end (26.8, 29.4): the places a line may, the
 * one-line composer that takes the furthest that fits, and the paragraph
 * composer that weighs them all.
 *
 * What a justified line may give is the paragraph's own: how far its word
 * spaces, letter spaces and glyphs may go from what is wanted, each way. Both
 * the weighing here and the placing (`placeLine`) read it from
 * {@link lineGive}, so a line is never chosen for a width it is not then set to.
 */

export interface Break {
  /** The line ends here (exclusive). */
  at: number
  /** A hyphen is drawn at the line's end. */
  hyphen: boolean
}

export const isSpace = (c: string) => c === ' ' || c === '\t' || c === '\u3000'

export const isJustified = (para: ParagraphAttributes) => para.align === 'justify' || para.align === 'justifyAll'

export function trimmedEnd(text: string, from: number, to: number): number {
  let e = to
  while (e > from && isSpace(text[e - 1])) e--
  return e
}

/** The words a document divides its own way, read once for each list. */
const OWN = new WeakMap<object, Map<string, readonly number[]>>()
function ownWords(sp: ShapedParagraph, language: string): ReadonlyMap<string, readonly number[]> | undefined {
  const list = sp.divided?.[language] ?? sp.divided?.[language.split('-')[0]]
  if (!list?.length) return undefined
  let have = OWN.get(list)
  if (!have) OWN.set(list, (have = new Map(list.map(readException))))
  return have
}

const OPPORTUNITIES = new WeakMap<ShapedParagraph, readonly Break[]>()

function opportunities(sp: ShapedParagraph): readonly Break[] {
  const have = OPPORTUNITIES.get(sp)
  if (have) return have
  const { text, para } = sp
  const out: Break[] = []
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (isSpace(ch)) {
      let j = i
      while (j < text.length && isSpace(text[j])) j++
      out.push({ at: j, hyphen: false })
      i = j - 1
    } else if (ch === '-' || ch === '–' || ch === '—' || ch === '/') out.push({ at: i + 1, hyphen: false })
    else if (ch === '\u00ad') out.push({ at: i + 1, hyphen: true })
    else if (ch === '\ufffc') {
      // an object in the text is a word of its own
      if (i > 0) out.push({ at: i, hyphen: false })
      out.push({ at: i + 1, hyphen: false })
    }
  }
  if (para.hyphenate) {
    const limits = { minWord: para.hyphenMinWord, minBefore: para.hyphenMinBefore, minAfter: para.hyphenMinAfter }
    const words = /\p{L}+/gu
    let m: RegExpExecArray | null
    while ((m = words.exec(text))) {
      const { language } = sp.attrs[m.index]
      if (!para.hyphenateCapitals && m[0][0] !== m[0][0].toLocaleLowerCase(language)) continue
      for (const p of divide(m[0], language, limits, ownWords(sp, language))) out.push({ at: m.index + p, hyphen: true })
    }
  }
  out.push({ at: text.length, hyphen: false })
  const seen = new Set<number>()
  const made = out.sort((a, b) => a.at - b.at || Number(a.hyphen) - Number(b.hyphen)).filter((b) => (seen.has(b.at) ? false : (seen.add(b.at), true)))
  OPPORTUNITIES.set(sp, made)
  return made
}

/* ------------------------------ the margins ------------------------------ */

/** How much of a character stands outside the margin when margins are set by eye: a point hardly fills a line's end, a T leaves it hollow. */
const HANG_END: Readonly<Record<string, number>> = { '.': 0.7, ',': 0.7, '…': 0.4, ';': 0.5, ':': 0.5, '-': 0.7, '‐': 0.7, '–': 0.4, '—': 0.25, '”': 0.7, '’': 0.7, '"': 0.7, "'": 0.7, '»': 0.5, '›': 0.5, ')': 0.25, '!': 0.2, '?': 0.2, T: 0.07, V: 0.07, W: 0.05, Y: 0.08, r: 0.06, y: 0.05, v: 0.05 }
const HANG_START: Readonly<Record<string, number>> = { '“': 0.7, '‘': 0.7, '„': 0.7, '‚': 0.7, '"': 0.7, "'": 0.7, '’': 0.7, '«': 0.5, '‹': 0.5, '(': 0.25, '–': 0.4, '—': 0.25, '•': 0.4, T: 0.07, V: 0.07, W: 0.05, Y: 0.08, A: 0.06 }

/** How far a line's ends stand out of its margins, in layout units. */
export function hang(sp: ShapedParagraph, from: number, to: number, hyphenWidth: number | null): { start: number; end: number } {
  if (!sp.para.opticalMargins || sp.para.direction === 'rtl') return { start: 0, end: 0 }
  const end = trimmedEnd(sp.text, from, to)
  if (end <= from) return { start: 0, end: 0 }
  return {
    start: (HANG_START[sp.text[from]] ?? 0) * sp.widths[from],
    end: hyphenWidth !== null ? HANG_END['-'] * hyphenWidth : (HANG_END[sp.text[end - 1]] ?? 0) * sp.widths[end - 1],
  }
}

/* ------------------------------ what a line gives ------------------------------ */

/** How far a line may be opened or closed: what its word spaces, its letters and its glyphs each give. */
export interface LineGive {
  word: number
  letter: number
  glyph: number
}

/** `sizes` is the sum of its characters' sizes, less its last: what a letter space is a share of. */
export function lineGive(para: ParagraphAttributes, dir: 'open' | 'close', spaces: number, sizes: number, natural: number): LineGive {
  const i = dir === 'open' ? 2 : 0
  const give = (r: readonly [number, number, number]) => Math.abs(r[i] / Math.max(1e-6, r[1]) - 1)
  return { word: spaces * give(para.wordSpacing), letter: Math.max(0, sizes) * Math.abs(para.letterSpacing[i] - para.letterSpacing[1]), glyph: natural * give(para.glyphScaling) }
}

/* ------------------------------ breaking ------------------------------ */

/** Finds where lines of one paragraph can end: its opportunities and widths, worked out once. */
export interface LineBreaker {
  /** The furthest place a line from `start` can end in `available`; the nearest one when none fits. `hyphens` false: not within a word. */
  next(start: number, available: number, hyphens?: boolean): Break
  width(from: number, to: number, hyphen: boolean): number
  /** How much a line can be opened and closed, all told. */
  give(from: number, to: number, natural: number): { open: number; close: number }
  opportunities: readonly Break[]
}

const total = (g: LineGive) => g.word + g.letter + g.glyph

export function lineBreaker(sp: ShapedParagraph, hyphenWidth: number): LineBreaker {
  const { text, para } = sp
  const widths = new Float64Array(text.length + 1)
  const spaces = new Float64Array(text.length + 1)
  const sizes = new Float64Array(text.length + 1)
  for (let i = 0; i < text.length; i++) {
    const w = text[i] === '\u00ad' ? 0 : sp.widths[i]
    widths[i + 1] = widths[i] + w
    spaces[i + 1] = spaces[i] + (isSpace(text[i]) ? w : 0)
    sizes[i + 1] = sizes[i] + sp.attrs[i].size
  }
  const width = (a: number, b: number, hyphen: boolean) => {
    const w = widths[trimmedEnd(text, a, b)] - widths[a] + (hyphen ? hyphenWidth : 0)
    if (!para.opticalMargins) return w
    const out = hang(sp, a, b, hyphen ? hyphenWidth : null)
    return w - out.start - out.end
  }
  const opps = opportunities(sp)
  const justified = isJustified(para)
  // lines are asked for in order, so the search goes on from where the last one ended
  let cursor = 0
  return {
    opportunities: opps,
    width,
    give(from, to, natural) {
      const e = trimmedEnd(text, from, to)
      const word = spaces[e] - spaces[from]
      // a ragged line is not opened or closed; how short it falls is judged by its spaces
      if (!justified) return { open: word * 0.5, close: 0 }
      const letters = sizes[Math.max(from, e - 1)] - sizes[from]
      return { open: total(lineGive(para, 'open', word, letters, natural)), close: total(lineGive(para, 'close', word, letters, natural)) }
    },
    next(start, available, hyphens = true) {
      if (cursor > 0 && opps[cursor - 1].at > start) cursor = 0
      while (cursor < opps.length && opps[cursor].at <= start) cursor++
      let chosen: Break | null = null
      let whole: Break | null = null
      for (let k = cursor; k < opps.length; k++) {
        const o = opps[k]
        if (o.hyphen && !hyphens) continue
        if (width(start, o.at, o.hyphen) <= available + 1e-9) {
          chosen = o
          if (!o.hyphen) whole = o
          continue
        }
        if (!chosen) chosen = o
        break
      }
      // a ragged line a little short is better than a divided word
      if (chosen?.hyphen && whole && !justified && para.hyphenZone > 0 && available - width(start, whole.at, false) <= para.hyphenZone) return whole
      return chosen ?? { at: text.length, hyphen: false }
    },
  }
}

/** Room for the hyphen a line may end with, before it is known which line will. */
export function hyphenAllowance(sp: ShapedParagraph): number {
  const attrs = sp.attrs[Math.max(0, sp.text.length - 1)]
  return attrs ? attrs.size * 0.33 : 8
}

/** How bad a line is, opened or closed by `ratio` of what it gives: a hundred when it gives all of it, and steeply worse past that. */
export const badness = (ratio: number): number => 100 * Math.abs(ratio) ** 3

interface Node {
  demerits: number
  prev: number
  line: number
  hyphen: boolean
  /** How many lines up to here end in a hyphen, one after the other. */
  run: number
}

/** Break a paragraph from `start` on; `available` is asked for each line by its place among those. */
export function breakLines(sp: ShapedParagraph, available: (line: number) => number, hyphenWidth: number, start = 0): Break[] {
  const { text, para } = sp
  if (start >= text.length) return [{ at: text.length, hyphen: false }]
  if (!Number.isFinite(available(0))) return [{ at: text.length, hyphen: false }]
  const breaker = lineBreaker(sp, hyphenWidth)
  const { width, opportunities: opps } = breaker
  const limit = para.hyphenLimit > 0 ? para.hyphenLimit : Infinity

  if (para.composer === 'paragraph') {
    // Knuth–Plass: the way through the paragraph whose lines are together the least bad
    const best = new Map<number, Node>([[start, { demerits: 0, prev: -1, line: 0, hyphen: false, run: 0 }]])
    let starts = [start]
    for (const o of opps) {
      if (o.at <= start) continue
      let chosen: Node | null = null
      const over = new Set<number>()
      for (const s of starts) {
        const from = best.get(s)!
        if (o.hyphen && from.run >= limit) continue
        const natural = width(s, o.at, o.hyphen)
        const avail = available(from.line)
        const { open, close } = breaker.give(s, o.at, natural)
        const last = o.at === text.length
        let ratio = natural <= avail + 1e-9 ? (last && para.align !== 'justifyAll' ? 0 : open > 0 ? (avail - natural) / open : avail - natural < 1e-6 ? 0 : 10) : close > 0 ? (avail - natural) / close : -10
        if (ratio < -1 - 1e-9) {
          // no line from here reaches any further, whatever comes; an overfull one is allowed only when nothing else is left
          over.add(s)
          if (s !== starts[starts.length - 1]) continue
          ratio = -4
        }
        const penalty = o.hyphen ? 50 : 0
        const demerits = from.demerits + (1 + badness(ratio) + penalty) ** 2 + (o.hyphen && from.hyphen ? 3000 : 0)
        if (!chosen || demerits < chosen.demerits) chosen = { demerits, prev: s, line: from.line + 1, hyphen: o.hyphen, run: o.hyphen ? from.run + 1 : 0 }
      }
      if (over.size) starts = starts.filter((s, i) => !over.has(s) || i === starts.length - 1)
      if (chosen) {
        best.set(o.at, chosen)
        starts.push(o.at)
      }
    }
    const out: Break[] = []
    let at = text.length
    while (at > start) {
      const node = best.get(at)
      if (!node) break
      out.unshift({ at, hyphen: node.hyphen })
      at = node.prev
    }
    if (out.length && at === start) return out
  }

  // one line at a time: the furthest opportunity that fits
  const out: Break[] = []
  let run = 0
  for (let from = start; from < text.length; ) {
    const chosen = breaker.next(from, available(out.length), run < limit)
    out.push(chosen)
    run = chosen.hyphen ? run + 1 : 0
    from = chosen.at
  }
  return out
}

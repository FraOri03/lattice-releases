import type { CreativeColor } from './color'
import { creativeFonts, SHAPING_FALLBACK, BUNDLED_FACES, type FontFaceRecord } from './fonts'
import { canShape, covers, effectiveWeight, faceFeatures, faceMetrics, glyphExtents, shapeRun, shapingEpoch } from './harfbuzz'
import { hyphenationEpoch } from './hyphenation'
import { breakLines, hang, hyphenAllowance, isJustified, isSpace, lineGive, trimmedEnd } from './lineBreaks'
import { richParagraphs, type RichText, type SpanAttributes } from './richText'
import type { FontRef } from './text'
import {
  AUTO_LEADING,
  featureSettings,
  resolveCharacter,
  resolveParagraph,
  styleStamp,
  type CharacterAttributes,
  type ParagraphAttributes,
  type TypeStyles,
} from './typeStyles'

/**
 * Laying out styled text (26.8): the shared engine's layout, grown from 25.5's
 * `layoutText` to what #152 asks of it — runs of different fonts and sizes,
 * paragraphs with indents and spacing, justification, two composers,
 * hyphenation, synthesised small caps and super/subscript where a face lacks
 * them, font fallback, right-to-left paragraphs — and shaped by HarfBuzz.
 *
 * Output is geometry-free: glyph ids placed on baselines, in layout units, and
 * the caret position of every character. An environment draws the glyphs'
 * outlines (`glyphOutline`) where the layout put them; that is all "text
 * renders" and "Create Outlines" both mean, so the two cannot disagree.
 *
 * ## Layout space
 *
 * x right, y down. **Point** text: the first baseline starts at (0, 0) and
 * never wraps. **Area** text: (0, 0) is the frame's top-left, the first
 * baseline sits one ascent down, and what does not fit the frame's height is
 * held back and reported as overflow.
 *
 * ## Honest limits
 *
 * Bidirectional text is by paragraph direction and strong-character runs, not
 * the full UAX #9; words are divided by rule, by a project's own patterns or by
 * guess, as `hyphenation.ts` says for each language; a run is shaped once and cut at line ends, so a contextual form spanning a
 * line break is not re-shaped. Each is in `docs/limitations.md`.
 */

export interface PlacedGlyph {
  face: FontFaceRecord
  weight: number
  glyphId: number
  /** The glyph's origin: pen position plus the shaper's offset, on its baseline. */
  x: number
  y: number
  /** Font units to layout units, horizontally and vertically. */
  sx: number
  sy: number
  advance: number
  cluster: number
  color?: CreativeColor
  /** What it draws, when that is no character of the text: one of those that lead to a tab. */
  drawn?: string
}

export interface LayoutLine {
  paragraph: number
  /** Characters of the line, `[start, end)`, offsets into the whole text. */
  start: number
  end: number
  baseline: number
  ascent: number
  descent: number
  left: number
  width: number
  glyphs: PlacedGlyph[]
  /** Caret x for each offset in `[start, end]`, in order. */
  caretOffsets: number[]
  caretX: number[]
  hyphenated: boolean
  direction: 'ltr' | 'rtl'
  /** What stands in the text on this line: its box's left and foot, the character it is on, and which part of it, when it is divided. */
  objects?: readonly { id: string; x: number; y: number; width: number; height: number; cluster: number; part?: object }[]
}

export interface RichLayout {
  lines: LayoutLine[]
  /** The ink-free box of the lines: left, top, right, bottom. */
  box: { x: number; y: number; width: number; height: number }
  /** Area text that does not fit: the offset where hidden text begins, else -1. */
  overflowAt: number
  /** Fonts asked for and not available, laid out in the fallback and reported. */
  missing: FontRef[]
  /** Characters no face of their run had, set in a fallback face. */
  fallbackCharacters: number
  /** HarfBuzz or a face's bytes are still loading: the geometry is provisional. */
  pending: boolean
}

export interface RichLayoutRequest {
  content: RichText
  styles: TypeStyles
  mode: 'point' | 'area' | 'path'
  width: number
  height: number
}

/* ------------------------------------------------------------------ */
/* Characters                                                          */
/* ------------------------------------------------------------------ */

const RTL = /[֐-ࣿיִ-﷿ﹰ-﻿]/
const STRONG_LTR = /[\p{L}]/u
const DIGIT = /\p{Nd}/u
const LETTER = /\p{L}/u

function strongDirection(ch: string): 'ltr' | 'rtl' | null {
  if (RTL.test(ch)) return 'rtl'
  if (STRONG_LTR.test(ch) || DIGIT.test(ch)) return 'ltr'
  return null
}

/** Each character's direction: strong ones their own, neutrals their neighbours' when those agree. */
function directions(text: string, base: 'ltr' | 'rtl'): ('ltr' | 'rtl')[] {
  const strong = [...Array(text.length)].map((_, i) => strongDirection(text[i]))
  const out: ('ltr' | 'rtl')[] = new Array(text.length)
  for (let i = 0; i < text.length; i++) {
    if (strong[i]) {
      out[i] = strong[i]!
      continue
    }
    let before: 'ltr' | 'rtl' | null = null
    for (let j = i - 1; j >= 0 && !before; j--) before = strong[j]
    let after: 'ltr' | 'rtl' | null = null
    for (let j = i + 1; j < text.length && !after; j++) after = strong[j]
    out[i] = before && before === after ? before : base
  }
  return out
}

function transformCase(ch: string, mode: CharacterAttributes['case'], wordStart: boolean, language: string): string {
  let t = ch
  if (mode === 'upper' || mode === 'allSmallCaps') t = ch.toLocaleUpperCase(language)
  else if (mode === 'lower') t = ch.toLocaleLowerCase(language)
  else if (mode === 'title' && wordStart) t = ch.toLocaleUpperCase(language)
  // a change of length (ß → SS) would move every caret after it: keep the character
  return t.length === ch.length ? t : ch
}

/* ------------------------------------------------------------------ */
/* Shaping a paragraph                                                 */
/* ------------------------------------------------------------------ */

export { hyphenationPoints } from './hyphenation'

export interface Item {
  start: number
  end: number
  attrs: CharacterAttributes
  face: FontFaceRecord
  weight: number
  direction: 'ltr' | 'rtl'
  /** Synthesised small caps or super/subscript: size and shift factors. */
  synthScale: number
  synthShift: number
  glyphs: { glyphId: number; cluster: number; advance: number; offsetX: number; offsetY: number }[]
  upem: number
}

export interface ShapedParagraph {
  /** As it is written: a tab is a space in `text`. */
  source: string
  text: string
  items: Item[]
  /** Width of each character, in layout units (a ligature's width on its first character). */
  widths: Float64Array
  /** The character attributes at each offset. */
  attrs: CharacterAttributes[]
  para: ParagraphAttributes
  direction: ('ltr' | 'rtl')[]
  /** Words divided the document's own way, by language. */
  divided?: TypeStyles['hyphenation']
}

function fallbackFaces(): FontFaceRecord[] {
  const available = creativeFonts.available()
  return BUNDLED_FACES.map((b) => available.find((f) => f.family === b.family) ?? b)
}

/** The faces a layout asked for, and what it found missing on the way. */
export class Resolver {
  readonly missing = new Map<string, FontRef>()
  fallbackCharacters = 0
  pending = false
  private readonly cache = new Map<string, FontFaceRecord>()

  face(attrs: CharacterAttributes): FontFaceRecord {
    const key = `${attrs.family}|${attrs.weight}|${attrs.italic}`
    const have = this.cache.get(key)
    if (have) return have
    const resolution = creativeFonts.resolve({ family: attrs.family, weight: attrs.weight, italic: attrs.italic })
    let face = resolution.resolved
    const usable = resolution.resolved.source !== 'system' || canShape(resolution.resolved)
    if (!usable || resolution.resolved.family !== attrs.family) {
      if (resolution.resolved.family !== attrs.family) this.missing.set(key, { family: attrs.family, weight: attrs.weight, italic: attrs.italic })
      face = fallbackFaces().find((f) => f.family === SHAPING_FALLBACK) ?? BUNDLED_FACES[0]
    }
    this.cache.set(key, face)
    return face
  }
}

/** What a justified line's letters and glyphs are wanted at is how they are set, before the line gives or takes. */
function wanted(a: CharacterAttributes, para: ParagraphAttributes): CharacterAttributes {
  const letter = para.letterSpacing[1]
  const glyph = para.glyphScaling[1]
  if (!isJustified(para) || (letter === 0 && glyph === 1)) return a
  return { ...a, tracking: a.tracking + letter * 1000, scaleX: a.scaleX * glyph }
}

function shapeParagraph(text: string, runs: { start: number; end: number; attributes: SpanAttributes | undefined }[], paraStart: number, styles: TypeStyles, ps: string | undefined, para: ParagraphAttributes, terminator: SpanAttributes | undefined, resolver: Resolver): ShapedParagraph {
  const attrs: CharacterAttributes[] = new Array(Math.max(1, text.length))
  const local = (a: SpanAttributes | undefined) => {
    if (!a) return {}
    const { cs: _cs, p: _p, ps: _ps, ...rest } = a
    return rest
  }
  for (const run of runs) {
    const resolved = wanted(resolveCharacter(styles, ps, run.attributes?.cs, local(run.attributes)), para)
    for (let i = run.start - paraStart; i < run.end - paraStart; i++) attrs[i] = resolved
  }
  if (!text.length) attrs[0] = resolveCharacter(styles, ps, terminator?.cs, local(terminator))
  const dirs = directions(text, para.direction)

  // case, and the synthesised forms, per character
  let shapedText = ''
  const synth: { scale: number; shift: number }[] = []
  const featureSets = new Map<FontFaceRecord, Set<string>>()
  const featuresOf = (face: FontFaceRecord) => {
    let set = featureSets.get(face)
    if (!set) featureSets.set(face, (set = new Set(faceFeatures(face))))
    return set
  }
  for (let i = 0; i < text.length; i++) {
    const a = attrs[i]
    const wordStart = i === 0 || !LETTER.test(text[i - 1])
    const face = resolver.face(a)
    const feats = featuresOf(face)
    let ch = transformCase(text[i], a.case, wordStart, a.language)
    let scale = 1
    let shift = 0
    if ((a.case === 'smallCaps' || a.case === 'allSmallCaps') && !feats.has('smcp')) {
      const upper = text[i].toLocaleUpperCase(a.language)
      if (upper !== text[i] && upper.length === text[i].length) {
        ch = upper
        scale = 0.72
      }
    }
    if (a.position === 'superscript' && !feats.has('sups')) {
      scale *= 0.583
      shift = 0.33
    } else if (a.position === 'subscript' && !feats.has('subs')) {
      scale *= 0.583
      shift = -0.14
    }
    // a tab has no drawing of its own: where one goes to is the line's to say
    shapedText += ch === '\t' ? ' ' : ch
    synth.push({ scale, shift })
  }

  // items: a new one wherever the attributes, the face, the direction or the synthesis change
  const items: Item[] = []
  let i = 0
  while (i < text.length) {
    const a = attrs[i]
    const primary = resolver.face(a)
    const faceFor = (k: number) => {
      const cp = shapedText.codePointAt(k) ?? 32
      if (attrs[k].object) return primary
      if (!canShape(primary)) {
        resolver.pending = true
        return primary
      }
      if (covers(primary, cp) || cp < 32 || /\s/.test(shapedText[k])) return primary
      const alt = fallbackFaces().find((f) => canShape(f) && covers(f, cp))
      if (alt) {
        resolver.fallbackCharacters++
        return alt
      }
      return primary
    }
    const face = faceFor(i)
    let j = i + 1
    while (
      j < text.length &&
      attrs[j] === a &&
      dirs[j] === dirs[i] &&
      synth[j].scale === synth[i].scale &&
      synth[j].shift === synth[i].shift &&
      faceFor(j) === face
    ) {
      j++
    }
    // never split a surrogate pair
    if (j < text.length && shapedText.charCodeAt(j) >= 0xdc00 && shapedText.charCodeAt(j) <= 0xdfff) j++
    items.push({
      start: i,
      end: j,
      attrs: a,
      face,
      weight: effectiveWeight(face, a.weight),
      direction: dirs[i],
      synthScale: synth[i].scale,
      synthShift: synth[i].shift,
      glyphs: [],
      upem: 1000,
    })
    i = j
  }

  const widths = new Float64Array(text.length + 1)
  const word = isJustified(para) ? para.wordSpacing[1] : 1
  for (const item of items) {
    const a = item.attrs
    if (a.object) {
      // as wide as the object is, whatever the size and scale of the text it stands in
      item.glyphs = [{ glyphId: 0, cluster: item.start, advance: (a.object.width * item.upem) / (a.size * item.synthScale * a.scaleX), offsetX: 0, offsetY: 0 }]
      widths[item.start] = a.object.width
      continue
    }
    const shaped = shapeRun({
      text: shapedText,
      start: item.start,
      end: item.end,
      face: item.face,
      weight: item.weight,
      features: featureSettings(a, featuresOf(item.face)),
      direction: item.direction,
      language: a.language,
    })
    if (shaped) {
      item.glyphs = shaped.glyphs
      item.upem = shaped.upem
    } else {
      // not loaded yet: advances from a plain estimate, so a caret has somewhere to be
      resolver.pending = true
      item.upem = 1000
      item.glyphs = []
      for (let k = item.start; k < item.end; k++) item.glyphs.push({ glyphId: 0, cluster: k, advance: shapedText[k] === ' ' ? 280 : 550, offsetX: 0, offsetY: 0 })
    }
    const s = (a.size / item.upem) * item.synthScale
    const tracking = (a.tracking / 1000) * a.size
    // optical kerning: even out the side bearings of neighbouring glyphs
    if (a.kerning === 'optical' && shaped) {
      const target = 0.06 * item.upem
      const order = item.direction === 'rtl' ? [...item.glyphs].reverse() : item.glyphs
      for (let k = 0; k + 1 < order.length; k++) {
        const e0 = glyphExtents(item.face, item.weight, order[k].glyphId)
        const e1 = glyphExtents(item.face, item.weight, order[k + 1].glyphId)
        if (!e0 || !e1) continue
        const gap = order[k].advance - (e0.xBearing + e0.width) + e1.xBearing
        order[k].advance += Math.max(-0.1 * item.upem, Math.min(0.1 * item.upem, target - gap))
      }
    }
    if (word !== 1) for (const g of item.glyphs) if (isSpace(shapedText[g.cluster])) g.advance *= word
    for (const g of item.glyphs) widths[g.cluster] += g.advance * s * a.scaleX
    for (let k = item.start; k < item.end; k++) if (shapedText[k] !== '\n') widths[k] += tracking
  }
  return { text: shapedText, source: text, items, widths, attrs, para, direction: dirs, divided: styles.hyphenation }
}

/**
 * Shaped paragraphs, remembered (26.8): a keystroke reshapes the paragraph it
 * is in and no other. Keyed by everything shaping reads — the text, its runs'
 * attributes relative to the paragraph, the styles it uses, the paragraph's
 * attributes — and forgotten when a font arrives (the epoch).
 */
const SHAPED = new Map<string, { sp: ShapedParagraph; missing: FontRef[]; fallback: number; pending: boolean }>()
const SHAPED_MAX = 512
let shapedEpoch = -1

/** Forget shaped paragraphs: a face's bytes or HarfBuzz arrived. */
export function forgetShapedParagraphs(): void {
  SHAPED.clear()
}

/** Moves whenever a text already set could be set differently: a face arrived, or a language's words divide otherwise. */
export const compositionEpoch = (): number => shapingEpoch() + hyphenationEpoch()

export function shapedParagraph(P: ReturnType<typeof richParagraphs>[number], styles: TypeStyles, para: ParagraphAttributes, resolver: Resolver): ShapedParagraph {
  const epoch = compositionEpoch()
  if (epoch !== shapedEpoch) {
    SHAPED.clear()
    shapedEpoch = epoch
  }
  const key = JSON.stringify([P.text, P.runs.map((r) => [r.end - r.start, r.attributes ?? null]), P.ps ?? null, para, P.terminator ?? null, styleStamp(styles, 'paragraph', P.ps), [...new Set([...P.runs, { attributes: P.terminator }].map((r) => r.attributes?.cs))].map((cs) => styleStamp(styles, 'character', cs)), para.hyphenate ? dividedKey(styles) : 0])
  const have = SHAPED.get(key)
  if (have) {
    // what the cached shaping found missing is still missing: report it again
    for (const m of have.missing) resolver.missing.set(`${m.family}|${m.weight}|${m.italic}`, m)
    resolver.fallbackCharacters += have.fallback
    return have.sp
  }
  const local = new Resolver()
  const sp = shapeParagraph(P.text, P.runs, P.start, styles, P.ps, para, P.terminator, local)
  // offsets in a shaped paragraph are the paragraph's own, so it can be reused wherever it moves
  for (const m of local.missing.values()) resolver.missing.set(`${m.family}|${m.weight}|${m.italic}`, m)
  resolver.fallbackCharacters += local.fallbackCharacters
  if (local.pending) resolver.pending = true
  else {
    if (SHAPED.size >= SHAPED_MAX) SHAPED.delete(SHAPED.keys().next().value!)
    SHAPED.set(key, { sp, missing: [...local.missing.values()], fallback: local.fallbackCharacters, pending: false })
  }
  return sp
}

/** A number for a document's own divisions: the same list, the same number. */
const DIVIDED = new WeakMap<object, number>()
let lists = 0
function dividedKey(styles: TypeStyles): number {
  if (!styles.hyphenation) return 0
  if (!DIVIDED.has(styles.hyphenation)) DIVIDED.set(styles.hyphenation, ++lists)
  return DIVIDED.get(styles.hyphenation)!
}

/* ------------------------------------------------------------------ */
/* The layout                                                          */
/* ------------------------------------------------------------------ */

export function lineMetrics(sp: ShapedParagraph, from: number, to: number): { ascent: number; descent: number; leading: number } {
  let ascent = 0
  let descent = 0
  let leading = 0
  const consider = (a: CharacterAttributes, face: FontFaceRecord, weight: number, scale: number) => {
    const m = faceMetrics(face, weight)
    const size = a.size * scale * a.scaleY
    const asc = m ? (m.ascender / m.unitsPerEm) * size : size * 0.8
    const desc = m ? (-m.descender / m.unitsPerEm) * size : size * 0.2
    ascent = Math.max(ascent, asc)
    descent = Math.max(descent, desc)
    leading = Math.max(leading, a.leading === 'auto' ? a.size * AUTO_LEADING : a.leading)
  }
  let any = false
  for (const item of sp.items) {
    if (item.end <= from || item.start >= to) continue
    const o = item.attrs.object
    if (o) {
      // a line is as high as what stands in it
      ascent = Math.max(ascent, o.height + o.shift)
      descent = Math.max(descent, -o.shift)
      if (o.height > 0) leading = Math.max(leading, o.height + o.shift + item.attrs.size * (AUTO_LEADING - 1))
      any = true
      continue
    }
    consider(item.attrs, item.face, item.weight, item.synthScale)
    any = true
  }
  if (!any || ascent + descent === 0) {
    const a = sp.attrs[Math.min(from, sp.attrs.length - 1)] ?? sp.attrs[0]
    const face = creativeFonts.resolve({ family: a.family, weight: a.weight, italic: a.italic }).resolved
    consider(a, face, a.weight, 1)
  }
  return { ascent, descent, leading }
}

export function layoutRich(request: RichLayoutRequest): RichLayout {
  const { content, styles, mode } = request
  const resolver = new Resolver()
  const paragraphs = richParagraphs(content)
  const lines: LayoutLine[] = []
  const frameWidth = mode === 'area' ? request.width : Infinity
  let y = 0
  let overflowAt = -1
  let first = true

  outer: for (let pi = 0; pi < paragraphs.length; pi++) {
    const P = paragraphs[pi]
    const para = resolveParagraph(styles, P.ps, P.p ?? {})
    const sp = shapedParagraph(P, styles, para, resolver)
    if (!first) y += para.spaceBefore
    const available = (line: number) =>
      mode === 'area' ? Math.max(1, frameWidth - para.startIndent - para.endIndent - (line === 0 ? para.firstIndent : 0)) : Infinity
    const breaks = breakLines(sp, available, hyphenAllowance(sp))
    let from = 0
    for (let li = 0; li < breaks.length; li++) {
      const br = breaks[li]
      const to = br.at
      const m = lineMetrics(sp, from, to)
      // the first baseline of a frame sits one ascent down; after that, leading apart
      const baseline = first ? (mode === 'area' ? m.ascent : 0) : y + m.leading
      if (mode === 'area' && baseline + m.descent > request.height + 1e-6 && !first) {
        overflowAt = P.start + from
        break outer
      }
      const line = placeLine(sp, P.start, from, to, br.hyphen, baseline, m, available(li), para, li === 0, li === breaks.length - 1, pi)
      lines.push(line)
      y = baseline
      first = false
      from = to
      if (mode === 'area' && baseline + m.descent > request.height + 1e-6) {
        overflowAt = li + 1 < breaks.length ? P.start + to : pi + 1 < paragraphs.length ? paragraphs[pi + 1].start : -1
        if (overflowAt >= 0) break outer
      }
    }
    y += para.spaceAfter
  }

  let minX = Infinity
  let maxX = -Infinity
  for (const l of lines) {
    minX = Math.min(minX, l.left)
    maxX = Math.max(maxX, l.left + l.width)
  }
  const top = lines.length ? lines[0].baseline - lines[0].ascent : 0
  const bottom = lines.length ? lines[lines.length - 1].baseline + lines[lines.length - 1].descent : 0
  const box =
    mode === 'area'
      ? { x: 0, y: 0, width: request.width, height: request.height }
      : { x: Number.isFinite(minX) ? minX : 0, y: top, width: Number.isFinite(maxX) ? maxX - minX : 0, height: bottom - top }
  return {
    lines,
    box,
    overflowAt,
    missing: [...resolver.missing.values()],
    fallbackCharacters: resolver.fallbackCharacters,
    pending: resolver.pending,
  }
}

/** The characters repeated in the room of a tab: on a grid from its end, so they stand under each other from line to line. */
function leader(item: Item, text: string, from: number, to: number, baseline: number, cluster: number): PlacedGlyph[] {
  if (!text.trim()) return []
  const shaped = shapeRun({ text, start: 0, end: text.length, face: item.face, weight: item.weight, features: [], direction: 'ltr', language: item.attrs.language })
  const s = (item.attrs.size / item.upem) * item.synthScale
  const step = (shaped?.glyphs ?? []).reduce((n, g) => n + g.advance, 0) * s * item.attrs.scaleX * 1.6
  if (!shaped || step < 0.5) return []
  const out: PlacedGlyph[] = []
  for (let x = to - step; x >= from + step * 0.4 && out.length < 2000; x -= step) {
    let pen = x
    for (const g of shaped.glyphs) {
      out.push({ face: item.face, weight: item.weight, glyphId: g.glyphId, x: pen, y: baseline, sx: s * item.attrs.scaleX, sy: s * item.attrs.scaleY, advance: g.advance * s * item.attrs.scaleX, cluster, drawn: text.slice(g.cluster, g.cluster + 1), ...(item.attrs.color ? { color: item.attrs.color } : {}) })
      pen += g.advance * s * item.attrs.scaleX
    }
  }
  return out
}

export function placeLine(
  sp: ShapedParagraph,
  paraStart: number,
  from: number,
  to: number,
  hyphen: boolean,
  baseline: number,
  m: { ascent: number; descent: number },
  available: number,
  para: ParagraphAttributes,
  firstLine: boolean,
  lastLine: boolean,
  paragraph: number,
): LayoutLine {
  const text = sp.text
  const visibleEnd = trimmedEnd(text, from, to)
  // items on this line, in logical order, cut to the line
  const pieces = sp.items
    .filter((it) => it.end > from && it.start < to)
    .map((it) => ({ item: it, glyphs: it.glyphs.filter((g) => g.cluster >= from && g.cluster < to && text[g.cluster] !== '\n') }))
  // visual order: reverse the right-to-left runs (and, in a right-to-left
  // paragraph, the whole line, then the left-to-right runs back)
  let order = pieces
  const reverseGroups = (list: typeof pieces, dir: 'ltr' | 'rtl') => {
    const out: typeof pieces = []
    let k = 0
    while (k < list.length) {
      if (list[k].item.direction !== dir) {
        out.push(list[k++])
        continue
      }
      const group: typeof pieces = []
      while (k < list.length && list[k].item.direction === dir) group.push(list[k++])
      out.push(...group.reverse())
    }
    return out
  }
  if (para.direction === 'rtl') order = reverseGroups([...pieces].reverse(), 'ltr')
  else order = reverseGroups(pieces, 'rtl')

  // natural width, and the spaces justification can widen
  const advanceOf = (item: Item, g: { advance: number; cluster: number }) => {
    const s = (item.attrs.size / item.upem) * item.synthScale * item.attrs.scaleX
    return g.advance * s
  }
  const trackingAt = (item: Item, cluster: number, isLast: boolean) =>
    isLast && text[cluster] !== '\n' && text[cluster] !== '­' ? (item.attrs.tracking / 1000) * item.attrs.size : 0
  const glyphsOf = (piece: (typeof pieces)[number]) => {
    const list = piece.glyphs
    return list.map((g, k) => {
      const next = list[k + 1]
      const lastOfCluster = !next || next.cluster !== g.cluster
      const hidden = g.cluster >= visibleEnd || text[g.cluster] === '­'
      return { g, width: hidden ? 0 : advanceOf(piece.item, g) + trackingAt(piece.item, g.cluster, lastOfCluster), hidden }
    })
  }
  let natural = 0
  let spaces = 0
  let spaceWidth = 0
  let gaps = 0
  for (const piece of order) {
    for (const { g, width, hidden } of glyphsOf(piece)) {
      if (hidden) continue
      natural += width
      gaps++
      if (isSpace(text[g.cluster])) (spaces++, (spaceWidth += width))
    }
  }
  const hyphenItem = pieces.length ? pieces[pieces.length - 1].item : null
  let hyphenGlyph: { glyphId: number; advance: number; offsetX: number; offsetY: number; cluster: number } | null = null
  if (hyphen && hyphenItem) {
    const shaped = shapeRun({
      text: '-',
      start: 0,
      end: 1,
      face: hyphenItem.face,
      weight: hyphenItem.weight,
      features: [],
      direction: 'ltr',
      language: hyphenItem.attrs.language,
    })
    const g = shaped?.glyphs[0]
    hyphenGlyph = { glyphId: g?.glyphId ?? 0, advance: g?.advance ?? hyphenItem.upem * 0.33, offsetX: 0, offsetY: 0, cluster: to - 1 }
    natural += advanceOf(hyphenItem, hyphenGlyph)
  }

  const indent = para.startIndent + (firstLine ? para.firstIndent : 0)
  const finite = Number.isFinite(available)
  const out = finite ? hang(sp, from, to, hyphenGlyph && hyphenItem ? advanceOf(hyphenItem, hyphenGlyph) : null) : { start: 0, end: 0 }
  natural -= out.start + out.end
  const slack = finite ? available - natural : 0
  // a line a little too long is closed up, its paragraph's last one too; only a full one is opened
  // the room a line has left, given to its last tab
  const tab = para.endTab !== undefined && finite && para.direction === 'ltr' ? sp.source.lastIndexOf('\t', visibleEnd - 1) : -1
  const tabbed = tab >= from
  const justify = !tabbed && finite && Math.abs(slack) > 1e-9 && isJustified(para) && (slack < 0 || para.align === 'justifyAll' || !lastLine)
  let perSpace = 0
  let perLetter = 0
  let perGap = 0
  let glyphScale = 1
  if (justify) {
    let sizes = 0
    for (let k = from; k < visibleEnd - 1; k++) sizes += sp.attrs[k].size
    const give = lineGive(para, slack > 0 ? 'open' : 'close', spaceWidth, sizes, natural)
    const all = give.word + give.letter + give.glyph
    const share = all > 0 ? Math.min(1, Math.abs(slack) / all) * Math.sign(slack) : 0
    // what the limits do not cover goes to the word spaces: a line is loose before its letters are
    const rest = slack > 0 ? slack - share * all : 0
    if (spaces > 0) perSpace = (share * give.word + rest) / spaces
    else if (gaps > 1) perGap = rest / (gaps - 1)
    if (sizes > 0) perLetter = (share * give.letter) / sizes
    if (natural > 0) glyphScale = 1 + (share * give.glyph) / natural
  }
  const lineWidth = justify && slack > 0 ? available : natural
  // start and end follow the paragraph's direction; indents are at its start
  const rtl = para.direction === 'rtl'
  const align = para.align === 'justify' || para.align === 'justifyAll' ? 'start' : para.align
  const side = align === 'center' ? 'center' : (align === 'start') !== rtl ? 'left' : 'right'
  let left: number
  if (!finite) left = side === 'left' ? 0 : side === 'right' ? -natural : -natural / 2
  else {
    const regionLeft = rtl ? para.endIndent : indent
    left = side === 'left' ? regionLeft : side === 'right' ? regionLeft + available - lineWidth : regionLeft + (available - lineWidth) / 2
    left -= out.start
  }

  const glyphs: PlacedGlyph[] = []
  const objects: { id: string; x: number; y: number; width: number; height: number; cluster: number }[] = []
  const carets = new Map<number, number>()
  let pen = left
  let gapIndex = 0
  for (const piece of order) {
    const item = piece.item
    const a = item.attrs
    const s = (a.size / item.upem) * item.synthScale
    const shift = a.baselineShift + item.synthShift * a.size
    for (const { g, width: w, hidden } of glyphsOf(piece)) {
      const x0 = pen
      if (!hidden && a.object) {
        objects.push({ id: a.object.id, x: pen, y: baseline - a.object.shift, width: a.object.width, height: a.object.height, cluster: paraStart + g.cluster })
        pen += w + (g.cluster < visibleEnd - 1 ? perLetter * a.size : 0)
        gapIndex++
      } else if (!hidden) {
        const width = w * glyphScale
        glyphs.push({
          face: item.face,
          weight: item.weight,
          glyphId: g.glyphId,
          x: pen + g.offsetX * s * a.scaleX * glyphScale,
          y: baseline - g.offsetY * s * a.scaleY - shift,
          sx: s * a.scaleX * glyphScale,
          sy: s * a.scaleY,
          advance: width,
          cluster: paraStart + g.cluster,
          ...(a.color ? { color: a.color } : {}),
        })
        pen += width
        if (isSpace(text[g.cluster])) pen += perSpace
        if (tabbed && g.cluster === tab && slack > 0) {
          glyphs.push(...leader(item, para.endTab!, pen, pen + slack, baseline, paraStart + tab))
          pen += slack
        }
        if (perLetter && g.cluster < visibleEnd - 1) pen += perLetter * a.size
        if (perGap && gapIndex < gaps - 1) pen += perGap
        gapIndex++
      }
      // the caret before a character: its glyph's leading edge, by direction
      const at = paraStart + g.cluster
      if (!carets.has(at)) carets.set(at, item.direction === 'rtl' ? pen : x0)
    }
  }
  if (hyphenGlyph && hyphenItem) {
    const s = (hyphenItem.attrs.size / hyphenItem.upem) * hyphenItem.synthScale
    glyphs.push({
      face: hyphenItem.face,
      weight: hyphenItem.weight,
      glyphId: hyphenGlyph.glyphId,
      x: pen,
      y: baseline - hyphenItem.attrs.baselineShift,
      sx: s * hyphenItem.attrs.scaleX,
      sy: s * hyphenItem.attrs.scaleY,
      advance: advanceOf(hyphenItem, hyphenGlyph),
      cluster: paraStart + hyphenGlyph.cluster,
    })
    pen += advanceOf(hyphenItem, hyphenGlyph)
  }
  // every offset of the line has a caret: characters inside a ligature share
  // its width, and the line's end is after its last glyph
  const offsets: number[] = []
  const xs: number[] = []
  const endX = para.direction === 'rtl' ? left : pen
  for (let k = paraStart + from; k <= paraStart + to; k++) {
    offsets.push(k)
    let x = carets.get(k)
    if (x === undefined) {
      // inside a cluster, or trailing: interpolate towards the next known caret
      let prevK = k - 1
      while (prevK >= paraStart + from && !carets.has(prevK)) prevK--
      let nextK = k + 1
      while (nextK <= paraStart + to && !carets.has(nextK)) nextK++
      const x0 = prevK >= paraStart + from ? carets.get(prevK)! : left
      const x1 = nextK <= paraStart + to && carets.has(nextK) ? carets.get(nextK)! : endX
      x = k === paraStart + to && !carets.has(nextK) ? endX : x0 + ((x1 - x0) * (k - prevK)) / Math.max(1, nextK - prevK)
    }
    xs.push(x)
  }
  return {
    paragraph,
    start: paraStart + from,
    end: paraStart + to,
    baseline,
    ascent: m.ascent,
    descent: m.descent,
    left,
    width: pen - left,
    glyphs,
    caretOffsets: offsets,
    caretX: xs,
    hyphenated: hyphen,
    direction: para.direction,
    ...(objects.length ? { objects } : {}),
  }
}

/* ------------------------------------------------------------------ */
/* Carets                                                              */
/* ------------------------------------------------------------------ */

/** Where the caret for an offset is: its line and x. */
export function caretAt(layout: RichLayout, offset: number): { line: number; x: number } {
  const lines = layout.lines
  if (!lines.length) return { line: -1, x: 0 }
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    // an offset at a line's end belongs to the next line when that line starts there
    if (offset >= l.start && (offset < l.end || (offset === l.end && (i === lines.length - 1 || lines[i + 1].start !== offset)))) {
      const k = l.caretOffsets.indexOf(offset)
      return { line: i, x: k >= 0 ? l.caretX[k] : l.left }
    }
  }
  const last = lines[lines.length - 1]
  return { line: lines.length - 1, x: last.caretX[last.caretX.length - 1] ?? last.left }
}

/** The offset nearest a point in layout space — clicking in text. */
export function offsetAt(layout: RichLayout, x: number, y: number): number {
  const lines = layout.lines
  if (!lines.length) return 0
  let best = 0
  let bestDist = Infinity
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    const d = y < l.baseline - l.ascent ? l.baseline - l.ascent - y : y > l.baseline + l.descent ? y - l.baseline - l.descent : 0
    if (d < bestDist) {
      bestDist = d
      best = i
    }
  }
  const l = lines[best]
  let offset = l.caretOffsets[0]
  let dx = Infinity
  for (let k = 0; k < l.caretOffsets.length; k++) {
    // a line's last offset is a caret position only when it ends the text or a paragraph
    const d = Math.abs(l.caretX[k] - x)
    if (d < dx) {
      dx = d
      offset = l.caretOffsets[k]
    }
  }
  return offset
}

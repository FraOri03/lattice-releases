import { applyToPoint, compose, type Matrix } from '../../../object/transform'
import { transformRect, type Rect } from '../../../object/bounds'
import { fontBytes, faceKey, type FontFaceRecord } from '../../../services/fonts'
import { readFontTables } from '../../../services/pdf/pdfFonts'
import type { RichParagraph } from '../../../services/richText'
import type { PdfGlyph } from '../../trace/io/pdfPainter'
import type { TextRun } from '../layout/layout'
import type { GlyphRun } from '../render/printList'

/** The text of a page as a PDF sets it (29.13): its glyphs, the characters they stand for, and where its links are. */

const ALLOWED = new Map<string, { bytes: ArrayBuffer; may: boolean }>()
/** Whether a face may be put in a file: its own licence bits say. */
export function mayEmbed(face: FontFaceRecord): boolean {
  const bytes = fontBytes.get(face)
  if (!bytes) return false
  const have = ALLOWED.get(faceKey(face))
  if (have?.bytes === bytes) return have.may
  let may = false
  try {
    may = readFontTables(new Uint8Array(bytes)).embedding.embeddable
  } catch {
    may = false
  }
  ALLOWED.set(faceKey(face), { bytes, may })
  return may
}

const STARTS = new WeakMap<readonly RichParagraph[], readonly number[]>()
/** Where each paragraph begins in its text. A flow keeps each by itself, counted from nought. */
export function paragraphStarts(paragraphs: readonly RichParagraph[]): readonly number[] {
  let out = STARTS.get(paragraphs)
  if (!out) {
    let n = 0
    STARTS.set(paragraphs, (out = paragraphs.map((p) => (n += p.text.length + 1) - p.text.length - 1)))
  }
  return out
}

const HIDDEN = /[\p{Co}\uFFFC\u00AD\n]/gu

/** A run's glyphs, in the place `world` gives the frame. Null when a face of it may not be embedded. */
export function pdfGlyphs(run: GlyphRun, world: Matrix): PdfGlyph[] | null {
  const { line, of } = run
  if (!run.glyphs.every((g) => mayEmbed(g.face))) return null
  const p = of.paragraphs[of.first + line.paragraph]
  /** From an offset of the line to one in its paragraph. */
  const inside = of.base - paragraphStarts(of.paragraphs)[of.first + line.paragraph]
  const firsts = new Map<number, unknown>()
  for (const g of line.glyphs) if (!firsts.has(g.cluster)) firsts.set(g.cluster, g)
  const starts = [...firsts.keys()].sort((a, b) => a - b)
  const last = line.glyphs[line.glyphs.length - 1]
  return run.glyphs.map((g) => {
    const first = firsts.get(g.cluster) === g
    let text = ''
    // what is read there, when it is not what the glyph stands for everywhere
    let actual: string | undefined
    if (p) {
      const next = starts[starts.indexOf(g.cluster) + 1] ?? line.end
      const said = p.text.slice(inside + g.cluster, inside + next).replace(HIDDEN, '')
      // the dots that lead to a tab are the gap it makes
      if (said.includes('\t')) [text, actual] = [g.drawn ?? ' ', first ? ' ' : '']
      else if (first) {
        // the space a line ends with is not set, and is still between two words
        text = next === line.end && said.length > 1 ? said.trimEnd() || said : said
        if (text !== said) actual = `${text} `
      }
    }
    if (line.hyphenated && line.direction === 'ltr' && g === last) [text, actual] = ['-', '\u00ad']
    const [a, b, c, d, e, f] = [g.sx, 0, 0, -g.sy, run.x + g.x, run.y + g.y]
    return { face: g.face, weight: g.weight, glyphId: g.glyphId, matrix: compose(world, [a, b, c, d, e, f]), text, ...(actual !== undefined ? { actual } : {}) }
  })
}

export interface PageLink {
  target: string
  text: string
  /** Which paragraph of its text it is in. */
  paragraph: number
  /** On the page, from its top left. */
  rect: Rect
}

/** The links in lines of text: one for each stretch of a line that leads somewhere. */
export function linksOf(run: TextRun, world: Matrix): PageLink[] {
  const out: PageLink[] = []
  for (const line of run.lines) {
    const i = run.of.first + line.paragraph
    const p = run.of.paragraphs[i]
    const inside = run.of.base - paragraphStarts(run.of.paragraphs)[i]
    for (const r of p?.runs ?? []) {
      const target = r.attributes?.link
      if (!target) continue
      const from = Math.max(line.start, r.start - p.start - inside)
      const to = Math.min(line.end, r.end - p.start - inside)
      if (to <= from) continue
      const at = (offset: number) => line.caretX[line.caretOffsets.indexOf(offset)]
      const [a, b] = [at(from) ?? line.left, at(to) ?? line.left + line.width]
      if (Math.abs(b - a) < 0.01) continue
      out.push({ target, paragraph: i, text: p.text.slice(from + inside, to + inside).replace(HIDDEN, ''), rect: transformRect(world, { x: run.x + Math.min(a, b), y: run.y + line.baseline - line.ascent, width: Math.abs(b - a), height: line.ascent + line.descent }) })
    }
  }
  return out
}

/** Where a heading is on its page: what a bookmark scrolls to. */
export function lineTop(runs: readonly TextRun[], world: Matrix, storyId: string, offset: number): number | null {
  for (const run of runs) {
    if (run.of.id !== storyId) continue
    for (const l of run.lines) if (offset >= run.of.base + l.start && offset <= run.of.base + l.end) return applyToPoint(world, { x: run.x, y: run.y + l.baseline - l.ascent }).y
  }
  return null
}

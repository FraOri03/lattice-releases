import { faceMetrics } from './harfbuzz'
import { clearOf, freeStretches, POLYGON_STEP, type Around, type FlowExclusion } from './flowShapes'
import { breakLines, hyphenAllowance, lineBreaker, type Break } from './lineBreaks'
import {
  compositionEpoch,
  lineMetrics,
  placeLine,
  Resolver,
  shapedParagraph,
  type LayoutLine,
  type ShapedParagraph,
} from './richLayout'
import type { RichParagraph, RichText, TextSpan } from './richText'
import type { FontRef } from './text'
import { resolveParagraph, styleStamp, type ParagraphAttributes, type TypeStyles } from './typeStyles'

export { freeStretches, type FlowExclusion } from './flowShapes'

/**
 * Text that flows through columns (29.5): one text, a list of regions to fill in
 * order, and the lines each one holds. The shaping, the line breaking and the
 * placing of a line are the shared engine's (`richLayout`); what is here is
 * everything about *where a column ends*.
 *
 * ## An edit composes what it changes
 *
 * Each column records the place in the text it starts from and the last
 * paragraph it looked at. After an edit, the columns that looked at nothing that
 * changed are kept as they are; composition starts at the first that did, and
 * **stops as soon as a column ends where it ended before** — from there on every
 * column is the old one, moved along by the difference in length. A letter typed
 * on page 200 of a book composes the column it is in, and the pages after it only
 * if it pushed a line over. `composed` says how many columns were actually set,
 * which is what a test holds this to.
 *
 * For that to be exact and not nearly so, a column depends on nothing but its
 * region and the place it starts from: a paragraph carried over a column break
 * is broken again from the break, by every path that reaches it.
 *
 * ## Rules that hold text together never loop
 *
 * Widows, orphans, keep-with-next and keep-together only ever move a column's
 * end *back*, and never past its first line. When a rule cannot be kept without
 * leaving the column empty, the column ends where it would have without it. So a
 * column is decided in one pass whatever is asked of it.
 *
 * ## What stands in the text and is in its way
 *
 * A frame carried by the text may itself push the text aside ({@link FlowFloats}).
 * It does so in the column its character is in, from that character's line on:
 * the lines before it are set, and are not gone back to. Its own line is set
 * again beside it when that leaves the frame where it was; when it would not,
 * the line stays as it is and the ones after it go round. So this too ends.
 */

export type FirstBaselineRule = 'ascent' | 'capHeight' | 'leading' | 'fixed'

export interface FlowRegion {
  /** The column's place in the document, for a paragraph that asks to begin in a new one. */
  frame: string
  page: string
  width: number
  height: number
  firstBaseline: FirstBaselineRule
  firstBaselineMin: number
  align: 'top' | 'center' | 'bottom' | 'justify'
  /** The baseline grid: a line of it in the region's coordinates, and the distance between lines. */
  grid: { start: number; step: number } | null
  exclusions: readonly FlowExclusion[]
  /** Where the column is on its page: it matters only to what stands in its text. */
  stamp?: string
  /** Where in its frame's text a column of a band is (`flowBands`). */
  band?: { x: number; y: number }
}

/** A place in the text: a paragraph, and an offset in it. */
export interface FlowPlace {
  paragraph: number
  offset: number
  /** The notes of the text before it that are still to be set, or finished. */
  notes?: readonly NoteRest[]
  /** What is left of the block the paragraph is, when a column's end has divided it. */
  block?: BlockRest
}

/** Frames that stand in the text and push it aside (29.3). */
export interface FlowFloats {
  /** Those in a paragraph. The same frame, unchanged, has the same key. */
  of(p: RichParagraph): readonly { id: string; key: unknown }[]
  /** What one keeps text away from once its line is set, in the region's coordinates; `inline`, it is in the line itself. */
  place(region: FlowRegion, line: LayoutLine, id: string): { exclusion: FlowExclusion; inline: boolean } | null
}

/** Where a divided block goes on from: `key` is the same for the same place. */
export interface BlockRest {
  key: string
}

/** A paragraph that is one thing only, which a column's end may divide: a table (29.10). */
export interface FlowBlock {
  id: string
  width: number
  /** What it depends on: the same block while each of these is the same. */
  key: readonly unknown[]
}

export interface FlowBlocks {
  of(p: RichParagraph): FlowBlock | null
  /**
   * As much of it as `room` holds, from `rest` on; `whole`, when it goes there
   * as the one object it is; `null`, when nothing of it does. With `must`, some
   * of it is put there whatever the room.
   */
  set(region: FlowRegion, block: FlowBlock, room: number, rest: BlockRest | null, must: boolean): { height: number; part: object; rest: BlockRest | null } | 'whole' | null
}

/** A note at the foot of the column its text calls it from. */
export interface FlowNote {
  id: string
  /** Normalised. The same words are the same object. */
  content: RichText
}

/** What of a note is left for the next column, from a place in it. */
export interface NoteRest {
  note: FlowNote
  from: FlowPlace
}

/** The notes of a text (29.11). */
export interface FlowNotes {
  /** Those a paragraph calls, in order, each by the offset of its call. */
  of(p: RichParagraph): readonly { offset: number; note: FlowNote }[]
  /** Between the text and the first of them, the line that parts them in it; and between one and the next. */
  gap: number
  between: number
  /** A long one may go on at the foot of the next column. */
  split: boolean
}

/** A note, or the part of one, a column has at its foot. */
export interface PlacedNote {
  note: FlowNote
  from: FlowPlace
  to: FlowPlace
  /** The top of it in the column, and how high it is; its lines are measured from there, their offsets from `base` of its text. */
  y: number
  height: number
  base: number
  lines: readonly LayoutLine[]
}

export interface FlowColumn {
  region: FlowRegion
  from: FlowPlace
  /** Where the next column takes up. */
  to: FlowPlace
  /** Where in the text the paragraph the column starts in begins. The lines' offsets are counted from here. */
  base: number
  /** Lines, their offsets from `base` and their paragraphs from `from.paragraph` — so they are the same objects wherever the column moves to. */
  lines: readonly LayoutLine[]
  /** What is at its foot, below the text. */
  notes: readonly PlacedNote[]
  /** How far down the lines are moved by the column's alignment. */
  shift: number
  /** The foot of the last line, before the shift. */
  used: number
  /** The last paragraph the column's composition looked at. */
  reads: number
  missing: readonly FontRef[]
  fallbackCharacters: number
  pending: boolean
}

export interface Flow {
  columns: readonly FlowColumn[]
  paragraphs: readonly RichParagraph[]
  /** The text's length, its last newline included. */
  length: number
  /** The offset where what does not fit begins, or -1. */
  overflowAt: number
  missing: readonly FontRef[]
  fallbackCharacters: number
  /** A face is still loading: the lines are provisional. */
  pending: boolean
  /** How many columns were set to make this, rather than kept. */
  composed: number
  /**
   * The first column that does not yet carry on from the one before it, or -1
   * when every one does. From there on each column shows the text it began with
   * before the edit: right in itself, and not yet in its place.
   */
  behind: number
  styles: TypeStyles
  notes: FlowNotes | null
  floats?: FlowFloats | null
  blocks?: FlowBlocks | null
  epoch: number
  /** How many of the regions given have been filled: as many as there are columns, unless frames were divided into bands. */
  taken: number
  /** The frames, when they were. */
  groups?: readonly FlowGroup[]
}

/** The columns a frame divided into bands has been given. */
export interface FlowGroup {
  /** The regions it is instead of. */
  base: readonly FlowRegion[]
  from: FlowPlace
  to: FlowPlace
  first: number
  count: number
  reads: number
}

export interface FlowRequest {
  /** Normalised, as every function of `richText` returns it. */
  content: RichText
  styles: TypeStyles
  regions: readonly FlowRegion[]
  notes?: FlowNotes | null
  floats?: FlowFloats | null
  blocks?: FlowBlocks | null
}

/* ------------------------------------------------------------------ */
/* Paragraphs                                                          */
/* ------------------------------------------------------------------ */

/** A paragraph, by the newline that ends it, for as long as its spans are the same objects. */
const PARAGRAPHS = new WeakMap<TextSpan, { spans: readonly TextSpan[]; paragraph: RichParagraph }>()

/** The paragraphs of a text, offsets counted from each one's own start. An edit that keeps the other spans keeps the other paragraphs. */
export function flowParagraphs(content: RichText): RichParagraph[] {
  const out: RichParagraph[] = []
  let first = 0
  for (let i = 0; i < content.length; i++) {
    const end = content[i]
    if (end.insert !== '\n') continue
    const have = PARAGRAPHS.get(end)
    if (have && have.spans.length === i - first && have.spans.every((s, k) => s === content[first + k])) out.push(have.paragraph)
    else {
      const spans = content.slice(first, i)
      let text = ''
      const runs = spans.map((s) => {
        const start = text.length
        text += s.insert
        return { start, end: text.length, attributes: s.attributes }
      })
      const paragraph: RichParagraph = { start: 0, end: text.length, text, runs, p: end.attributes?.p, ps: end.attributes?.ps, terminator: end.attributes }
      PARAGRAPHS.set(end, { spans, paragraph })
      out.push(paragraph)
    }
    first = i + 1
  }
  return out
}

/* ------------------------------------------------------------------ */
/* One column                                                          */
/* ------------------------------------------------------------------ */

const EPS = 1e-6

/** A paragraph as it stands in the column being set. */
interface Placed {
  paragraph: number
  para: ParagraphAttributes
  /** The offset it starts from here: past 0, it is carried over from the column before. */
  from: number
  /** Where its lines begin in the column's list, and where each starts in the paragraph. */
  firstLine: number
  starts: number[]
}

export interface Composition {
  lines: LayoutLine[]
  notes: PlacedNote[]
  to: FlowPlace
  reads: number
}

function capHeightOf(sp: ShapedParagraph, from: number, to: number): number {
  let cap = 0
  for (const item of sp.items) {
    if (item.end <= from || item.start >= to) continue
    const m = faceMetrics(item.face, item.weight)
    const size = item.attrs.size * item.synthScale * item.attrs.scaleY
    cap = Math.max(cap, m ? (m.capHeight / m.unitsPerEm) * size : size * 0.7)
  }
  return cap
}

function firstBaseline(region: FlowRegion, sp: ShapedParagraph, from: number, to: number, m: { ascent: number; leading: number }): number {
  if (region.firstBaseline === 'fixed') return region.firstBaselineMin
  const natural = region.firstBaseline === 'leading' ? m.leading : region.firstBaseline === 'capHeight' ? capHeightOf(sp, from, to) || m.ascent : m.ascent
  return Math.max(natural, region.firstBaselineMin)
}

/** The next line of the grid at or below `y`. */
function onGrid(grid: { start: number; step: number }, y: number): number {
  return grid.start + Math.ceil((y - grid.start) / grid.step - EPS) * grid.step
}

const moved = (line: LayoutLine, dx: number): LayoutLine => (dx === 0 ? line : { ...line, left: line.left + dx, glyphs: line.glyphs.map((g) => ({ ...g, x: g.x + dx })), ...(line.objects ? { objects: line.objects.map((o) => ({ ...o, x: o.x + dx })) } : {}), caretX: line.caretX.map((x) => x + dx) })

/** Whether a paragraph that asks to begin elsewhere may begin in this column, not being its first. */
function mayFollow(para: ParagraphAttributes): boolean {
  return para.startsIn === 'anywhere'
}

/** Whether a paragraph that asks to begin elsewhere may begin at the head of this column. */
function mayHead(para: ParagraphAttributes, region: FlowRegion, before: FlowRegion | null): boolean {
  if (!before || para.startsIn === 'anywhere' || para.startsIn === 'column') return true
  return para.startsIn === 'frame' ? region.frame !== before.frame : region.page !== before.page
}

/** The foot of a column as its lines are set: the notes in it, and those that found no room. */
class Foot {
  height = 0
  readonly placed: { line: number; part: PlacedNote }[] = []
  readonly rest: { line: number; left: NoteRest }[] = []

  constructor(
    private readonly notes: FlowNotes | null,
    private readonly region: FlowRegion,
    private readonly styles: TypeStyles,
    private readonly resolver: Resolver,
    carried: readonly NoteRest[] = [],
  ) {
    for (const c of carried) this.put(-1, c, region.height, true)
  }

  /** As much of a note as there is room for under `text`; false when that is nothing. */
  private put(line: number, { note, from }: NoteRest, room: number, split: boolean): boolean {
    const gap = this.placed.length ? this.notes!.between : this.notes!.gap
    const left = room - this.height - gap
    if (this.rest.length || left <= 0) return false
    const paragraphs = flowParagraphs(note.content)
    const starts: number[] = []
    paragraphs.reduce((n, p) => (starts.push(n), n + p.text.length + 1), 0)
    const made = compose(paragraphs, starts, this.styles, { ...this.region, height: split ? left : 1e9, firstBaseline: 'ascent', firstBaselineMin: 0, align: 'top', grid: null, exclusions: [] }, null, from, this.resolver)
    const height = footOf(made.lines)
    if (!made.lines.length || height > left + EPS) return false
    this.placed.push({ line, part: { note, from, to: made.to, y: 0, height, base: starts[from.paragraph] ?? 0, lines: made.lines } })
    this.height += gap + height
    if (made.to.paragraph < paragraphs.length) this.rest.push({ line, left: { note, from: made.to } })
    return true
  }

  /** Make room for the notes a line calls, its own foot at `text`. False when it must go to the next column with them. */
  call(p: RichParagraph, from: number, to: number, line: number, text: number): boolean {
    if (!this.notes) return true
    const called = this.notes.of(p).filter((c) => c.offset >= from && c.offset < to)
    if (!called.length) return true
    const [placed, rest, height] = [this.placed.length, this.rest.length, this.height]
    const room = this.region.height - text
    const whole = called.every((c) => this.put(line, { note: c.note, from: HEAD }, room, false))
    if (whole) return true
    this.placed.length = placed
    this.rest.length = rest
    this.height = height
    // the first line of a column is set whatever it calls: a line that never found a column would stop the text
    const must = line === 0
    if (!this.notes.split && !must) return false
    let began = false
    for (const c of called) {
      const put = this.put(line, { note: c.note, from: HEAD }, room, true)
      if (!put) this.rest.push({ line, left: { note: c.note, from: HEAD } })
      began ||= put
    }
    if (began || must) return true
    this.placed.length = placed
    this.rest.length = rest
    this.height = height
    return false
  }

  /** What it holds now, to come back to. */
  mark(): readonly [readonly Foot['placed'][number][], readonly Foot['rest'][number][], number] {
    return [[...this.placed], [...this.rest], this.height]
  }

  back([placed, rest, height]: ReturnType<Foot['mark']>): void {
    this.placed.splice(0, Infinity, ...placed)
    this.rest.splice(0, Infinity, ...rest)
    this.height = height
  }

  /** The column's notes when it keeps `lines` of its lines, where they stand; and what goes on to the next. */
  end(lines: number, to: FlowPlace): { notes: PlacedNote[]; to: FlowPlace } {
    const kept = this.placed.filter((n) => n.line < lines)
    const rest = this.rest.filter((n) => n.line < lines).map((n) => n.left)
    const total = kept.reduce((n, k, i) => n + k.part.height + (i ? this.notes!.between : this.notes!.gap), 0)
    let y = this.region.height - total
    const notes = kept.map(({ part }, i) => {
      y += i ? this.notes!.between : this.notes!.gap
      const at = y
      y += part.height
      return { ...part, y: at }
    })
    return { notes, to: rest.length ? { ...to, notes: rest } : to }
  }
}

const HEAD: FlowPlace = { paragraph: 0, offset: 0 }
const footOf = (lines: readonly LayoutLine[]) => lines.reduce((m, l) => Math.max(m, l.baseline + l.descent), 0)

export function compose(paragraphs: readonly RichParagraph[], starts: readonly number[], styles: TypeStyles, region: FlowRegion, before: FlowRegion | null, start: FlowPlace, resolver: Resolver, notes: FlowNotes | null = null, stands: Pick<FlowRequest, 'floats' | 'blocks'> = {}): Composition {
  const foot = new Foot(notes, region, styles, resolver, start.notes)
  const made = (c: Omit<Composition, 'notes'>): Composition => ({ ...c, ...foot.end(c.lines.length, c.to) })
  const lines: LayoutLine[] = []
  const placed: Placed[] = []
  const base = starts[start.paragraph] ?? 0
  let y = 0
  let first = true
  const { floats, blocks } = stands
  /** What the frames in the text so far keep the rest of it away from. */
  let raised: readonly FlowExclusion[] = []
  const around = (more: readonly FlowExclusion[] = raised): Around => ({ width: region.width, exclusions: more.length ? [...region.exclusions, ...more] : region.exclusions })

  for (let p = start.paragraph; p < paragraphs.length; p++) {
    const P = paragraphs[p]
    const para = resolveParagraph(styles, P.ps, P.p ?? {})
    const from0 = p === start.paragraph ? start.offset : 0
    if (from0 === 0 && (first ? !mayHead(para, region, before) : !mayFollow(para))) return made({ lines, to: { paragraph: p, offset: 0 }, reads: p })
    const sp = shapedParagraph(P, styles, para, resolver)
    // space before a paragraph parts it from the one above it, so at the head of a column there is none
    if (!first) y += para.spaceBefore
    const here: Placed = { paragraph: p, para, from: from0, firstLine: lines.length, starts: [] }
    placed.push(here)

    const indents = (opening: boolean) => para.startIndent + para.endIndent + (opening ? para.firstIndent : 0)
    const available = (line: number) => Math.max(1, region.width - indents(line === 0 && from0 === 0))
    const allowance = hyphenAllowance(sp)
    const snaps = region.grid && para.alignToGrid !== 'none' ? region.grid : null
    const baselineFor = (from: number, to: number, opening: boolean) => {
      const m = lineMetrics(sp, from, to)
      let baseline = first ? firstBaseline(region, sp, from, to, m) : y + m.leading
      if (snaps && (para.alignToGrid === 'all' || opening)) baseline = onGrid(snaps, baseline)
      return { m, baseline }
    }

    const block = blocks?.of(P)
    const rest = p === start.paragraph ? (start.block ?? null) : null
    if (blocks && block && from0 === (rest ? 1 : 0)) {
      const m = lineMetrics(sp, 0, 1)
      const got = setBlock(blocks, block, region, around(), first ? 0 : y + m.leading - m.ascent, region.height - foot.height, rest, !lines.length)
      if (!got) return made(end(lines, placed, { paragraph: p, offset: 0 }, 1))
      if (got !== 'whole') {
        y = got.top + got.height
        here.starts.push(from0)
        lines.push(blockLine(placeLine(sp, starts[p] - base, 0, 1, false, y, { ascent: got.height, descent: 0 }, Math.max(1, got.at.width - indents(false)), para, false, true, p - start.paragraph), got, !!rest))
        first = false
        if (got.rest) return made({ lines, to: { paragraph: p, offset: 1, block: got.rest }, reads: p })
        y += para.spaceAfter
        continue
      }
    }

    const own = floats?.of(P) ?? NO_FLOATS
    if (!region.exclusions.length && !own.length && !raised.some((e) => e.y + e.height > y)) {
      const breaks = breakLines(sp, available, allowance, from0)
      let from = from0
      for (let li = 0; li < breaks.length; li++) {
        const to = breaks[li].at
        const opening = li === 0 && from0 === 0
        const { m, baseline } = baselineFor(from, to, opening)
        if (baseline + m.descent > region.height - foot.height + EPS || !foot.call(P, from, to, lines.length, baseline + m.descent)) return made(end(lines, placed, { paragraph: p, offset: from }, breaks.length - li))
        here.starts.push(from)
        lines.push(placeLine(sp, starts[p] - base, from, to, breaks[li].hyphen, baseline, m, available(li), para, opening, li === breaks.length - 1, p - start.paragraph))
        y = baseline
        first = false
        from = to
      }
    } else {
      const breaker = lineBreaker(sp, allowance)
      let from = from0
      let opening = from0 === 0
      let hyphens = 0
      const mayDivide = () => para.hyphenLimit === 0 || hyphens < para.hyphenLimit
      const over = () => made(end(lines, placed, { paragraph: p, offset: from }, remaining(breaker, from, P.text.length, available(1))))
      /** Set the next line, in as many stretches as there is room for beside what is in its way. False when the column has no room for it. */
      const row = (inWay: Around): boolean => {
        // each step clears one obstacle, or goes a little way down a polygon
        const steps = inWay.exclusions.reduce((n, e) => n + (e.shape === 'polygon' ? Math.ceil(e.height / POLYGON_STEP) + 1 : 1), 0)
        // the line's height is not known until it is broken, and where it can be broken depends on its height: the characters it starts with stand for the rest
        const ahead = P.text.length ? breaker.next(from, region.width, mayDivide()).at : 0
        let { m, baseline } = baselineFor(from, ahead, opening)
        let stretches: { x: number; width: number }[] = []
        for (let k = 0; k <= steps; k++) {
          const least = Math.min(region.width, Math.max(indents(opening) + 12, m.leading * 1.5))
          stretches = freeStretches(inWay, baseline - m.ascent, baseline + m.descent).filter((s) => s.width >= least - EPS)
          if (stretches.length) break
          const below = clearOf(inWay, baseline - m.ascent, baseline + m.descent)
          if (!Number.isFinite(below)) break
          baseline = Math.max(baseline + 0.01, below + m.ascent)
          if (snaps && para.alignToGrid === 'all') baseline = onGrid(snaps, baseline)
        }
        if (!stretches.length || baseline + m.descent > region.height - foot.height + EPS) return false
        let any = false
        for (const s of stretches) {
          const width = Math.max(1, s.width - indents(opening))
          const br: Break = P.text.length ? breaker.next(from, width, mayDivide()) : { at: 0, hyphen: false }
          // a word longer than this stretch is tried in the next one, or on the next line; alone on its line it goes in the last whatever its length
          if (breaker.width(from, br.at, br.hyphen) > width + EPS && (any || s !== stretches[stretches.length - 1])) continue
          m = lineMetrics(sp, from, br.at)
          if (!foot.call(P, from, br.at, lines.length, baseline + m.descent)) return false
          here.starts.push(from)
          lines.push(moved(placeLine(sp, starts[p] - base, from, br.at, br.hyphen, baseline, m, width, para, opening, br.at >= P.text.length, p - start.paragraph), s.x))
          any = true
          opening = false
          hyphens = br.hyphen ? hyphens + 1 : 0
          from = br.at
          if (from >= P.text.length) break
        }
        y = baseline
        first = false
        return true
      }
      const mark = () => {
        const [n, k, held] = [lines.length, here.starts.length, foot.mark()] as const
        const was = { from, opening, hyphens, y, first }
        return () => {
          lines.length = n
          here.starts.length = k
          foot.back(held)
          ;({ from, opening, hyphens, y, first } = was)
        }
      }
      do {
        const n = lines.length
        const undo = own.length ? mark() : null
        if (!row(around())) return over()
        if (!undo) continue
        const before = raised
        const found = () => lines.slice(n).flatMap((l) => (l.objects ?? []).flatMap((o) => floats?.place(region, l, o.id) ?? []))
        const inWay = (list: ReturnType<typeof found>) => [...before, ...list.map((f) => f.exclusion)]
        let now = found()
        if (!now.length) continue
        raised = inWay(now)
        // the line itself is set again beside them, for as long as that is where they stay
        const plain = lines.slice(n)
        const beside = (list: ReturnType<typeof found>) => list.some((f) => !f.inline && plain.some((l) => f.exclusion.y < l.baseline + l.descent - EPS && f.exclusion.y + f.exclusion.height > l.baseline - l.ascent + EPS))
        if (!beside(now)) continue
        let agreed = false
        for (let tries = 0; tries < 4 && !agreed; tries++) {
          undo()
          if (!row(around([...before, ...now.filter((f) => !f.inline).map((f) => f.exclusion)]))) break
          const next = found()
          agreed = next.length === now.length && next.every((f, i) => sameExclusion(f.exclusion, now[i].exclusion))
          if (next.length !== now.length) break
          now = next
        }
        if (agreed) raised = inWay(now)
        else {
          undo()
          row(around(before))
        }
      } while (from < P.text.length)
    }
    y += para.spaceAfter
  }
  return made({ lines, to: { paragraph: paragraphs.length, offset: 0 }, reads: paragraphs.length })
}

const NO_FLOATS: ReturnType<FlowFloats['of']> = []

type SetBlock = Exclude<ReturnType<FlowBlocks['set']>, string | null> & { top: number; at: { x: number; width: number } }

/** Put a block, or the part of one there is room for, in the first place from `top` down that is as wide as it. */
function setBlock(blocks: FlowBlocks, block: FlowBlock, region: FlowRegion, inWay: Around, top: number, foot: number, rest: BlockRest | null, must: boolean): SetBlock | 'whole' | null {
  const wide = Math.min(block.width, region.width) - EPS
  const beside = (y: number, to: number) => freeStretches(inWay, y, to).find((s) => s.width >= wide)
  const from = top
  for (let k = 0; k <= inWay.exclusions.length * 2 && top < foot; k++) {
    // as far down as it stays clear of what is in the way
    const ends = inWay.exclusions.map((e) => e.y).filter((y) => y > top && y < foot).sort((a, b) => a - b)
    const limit = ends.find((y) => !beside(top, Math.min(foot, y + 1))) ?? foot
    const at = beside(top, Math.max(top + 0.5, limit))
    const got = at ? blocks.set(region, block, limit - top, rest, false) : null
    if (got) return got === 'whole' ? got : { ...got, top, at: at! }
    const next = inWay.exclusions.filter((e) => e.y < Math.max(limit, top) + 1 && e.y + e.height > top + EPS).reduce((y, e) => Math.min(y, e.y + e.height), Infinity)
    if (!Number.isFinite(next)) break
    top = next
  }
  // a column that has nothing yet takes some of it, or no column ever would
  const got = must ? blocks.set(region, block, foot - from, rest, true) : null
  return !got || got === 'whole' ? got : { ...got, top: from, at: { x: 0, width: region.width } }
}

/** The line a part of a block is: as high as the part, and after the first of them no character of the text. */
function blockLine(line: LayoutLine, got: SetBlock, again: boolean): LayoutLine {
  const l = moved(line, got.at.x)
  const objects = l.objects?.map((o) => ({ ...o, y: l.baseline, height: got.height, part: got.part }))
  return again ? { ...l, objects, start: l.end, caretOffsets: [l.end], caretX: [l.caretX[l.caretX.length - 1]] } : { ...l, objects }
}

/** How many lines of an ordinary width are left of a paragraph, as far as a widow rule could care. */
function remaining(breaker: ReturnType<typeof lineBreaker>, from: number, length: number, width: number): number {
  let n = 0
  for (let at = from; at < length && n < 50; n++) at = breaker.next(at, width).at
  return Math.max(1, n)
}

/**
 * End a column at `at`, moved back to where the rules that hold text together
 * allow — or left where it is, when there is no such place short of the
 * column's first line.
 */
function end(lines: LayoutLine[], placed: readonly Placed[], at: FlowPlace, left: number): Omit<Composition, 'notes'> {
  const reads = at.paragraph
  const natural = { lines, to: at, reads }
  let i = placed.length - 1
  let here = placed[i]
  // how many of its lines this paragraph keeps in the column
  let kept = here.starts.length
  const begins = (q: Placed) => q.from === 0
  if (begins(here) && (here.para.keepTogether || kept < here.para.orphans)) kept = 0
  else if (left < here.para.widows) {
    kept -= here.para.widows - left
    if (kept < (begins(here) ? here.para.orphans : 1)) kept = 0
  }
  // a paragraph pushed out whole takes with it the ones that may not be parted from it
  while (kept <= 0 && begins(here) && i > 0 && placed[i - 1].para.keepWithNext) {
    here = placed[--i]
    const q = here.para
    // its last lines go along; all of it, when what would stay is too little
    kept = q.keepTogether ? 0 : here.starts.length - Math.max(1, q.widows)
    if (kept < (begins(here) ? q.orphans : 1)) kept = 0
  }
  const cut = here.firstLine + Math.max(0, kept)
  if (cut >= lines.length || cut === 0) return natural
  return { lines: lines.slice(0, cut), to: { paragraph: here.paragraph, offset: here.starts[Math.max(0, kept)] ?? 0 }, reads }
}

/** Set a column's lines against its height: moved down, or spread out to fill it. */
function align(region: FlowRegion, lines: readonly LayoutLine[], used: number, room = region.height): { lines: readonly LayoutLine[]; shift: number } {
  const slack = room - used
  if (region.align === 'top' || !lines.length || slack <= EPS) return { lines, shift: 0 }
  if (region.align === 'center') return { lines, shift: slack / 2 }
  if (region.align === 'bottom') return { lines, shift: slack }
  const baselines = [...new Set(lines.map((l) => l.baseline))]
  if (baselines.length < 2) return { lines, shift: 0 }
  const down = new Map(baselines.map((b, i) => [b, (slack * i) / (baselines.length - 1)]))
  return {
    shift: 0,
    lines: lines.map((l) => {
      const dy = down.get(l.baseline)!
      return dy === 0 ? l : { ...l, baseline: l.baseline + dy, glyphs: l.glyphs.map((g) => ({ ...g, y: g.y + dy })), ...(l.objects ? { objects: l.objects.map((o) => ({ ...o, y: o.y + dy })) } : {}) }
    }),
  }
}

/* ------------------------------------------------------------------ */
/* The flow                                                            */
/* ------------------------------------------------------------------ */

const sameExclusion = (e: FlowExclusion, f: FlowExclusion) => e.shape === f.shape && e.x === f.x && e.y === f.y && e.width === f.width && e.height === f.height && (e.rings === f.rings || (!!e.rings && !!f.rings && e.rings.length === f.rings.length && e.rings.every((r, i) => r.length === f.rings![i].length && r.every((v, k) => Math.abs(v - f.rings![i][k]) < 1e-6)))) && e.side === f.side && e.pad?.left === f.pad?.left && e.pad?.right === f.pad?.right && e.pad?.top === f.pad?.top && e.pad?.bottom === f.pad?.bottom

/** With `placed`, also where on its page it is. */
export function sameRegion(a: FlowRegion | undefined, b: FlowRegion | undefined, placed: boolean): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return (
    a.frame === b.frame &&
    a.page === b.page &&
    a.width === b.width &&
    a.height === b.height &&
    a.firstBaseline === b.firstBaseline &&
    a.firstBaselineMin === b.firstBaselineMin &&
    a.align === b.align &&
    a.grid?.start === b.grid?.start &&
    a.grid?.step === b.grid?.step &&
    (!placed || a.stamp === b.stamp) &&
    a.exclusions.length === b.exclusions.length &&
    a.exclusions.every((e, i) => sameExclusion(e, b.exclusions[i]))
  )
}

/** Whether a paragraph is set alike by two lists of styles: the ones it uses come to the same. */
function sameStyles(before: TypeStyles, after: TypeStyles): (p: RichParagraph) => boolean {
  const known = new Map<string, boolean>()
  const alike = (kind: 'paragraph' | 'character', id: string | null | undefined) => {
    if (!id) return true
    const key = `${kind}:${id}`
    let is = known.get(key)
    if (is === undefined) known.set(key, (is = styleStamp(before, kind, id) === styleStamp(after, kind, id)))
    return is
  }
  return (p) => alike('paragraph', p.ps) && alike('character', p.terminator?.cs) && p.runs.every((r) => alike('character', r.attributes?.cs))
}

/** How many columns of a flow a change of styles reaches; all of them when their words divide otherwise. */
export function columnsTouched(flow: Flow, styles: TypeStyles): number {
  if (flow.styles === styles) return 0
  if (flow.styles.hyphenation !== styles.hyphenation) return flow.columns.length
  const alike = sameStyles(flow.styles, styles)
  const same = flow.paragraphs.map(alike)
  return flow.columns.filter((c) => same.slice(c.from.paragraph, c.reads + 1).some((s) => !s)).length
}

/** What of a flow made before still holds for a text: the paragraphs both begin with, and those both end with. */
export function compared(request: FlowRequest, paragraphs: readonly RichParagraph[], previous: Flow | null, banded: boolean) {
  const { styles } = request
  const epoch = compositionEpoch()
  const notes = request.notes ?? null
  // lines set while a face was loading are kept too: when it arrives the epoch moves, and nothing set before it is
  const sameRules = (a: FlowNotes | null, b: FlowNotes | null) => !a || !b || (a.gap === b.gap && a.between === b.between && a.split === b.split)
  const old = previous && !previous.groups === !banded && previous.epoch === epoch && sameRules(previous.notes, notes) && (previous.styles === styles || previous.styles.hyphenation === styles.hyphenation) ? previous : null
  const alike = old && old.styles !== styles ? sameStyles(old.styles, styles) : () => true
  // a paragraph is not what it was when a note it calls is not
  const called = (p: RichParagraph) => {
    const [x, y] = [old!.notes?.of(p) ?? [], notes?.of(p) ?? []]
    return x === y || (x.length === y.length && x.every((c, i) => c.offset === y[i].offset && sameNote(c.note, y[i].note)))
  }
  // nor when what stands in it is not
  const floats = request.floats ?? null
  const blocks = request.blocks ?? null
  const standing = (p: RichParagraph) => {
    const [x, y] = [old!.floats?.of(p) ?? NO_FLOATS, floats?.of(p) ?? NO_FLOATS]
    const [b, c] = [old!.blocks?.of(p), blocks?.of(p)]
    return x.length === y.length && x.every((f, i) => f.id === y[i].id && f.key === y[i].key) && (!b || !c ? !b === !c : b === c || (b.id === c.id && b.width === c.width && b.key.length === c.key.length && b.key.every((k, i) => k === c.key[i])))
  }
  const plain = !floats && !blocks && !old?.floats && !old?.blocks
  const same = (a: RichParagraph, b: RichParagraph) => a === b && alike(a) && (old!.notes === notes || called(a)) && (plain || standing(a))
  // the paragraphs both texts begin with, and those both end with
  let head = 0
  let tail = 0
  if (old) {
    const most = Math.min(paragraphs.length, old.paragraphs.length)
    while (head < most && same(paragraphs[head], old.paragraphs[head])) head++
    while (tail < most - head && same(paragraphs[paragraphs.length - 1 - tail], old.paragraphs[old.paragraphs.length - 1 - tail])) tail++
  }
  const unchanged = old !== null && head === paragraphs.length && head === old.paragraphs.length
  if (unchanged) tail = paragraphs.length
  const delta = old ? paragraphs.length - old.paragraphs.length : 0
  // as many paragraphs as before, changed here and there — a style of some of them: how many up to each
  let changed: Uint32Array | null = null
  if (old && delta === 0 && !unchanged) {
    changed = new Uint32Array(paragraphs.length + 1)
    for (let i = 0; i < paragraphs.length; i++) changed[i + 1] = changed[i] + (same(paragraphs[i], old.paragraphs[i]) ? 0 : 1)
  }
  return { old, plain, head, tail, unchanged, delta, changed }
}

/**
 * Set a text in its regions. With `until`, only the columns before that one are
 * owed now: an edit whose lines run on through a whole book sets the pages being
 * looked at, and leaves the rest as they were (`behind`) for the next call.
 */
export function flowText(request: FlowRequest, previous: Flow | null = null, until = Infinity): Flow {
  const { content, styles, regions } = request
  const epoch = compositionEpoch()
  const paragraphs = flowParagraphs(content)
  const starts: number[] = []
  let length = 0
  for (const p of paragraphs) {
    starts.push(length)
    length += p.text.length + 1
  }

  const notes = request.notes ?? null
  const floats = request.floats ?? null
  const blocks = request.blocks ?? null
  const { old, plain, head, tail, unchanged, delta, changed } = compared(request, paragraphs, previous, false)

  const columns: FlowColumn[] = []
  // `reads` is where a column stopped looking: it saw that paragraph
  if (old) {
    while (columns.length < regions.length && columns.length < old.columns.length) {
      const c = old.columns[columns.length]
      if (columns.length && !carriesOn(columns[columns.length - 1].to, c.from)) break
      if (!sameRegion(c.region, regions[columns.length], !plain) || (!unchanged && c.reads >= head)) break
      columns.push(c)
    }
  }
  // the regions from here on that are what they were, so a column that ends where it did settles all the rest
  let settled = regions.length
  if (old && old.columns.length === regions.length) while (settled > 0 && sameRegion(old.columns[settled - 1].region, regions[settled - 1], !plain)) settled--

  let composed = 0
  let behind = -1
  let place: FlowPlace = columns.length ? columns[columns.length - 1].to : { paragraph: 0, offset: 0 }
  for (let k = columns.length; k < regions.length; k++) {
    const resolver = new Resolver()
    const from = place
    const region = regions[k]
    const made = compose(paragraphs, starts, styles, region, regions[k - 1] ?? null, from, resolver, notes, { floats, blocks })
    composed++
    const used = footOf(made.lines)
    const { lines, shift } = align(region, made.lines, used, made.notes.length ? made.notes[0].y - notes!.gap : region.height)
    columns.push({ region, from, to: made.to, base: starts[from.paragraph] ?? length, lines, notes: made.notes, shift, used, reads: made.reads, missing: [...resolver.missing.values()], fallbackCharacters: resolver.fallbackCharacters, pending: resolver.pending })
    place = made.to
    const was = old?.columns[k]
    // the next column asks where the one before it is only by its frame and page
    if (!was || k + 1 < settled || k + 1 >= regions.length || was.region.frame !== region.frame || was.region.page !== region.page) continue
    // a column set before is still right for wherever it starts, if nothing after that has changed
    const kept = (j: number): FlowColumn | null => {
      const c = old!.columns[j]
      const start = c.from.paragraph + delta
      if (start < paragraphs.length - tail && (!changed || changed[Math.min(paragraphs.length, c.reads + 1)] !== changed[start])) return null
      return delta === 0 && c.base === (starts[start] ?? length) ? c : { ...c, from: { ...c.from, paragraph: start }, to: { ...c.to, paragraph: c.to.paragraph + delta }, reads: c.reads + delta, base: starts[start] ?? length }
    }
    // it goes on as before for as long as each begins where the last one ended
    for (let c = kept(k + 1); c && carriesOn(place, c.from); c = k + 1 < regions.length ? kept(k + 1) : null) {
      columns.push(c)
      place = c.to
      k++
    }
    if (k + 1 < until || k + 1 >= regions.length) continue
    const rest: FlowColumn[] = []
    for (let j = k + 1; j < regions.length; j++) {
      const c = kept(j)
      if (!c) break
      rest.push(c)
    }
    if (rest.length < regions.length - k - 1) continue
    behind = k + 1
    columns.push(...rest)
    break
  }

  return gathered({ columns, paragraphs, length, composed, behind, styles, notes, floats, blocks, epoch, taken: columns.length }, starts)
}

/** A flow, with what its columns say of it. */
export function gathered(made: Omit<Flow, 'overflowAt' | 'missing' | 'fallbackCharacters' | 'pending'>, starts: readonly number[]): Flow {
  const { columns, paragraphs, length } = made
  const last = columns.length ? columns[columns.length - 1].to : { paragraph: 0, offset: 0 }
  const missing = new Map<string, FontRef>()
  let fallbackCharacters = 0
  let pending = false
  for (const c of columns) {
    for (const m of c.missing) missing.set(`${m.family}|${m.weight}|${m.italic}`, m)
    fallbackCharacters += c.fallbackCharacters
    pending ||= c.pending
  }
  // a text of one empty paragraph has nothing to lose
  const nothing = length <= 1
  const overflowAt = last.paragraph < paragraphs.length && !nothing ? starts[last.paragraph] + last.offset : last.notes?.length ? length : -1
  return { ...made, overflowAt, missing: [...missing.values()], fallbackCharacters, pending }
}

const sameNote = (a: FlowNote, b: FlowNote) => a === b || (a.id === b.id && a.content === b.content)

export function carriesOn(to: FlowPlace, from: FlowPlace): boolean {
  if (to.paragraph !== from.paragraph || to.offset !== from.offset || to.block?.key !== from.block?.key || (to.notes?.length ?? 0) !== (from.notes?.length ?? 0)) return false
  return (to.notes ?? []).every((n, i) => sameNote(n.note, from.notes![i].note) && carriesOn(n.from, from.notes![i].from))
}

/* ------------------------------------------------------------------ */
/* Carets                                                              */
/* ------------------------------------------------------------------ */

export interface FlowCaret {
  column: number
  line: number
  /** In the column's coordinates, its alignment's shift included. */
  x: number
  baseline: number
  ascent: number
  descent: number
}

/** The column an offset of the text falls in: the last that starts at or before it and holds a line. */
export function flowColumnOf(flow: Flow, offset: number): number {
  let found = -1
  for (let k = 0; k < flow.columns.length; k++) {
    const c = flow.columns[k]
    if (!c.lines.length) continue
    if (found >= 0 && c.base + c.lines[0].start > offset) break
    found = k
  }
  return found
}

/** Where the caret for an offset stands, or `null` when the offset is in text that does not fit. */
export function flowCaretAt(flow: Flow, offset: number): FlowCaret | null {
  if (flow.overflowAt >= 0 && offset > flow.overflowAt) return null
  const column = flowColumnOf(flow, offset)
  if (column < 0) return null
  const c = flow.columns[column]
  const at = offset - c.base
  let line = c.lines.findIndex((l, i) => at >= l.start && (at < l.end || (at === l.end && c.lines[i + 1]?.start !== at)))
  if (line < 0) line = c.lines.length - 1
  const l = c.lines[line]
  const k = l.caretOffsets.indexOf(at)
  return { column, line, x: k >= 0 ? l.caretX[k] : (l.caretX[l.caretX.length - 1] ?? l.left), baseline: l.baseline + c.shift, ascent: l.ascent, descent: l.descent }
}

/** The offset nearest a point of a column. */
export function flowOffsetAt(flow: Flow, column: number, x: number, y: number): number {
  const c = flow.columns[column]
  if (!c) return 0
  if (!c.lines.length) return Math.min(flow.length - 1, c.base + c.from.offset)
  const at = y - c.shift
  let best = c.lines[0]
  let distance = Infinity
  for (const l of c.lines) {
    const dy = at < l.baseline - l.ascent ? l.baseline - l.ascent - at : at > l.baseline + l.descent ? at - l.baseline - l.descent : 0
    // lines set side by side around an obstacle share a baseline: then the nearer across counts
    const dx = x < l.left ? l.left - x : x > l.left + l.width ? x - l.left - l.width : 0
    const d = dy * 1e4 + dx
    if (d < distance) {
      distance = d
      best = l
    }
  }
  return c.base + offsetInLine(best, x, best.end < (c.lines[c.lines.indexOf(best) + 1]?.start ?? Infinity))
}

/** The offset of a line nearest `x`. A line that wrapped shares its end with the next one's start, and the end is the next one's. */
function offsetInLine(line: LayoutLine, x: number, ends: boolean): number {
  let offset = line.start
  let distance = Infinity
  line.caretOffsets.forEach((o, k) => {
    if (o === line.end && !ends && line.end > line.start) return
    const d = Math.abs(line.caretX[k] - x)
    if (d < distance) {
      distance = d
      offset = o
    }
  })
  return offset
}

/** Move a caret by lines, through columns: what only the layout knows. */
export function flowMove(flow: Flow, offset: number, motion: 'up' | 'down' | 'lineStart' | 'lineEnd'): number {
  const at = flowCaretAt(flow, offset)
  if (!at) return offset
  const c = flow.columns[at.column]
  const line = c.lines[at.line]
  if (motion === 'lineStart') return c.base + line.start
  if (motion === 'lineEnd') return c.base + (c.lines[at.line + 1]?.start === line.end || (!c.lines[at.line + 1] && continues(flow, at.column)) ? Math.max(line.start, line.end - 1) : line.end)
  const step = motion === 'up' ? -1 : 1
  let column = at.column
  let index = at.line + step
  while (!flow.columns[column]?.lines[index]) {
    column += step
    const next = flow.columns[column]
    if (!next) return motion === 'up' ? 0 : Math.min(flow.length - 1, c.base + line.end)
    index = step > 0 ? 0 : next.lines.length - 1
  }
  const t = flow.columns[column]
  const target = t.lines[index]
  const wrapped = t.lines[index + 1]?.start === target.end || (!t.lines[index + 1] && continues(flow, column))
  return t.base + offsetInLine(target, at.x, !wrapped)
}

/** Whether a column's last line runs on into the next column rather than ending a paragraph. */
const continues = (flow: Flow, column: number) => flow.columns[column].to.offset > 0

/** The boxes behind the characters `[from, to)`, by column, in the column's coordinates; of the columns `shown`, when only some are looked at. */
export function flowSelection(flow: Flow, from: number, to: number, shown: (column: number) => boolean = () => true): { column: number; x: number; y: number; width: number; height: number }[] {
  const out: { column: number; x: number; y: number; width: number; height: number }[] = []
  flow.columns.forEach((c, column) => {
    if (!c.lines.length || c.base + c.lines[c.lines.length - 1].end < from || c.base + c.lines[0].start >= to || !shown(column)) return
    const a = from - c.base
    const b = to - c.base
    for (const l of c.lines) {
      if (l.end < a || l.start >= b) continue
      const x = (o: number) => l.caretX[l.caretOffsets.indexOf(o)] ?? l.left
      const p = x(Math.max(a, l.start))
      const q = x(Math.min(b, l.end))
      // a selected newline shows as a sliver, so an empty paragraph inside a selection is seen to be in it
      const sliver = b > l.end ? Math.max(3, l.ascent * 0.25) : 0
      out.push({ column, x: Math.min(p, q), y: l.baseline - l.ascent + c.shift, width: Math.abs(q - p) + sliver, height: l.ascent + l.descent })
    }
  })
  return out
}

import { Resolver } from './richLayout'
import { carriesOn, compared, compose, flowParagraphs, flowText, gathered, sameRegion, type Flow, type FlowColumn, type FlowGroup, type FlowPlace, type FlowRegion, type FlowRequest } from './textFlow'
import type { RichParagraph } from './richText'
import { resolveParagraph, type ParagraphAttributes, type TypeStyles } from './typeStyles'
import { compositionEpoch } from './richLayout'

/**
 * Paragraphs that go across the columns of their frame, or are set in columns of
 * their own (29.5): a title over three columns, a list in two under it.
 *
 * ## A frame becomes bands
 *
 * Paragraphs one after the other that are set in as many columns are a band. A
 * frame that holds more than one is filled a band at a time, from the top: each
 * as low as its text needs, its columns made as even as they can be, and the last
 * as deep as what is left. So the text above a title is read to its end before
 * the title, and no column of the flow is anything but one stretch of the text.
 *
 * ## A frame at a time
 *
 * Where a band ends depends on the text in it, so the regions are not known
 * before the text is set, as `flowText` needs them to be: whoever has the frames
 * is asked for them. A frame is set whole, and kept whole while nothing it looked
 * at has changed and it starts from the same place. A text with no such paragraph
 * is `flowText`'s, untouched.
 */

export interface BandRequest extends FlowRequest {
  /** The columns of a band in the frame of a region: `count` of them, or as many as the frame has when it is 0; `y` down in it and `height` high. */
  bands(region: FlowRegion, count: number, y: number, height: number): readonly FlowRegion[]
}

const ANY = new WeakMap<TypeStyles, boolean>()
function stylesDo(styles: TypeStyles): boolean {
  let any = ANY.get(styles)
  if (any === undefined) ANY.set(styles, (any = styles.paragraph.some((s) => !!s.paragraph.across)))
  return any
}

/** How close to even the columns of a band are made, in points. */
const EVEN = 0.5

interface Job {
  request: BandRequest
  paragraphs: readonly RichParagraph[]
  starts: readonly number[]
  length: number
  paragraph(i: number): ParagraphAttributes
}


export function flowInBands(request: BandRequest, previous: Flow | null = null, until = Infinity): Flow {
  const { content, styles, regions } = request
  const paragraphs = flowParagraphs(content)
  if (!stylesDo(styles) && !paragraphs.some((p) => p.p?.across)) return flowText(request, previous, until)
  const starts: number[] = []
  let length = 0
  for (const p of paragraphs) {
    starts.push(length)
    length += p.text.length + 1
  }
  const read = new Map<number, ParagraphAttributes>()
  const paragraph = (i: number) => {
    let p = read.get(i)
    if (!p) read.set(i, (p = resolveParagraph(styles, paragraphs[i].ps, paragraphs[i].p ?? {})))
    return p
  }
  const job: Job = { request, paragraphs, starts, length, paragraph }
  const { old, plain, head, tail, unchanged, delta, changed } = compared(request, paragraphs, previous, true)

  /** A frame set before, where it is in the text now; null when it cannot be known to be the same. */
  const kept = (g: FlowGroup): number | null => {
    const at = g.from.paragraph
    if (unchanged || g.reads < head) return at
    if (at >= old!.paragraphs.length - tail) return at + delta
    return changed && changed[Math.min(paragraphs.length, g.reads + 1)] === changed[at] ? at : null
  }

  const columns: FlowColumn[] = []
  const groups: FlowGroup[] = []
  let composed = 0
  let taken = 0
  let place: FlowPlace = { paragraph: 0, offset: 0 }
  let before: FlowRegion | null = null
  while (taken < regions.length && taken < until) {
    let end = taken + 1
    while (end < regions.length && regions[end].frame === regions[taken].frame && regions[end].page === regions[taken].page) end++
    const base = regions.slice(taken, end)
    const was = old?.groups?.[groups.length]
    const since = groups.length ? old?.groups?.[groups.length - 1]?.base[0] : undefined
    const alike = was && was.base.length === base.length && base.every((r, i) => sameRegion(was.base[i], r, !plain)) && since?.frame === before?.frame && since?.page === before?.page
    const at = alike ? kept(was) : null
    let made: Omit<FlowGroup, 'base' | 'first' | 'count'> & { columns: readonly FlowColumn[] }
    if (was && at !== null && carriesOn(place, { ...was.from, paragraph: at })) {
      const by = at - was.from.paragraph
      const own = old!.columns.slice(was.first, was.first + was.count)
      const moved = (p: FlowPlace): FlowPlace => (by ? { ...p, paragraph: p.paragraph + by } : p)
      made = {
        from: place,
        to: moved(was.to),
        reads: was.reads + by,
        columns: own.map((c) => {
          const here = starts[c.from.paragraph + by] ?? length
          return !by && c.base === here ? c : { ...c, from: moved(c.from), to: moved(c.to), reads: c.reads + by, base: here }
        }),
      }
    } else {
      made = setFrame(job, base, place, before)
      composed += made.columns.length
    }
    groups.push({ base, from: made.from, to: made.to, reads: made.reads, first: columns.length, count: made.columns.length })
    columns.push(...made.columns)
    place = made.to
    before = base[0]
    taken = end
  }
  return gathered({ columns, paragraphs, length, composed, behind: -1, styles, notes: request.notes ?? null, floats: request.floats ?? null, blocks: request.blocks ?? null, epoch: compositionEpoch(), taken, groups }, starts)
}

function setFrame(job: Job, base: readonly FlowRegion[], start: FlowPlace, outside: FlowRegion | null): { columns: FlowColumn[]; from: FlowPlace; to: FlowPlace; reads: number } {
  const { request, paragraphs, starts, length, paragraph } = job
  const { styles } = request
  const [region] = base
  /** As many columns as the frame has is what every other paragraph is set in. */
  const across = (i: number) => (paragraph(i).across === base.length ? 0 : paragraph(i).across)

  /** The text from `place` to the paragraph `upto`, in the columns of a band. */
  const band = (from: FlowPlace, count: number, y: number, height: number, upto: number, before: FlowRegion | null): { columns: FlowColumn[]; to: FlowPlace; done: boolean } => {
    const some = upto < paragraphs.length ? paragraphs.slice(0, upto) : paragraphs
    const columns: FlowColumn[] = []
    let at = from
    let last = before
    for (const r of request.bands(region, count, y, height)) {
      const resolver = new Resolver()
      const made = compose(some, starts, styles, r, last, at, resolver, request.notes ?? null, { floats: request.floats, blocks: request.blocks })
      const used = made.lines.reduce((m, l) => Math.max(m, l.baseline + l.descent), 0)
      columns.push({ region: r, from: at, to: made.to, base: starts[at.paragraph] ?? length, lines: made.lines, notes: made.notes, shift: 0, used, reads: made.reads, missing: [...resolver.missing.values()], fallbackCharacters: resolver.fallbackCharacters, pending: resolver.pending })
      at = made.to
      last = r
    }
    return { columns, to: at, done: at.paragraph >= upto && !at.notes?.length }
  }

  /** How far down what stands beside a column's text goes: a band ends under it. */
  const stood = (c: FlowColumn) => {
    let foot = 0
    for (const l of c.lines) for (const o of l.objects ?? []) {
      const e = request.floats?.place(c.region, l, o.id)?.exclusion
      if (e && e.y < c.used && e.x < c.region.width && e.x + e.width > 0) foot = Math.max(foot, Math.min(region.height - c.region.band!.y, e.y + e.height))
    }
    return foot
  }
  /** And its text and notes. */
  const extent = (c: FlowColumn) => (c.notes.length ? c.region.height : Math.max(c.used, stood(c)))
  const deepest = (made: readonly FlowColumn[]) => made.reduce((m, c) => Math.max(m, extent(c)), 0)

  const columns: FlowColumn[] = []
  let place = start
  let reads = start.paragraph
  let y = 0
  let before = outside
  let bottom = 0
  while (place.paragraph < paragraphs.length || place.notes?.length) {
    const first = Math.min(place.paragraph, paragraphs.length - 1)
    const count = across(first)
    let upto = first + 1
    while (upto < paragraphs.length && across(upto) === count) upto++
    const whole = band(place, count, y, region.height - y, upto, before)
    reads = Math.max(reads, ...whole.columns.map((c) => c.reads))
    // the last band of the frame, or of the text in the frame's own columns, has all the room there is
    if (!whole.done || (upto >= paragraphs.length && !count)) {
      if (columns.length && !whole.columns.some((c) => c.lines.length || c.notes.length)) break
      columns.push(...whole.columns)
      bottom = y + deepest(whole.columns)
      place = whole.to
      break
    }
    reads = Math.max(reads, upto)
    let made = whole
    if (whole.columns.length > 1) {
      // as low as it can be and hold it all: its columns come out even
      let [least, most] = [0, deepest(whole.columns)]
      while (most - least > EVEN) {
        const height = (least + most) / 2
        const tried = band(place, count, y, height, upto, before)
        const deep = deepest(tried.columns)
        if (tried.done && deep <= height + EVEN) {
          made = tried
          most = Math.min(height, deep)
        } else least = height
      }
    }
    const noted = made.columns.some((c) => c.notes.length)
    const foot = noted ? deepest(made.columns) : made.columns.reduce((m, c) => c.lines.reduce((n, l) => Math.max(n, l.baseline), Math.max(m, stood(c))), 0)
    const next = y + foot + paragraph(upto - 1).spaceAfter + (upto < paragraphs.length ? paragraph(upto).spaceBefore : 0)
    const last = made.columns[made.columns.length - 1].region
    // a title goes on to the next frame rather than stand at the foot of this one with nothing under it
    if (columns.length && upto === first + 1 && upto < paragraphs.length && paragraph(first).keepWithNext) {
      const after = next < region.height ? band(made.to, across(upto), next, region.height - next, upto + 1, last) : null
      if (!after?.columns[0]?.lines.length) break
    }
    columns.push(...made.columns)
    bottom = y + deepest(made.columns)
    place = made.to
    before = last
    y = next
    if (y >= region.height) break
  }
  // a frame's text stands in it as one thing
  const slack = region.height - bottom
  const shift = region.align === 'center' ? slack / 2 : region.align === 'bottom' ? slack : 0
  const down = shift > 1e-6 && !columns.some((c) => c.notes.length) ? columns.map((c) => ({ ...c, shift })) : columns
  return { columns: down, from: start, to: place, reads }
}

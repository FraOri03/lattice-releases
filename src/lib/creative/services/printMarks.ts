import { bleedBox, cropMarks, type Bleed, type BleedRect } from './bleed'

/**
 * The marks round a printed page (29.12), beside the crop marks the suite already
 * has: registration targets, colour bars and the line that says what the sheet is.
 * Geometry and ink amounts only, in points. A preview and a PDF draw the same list.
 */

export interface PrintMarkOptions {
  crop: boolean
  registration: boolean
  bars: boolean
  info: boolean
  /** A line's weight. */
  weight: number
  /** From the trim to where a crop mark starts. */
  offset: number
}

export interface PrintMarkSet {
  /** Crop marks and the arms of the targets, printed in every ink. */
  lines: { x1: number; y1: number; x2: number; y2: number }[]
  /** The circles of the targets, in every ink. */
  circles: { x: number; y: number; r: number }[]
  /** Colour patches: a square, and how much of which ink it is — by the ink's place in the list of plates. */
  patches: (BleedRect & { ink: number; tint: number })[]
  /** Where the page's description starts, on its baseline, and its size. */
  info: { x: number; y: number; size: number } | null
  /** Everything, with the bleed: the sheet the page is written on. */
  box: BleedRect
}

const LENGTH = 14.173
const TARGET = 5
const PATCH = 12
const INFO = 6

/**
 * The marks of a page whose trim and bleed are given, for a job of `plates` inks.
 * None is nearer the trim than the bleed's edge, whatever `offset` asks: a mark
 * on the artwork is a mark in the printed page.
 */
export function printMarks(trim: BleedRect, bleed: Bleed, o: PrintMarkOptions, plates = 4): PrintMarkSet {
  const outer = bleedBox(trim, bleed)
  const any = o.crop || o.registration || o.bars || o.info
  const most = Math.max(...bleed)
  // the shared marks start at the bleed's edge: what is asked for from the trim is what is left past it
  const gap = Math.max(0, o.offset - most)
  const reach = any ? gap + LENGTH : 0
  const box: BleedRect = { x: outer.x - reach, y: outer.y - reach, width: outer.width + reach * 2, height: outer.height + reach * 2 }
  const out: PrintMarkSet = { lines: [], circles: [], patches: [], info: null, box }
  if (o.crop) out.lines.push(...cropMarks(trim, [most, most, most, most], { offset: gap, length: LENGTH }))
  const mid = gap + LENGTH / 2
  if (o.registration) {
    const cx = trim.x + trim.width / 2
    const cy = trim.y + trim.height / 2
    for (const [x, y] of [
      [cx, outer.y - mid],
      [cx, outer.y + outer.height + mid],
      [outer.x - mid, cy],
      [outer.x + outer.width + mid, cy],
    ]) {
      out.circles.push({ x, y, r: TARGET * 0.6 })
      out.lines.push({ x1: x - TARGET, y1: y, x2: x + TARGET, y2: y }, { x1: x, y1: y - TARGET, x2: x, y2: y + TARGET })
    }
  }
  if (o.bars) {
    // full ink and half of it, above the page's left half, clear of the corner and of the target
    const room = trim.width / 2 - TARGET * 2
    const n = Math.min(plates * 2, Math.floor(room / PATCH))
    for (let i = 0; i < n; i++) out.patches.push({ x: trim.x + TARGET + i * PATCH, y: outer.y - mid - PATCH / 2, width: PATCH, height: PATCH, ink: i >> 1, tint: i % 2 ? 0.5 : 1 })
  }
  if (o.info) out.info = { x: trim.x + TARGET, y: outer.y + outer.height + mid + INFO / 3, size: INFO }
  return out
}

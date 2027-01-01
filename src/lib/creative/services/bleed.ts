/**
 * Bleed — "pagina al vivo" — for every environment that makes something to be
 * printed and cut (owner, 2026-11-21: "funzione core da riprendere anche in
 * forge e folio").
 *
 * A page is cut at its **trim**. Artwork that should run to the edge is drawn
 * past it, into the **bleed**, so a cut a fraction off never leaves a white
 * hairline; the printer's **crop marks** sit outside the bleed, on the lines
 * the cut follows. This module is that geometry and nothing else: the four
 * margins, the boxes they make, the usual amounts, and where the marks go.
 * How an environment stores its bleed (on each artboard, on the image, on a
 * spread) and draws it is its own business; the numbers mean the same
 * everywhere.
 *
 * Margins are in the environment's document units; the presets are in
 * millimetres and inches, as a print shop asks for them, and are converted
 * with the environment's units per millimetre (`unitsPerMm`): a vector
 * document's points (72 / 25.4), an image's pixels at its resolution (ppi / 25.4).
 */

/** Top, right, bottom, left — the order of CSS margins and of a PDF's boxes read clockwise. */
export type Bleed = readonly [number, number, number, number]

export interface BleedRect {
  x: number
  y: number
  width: number
  height: number
}

export const NO_BLEED: Bleed = [0, 0, 0, 0]

/** The amounts print shops ask for, in millimetres: none, 3 mm (Europe), ⅛ inch (US), 5 mm (large formats). */
export const BLEED_PRESETS_MM: readonly { id: string; mm: number }[] = [
  { id: 'none', mm: 0 },
  { id: '3mm', mm: 3 },
  { id: 'eighthInch', mm: 3.175 },
  { id: '5mm', mm: 5 },
]

/** A vector document's units — points — per millimetre. */
export const POINTS_PER_MM = 72 / 25.4

/** An image's pixels per millimetre at its resolution. */
export function pixelsPerMm(ppi: number): number {
  return (ppi > 0 ? ppi : 72) / 25.4
}

export function uniformBleed(value: number): Bleed {
  const v = Math.max(0, Number.isFinite(value) ? value : 0)
  return [v, v, v, v]
}

export function isUniform(bleed: Bleed, epsilon = 1e-6): boolean {
  return bleed.every((v) => Math.abs(v - bleed[0]) <= epsilon)
}

export function hasBleed(bleed: Bleed | null | undefined): boolean {
  return !!bleed && bleed.some((v) => v > 0)
}

/** A bleed with no negative or non-finite side: what a field or an old file may hand over, made usable. */
export function cleanBleed(value: unknown): Bleed {
  if (!Array.isArray(value) || value.length !== 4) return NO_BLEED
  const sides = value.map((v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0))
  return [sides[0], sides[1], sides[2], sides[3]]
}

/** One side changed; every side, while the four are linked. */
export function setBleedSide(bleed: Bleed, side: 0 | 1 | 2 | 3, value: number, linked: boolean): Bleed {
  const v = Math.max(0, Number.isFinite(value) ? value : 0)
  if (linked) return uniformBleed(v)
  const next: [number, number, number, number] = [bleed[0], bleed[1], bleed[2], bleed[3]]
  next[side] = v
  return next
}

/** A preset in millimetres as a bleed in document units. */
export function bleedFromMm(mm: number, unitsPerMm: number): Bleed {
  return uniformBleed(mm * unitsPerMm)
}

/**
 * The preset a bleed is, if it is one: to the hundredth of a millimetre, or to
 * half a unit where a unit is coarser — an image's bleed is whole pixels, so
 * 5 mm at 72 ppi is 14 px, not 14.17, and is still 5 mm.
 */
export function presetOf(bleed: Bleed, unitsPerMm: number): string | null {
  if (!isUniform(bleed)) return null
  const mm = bleed[0] / unitsPerMm
  const within = Math.max(0.01, 0.5 / unitsPerMm)
  // the nearest of those it could be: 3 mm and ⅛ in are a sixth of a millimetre apart
  let best: { id: string; off: number } | null = null
  for (const p of BLEED_PRESETS_MM) {
    const off = Math.abs(p.mm - mm)
    if (off <= within && (!best || off < best.off)) best = { id: p.id, off }
  }
  return best?.id ?? null
}

/** The trim grown by the bleed: what is printed before the cut. */
export function bleedBox(trim: BleedRect, bleed: Bleed): BleedRect {
  const [t, r, b, l] = bleed
  return { x: trim.x - l, y: trim.y - t, width: trim.width + l + r, height: trim.height + t + b }
}

/** A box shrunk by the bleed: the trim inside an image whose edges are the bleed's. */
export function trimBox(outer: BleedRect, bleed: Bleed): BleedRect {
  const [t, r, b, l] = bleed
  return { x: outer.x + l, y: outer.y + t, width: Math.max(0, outer.width - l - r), height: Math.max(0, outer.height - t - b) }
}

export interface CropMark {
  x1: number
  y1: number
  x2: number
  y2: number
}

export interface CropMarkOptions {
  /** Gap between the bleed's edge and a mark, document units. */
  offset: number
  /** A mark's length, document units. */
  length: number
}

/** The usual marks: 3 mm clear of the bleed, 5 mm long (in points, the units of a PDF page). */
export const CROP_MARKS_PT: CropMarkOptions = { offset: 3 * POINTS_PER_MM, length: 5 * POINTS_PER_MM }

/**
 * The eight crop marks of a page: two at each corner, on the trim's lines,
 * starting `offset` beyond the bleed so none of them prints on the artwork.
 */
export function cropMarks(trim: BleedRect, bleed: Bleed, options: CropMarkOptions = CROP_MARKS_PT): CropMark[] {
  const [t, r, b, l] = bleed
  const { offset, length } = options
  const left = trim.x
  const right = trim.x + trim.width
  const top = trim.y
  const bottom = trim.y + trim.height
  const out: CropMark[] = []
  // horizontal marks, beside the page, on the top and bottom trim lines
  for (const y of [top, bottom]) {
    const xl = left - l - offset
    const xr = right + r + offset
    out.push({ x1: xl - length, y1: y, x2: xl, y2: y })
    out.push({ x1: xr, y1: y, x2: xr + length, y2: y })
  }
  // vertical marks, above and below the page, on the left and right trim lines
  for (const x of [left, right]) {
    const yt = top - t - offset
    const yb = bottom + b + offset
    out.push({ x1: x, y1: yt - length, x2: x, y2: yt })
    out.push({ x1: x, y1: yb, x2: x, y2: yb + length })
  }
  return out
}

/** How far past the bleed the page must reach for its crop marks to fit. */
export function cropMarkMargin(options: CropMarkOptions = CROP_MARKS_PT): number {
  return options.offset + options.length
}

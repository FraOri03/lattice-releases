import type { FillRule } from '../../trace/geometry/path'
import { fillRings } from '../raster/vectorMask'
import { maxValue, TILE, type Depth, type TilePixels } from '../raster/tiles'
import type { SourceTile } from './types'

/**
 * Vector coverage as tiles (28.11): what shape layers and text layers draw.
 *
 * A shape's outline and a line of text are the same thing to the raster: a set
 * of **rings** (polygons of `x, y` pairs, in document pixels) filled under a
 * rule. This file is that and nothing else — coverage of rings in one tile,
 * painted — so a text layer and a shape layer are as ordinary to composite as
 * a painted one, and the curves themselves are the Core's: shapes' from the
 * shared geometry (`trace/geometry`), glyphs' from the shared text engine's
 * outlines, flattened by the code Trace flattens with.
 *
 * It is made a tile at a time, and each tile clips the rings to itself first,
 * so a shape the size of an 8000 × 8000 canvas costs the tiles it reaches, not
 * a 256 MB mask.
 */

export type Ring = readonly number[]

/** The rings' box, as `[x0, y0, x1, y1]`; null for no rings. */
export function ringsBounds(rings: readonly Ring[]): [number, number, number, number] | null {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i += 2) {
      if (ring[i] < x0) x0 = ring[i]
      if (ring[i] > x1) x1 = ring[i]
      if (ring[i + 1] < y0) y0 = ring[i + 1]
      if (ring[i + 1] > y1) y1 = ring[i + 1]
    }
  }
  return Number.isFinite(x0) ? [x0, y0, x1, y1] : null
}

/** One half-plane of Sutherland–Hodgman: the ring's part on the inside side. */
function clipHalf(pts: number[], inside: (x: number, y: number) => boolean, cut: (ax: number, ay: number, bx: number, by: number) => [number, number]): number[] {
  const out: number[] = []
  const n = pts.length / 2
  for (let i = 0; i < n; i++) {
    const ax = pts[i * 2]
    const ay = pts[i * 2 + 1]
    const bx = pts[((i + 1) % n) * 2]
    const by = pts[((i + 1) % n) * 2 + 1]
    const ain = inside(ax, ay)
    const bin = inside(bx, by)
    if (ain) out.push(ax, ay)
    if (ain !== bin) out.push(...cut(ax, ay, bx, by))
  }
  return out
}

/**
 * A ring's part inside a rectangle. The clipped ring may have edges along the
 * rectangle's sides that the original did not; they lie on the boundary, where
 * they change no winding number inside, so the fill inside is the original's.
 */
export function clipRing(ring: Ring, x0: number, y0: number, x1: number, y1: number): number[] {
  let pts = Array.from(ring)
  const atX = (x: number) => (ax: number, ay: number, bx: number, by: number): [number, number] => [x, ay + ((by - ay) * (x - ax)) / (bx - ax)]
  const atY = (y: number) => (ax: number, ay: number, bx: number, by: number): [number, number] => [ax + ((bx - ax) * (y - ay)) / (by - ay), y]
  pts = clipHalf(pts, (x) => x >= x0, atX(x0))
  if (pts.length >= 6) pts = clipHalf(pts, (x) => x <= x1, atX(x1))
  if (pts.length >= 6) pts = clipHalf(pts, (_x, y) => y >= y0, atY(y0))
  if (pts.length >= 6) pts = clipHalf(pts, (_x, y) => y <= y1, atY(y1))
  return pts
}

/**
 * Coverage of `rings` in one tile, 0..1, `TILE × TILE` row by row, or null where
 * the rings do not reach it. `span` is the tile's scale: a tile of mip level `n`
 * covers `2ⁿ` document pixels a side per pixel of its own.
 */
export function coverageTile(rings: readonly Ring[], rule: FillRule, tx: number, ty: number, span: number): Float32Array | null {
  const ox = tx * TILE * span
  const oy = ty * TILE * span
  const reach = TILE * span
  const kept: number[][] = []
  for (const ring of rings) {
    if (ring.length < 6) continue
    // a ring that does not reach the tile adds nothing to it, and is not clipped
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (let i = 0; i < ring.length; i += 2) {
      if (ring[i] < x0) x0 = ring[i]
      if (ring[i] > x1) x1 = ring[i]
      if (ring[i + 1] < y0) y0 = ring[i + 1]
      if (ring[i + 1] > y1) y1 = ring[i + 1]
    }
    if (x1 < ox - span || x0 > ox + reach + span || y1 < oy - span || y0 > oy + reach + span) continue
    const clipped = clipRing(ring, ox - span, oy - span, ox + reach + span, oy + reach + span)
    if (clipped.length < 6) continue
    // into the tile's own pixels
    for (let i = 0; i < clipped.length; i += 2) {
      clipped[i] = (clipped[i] - ox) / span
      clipped[i + 1] = (clipped[i + 1] - oy) / span
    }
    kept.push(clipped)
  }
  if (!kept.length) return null
  const region = fillRings(kept, rule)
  const { rect, data } = region
  if (rect.width <= 0 || rect.height <= 0) return null
  const out = new Float32Array(TILE * TILE)
  let any = false
  for (let y = Math.max(0, rect.y); y < Math.min(TILE, rect.y + rect.height); y++) {
    for (let x = Math.max(0, rect.x); x < Math.min(TILE, rect.x + rect.width); x++) {
      const v = data[(y - rect.y) * rect.width + (x - rect.x)]
      if (v > 0) {
        out[y * TILE + x] = v
        any = true
      }
    }
  }
  return any ? out : null
}

/** A paint's pixel at a position in the tile, as straight RGBA values at the document's depth. */
function paintAt(paint: SourceTile, i: number): [number, number, number, number] {
  if (!paint) return [0, 0, 0, 0]
  if ('uniform' in paint) return [paint.uniform[0], paint.uniform[1], paint.uniform[2], paint.uniform[3]]
  return [paint.pixels[i * 4], paint.pixels[i * 4 + 1], paint.pixels[i * 4 + 2], paint.pixels[i * 4 + 3]]
}

function newPixels(depth: Depth): TilePixels {
  return depth === 16 ? new Uint16Array(TILE * TILE * 4) : new Uint8ClampedArray(TILE * TILE * 4)
}

/** A paint through a coverage: the paint's colour, its alpha times the coverage. Null where nothing is drawn. */
export function paintedTile(coverage: Float32Array, paint: SourceTile, depth: Depth): SourceTile {
  if (paint === undefined) return undefined
  if (paint === null) return null
  const px = newPixels(depth)
  let any = false
  for (let i = 0; i < TILE * TILE; i++) {
    const c = coverage[i]
    if (c <= 0) continue
    const [r, g, b, a] = paintAt(paint, i)
    const alpha = Math.round(a * c)
    if (alpha <= 0) continue
    px[i * 4] = r
    px[i * 4 + 1] = g
    px[i * 4 + 2] = b
    px[i * 4 + 3] = alpha
    any = true
  }
  return any ? { pixels: px } : null
}

/** `over` drawn on `under`, as source-over on straight alpha: a stroke on its shape's fill. */
export function overTile(over: SourceTile, under: SourceTile, depth: Depth): SourceTile {
  if (over === undefined || under === undefined) return undefined
  if (!over) return under
  if (!under) return over
  const max = maxValue(depth)
  const px = newPixels(depth)
  for (let i = 0; i < TILE * TILE; i++) {
    const [sr, sg, sb, sa] = paintAt(over, i)
    const [dr, dg, db, da] = paintAt(under, i)
    const a = sa / max
    const b = da / max
    const alpha = a + b * (1 - a)
    if (alpha <= 0) continue
    px[i * 4] = Math.round((sr * a + dr * b * (1 - a)) / alpha)
    px[i * 4 + 1] = Math.round((sg * a + dg * b * (1 - a)) / alpha)
    px[i * 4 + 2] = Math.round((sb * a + db * b * (1 - a)) / alpha)
    px[i * 4 + 3] = Math.round(alpha * max)
  }
  return { pixels: px }
}

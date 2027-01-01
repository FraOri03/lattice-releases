import { flattenGeometry, type FillRule, type PathGeometry } from '../../trace/geometry/path'
import { maskToMap, newMask, trim, type MaskRegion } from './mask'
import { writeRegion, type TileInterner } from './region'
import { maxValue, TILE, type Depth, type PixelRect, type TilePixels } from './tiles'
import type { LayerMask, TileMap, VectorMaskSource } from '../model/types'

/**
 * A path as a mask (28.4).
 *
 * A vector mask is the shared vector geometry (`trace/geometry/path.ts`, the
 * Core's path model — anchors with handles, flattened by the code Trace
 * flattens with) filled into the one representation every mask has: a
 * one-channel tile map at the document's depth. The path is the source and the
 * tiles are what it draws, made again whenever the path changes, in the same
 * step; compositing, feather, density, apply and the rest see a mask like any
 * other and need not know where it came from.
 *
 * Coverage is by 4 × 4 sub-samples per pixel along each sub-scanline's edge
 * table, as a lasso's polygon is, by the non-zero or the even-odd rule. Curves
 * are flattened to a quarter of a pixel.
 */

const SS = 4
/** The flattening tolerance in document pixels: a quarter, well under what 4 × 4 coverage can show. */
const TOLERANCE = 0.25

/** Rings of `x, y` pairs filled together under a rule: holes, islands and overlaps as the rule says. */
export function fillRings(rings: readonly (readonly number[])[], rule: FillRule, antialias = true): MaskRegion {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const ring of rings) {
    if (ring.length < 6) continue
    for (let i = 0; i < ring.length; i += 2) {
      x0 = Math.min(x0, ring[i])
      x1 = Math.max(x1, ring[i])
      y0 = Math.min(y0, ring[i + 1])
      y1 = Math.max(y1, ring[i + 1])
    }
  }
  if (!Number.isFinite(x0)) return newMask({ x: 0, y: 0, width: 0, height: 0 })
  const rect: PixelRect = { x: Math.floor(x0), y: Math.floor(y0), width: Math.ceil(x1) - Math.floor(x0) + 1, height: Math.ceil(y1) - Math.floor(y0) + 1 }
  const m = newMask(rect)
  const n = antialias ? SS : 1
  const edges: { x0: number; y0: number; x1: number; y1: number; dir: number }[] = []
  for (const ring of rings) {
    const count = ring.length / 2
    if (count < 3) continue
    for (let i = 0; i < count; i++) {
      const ax = ring[i * 2]
      const ay = ring[i * 2 + 1]
      const bx = ring[((i + 1) % count) * 2]
      const by = ring[((i + 1) % count) * 2 + 1]
      if (ay === by) continue
      edges.push(ay < by ? { x0: ax, y0: ay, x1: bx, y1: by, dir: 1 } : { x0: bx, y0: by, x1: ax, y1: ay, dir: -1 })
    }
  }
  const cover = new Float32Array(rect.width)
  const crossings: { x: number; dir: number }[] = []
  for (let py = 0; py < rect.height; py++) {
    cover.fill(0)
    for (let sy = 0; sy < n; sy++) {
      const yy = rect.y + py + (sy + 0.5) / n
      crossings.length = 0
      for (const e of edges) {
        if (yy < e.y0 || yy >= e.y1) continue
        crossings.push({ x: e.x0 + ((yy - e.y0) / (e.y1 - e.y0)) * (e.x1 - e.x0), dir: e.dir })
      }
      if (crossings.length < 2) continue
      crossings.sort((a, b) => a.x - b.x)
      let winding = 0
      for (let k = 0; k < crossings.length - 1; k++) {
        winding += crossings[k].dir
        const inside = rule === 'evenodd' ? (k + 1) % 2 === 1 : winding !== 0
        if (!inside) continue
        const xa = crossings[k].x - rect.x
        const xb = crossings[k + 1].x - rect.x
        const sa = Math.max(0, Math.ceil(xa * n - 0.5))
        const sb = Math.min(rect.width * n, Math.ceil(xb * n - 0.5))
        for (let s = sa; s < sb; s++) cover[(s / n) | 0] += 1
      }
    }
    const total = n * n
    for (let px = 0; px < rect.width; px++) m.data[py * rect.width + px] = Math.min(1, cover[px] / total)
  }
  return trim(m)
}

/** The path's coverage as a mask region, curves flattened. */
export function geometryRegion(geometry: PathGeometry, rule: FillRule): MaskRegion {
  const rings = flattenGeometry(geometry, TOLERANCE).map((p) => p.pts)
  return fillRings(rings, rule)
}

/** Does the geometry have anything to fill: a subpath of at least two anchors. */
export function hasShape(geometry: PathGeometry): boolean {
  return geometry.subpaths.some((sp) => sp.pts.length >= 12)
}

/**
 * The mask a vector source draws, over a canvas: the tiles and the value an
 * absent tile holds. With no shape the mask reveals everything, as a new vector
 * mask does before the first path is drawn — the picture changes when there is
 * something to cut.
 */
export function rasterizeVectorMask(
  source: VectorMaskSource,
  canvas: { width: number; height: number },
  depth: Depth,
  intern: TileInterner,
  resolver: { pixels(id: string): TilePixels | null },
): Pick<LayerMask, 'tiles' | 'background'> {
  if (!hasShape(source.geometry)) return { tiles: {}, background: 1 }
  const region = geometryRegion(source.geometry, source.rule)
  const clipped = clip(region, canvas)
  if (!source.invert) return { tiles: maskToMap(clipped, depth, intern), background: 0 }
  // inverted: shown outside the path, so an absent tile is 1 and the path's own tiles hold one minus its coverage
  const max = maxValue(depth)
  const tiles: TileMap = (() => {
    if (!clipped.rect.width || !clipped.rect.height) return {}
    const x0 = Math.floor(clipped.rect.x / TILE) * TILE
    const y0 = Math.floor(clipped.rect.y / TILE) * TILE
    const x1 = Math.min(Math.ceil((clipped.rect.x + clipped.rect.width) / TILE) * TILE, Math.ceil(canvas.width / TILE) * TILE)
    const y1 = Math.min(Math.ceil((clipped.rect.y + clipped.rect.height) / TILE) * TILE, Math.ceil(canvas.height / TILE) * TILE)
    const rect: PixelRect = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
    const px: TilePixels = depth === 16 ? new Uint16Array(rect.width * rect.height) : new Uint8ClampedArray(rect.width * rect.height)
    px.fill(max)
    for (let y = 0; y < clipped.rect.height; y++) {
      for (let x = 0; x < clipped.rect.width; x++) {
        const dx = clipped.rect.x + x - rect.x
        const dy = clipped.rect.y + y - rect.y
        px[dy * rect.width + dx] = Math.round((1 - clipped.data[y * clipped.rect.width + x]) * max)
      }
    }
    const written = writeRegion({}, rect, px, depth, 1, resolver, intern, max)
    return written ? written.map : {}
  })()
  return { tiles, background: 1 }
}

function clip(m: MaskRegion, canvas: { width: number; height: number }): MaskRegion {
  const r = m.rect
  const x0 = Math.max(0, r.x)
  const y0 = Math.max(0, r.y)
  const x1 = Math.min(canvas.width, r.x + r.width)
  const y1 = Math.min(canvas.height, r.y + r.height)
  if (x1 <= x0 || y1 <= y0) return newMask({ x: 0, y: 0, width: 0, height: 0 })
  const out = newMask({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 })
  for (let y = y0; y < y1; y++) out.data.set(m.data.subarray((y - r.y) * r.width + (x0 - r.x), (y - r.y) * r.width + (x1 - r.x)), (y - y0) * (x1 - x0))
  return out
}


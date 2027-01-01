import { linearToSrgb } from '../../../services/color'
import { gaussianBlur } from '../raster/blur'
import { maxValue, newTilePixels, parseTileKey, TILE, type Depth, type TilePixels } from '../raster/tiles'
import type { TileMap } from '../model/types'
import type { RetouchSource } from './source'

/**
 * Frequency separation (28.7): a layer split into two that add back up to it.
 *
 * Not a retouching button — the workflow a layer stack enables (#165): the
 * **low** layer is the picture blurred (tone and colour), the **high** layer
 * what the blur took away (texture), stored around mid-grey and blended in
 * Linear Light. Linear Light computes `low + 2·high − 1`, and high is
 * `(original − low + 1) / 2`, so the two give the original back: tone can then
 * be evened on one layer with a soft brush without smearing pores, and
 * texture repaired on the other without shifting colour.
 *
 * Both are computed in the document's working space, tile by tile with a
 * margin as wide as the blur reaches, so a large image never needs one
 * whole-canvas buffer. At 8 bits the round trip is exact to within two
 * levels (the high layer is quantised and then doubled); at 16 bits to a
 * fraction of one. For opaque layers: in transparent areas there is no
 * texture to separate.
 */

export function separateFrequencies(opts: {
  source: RetouchSource
  /** The tiles to split: the layer's own. */
  tiles: TileMap
  depth: Depth
  linear: boolean
  radius: number
  intern: (px: TilePixels, depth: Depth, channels: 4) => string | null
}): { low: TileMap; high: TileMap } {
  const { source, depth, linear, radius } = opts
  const max = maxValue(depth)
  const encode = (v: number) => Math.round(Math.min(1, Math.max(0, linear ? linearToSrgb(v) : v)) * max)
  const pad = Math.ceil(radius * 3) + 2
  const low: Record<string, string> = {}
  const high: Record<string, string> = {}
  for (const key of Object.keys(opts.tiles)) {
    const [tx, ty] = parseTileKey(key)
    const ox = tx * TILE
    const oy = ty * TILE
    // the tile and the margin the blur reaches, inside the canvas
    const x0 = Math.max(0, ox - pad)
    const y0 = Math.max(0, oy - pad)
    const x1 = Math.min(source.width, ox + TILE + pad)
    const y1 = Math.min(source.height, oy + TILE + pad)
    if (x1 <= x0 || y1 <= y0) continue
    const rect = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
    const px = source.read(rect)
    const pre = new Float32Array(px.length)
    for (let i = 0; i < px.length; i += 4) {
      const a = px[i + 3]
      pre[i] = px[i] * a
      pre[i + 1] = px[i + 1] * a
      pre[i + 2] = px[i + 2] * a
      pre[i + 3] = a
    }
    const blurred = gaussianBlur(pre, rect.width, rect.height, 4, radius)
    const lo = newTilePixels(depth, 4)
    const hi = newTilePixels(depth, 4)
    const w = Math.min(TILE, source.width - ox)
    const h = Math.min(TILE, source.height - oy)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const s = ((oy + y - y0) * rect.width + (ox + x - x0)) * 4
        const d = (y * TILE + x) * 4
        const a = blurred[s + 3]
        const alpha = px[s + 3]
        for (let c = 0; c < 3; c++) {
          const l = a > 0 ? blurred[s + c] / a : 0
          lo[d + c] = encode(l)
          hi[d + c] = encode((px[s + c] - l + 1) / 2)
        }
        lo[d + 3] = Math.round(Math.min(1, a) * max)
        hi[d + 3] = Math.round(alpha * max)
      }
    }
    const l = opts.intern(lo, depth, 4)
    const hh = opts.intern(hi, depth, 4)
    if (l) low[key] = l
    if (hh) high[key] = hh
  }
  return { low, high }
}

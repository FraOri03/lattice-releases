import { linearToSrgb } from '../../../services/color'
import { decodeTable, type TileResolver } from '../raster/composite'
import { maxValue, newTilePixels, parseTileId, TILE, tileKey, tilesInRect, type Depth, type PixelRect, type TilePixels } from '../raster/tiles'
import type { TileMap } from '../model/types'

/**
 * Writing a retouch into a layer (28.7): colours computed in the working
 * space (a heal, a fill, a red-eye fix), laid over the layer's own pixels by
 * a coverage — the selection's softness, a pupil's feathered edge — with the
 * same source-over the painter uses, encoded back at the document's depth.
 * On an empty layer the result is the colours with the coverage as alpha:
 * over what it was computed from, it shows exactly the retouch.
 */

export interface TileChange {
  key: string
  before: string | null
  after: string | null
}

export interface RegionWrite {
  map: TileMap
  depth: Depth
  linear: boolean
  rect: PixelRect
  /** Straight working-space RGBA, `rect.width × rect.height`. */
  color: Float32Array
  /** 0..1 per pixel: how much of the colour lands. */
  coverage: Float32Array
}

/**
 * The tiles the write changes. Null when a tile it needs is not in memory —
 * the caller loads the layer's tiles in the rectangle first.
 */
export function composeRegion(w: RegionWrite, resolver: TileResolver, intern: (px: TilePixels, depth: Depth, channels: 4) => string | null): { changes: TileChange[]; map: TileMap } | null {
  const max = maxValue(w.depth)
  const inv = 1 / max
  const decode = decodeTable(w.depth, w.linear)
  const encode = (v: number) => Math.round(Math.min(1, Math.max(0, w.linear ? linearToSrgb(v) : v)) * max)
  const changes: TileChange[] = []
  const map: Record<string, string> = { ...w.map }
  for (const { tx, ty } of tilesInRect(w.rect)) {
    const key = tileKey(tx, ty)
    const id = w.map[key]
    let out: TilePixels
    if (!id) out = newTilePixels(w.depth, 4)
    else {
      const info = parseTileId(id)
      if (info?.uniform) {
        out = newTilePixels(w.depth, 4)
        const v = info.value ?? []
        for (let i = 0; i < out.length; i += 4) out.set(v, i)
      } else {
        const px = resolver.pixels(id)
        if (!px) return null
        out = px.slice()
      }
    }
    const ox = tx * TILE
    const oy = ty * TILE
    const x0 = Math.max(w.rect.x, ox)
    const y0 = Math.max(w.rect.y, oy)
    const x1 = Math.min(w.rect.x + w.rect.width, ox + TILE)
    const y1 = Math.min(w.rect.y + w.rect.height, oy + TILE)
    let touched = false
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const s = (y - w.rect.y) * w.rect.width + (x - w.rect.x)
        const k = w.coverage[s] * w.color[s * 4 + 3]
        if (k <= 0) continue
        const i = ((y - oy) * TILE + (x - ox)) * 4
        const da = out[i + 3] * inv
        const oa = k + da * (1 - k)
        if (oa <= 0) continue
        const mix = (c: number, d: number) => (c * k + d * da * (1 - k)) / oa
        out[i] = encode(mix(w.color[s * 4], decode[out[i]]))
        out[i + 1] = encode(mix(w.color[s * 4 + 1], decode[out[i + 1]]))
        out[i + 2] = encode(mix(w.color[s * 4 + 2], decode[out[i + 2]]))
        out[i + 3] = Math.round(oa * max)
        touched = true
      }
    }
    if (!touched) continue
    // a tile left wholly transparent is no tile at all
    const after = intern(out, w.depth, 4)
    if (after === (id ?? null)) continue
    changes.push({ key, before: id ?? null, after })
    if (after) map[key] = after
    else delete map[key]
  }
  return { changes, map }
}

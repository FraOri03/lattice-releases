import type { ForgePayload, TileMap } from '../model/types'
import { compositeTile, type TileResolver } from './composite'
import { maxValue, parseTileId, TILE, tileKey } from './tiles'

/**
 * Reading pixels one at a time across tiles (28.2): what a magic wand, a
 * colour range or a live-wire walks. A tile is decoded once into straight
 * floats and kept while the walk lasts — of one layer, or of the picture as
 * composited ("sample all layers").
 *
 * `get` returns false when the tile is not resident; the caller ensures the
 * layer's tiles first, and a merged source composites from whatever is there.
 */
export interface PixelSource {
  readonly width: number
  readonly height: number
  /** Straight RGBA in 0..1 into `out`; false outside the canvas or while a tile is not here. */
  get(x: number, y: number, out: Float32Array): boolean
}

/** Tiles decoded and kept during a walk: a megabyte each, and a whole 8000 × 8000 picture would be a gigabyte. */
const KEPT_TILES = 96

class TiledSource implements PixelSource {
  private readonly cache = new Map<number, Float32Array | null>()
  // a walk stays in one tile for hundreds of pixels at a time: no lookup for those
  private lastTx = -1
  private lastTy = -1
  private lastTile: Float32Array | null = null

  constructor(
    readonly width: number,
    readonly height: number,
    private readonly tile: (tx: number, ty: number) => Float32Array | null,
  ) {}

  private fetch(tx: number, ty: number): Float32Array | null {
    const key = ty * 65536 + tx
    let t = this.cache.get(key)
    if (t === undefined) {
      t = this.tile(tx, ty)
      if (this.cache.size >= KEPT_TILES) this.cache.delete(this.cache.keys().next().value as number)
      this.cache.set(key, t)
    }
    return t
  }

  get(x: number, y: number, out: Float32Array): boolean {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return false
    const tx = (x / TILE) | 0
    const ty = (y / TILE) | 0
    if (tx !== this.lastTx || ty !== this.lastTy) {
      this.lastTile = this.fetch(tx, ty)
      this.lastTx = tx
      this.lastTy = ty
    }
    const t = this.lastTile
    if (!t) {
      out[0] = out[1] = out[2] = out[3] = 0
      return true
    }
    const i = ((y - ty * TILE) * TILE + (x - tx * TILE)) * 4
    out[0] = t[i]
    out[1] = t[i + 1]
    out[2] = t[i + 2]
    out[3] = t[i + 3]
    return true
  }
}

/** One layer's pixels. Absent tiles read as transparent. */
export function layerSource(map: TileMap, payload: ForgePayload, resolver: TileResolver): PixelSource {
  const max = maxValue(payload.depth)
  return new TiledSource(payload.canvas.width, payload.canvas.height, (tx, ty) => {
    const id = map[tileKey(tx, ty)]
    if (!id) return null
    const info = parseTileId(id)
    if (!info) return null
    const out = new Float32Array(TILE * TILE * 4)
    if (info.uniform) {
      const v = (info.value ?? []).map((c) => c / max)
      for (let i = 0; i < out.length; i += 4) out.set(v, i)
      return out
    }
    const px = resolver.pixels(id)
    if (!px) return null
    for (let i = 0; i < out.length; i++) out[i] = px[i] / max
    return out
  })
}

/** The picture as composited, every visible layer — "sample all layers". */
export function mergedSource(payload: ForgePayload, resolver: TileResolver): PixelSource {
  return new TiledSource(payload.canvas.width, payload.canvas.height, (tx, ty) => {
    const { pixels } = compositeTile(payload, resolver, { tx, ty })
    // premultiplied working floats → straight
    for (let i = 0; i < pixels.length; i += 4) {
      const a = pixels[i + 3]
      if (a > 0) {
        pixels[i] /= a
        pixels[i + 1] /= a
        pixels[i + 2] /= a
      }
    }
    return pixels
  })
}

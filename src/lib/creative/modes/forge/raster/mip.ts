import type { TileMap } from '../model/types'
import { isUniformId, maxValue, newTilePixels, TILE, tileKey, type Channels, type Depth, type TilePixels } from './tiles'
import type { TileStore } from './tileStore'

/**
 * Mip levels (28.1): what a zoomed-out view draws.
 *
 * At a fit zoom an 8000 × 8000 document is about 1000 pixels across on
 * screen; drawing it from full-resolution tiles would sample 64 texels for
 * every pixel shown and upload all of them. Each level halves the previous
 * one with a 2 × 2 box filter in premultiplied alpha (so a transparent edge
 * does not darken), and a level's tile is a *derived* tile in the store: named
 * by its content like any other, never written, let go by the same rule as any
 * other when memory is needed — it can always be made again.
 *
 * Levels are made on demand, from the four tiles below, and remembered by the
 * ids of those four. An edit that changes one tile at level 0 therefore makes
 * new tiles only along its own chain upwards; every other tile of every level
 * is found again by the same four ids.
 *
 * A name stays known when the pixels are let go (28.15). What a view needs each
 * frame is mostly names — a projection already on the GPU is kept by them — and
 * a view of a large image has more tiles under it than the budget holds, so
 * needing the pixels to have the name made and lost the same levels for ever.
 * `pixels` makes one again when its pixels really are asked for.
 */

const CACHE_LIMIT = 60_000
/**
 * How many tiles a level may have on their way from storage at once. A view of
 * a large image needs more than the budget holds; asking for all of them at
 * once lets the first go before the last arrive, and then asks again.
 */
const LOADS_AT_ONCE = 64

function downsample(children: readonly (TilePixels | null)[], depth: Depth, channels: Channels, background: number): TilePixels {
  const out = newTilePixels(depth, channels)
  const half = TILE >> 1
  if (channels === 1) {
    for (let q = 0; q < 4; q++) {
      const src = children[q]
      const ox = (q & 1) * half
      const oy = (q >> 1) * half
      for (let y = 0; y < half; y++) {
        for (let x = 0; x < half; x++) {
          const o = (oy + y) * TILE + ox + x
          if (!src) {
            out[o] = background
            continue
          }
          const s = y * 2 * TILE + x * 2
          out[o] = (src[s] + src[s + 1] + src[s + TILE] + src[s + TILE + 1] + 2) >> 2
        }
      }
    }
    return out
  }
  for (let q = 0; q < 4; q++) {
    const src = children[q]
    if (!src) continue
    const ox = (q & 1) * half
    const oy = (q >> 1) * half
    for (let y = 0; y < half; y++) {
      for (let x = 0; x < half; x++) {
        const s0 = (y * 2 * TILE + x * 2) * 4
        const s1 = s0 + 4
        const s2 = s0 + TILE * 4
        const s3 = s2 + 4
        const a0 = src[s0 + 3]
        const a1 = src[s1 + 3]
        const a2 = src[s2 + 3]
        const a3 = src[s3 + 3]
        const sa = a0 + a1 + a2 + a3
        if (sa === 0) continue
        const o = ((oy + y) * TILE + ox + x) * 4
        // equal alphas (an opaque photograph, mostly): the weighted mean is the plain one, and the same number
        if (a0 === a1 && a0 === a2 && a0 === a3) {
          out[o] = (src[s0] + src[s1] + src[s2] + src[s3] + 2) >> 2
          out[o + 1] = (src[s0 + 1] + src[s1 + 1] + src[s2 + 1] + src[s3 + 1] + 2) >> 2
          out[o + 2] = (src[s0 + 2] + src[s1 + 2] + src[s2 + 2] + src[s3 + 2] + 2) >> 2
          out[o + 3] = a0
          continue
        }
        out[o] = Math.round((src[s0] * a0 + src[s1] * a1 + src[s2] * a2 + src[s3] * a3) / sa)
        out[o + 1] = Math.round((src[s0 + 1] * a0 + src[s1 + 1] * a1 + src[s2 + 1] * a2 + src[s3 + 1] * a3) / sa)
        out[o + 2] = Math.round((src[s0 + 2] * a0 + src[s1 + 2] * a1 + src[s2 + 2] * a2 + src[s3 + 2] * a3) / sa)
        out[o + 3] = Math.round(sa / 4)
      }
    }
  }
  return out
}

interface Recipe {
  key: string
  children: readonly (string | null)[]
  depth: Depth
  channels: Channels
  background: number
}

export class MipPyramid {
  private readonly cache = new Map<string, string | null>()
  /** What each level's tile was made from: one let go can be made again by its name alone. */
  private readonly recipes = new Map<string, Recipe>()
  /** When this frame's time for making levels is up; never, outside a frame. */
  private deadline = Infinity

  constructor(private readonly store: TileStore) {}

  /**
   * A frame gives levels a share of its time, and draws what it has: the rest
   * is `undefined`, as tiles on their way are, and the next frame goes on. A
   * large image's first view is thousands of tiles' work, and the view has to
   * keep moving while it happens.
   */
  beginFrame(ms: number): void {
    this.deadline = performance.now() + ms
  }

  endFrame(): void {
    this.deadline = Infinity
  }

  /**
   * The id of tile (tx, ty) of `map` at `level`; `null` when it is absent
   * (transparent, or the mask's background), `undefined` when a tile it is
   * made from is not resident yet — it is being sent for, and asking again
   * once the store says tiles arrived gives the answer.
   *
   * `background` is what an absent tile means: `null` for an RGBA layer
   * (transparent), the mask's background value otherwise.
   */
  idAt(map: TileMap, tx: number, ty: number, level: number, depth: Depth, channels: Channels, background: number | null = null): string | null | undefined {
    if (level <= 0) return map[tileKey(tx, ty)] ?? null
    const children = [
      this.idAt(map, tx * 2, ty * 2, level - 1, depth, channels, background),
      this.idAt(map, tx * 2 + 1, ty * 2, level - 1, depth, channels, background),
      this.idAt(map, tx * 2, ty * 2 + 1, level - 1, depth, channels, background),
      this.idAt(map, tx * 2 + 1, ty * 2 + 1, level - 1, depth, channels, background),
    ]
    if (children.some((c) => c === undefined)) return undefined
    if (children.every((c) => c === null)) return null
    // four of the same uniform tile are that tile, at any level
    if (children[0] && isUniformId(children[0]) && children.every((c) => c === children[0])) return children[0]
    const key = `${level}|${channels}|${background ?? '-'}|${children.join('|')}`
    const known = this.cache.get(key)
    if (known !== undefined) return known
    const pixels = this.read(children as readonly (string | null)[])
    if (pixels === undefined) return undefined
    // one that cannot be had: nothing is remembered, and the document says what it lost
    if (pixels === null) return null
    const bg = background === null ? 0 : Math.round(background * maxValue(depth))
    const id = this.store.internDerived(downsample(pixels, depth, channels, bg), depth, channels)
    this.madeFrom(children as readonly (string | null)[])
    if (this.cache.size > CACHE_LIMIT) this.clear()
    this.cache.set(key, id)
    if (id && !isUniformId(id)) this.recipes.set(id, { key, children: children as readonly (string | null)[], depth, channels, background: bg })
    return id
  }

  /**
   * The pixels of any tile this pyramid has named, as `TileResolver` asks; null
   * while they are not here, and being seen to. A level's tile that was let go
   * is made again from its four, with the same limits as making it the first time.
   */
  pixels(id: string): TilePixels | null {
    const recipe = this.recipes.get(id)
    if (!recipe || this.store.has(id)) return this.store.pixels(id)
    const pixels = this.read(recipe.children)
    if (pixels === null) {
      // one of its four went missing since it was made: it cannot be made again, and next time its name says so
      this.cache.delete(recipe.key)
      this.recipes.delete(id)
    }
    if (!pixels) return null
    this.store.internDerived(downsample(pixels, recipe.depth, recipe.channels, recipe.background), recipe.depth, recipe.channels)
    this.madeFrom(recipe.children)
    return this.store.pixels(id)
  }

  /**
   * A view of a large image reads more tiles than the budget holds. Left to
   * plain recency, what stays at the end is the last few levels and what they
   * were made from, and a surface that comes back (an environment switched and
   * back) finds half its levels gone, each sixteen tiles' reading away.
   */
  private madeFrom(children: readonly (string | null)[]): void {
    for (const id of children) if (id) this.store.letGoFirst(id)
  }

  /**
   * The pixels of four children: undefined while they are on their way or this
   * frame's time is up, null when one of them cannot be had at all.
   */
  private read(children: readonly (string | null)[]): (TilePixels | null)[] | null | undefined {
    const pixels: (TilePixels | null)[] = []
    let waiting = false
    for (const id of children) {
      if (!id) {
        pixels.push(null)
        continue
      }
      // all four together: asked for one by one, the first can be let go before the fourth is here
      if (!this.store.isReady(id) && !this.store.isMissing(id) && this.store.loading >= LOADS_AT_ONCE) {
        waiting = true
        continue
      }
      const px = this.pixels(id)
      if (px) pixels.push(px)
      else if (this.store.isMissing(id)) return null
      else waiting = true
    }
    return waiting || performance.now() > this.deadline ? undefined : pixels
  }

  clear(): void {
    this.cache.clear()
    this.recipes.clear()
  }
}

/** The mip level a view at `scale` (screen pixels per document pixel) draws from. */
export function levelForScale(scale: number, maxLevel: number): number {
  if (scale >= 0.5) return 0
  return Math.max(0, Math.min(maxLevel, Math.floor(Math.log2(1 / scale))))
}

/** The highest level worth having: the one at which the whole canvas fits in one tile. */
export function maxLevelFor(width: number, height: number): number {
  let level = 0
  while (Math.max(width, height) / (1 << level) > TILE && level < 12) level++
  return level
}

export { downsample as downsampleTiles }

import type { SmartSpec, TileMap } from '../model/types'
import { hashString } from '../raster/hash'
import { maxLevelFor } from '../raster/mip'
import { applyH, invertH, type Homography } from '../raster/transform'
import { isUniformId, maxValue, newTilePixels, parseTileId, TILE, tileKey, tilesAcross, type Depth, type PixelRect, type TilePixels } from '../raster/tiles'
import type { SourceTile } from './types'

/**
 * Smart object tiles (28.3): a tile of the document drawn from a smart
 * object's rendition through its matrix.
 *
 * The rendition is never resampled into the document. Each destination pixel
 * is mapped back to the rendition (`matrix⁻¹`) and read there, so every
 * transform is resampled once, from the original — a hundred nudges are one
 * matrix — and a zoomed-out view reads a mip level of the rendition chosen by
 * how much it is being shrunk, so shrinking is filtered and not point-sampled.
 * Magnified, it reads the rendition bicubically; otherwise bilinearly. An
 * integer translation lands on texel centres, and is an exact copy.
 *
 * Interpolation is in premultiplied values, so a transparent edge does not
 * darken what it blends with.
 */

export interface SmartEnv {
  depth: Depth
  canvas: { width: number; height: number }
  resolver: { pixels(id: string): TilePixels | null }
  /** False where `idAt` cannot serve a mip level of the rendition (the reference compositor): shrinking then averages samples. */
  levels?: boolean
  /** The id of a map's tile at (tx, ty) of `level` (a mip level of the rendition); undefined while it cannot be known. */
  idAt(map: TileMap, tx: number, ty: number, level: number, channels: 1 | 4, background: number | null): string | null | undefined
}

const STAMPS = new WeakMap<TileMap, string>()

/** What a rendition is, by its tiles: part of the key of every tile drawn from it. */
function rasterStamp(raster: TileMap): string {
  let stamp = STAMPS.get(raster)
  if (stamp === undefined) {
    stamp = hashString(
      Object.keys(raster)
        .sort()
        .map((k) => `${k}=${raster[k]}`)
        .join(';'),
    )
    STAMPS.set(raster, stamp)
  }
  return stamp
}

export function smartKey(smart: SmartSpec): string {
  return `${smart.matrix.map((n) => Math.round(n * 1e6) / 1e6).join(',')}|${rasterStamp(smart.raster)}|${smart.width}x${smart.height}`
}

/** The rendition's rectangle, as placed in the document: the box of its four corners through the matrix. */
export function smartBounds(smart: SmartSpec): PixelRect {
  const corners = [applyH(smart.matrix, 0, 0), applyH(smart.matrix, smart.width, 0), applyH(smart.matrix, smart.width, smart.height), applyH(smart.matrix, 0, smart.height)]
  const xs = corners.map((c) => c.x)
  const ys = corners.map((c) => c.y)
  const x = Math.floor(Math.min(...xs))
  const y = Math.floor(Math.min(...ys))
  return { x, y, width: Math.ceil(Math.max(...xs)) - x, height: Math.ceil(Math.max(...ys)) - y }
}

/** Source pixels per document pixel at a point: the square root of the Jacobian of the inverse, where the map is projective. */
function scaleAt(inv: Homography, x: number, y: number): number {
  const w = inv[6] * x + inv[7] * y + inv[8]
  const u = inv[0] * x + inv[1] * y + inv[2]
  const v = inv[3] * x + inv[4] * y + inv[5]
  const dudx = (inv[0] * w - u * inv[6]) / (w * w)
  const dudy = (inv[1] * w - u * inv[7]) / (w * w)
  const dvdx = (inv[3] * w - v * inv[6]) / (w * w)
  const dvdy = (inv[4] * w - v * inv[7]) / (w * w)
  return Math.sqrt(Math.abs(dudx * dvdy - dudy * dvdx))
}

/** The level-0 tiles of the rendition a document tile reads: what to have in memory before asking for it. */
export function smartSourceIds(smart: SmartSpec, tx: number, ty: number, level: number): string[] {
  const inv = invertH(smart.matrix)
  if (!inv) return []
  const span = 1 << level
  const x0 = tx * TILE * span
  const y0 = ty * TILE * span
  const x1 = x0 + TILE * span
  const y1 = y0 + TILE * span
  const pts = [applyH(inv, x0, y0), applyH(inv, x1, y0), applyH(inv, x1, y1), applyH(inv, x0, y1)]
  const margin = 4 * Math.max(1, scaleAt(inv, (x0 + x1) / 2, (y0 + y1) / 2))
  const minU = Math.max(0, Math.floor((Math.min(...pts.map((p) => p.x)) - margin) / TILE))
  const maxU = Math.min(tilesAcross(smart.width) - 1, Math.floor((Math.max(...pts.map((p) => p.x)) + margin) / TILE))
  const minV = Math.max(0, Math.floor((Math.min(...pts.map((p) => p.y)) - margin) / TILE))
  const maxV = Math.min(tilesAcross(smart.height) - 1, Math.floor((Math.max(...pts.map((p) => p.y)) + margin) / TILE))
  const out: string[] = []
  for (let j = minV; j <= maxV; j++) for (let i = minU; i <= maxU; i++) {
    const id = smart.raster[tileKey(i, j)]
    if (id && id.charCodeAt(0) === 99) out.push(id)
  }
  return out
}

/** Keys's cubic (a = −0.5), the weight of a texel `t` away. */
function cubic(t: number): number {
  const x = Math.abs(t)
  if (x < 1) return 1.5 * x * x * x - 2.5 * x * x + 1
  if (x < 2) return -0.5 * x * x * x + 2.5 * x * x - 4 * x + 2
  return 0
}

/** Premultiplied floats of the texels of one mip level of the rendition, read tile by tile. */
class Texels {
  private readonly cache = new Map<number, { px: TilePixels | null; uniform: readonly number[] | null }>()
  notReady = false
  readonly max: number
  readonly across: number
  readonly down: number

  constructor(
    private readonly smart: SmartSpec,
    private readonly env: SmartEnv,
    private readonly mip: number,
  ) {
    this.max = maxValue(env.depth)
    this.across = Math.ceil(smart.width / (1 << mip))
    this.down = Math.ceil(smart.height / (1 << mip))
  }

  private tile(tx: number, ty: number): { px: TilePixels | null; uniform: readonly number[] | null } {
    const key = ty * 65536 + tx
    let t = this.cache.get(key)
    if (t) return t
    const id = this.env.idAt(this.smart.raster, tx, ty, this.mip, 4, null)
    if (id === undefined) {
      this.notReady = true
      t = { px: null, uniform: null }
    } else if (!id) t = { px: null, uniform: null }
    else if (isUniformId(id)) t = { px: null, uniform: parseTileId(id)?.value ?? null }
    else {
      const px = this.env.resolver.pixels(id)
      if (!px) this.notReady = true
      t = { px, uniform: null }
    }
    this.cache.set(key, t)
    return t
  }

  /** The premultiplied RGBA of texel (i, j) into `out` at `o`; transparent outside the rendition. */
  at(i: number, j: number, out: Float32Array, o: number): void {
    if (i < 0 || j < 0 || i >= this.across || j >= this.down) {
      out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0
      return
    }
    const t = this.tile(i >> 8, j >> 8)
    const inv = 1 / this.max
    if (t.uniform) {
      const a = t.uniform[3] * inv
      out[o] = t.uniform[0] * inv * a
      out[o + 1] = t.uniform[1] * inv * a
      out[o + 2] = t.uniform[2] * inv * a
      out[o + 3] = a
      return
    }
    if (!t.px) {
      out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0
      return
    }
    const p = ((j & 255) * TILE + (i & 255)) * 4
    const a = t.px[p + 3] * inv
    out[o] = t.px[p] * inv * a
    out[o + 1] = t.px[p + 1] * inv * a
    out[o + 2] = t.px[p + 2] * inv * a
    out[o + 3] = a
  }
}

/**
 * The tile of a smart object at (tx, ty) of `level`: pixels, or null where the
 * object does not reach, or undefined while a tile of the rendition is still on
 * its way.
 */
export function smartTile(smart: SmartSpec, tx: number, ty: number, level: number, env: SmartEnv): SourceTile {
  const inv = invertH(smart.matrix)
  if (!inv) return null
  const span = 1 << level
  const lw = Math.ceil(env.canvas.width / span)
  const lh = Math.ceil(env.canvas.height / span)
  const validW = Math.min(TILE, lw - tx * TILE)
  const validH = Math.min(TILE, lh - ty * TILE)
  if (validW <= 0 || validH <= 0) return null
  // where the object is, against where this tile is: most tiles of a small object are nothing
  const placed = smartBounds(smart)
  const x0 = tx * TILE * span
  const y0 = ty * TILE * span
  if (placed.x >= x0 + TILE * span || placed.y >= y0 + TILE * span || placed.x + placed.width <= x0 || placed.y + placed.height <= y0) return null

  // how much it is shrunk here picks the level of the rendition it is read from
  const shrink = scaleAt(inv, x0 + (TILE * span) / 2, y0 + (TILE * span) / 2) * span
  const hasMips = env.levels !== false
  const mip = hasMips ? Math.max(0, Math.min(maxLevelFor(smart.width, smart.height), Math.floor(Math.log2(Math.max(1, shrink))))) : 0
  // without mip levels, a shrunk pixel is the mean of a grid of samples across the footprint it covers
  const taps = hasMips ? 1 : Math.min(8, Math.max(1, Math.ceil(shrink)))
  const factor = 1 / (1 << mip)
  const texels = new Texels(smart, env, mip)
  // have what the tile reads asked for at once: a read that finds a tile missing sends for it and gives up on this tile
  const corners = [applyH(inv, x0, y0), applyH(inv, x0 + TILE * span, y0), applyH(inv, x0 + TILE * span, y0 + TILE * span), applyH(inv, x0, y0 + TILE * span)]
  const pad = 3
  const iMin = Math.max(0, Math.floor(Math.min(...corners.map((c) => c.x)) * factor) - pad)
  const iMax = Math.min(texels.across - 1, Math.ceil(Math.max(...corners.map((c) => c.x)) * factor) + pad)
  const jMin = Math.max(0, Math.floor(Math.min(...corners.map((c) => c.y)) * factor) - pad)
  const jMax = Math.min(texels.down - 1, Math.ceil(Math.max(...corners.map((c) => c.y)) * factor) + pad)
  const probe = new Float32Array(4)
  for (let j = jMin >> 8; j <= jMax >> 8; j++) for (let i = iMin >> 8; i <= iMax >> 8; i++) texels.at(i << 8, j << 8, probe, 0)
  if (texels.notReady) return undefined

  const magnified = shrink < 1
  const out = newTilePixels(env.depth, 4) as TilePixels
  const max = texels.max
  const acc = new Float32Array(4)
  const t0 = new Float32Array(4)
  const sum = new Float32Array(4)

  /** Add the texels around rendition point (u, v), at weight `wt`, to `sum`. */
  const sample = (u: number, v: number, wt: number): void => {
    const fx = u * factor - 0.5
    const fy = v * factor - 0.5
    const ix = Math.floor(fx)
    const iy = Math.floor(fy)
    const dx = fx - ix
    const dy = fy - iy
    acc[0] = acc[1] = acc[2] = acc[3] = 0
    if (dx < 1e-6 && dy < 1e-6) {
      // on a texel's centre: an exact copy
      texels.at(ix, iy, acc, 0)
    } else if (magnified) {
      // magnified: bicubic over 4 × 4 texels
      for (let j = -1; j <= 2; j++) {
        const wy = cubic(j - dy)
        for (let i = -1; i <= 2; i++) {
          const w = cubic(i - dx) * wy
          if (!w) continue
          texels.at(ix + i, iy + j, t0, 0)
          acc[0] += t0[0] * w
          acc[1] += t0[1] * w
          acc[2] += t0[2] * w
          acc[3] += t0[3] * w
        }
      }
    } else {
      // reduced: bilinear, from the level of the rendition the shrinking picked
      for (let j = 0; j <= 1; j++) {
        const wy = j ? dy : 1 - dy
        for (let i = 0; i <= 1; i++) {
          const w = (i ? dx : 1 - dx) * wy
          if (!w) continue
          texels.at(ix + i, iy + j, t0, 0)
          acc[0] += t0[0] * w
          acc[1] += t0[1] * w
          acc[2] += t0[2] * w
          acc[3] += t0[3] * w
        }
      }
    }
    sum[0] += acc[0] * wt
    sum[1] += acc[1] * wt
    sum[2] += acc[2] * wt
    sum[3] += acc[3] * wt
  }

  let any = false
  const weight = 1 / (taps * taps)
  for (let y = 0; y < validH; y++) {
    for (let x = 0; x < validW; x++) {
      sum[0] = sum[1] = sum[2] = sum[3] = 0
      for (let b = 0; b < taps; b++) {
        for (let a = 0; a < taps; a++) {
          const X = (tx * TILE + x + (taps === 1 ? 0.5 : (a + 0.5) / taps)) * span
          const Y = (ty * TILE + y + (taps === 1 ? 0.5 : (b + 0.5) / taps)) * span
          const pt = applyH(inv, X, Y)
          if (pt.x < -4 || pt.y < -4 || pt.x > smart.width + 4 || pt.y > smart.height + 4) continue
          sample(pt.x, pt.y, weight)
        }
      }
      const a = Math.min(1, Math.max(0, sum[3]))
      if (a <= 0) continue
      const o = (y * TILE + x) * 4
      const k = max / sum[3]
      out[o] = Math.min(max, Math.max(0, Math.round(sum[0] * k)))
      out[o + 1] = Math.min(max, Math.max(0, Math.round(sum[1] * k)))
      out[o + 2] = Math.min(max, Math.max(0, Math.round(sum[2] * k)))
      out[o + 3] = Math.round(a * max)
      any = true
    }
  }
  if (texels.notReady) return undefined
  return any ? { pixels: out } : null
}

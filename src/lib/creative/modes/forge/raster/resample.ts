import type { TileMap } from '../model/types'
import { buildMap, readRegion, type TileInterner } from './region'
import { maxValue, TILE, type Channels, type Depth, type PixelRect, type TilePixels } from './tiles'
import type { TileResolver } from './composite'

/**
 * Resampling (28.1): changing how many pixels a picture has.
 *
 * Four methods, each with a stated use:
 *
 * | Method | Default for | Why |
 * |---|---|---|
 * | nearest | pixel art, and the screen above 100 % | copies pixels; never invents a value |
 * | bilinear | quick previews | smooth and cheap; soft when enlarging |
 * | bicubic (Keys, a = −0.5) | **Image size** and every transform | the standard trade of sharpness against ringing |
 * | Lanczos (3 lobes) | reductions where detail matters | sharpest; rings slightly on hard edges |
 *
 * All of them run in **premultiplied** alpha, so a soft edge against
 * transparency does not drag dark colour into the transparent side, and all
 * of them widen the kernel by the reduction factor when shrinking — a 4×
 * reduction averages the 4 × 4 pixels it covers instead of sampling one in
 * sixteen, which is what aliasing is.
 *
 * Resizing the **canvas** is not resampling and never touches a pixel's value:
 * see `shiftMap` in `region.ts`. The two are separate commands with separate
 * names on purpose (#159: "Canvas size versus image size is never confused").
 */

export type Resampling = 'nearest' | 'bilinear' | 'bicubic' | 'lanczos'

export const RESAMPLINGS: readonly Resampling[] = ['nearest', 'bilinear', 'bicubic', 'lanczos']

export const DEFAULT_RESAMPLING: Readonly<Record<'imageSize' | 'transform' | 'reduction', Resampling>> = {
  imageSize: 'bicubic',
  transform: 'bicubic',
  reduction: 'lanczos',
}

interface Kernel {
  support: number
  weight(x: number): number
}

function sinc(x: number): number {
  if (x === 0) return 1
  const p = Math.PI * x
  return Math.sin(p) / p
}

const KERNELS: Readonly<Record<Exclude<Resampling, 'nearest'>, Kernel>> = {
  bilinear: { support: 1, weight: (x) => Math.max(0, 1 - Math.abs(x)) },
  bicubic: {
    support: 2,
    weight: (x) => {
      const a = -0.5
      const t = Math.abs(x)
      if (t <= 1) return (a + 2) * t * t * t - (a + 3) * t * t + 1
      if (t < 2) return a * t * t * t - 5 * a * t * t + 8 * a * t - 4 * a
      return 0
    },
  },
  lanczos: { support: 3, weight: (x) => (Math.abs(x) < 3 ? sinc(x) * sinc(x / 3) : 0) },
}

/** Every output index's source taps along one axis, weights normalised to sum to one. */
interface Taps {
  start: Int32Array
  count: Int32Array
  weights: Float32Array
  width: number
}

function taps(srcSize: number, dstSize: number, method: Resampling, from: number, n: number): Taps {
  const scale = dstSize / srcSize
  if (method === 'nearest') {
    const start = new Int32Array(n)
    const count = new Int32Array(n).fill(1)
    const weights = new Float32Array(n).fill(1)
    for (let i = 0; i < n; i++) start[i] = Math.min(srcSize - 1, Math.max(0, Math.floor((from + i + 0.5) / scale)))
    return { start, count, weights, width: 1 }
  }
  const kernel = KERNELS[method]
  const widen = scale < 1 ? 1 / scale : 1
  const support = kernel.support * widen
  const width = Math.ceil(support * 2) + 1
  const start = new Int32Array(n)
  const count = new Int32Array(n)
  const weights = new Float32Array(n * width)
  for (let i = 0; i < n; i++) {
    const center = (from + i + 0.5) / scale - 0.5
    const left = Math.ceil(center - support)
    const right = Math.floor(center + support)
    let sum = 0
    const lo = Math.max(0, left)
    const hi = Math.min(srcSize - 1, right)
    let k = 0
    // a tap past the edge folds onto the edge pixel: the picture is extended, not darkened
    for (let j = left; j <= right; j++) {
      const w = kernel.weight((j - center) / widen)
      if (w === 0) continue
      const at = Math.min(hi, Math.max(lo, j))
      const slot = at - lo
      if (slot >= width) continue
      weights[i * width + slot] += w
      sum += w
      k = Math.max(k, slot + 1)
    }
    if (sum !== 0) for (let s = 0; s < k; s++) weights[i * width + s] /= sum
    start[i] = lo
    count[i] = k
  }
  return { start, count, weights, width }
}

/** Straight stored values → premultiplied floats. */
function premultiply(px: TilePixels, depth: Depth): Float32Array {
  const inv = 1 / maxValue(depth)
  const out = new Float32Array(px.length)
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3] * inv
    out[i] = px[i] * inv * a
    out[i + 1] = px[i + 1] * inv * a
    out[i + 2] = px[i + 2] * inv * a
    out[i + 3] = a
  }
  return out
}

/** Premultiplied floats → straight stored values, clamped (the kernels' negative lobes overshoot a little). */
export function unpremultiply(f: Float32Array, depth: Depth): TilePixels {
  const max = maxValue(depth)
  const out = depth === 16 ? new Uint16Array(f.length) : new Uint8ClampedArray(f.length)
  for (let i = 0; i < f.length; i += 4) {
    const a = Math.min(1, Math.max(0, f[i + 3]))
    if (a <= 0) continue
    const k = max / a
    out[i] = Math.round(Math.min(max, Math.max(0, f[i] * k)))
    out[i + 1] = Math.round(Math.min(max, Math.max(0, f[i + 1] * k)))
    out[i + 2] = Math.round(Math.min(max, Math.max(0, f[i + 2] * k)))
    out[i + 3] = Math.round(a * max)
  }
  return out
}

/**
 * Resample the part `dst` of a `dstW × dstH` picture made from a `srcW × srcH`
 * one. `read` supplies source rectangles (straight RGBA at `depth`). Returns
 * premultiplied floats for `dst`. Separable: rows, then columns.
 */
export function resampleRegion(
  read: (rect: PixelRect) => TilePixels | null,
  depth: Depth,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  dst: PixelRect,
  method: Resampling,
): Float32Array | null {
  const tx = taps(srcW, dstW, method, dst.x, dst.width)
  const ty = taps(srcH, dstH, method, dst.y, dst.height)
  let x0 = Infinity
  let x1 = -Infinity
  for (let i = 0; i < dst.width; i++) {
    x0 = Math.min(x0, tx.start[i])
    x1 = Math.max(x1, tx.start[i] + tx.count[i])
  }
  let y0 = Infinity
  let y1 = -Infinity
  for (let i = 0; i < dst.height; i++) {
    y0 = Math.min(y0, ty.start[i])
    y1 = Math.max(y1, ty.start[i] + ty.count[i])
  }
  const src: PixelRect = { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) }
  const raw = read(src)
  if (!raw) return null
  const pre = premultiply(raw, depth)
  // rows: every source row of the window, resampled to the destination's columns
  const rows = new Float32Array(src.height * dst.width * 4)
  for (let y = 0; y < src.height; y++) {
    for (let i = 0; i < dst.width; i++) {
      const s0 = tx.start[i] - src.x
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let k = 0; k < tx.count[i]; k++) {
        const w = tx.weights[i * tx.width + k]
        const p = (y * src.width + s0 + k) * 4
        r += pre[p] * w
        g += pre[p + 1] * w
        b += pre[p + 2] * w
        a += pre[p + 3] * w
      }
      const o = (y * dst.width + i) * 4
      rows[o] = r
      rows[o + 1] = g
      rows[o + 2] = b
      rows[o + 3] = a
    }
  }
  // columns
  const out = new Float32Array(dst.width * dst.height * 4)
  for (let j = 0; j < dst.height; j++) {
    const s0 = ty.start[j] - src.y
    for (let i = 0; i < dst.width; i++) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let k = 0; k < ty.count[j]; k++) {
        const w = ty.weights[j * ty.width + k]
        const p = ((s0 + k) * dst.width + i) * 4
        r += rows[p] * w
        g += rows[p + 1] * w
        b += rows[p + 2] * w
        a += rows[p + 3] * w
      }
      const o = (j * dst.width + i) * 4
      out[o] = r
      out[o + 1] = g
      out[o + 2] = b
      out[o + 3] = a
    }
  }
  return out
}

/**
 * Resample a whole layer map to a new picture size, tile by tile — never more
 * than one destination tile and its source window in memory. Every source
 * tile must be resident (the caller ensures them). Returns null if one was not.
 */
export function resampleMap(
  map: TileMap,
  depth: Depth,
  channels: Channels,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  method: Resampling,
  resolver: TileResolver,
  intern: TileInterner,
  /** What an absent tile is: transparent for a layer, the background value (stored units) for a mask. */
  background = 0,
): TileMap | null {
  let ok = true
  const bounds = { x: 0, y: 0, width: dstW, height: dstH }
  const read = (rect: PixelRect) => {
    const px = readRegion(map, rect, depth, channels, resolver, background)
    if (!px) ok = false
    return px
  }
  const result = buildMap(
    bounds,
    depth,
    channels,
    (tx, ty) => {
      if (!ok) return null
      const rect = { x: tx * TILE, y: ty * TILE, width: Math.min(TILE, dstW - tx * TILE), height: Math.min(TILE, dstH - ty * TILE) }
      if (channels === 1) return resampleGray(read, depth, srcW, srcH, dstW, dstH, rect, method)
      const f = resampleRegion(read, depth, srcW, srcH, dstW, dstH, rect, method)
      if (!f) return null
      return padToTile(unpremultiply(f, depth), rect, depth, 4)
    },
    intern,
    background,
  )
  return ok ? result : null
}

/** A one-channel map (a mask) resampled through the RGBA path, its value carried in alpha. */
function resampleGray(
  read: (rect: PixelRect) => TilePixels | null,
  depth: Depth,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  rect: PixelRect,
  method: Resampling,
): TilePixels | null {
  const asRgba = (r: PixelRect) => {
    const g = read(r)
    if (!g) return null
    const max = maxValue(depth)
    const out = depth === 16 ? new Uint16Array(g.length * 4) : new Uint8ClampedArray(g.length * 4)
    for (let i = 0; i < g.length; i++) {
      out[i * 4] = max
      out[i * 4 + 1] = max
      out[i * 4 + 2] = max
      out[i * 4 + 3] = g[i]
    }
    return out
  }
  const f = resampleRegion(asRgba, depth, srcW, srcH, dstW, dstH, rect, method)
  if (!f) return null
  const max = maxValue(depth)
  const out = depth === 16 ? new Uint16Array(rect.width * rect.height) : new Uint8ClampedArray(rect.width * rect.height)
  for (let i = 0; i < out.length; i++) out[i] = Math.round(Math.min(1, Math.max(0, f[i * 4 + 3])) * max)
  return padToTile(out, rect, depth, 1)
}

/** A partial edge tile, placed in a full 256 × 256 one (the rest transparent). */
function padToTile(px: TilePixels, rect: PixelRect, depth: Depth, channels: Channels): TilePixels {
  if (rect.width === TILE && rect.height === TILE) return px
  const out = depth === 16 ? new Uint16Array(TILE * TILE * channels) : new Uint8ClampedArray(TILE * TILE * channels)
  for (let y = 0; y < rect.height; y++) out.set(px.subarray(y * rect.width * channels, (y + 1) * rect.width * channels), y * TILE * channels)
  return out
}

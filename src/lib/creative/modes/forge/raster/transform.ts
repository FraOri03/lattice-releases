import type { TileMap } from '../model/types'
import { buildMap, readRegion, type TileInterner } from './region'
import type { TileResolver } from './composite'
import { unpremultiply, type Resampling } from './resample'
import { intersectRect, isEmptyRect, maxValue, TILE, type Channels, type Depth, type PixelRect, type TilePixels } from './tiles'

/**
 * Transforms (28.2): move, scale, rotate, skew, distort and perspective, as
 * one **projective** matrix from the original pixels to where they are shown.
 *
 * The rule that makes quality survive editing: a transform session keeps the
 * original pixels and composes every handle drag into one matrix, and the
 * pixels are resampled **once**, on commit, from the original — so a hundred
 * nudges of a rotation are one rotation, not a hundred blurs (#160's
 * acceptance). The preview is the GPU's floating layer, through the same
 * matrix.
 */

/** A 3 × 3 projective matrix, row-major: `[a, b, c, d, e, f, g, h, i]` maps (x, y, 1) to (a·x + b·y + c, d·x + e·y + f, g·x + h·y + i). */
export type Homography = readonly [number, number, number, number, number, number, number, number, number]

export const IDENTITY_H: Homography = [1, 0, 0, 0, 1, 0, 0, 0, 1]

export function applyH(m: Homography, x: number, y: number): { x: number; y: number } {
  const w = m[6] * x + m[7] * y + m[8]
  return { x: (m[0] * x + m[1] * y + m[2]) / w, y: (m[3] * x + m[4] * y + m[5]) / w }
}

export function multiplyH(a: Homography, b: Homography): Homography {
  const out: number[] = []
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out.push(a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c])
  return out as unknown as Homography
}

export function invertH(m: Homography): Homography | null {
  const [a, b, c, d, e, f, g, h, i] = m
  const A = e * i - f * h
  const B = -(d * i - f * g)
  const C = d * h - e * g
  const det = a * A + b * B + c * C
  if (!det || !Number.isFinite(det)) return null
  const s = 1 / det
  return [A * s, -(b * i - c * h) * s, (b * f - c * e) * s, B * s, (a * i - c * g) * s, -(a * f - c * d) * s, C * s, -(a * h - b * g) * s, (a * e - b * d) * s]
}

/** From the Core's affine `[a, b, c, d, e, f]` (x' = a·x + c·y + e). */
export function fromAffine(m: readonly number[]): Homography {
  return [m[0], m[2], m[4], m[1], m[3], m[5], 0, 0, 1]
}

/**
 * The homography that takes a rectangle's four corners (top-left, top-right,
 * bottom-right, bottom-left) to four points — what dragging the corners of a
 * transform box makes. Solved directly (8 × 8 by elimination).
 */
export function rectToQuad(rect: PixelRect, quad: readonly { x: number; y: number }[]): Homography | null {
  const src = [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.width, y: rect.y },
    { x: rect.x + rect.width, y: rect.y + rect.height },
    { x: rect.x, y: rect.y + rect.height },
  ]
  const A: number[][] = []
  const B: number[] = []
  for (let k = 0; k < 4; k++) {
    const { x, y } = src[k]
    const { x: u, y: v } = quad[k]
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y])
    B.push(u)
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y])
    B.push(v)
  }
  // Gaussian elimination with partial pivoting
  const n = 8
  for (let col = 0; col < n; col++) {
    let pivot = col
    for (let r = col + 1; r < n; r++) if (Math.abs(A[r][col]) > Math.abs(A[pivot][col])) pivot = r
    if (Math.abs(A[pivot][col]) < 1e-12) return null
    ;[A[col], A[pivot]] = [A[pivot], A[col]]
    ;[B[col], B[pivot]] = [B[pivot], B[col]]
    for (let r = 0; r < n; r++) {
      if (r === col) continue
      const f = A[r][col] / A[col][col]
      if (!f) continue
      for (let c = col; c < n; c++) A[r][c] -= f * A[col][c]
      B[r] -= f * B[col]
    }
  }
  const h = B.map((b, k) => b / A[k][k])
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1]
}

/** Where a rectangle's corners go: the quad a transform box draws. */
export function quadOf(m: Homography, rect: PixelRect): { x: number; y: number }[] {
  return [
    applyH(m, rect.x, rect.y),
    applyH(m, rect.x + rect.width, rect.y),
    applyH(m, rect.x + rect.width, rect.y + rect.height),
    applyH(m, rect.x, rect.y + rect.height),
  ]
}

export function boundsOfQuad(quad: readonly { x: number; y: number }[]): PixelRect {
  const xs = quad.map((p) => p.x)
  const ys = quad.map((p) => p.y)
  const x0 = Math.floor(Math.min(...xs))
  const y0 = Math.floor(Math.min(...ys))
  return { x: x0, y: y0, width: Math.ceil(Math.max(...xs)) - x0, height: Math.ceil(Math.max(...ys)) - y0 }
}

/* ------------------------------------------------------------------ */
/* Sampling                                                            */
/* ------------------------------------------------------------------ */

function cubic(t: number): number {
  const a = -0.5
  const x = Math.abs(t)
  if (x <= 1) return (a + 2) * x * x * x - (a + 3) * x * x + 1
  if (x < 2) return a * x * x * x - 5 * a * x * x + 8 * a * x - 4 * a
  return 0
}

/**
 * Transform a map: every destination pixel inside `clip` reads the source at
 * the inverse-mapped point, from the source pixels inside `sourceRect` only
 * (the lifted rectangle). Premultiplied, clamped, one destination tile and
 * its source window at a time. Returns the new map, or null if a source tile
 * was not resident.
 */
export function transformMap(
  map: TileMap,
  sourceRect: PixelRect,
  m: Homography,
  clip: PixelRect,
  depth: Depth,
  channels: Channels,
  method: Resampling,
  resolver: TileResolver,
  intern: TileInterner,
  /** For a one-channel map read as a mask: what absent means. */
  background = 0,
): TileMap | null {
  const inv = invertH(m)
  if (!inv) return null
  const dest = intersectRect(boundsOfQuad(quadOf(m, sourceRect)), clip)
  if (isEmptyRect(dest)) return {}
  const max = maxValue(depth)
  const support = method === 'nearest' ? 0 : method === 'bilinear' ? 1 : 2
  let ok = true
  const result = buildMap(
    dest,
    depth,
    channels,
    (tx, ty) => {
      if (!ok) return null
      const tile = intersectRect({ x: tx * TILE, y: ty * TILE, width: TILE, height: TILE }, dest)
      if (isEmptyRect(tile)) return null
      // the source window this tile reads
      const corners = [applyH(inv, tile.x, tile.y), applyH(inv, tile.x + tile.width, tile.y), applyH(inv, tile.x + tile.width, tile.y + tile.height), applyH(inv, tile.x, tile.y + tile.height)]
      const sb = boundsOfQuad(corners)
      const win = intersectRect({ x: sb.x - support - 1, y: sb.y - support - 1, width: sb.width + 2 * support + 3, height: sb.height + 2 * support + 3 }, sourceRect)
      if (isEmptyRect(win)) return null
      const raw = readRegion(map, win, depth, channels, resolver, background)
      if (!raw) {
        ok = false
        return null
      }
      // premultiplied floats of the window; one channel rides in alpha
      const n = win.width * win.height
      const pre = new Float32Array(n * 4)
      for (let i = 0; i < n; i++) {
        if (channels === 1) {
          pre[i * 4 + 3] = raw[i] / max
          continue
        }
        const a = raw[i * 4 + 3] / max
        pre[i * 4] = (raw[i * 4] / max) * a
        pre[i * 4 + 1] = (raw[i * 4 + 1] / max) * a
        pre[i * 4 + 2] = (raw[i * 4 + 2] / max) * a
        pre[i * 4 + 3] = a
      }
      const at = (x: number, y: number, c: number) => (x < 0 || y < 0 || x >= win.width || y >= win.height ? 0 : pre[(y * win.width + x) * 4 + c])
      const out = new Float32Array(TILE * TILE * 4)
      for (let y = tile.y; y < tile.y + tile.height; y++) {
        for (let x = tile.x; x < tile.x + tile.width; x++) {
          const s = applyH(inv, x + 0.5, y + 0.5)
          const sx = s.x - 0.5 - win.x
          const sy = s.y - 0.5 - win.y
          // outside the lifted rectangle there is nothing
          if (s.x < sourceRect.x || s.y < sourceRect.y || s.x > sourceRect.x + sourceRect.width || s.y > sourceRect.y + sourceRect.height) continue
          const o = ((y - ty * TILE) * TILE + (x - tx * TILE)) * 4
          if (method === 'nearest') {
            const ix = Math.round(sx)
            const iy = Math.round(sy)
            for (let c = 0; c < 4; c++) out[o + c] = at(ix, iy, c)
            continue
          }
          const ix = Math.floor(sx)
          const iy = Math.floor(sy)
          const fx = sx - ix
          const fy = sy - iy
          if (method === 'bilinear') {
            for (let c = 0; c < 4; c++) {
              out[o + c] = (at(ix, iy, c) * (1 - fx) + at(ix + 1, iy, c) * fx) * (1 - fy) + (at(ix, iy + 1, c) * (1 - fx) + at(ix + 1, iy + 1, c) * fx) * fy
            }
            continue
          }
          // bicubic (and Lanczos, which a transform does not need to tell apart): Keys over 4 × 4
          const wx = [cubic(fx + 1), cubic(fx), cubic(1 - fx), cubic(2 - fx)]
          const wy = [cubic(fy + 1), cubic(fy), cubic(1 - fy), cubic(2 - fy)]
          for (let c = 0; c < 4; c++) {
            let acc = 0
            for (let j = 0; j < 4; j++) {
              let row = 0
              for (let i = 0; i < 4; i++) row += at(ix - 1 + i, iy - 1 + j, c) * wx[i]
              acc += row * wy[j]
            }
            out[o + c] = acc
          }
        }
      }
      if (channels === 1) {
        const g = depth === 16 ? new Uint16Array(TILE * TILE) : new Uint8ClampedArray(TILE * TILE)
        for (let i = 0; i < g.length; i++) g[i] = Math.round(Math.min(1, Math.max(0, out[i * 4 + 3])) * max)
        return g
      }
      return unpremultiply(out, depth) as TilePixels
    },
    intern,
    background,
  )
  return ok ? result : null
}

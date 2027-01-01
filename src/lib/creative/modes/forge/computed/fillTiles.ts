import { invert as invertMatrix, type Matrix } from '../../../object/transform'
import { rampFor, rasterGradientPosition, sampleRamp } from '../../../services/gradientRamp'
import type { FillSpec, PatternKind } from '../model/fill'
import { maxValue, newTilePixels, TILE, type Depth, type TilePixels } from '../raster/tiles'
import type { SourceTile } from './types'

/**
 * Fill tiles (28.3): the pixels of a fill layer at one tile, made from its
 * definition. A solid colour is one uniform value and no pixels at all; a
 * gradient and a pattern are a function of position, evaluated per pixel at the
 * level asked for — so a zoomed-out view makes a coarser tile from the same
 * function and not a downsampled copy of a fine one, and a fill costs what its
 * visible tiles cost whatever the canvas is.
 *
 * Colours are stored values: a fill's colours are sRGB-encoded, and so are the
 * document's pixels, whatever space it blends in.
 */

export interface FillEnv {
  depth: Depth
  canvas: { width: number; height: number }
}

const rgbOf = (hex: string): [number, number, number] => {
  const n = /^#[0-9a-f]{6}$/i.test(hex) ? parseInt(hex.slice(1), 16) : 0
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

/** A short name for what a fill is, part of the key of every tile made from it. */
export function fillKey(paint: FillSpec): string {
  return JSON.stringify(paint)
}

/** The pixels of the canvas at this level: the part of a tile that is inside it. */
function validSize(env: FillEnv, tx: number, ty: number, level: number): { w: number; h: number } | null {
  const lw = Math.ceil(env.canvas.width / (1 << level))
  const lh = Math.ceil(env.canvas.height / (1 << level))
  const w = Math.min(TILE, lw - tx * TILE)
  const h = Math.min(TILE, lh - ty * TILE)
  return w > 0 && h > 0 ? { w, h } : null
}

/** The gradient's frame in document pixels: origin at its start, x reaching its end, y the perpendicular as long. */
function gradientFrame(from: { x: number; y: number }, to: { x: number; y: number }, canvas: { width: number; height: number }): Matrix | null {
  const ox = from.x * canvas.width
  const oy = from.y * canvas.height
  const ex = to.x * canvas.width
  const ey = to.y * canvas.height
  if (Math.hypot(ex - ox, ey - oy) < 1e-6) return null
  // x axis to the end; y axis the end's offset turned a quarter, as Trace's default second axis is
  return invertMatrix([ex - ox, ey - oy, -(ey - oy), ex - ox, ox, oy])
}

/** Hash of a lattice point to 0..1 (value noise): the same grain wherever the tile falls. */
function hash2(ix: number, iy: number, seed: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 2147483647)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function valueNoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy
  const sx = fx * fx * (3 - 2 * fx)
  const sy = fy * fy * (3 - 2 * fy)
  const a = hash2(ix, iy, seed)
  const b = hash2(ix + 1, iy, seed)
  const c = hash2(ix, iy + 1, seed)
  const d = hash2(ix + 1, iy + 1, seed)
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy
}

/** How much of the ink a pattern has at one point, 0..1, with `(u, v)` in cells. */
function inkAt(pattern: PatternKind, u: number, v: number, seed: number): number {
  const fu = u - Math.floor(u)
  const fv = v - Math.floor(v)
  switch (pattern) {
    case 'checker':
      return (Math.floor(u) + Math.floor(v)) & 1 ? 0 : 1
    case 'stripes':
      return fu < 0.5 ? 1 : 0
    case 'dots':
      return Math.hypot(fu - 0.5, fv - 0.5) < 0.3 ? 1 : 0
    case 'grid':
      return fu < 0.1 || fv < 0.1 ? 1 : 0
    case 'hatch': {
      const f = u + v - Math.floor(u + v)
      return f < 0.18 ? 1 : 0
    }
    case 'noise':
      return valueNoise(u, v, seed)
  }
}

const encode = (v: number, max: number) => Math.min(max, Math.max(0, Math.round(v * max)))

/** The tile of a fill layer at (tx, ty) of `level`: a uniform value, pixels, or null where it shows nothing. */
export function fillTile(paint: FillSpec, tx: number, ty: number, level: number, env: FillEnv): SourceTile {
  const valid = validSize(env, tx, ty, level)
  if (!valid) return null
  const max = maxValue(env.depth)
  if (paint.kind === 'solid') {
    const a = encode(paint.alpha, max)
    if (a <= 0) return null
    const [r, g, b] = rgbOf(paint.color)
    return { uniform: [encode(r, max), encode(g, max), encode(b, max), a] }
  }
  const span = 1 << level
  const px = newTilePixels(env.depth, 4) as TilePixels
  const x0 = tx * TILE
  const y0 = ty * TILE
  if (paint.kind === 'gradient') {
    const frame = gradientFrame(paint.from, paint.to, env.canvas)
    const ramp = rampFor(paint.gradient)
    if (!frame) return null
    const [fa, fb, fc, fd, fe, ff] = frame
    for (let y = 0; y < valid.h; y++) {
      const Y = (y0 + y + 0.5) * span
      for (let x = 0; x < valid.w; x++) {
        const X = (x0 + x + 0.5) * span
        const u = fa * X + fc * Y + fe
        const v = fb * X + fd * Y + ff
        let t = rasterGradientPosition(paint.style, u, v)
        if (paint.reverse) t = 1 - t
        const c = sampleRamp(ramp, t)
        const i = (y * TILE + x) * 4
        px[i] = encode(c.r, max)
        px[i + 1] = encode(c.g, max)
        px[i + 2] = encode(c.b, max)
        px[i + 3] = encode(c.a, max)
      }
    }
    return { pixels: px }
  }
  // a pattern: ink over paper, the rotation and the cell size in document pixels, each pixel the mean of four samples
  const ink = rgbOf(paint.color)
  const paper = rgbOf(paint.color2)
  const cell = Math.max(2, paint.scale)
  const rad = (paint.angle * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const offsets = [0.25, 0.75]
  for (let y = 0; y < valid.h; y++) {
    for (let x = 0; x < valid.w; x++) {
      let w = 0
      for (const oy of offsets) {
        for (const ox of offsets) {
          const X = (x0 + x + ox) * span
          const Y = (y0 + y + oy) * span
          const u = (X * cos + Y * sin) / cell
          const v = (-X * sin + Y * cos) / cell
          w += inkAt(paint.pattern, u, v, paint.seed)
        }
      }
      w /= 4
      const i = (y * TILE + x) * 4
      px[i] = encode(paper[0] + (ink[0] - paper[0]) * w, max)
      px[i + 1] = encode(paper[1] + (ink[1] - paper[1]) * w, max)
      px[i + 2] = encode(paper[2] + (ink[2] - paper[2]) * w, max)
      px[i + 3] = max
    }
  }
  return { pixels: px }
}

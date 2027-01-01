import type { ToneRange, ToolOptions, PaintTool } from './tools'
import type { Dab } from './stroke'
import type { Sampler } from './painter'
import { readRegion } from '../raster/region'
import { decodeTable } from '../raster/composite'
import { maxValue, type Depth, type PixelRect } from '../raster/tiles'
import type { TileMap } from '../model/types'

/**
 * What the modifying tools do at each stamp (28.6), as data the one stroke
 * painter (`painter.ts`) applies — so there is a single stroke path, and a tool
 * is a value, not a system.
 *
 * The colour operations work on the **working** values: linear light when the
 * document blends there, the stored values otherwise, and at the document's
 * bit depth, since the painter decodes and encodes through the same tables it
 * uses everywhere. Dodge and burn are exposure — a factor of two to the power
 * of a number of stops — which is what lightening and darkening are physically,
 * and is exact in linear light; the tones they favour come from the luminance.
 */

export type PaintOp =
  | { kind: 'blur'; sigma: number }
  | { kind: 'sharpen'; sigma: number; amount: number }
  | { kind: 'tone'; direction: 1 | -1; range: ToneRange; stops: number }
  | { kind: 'sponge'; saturate: boolean; amount: number }

/** The operation a tool does, from its options; null for a tool that lays colour down. */
export function opFor(tool: PaintTool, options: ToolOptions): PaintOp | null {
  switch (tool) {
    case 'blur':
      return { kind: 'blur', sigma: 1 + options.strength * 5 }
    case 'sharpen':
      return { kind: 'sharpen', sigma: 1 + options.strength * 2, amount: 0.5 + options.strength * 2 }
    case 'dodge':
      return { kind: 'tone', direction: 1, range: options.range, stops: options.exposure * 2 }
    case 'burn':
      return { kind: 'tone', direction: -1, range: options.range, stops: options.exposure * 2 }
    case 'sponge':
      return { kind: 'sponge', saturate: options.sponge === 'saturate', amount: options.exposure + 0.1 }
    default:
      return null
  }
}

/** How much of its work a tone tool does at a luminance: shadows favour the dark, highlights the light, midtones the middle. */
export function rangeWeight(range: ToneRange, luminance: number): number {
  const y = Math.min(1, Math.max(0, luminance))
  switch (range) {
    case 'shadows':
      return (1 - y) * (1 - y)
    case 'highlights':
      return y * y
    case 'midtones':
      return 1 - Math.pow(2 * y - 1, 2)
  }
}

/** Rec. 709 luminance of a working-space colour: what linear light is weighted by. */
export const luminanceOf = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b

/** Dodge or burn one working-space colour by `k` of the operation: exposure, weighted by tone. */
export function toneColor(op: Extract<PaintOp, { kind: 'tone' }>, c: readonly [number, number, number], k: number): [number, number, number] {
  const w = rangeWeight(op.range, luminanceOf(c[0], c[1], c[2]))
  const factor = Math.pow(2, op.direction * op.stops * w * k)
  return [Math.min(1, c[0] * factor), Math.min(1, c[1] * factor), Math.min(1, c[2] * factor)]
}

/** Sponge one working-space colour: its distance from its own luminance scaled by `1 ± amount × k`. */
export function spongeColor(op: Extract<PaintOp, { kind: 'sponge' }>, c: readonly [number, number, number], k: number): [number, number, number] {
  const y = luminanceOf(c[0], c[1], c[2])
  const s = op.saturate ? 1 + op.amount * k * 2 : Math.max(0, 1 - op.amount * k)
  const f = (v: number) => Math.min(1, Math.max(0, y + (v - y) * s))
  return [f(c[0]), f(c[1]), f(c[2])]
}

/* ------------------------------------------------------------------ */
/* Smudge and the mixer: a colour carried along the stroke              */
/* ------------------------------------------------------------------ */

/** The numbers a finger works by, from the tool's options. */
export interface FingerSettings {
  mode: 'smudge' | 'mixer'
  strength: number
  wetness: number
  load: number
  mix: number
  /** The colour a mixer is loaded with: the foreground, straight working-space RGB. */
  loaded: readonly [number, number, number]
}

/**
 * A colour carried along a stroke (28.6). The smudge tool carries what was
 * under its last stamp and lays it under the next, picking up a little of what
 * the next one meets, so a smear follows the pen and fades as it goes; the
 * mixer carries paint from a reservoir that is topped up with its own colour
 * and takes in what it passes over, and lays down a mix of the two.
 *
 * It reads the pixels as they were when the stroke began — the pixels under a
 * stamp are the original ones, not what an earlier stamp of this stroke did to
 * them — which keeps a stroke a function of its path, and makes the smear a
 * lagging copy of the picture along the pen's path rather than a feedback loop.
 * It plugs into the painter as its `sampler` (the colour at a pixel) and its
 * `onDab` (the moment a stamp is about to be laid), and so is the same stroke
 * path as a brush's.
 */
export class Finger {
  /** Straight working-space RGBA carried. */
  private readonly carried = new Float32Array(4)
  private started = false
  private readonly decode: Float32Array
  private readonly max: number

  constructor(
    private readonly s: FingerSettings,
    private readonly map: TileMap,
    private readonly depth: Depth,
    linear: boolean,
    private readonly resolver: { pixels(id: string): import('../raster/tiles').TilePixels | null },
  ) {
    this.decode = decodeTable(depth, linear)
    this.max = maxValue(depth)
  }

  /** The straight working-space colour averaged over a stamp's footprint, weighted by alpha; null where nothing is there or tiles are missing. */
  private under(dab: Dab): Float32Array | null {
    const r = Math.max(1, Math.round(dab.size / 4))
    const rect: PixelRect = { x: Math.round(dab.x) - r, y: Math.round(dab.y) - r, width: 2 * r + 1, height: 2 * r + 1 }
    const x0 = Math.max(0, rect.x)
    const y0 = Math.max(0, rect.y)
    const clipped: PixelRect = { x: x0, y: y0, width: rect.x + rect.width - x0, height: rect.y + rect.height - y0 }
    if (clipped.width <= 0 || clipped.height <= 0) return null
    const px = readRegion(this.map, clipped, this.depth, 4, this.resolver)
    if (!px) return null
    let a = 0
    let cr = 0
    let cg = 0
    let cb = 0
    const n = clipped.width * clipped.height
    for (let i = 0; i < n; i++) {
      const al = px[i * 4 + 3] / this.max
      a += al
      cr += this.decode[px[i * 4]] * al
      cg += this.decode[px[i * 4 + 1]] * al
      cb += this.decode[px[i * 4 + 2]] * al
    }
    if (a <= 0) return null
    return Float32Array.of(cr / a, cg / a, cb / a, a / n)
  }

  /** Where the last stamp was: rates are per pixel of travel, so the spacing of the stamps does not change how far a smear reaches. */
  private last: { x: number; y: number } | null = null

  /** A stamp is about to be laid at `dab`: the carried colour takes in what is under it. */
  onDab(dab: Dab): void {
    const under = this.under(dab)
    const c = this.carried
    const step = this.last ? Math.hypot(dab.x - this.last.x, dab.y - this.last.y) : 0
    this.last = { x: dab.x, y: dab.y }
    if (this.s.mode === 'smudge') {
      if (!this.started) {
        if (under) c.set(under)
        else c.fill(0)
        this.started = true
        return
      }
      // what is carried fades over a distance that grows with the strength: 0.5 carries it about a hundred pixels, 0.9 about three hundred
      const keep = Math.exp(-step / (4 + this.s.strength * this.s.strength * 400))
      if (under) for (let i = 0; i < 4; i++) c[i] = c[i] * keep + under[i] * (1 - keep)
      else c[3] *= keep
      return
    }
    // the mixer: a reservoir of the loaded colour that picks up what it passes over, and is topped up from its own
    if (!this.started) {
      c.set([this.s.loaded[0], this.s.loaded[1], this.s.loaded[2], 1])
      this.started = true
    }
    const pickup = 1 - Math.exp((-step * this.s.wetness) / 20)
    const refill = 1 - Math.exp((-step * this.s.load) / 60)
    if (under) for (let i = 0; i < 3; i++) c[i] = c[i] * (1 - pickup) + under[i] * pickup
    for (let i = 0; i < 3; i++) c[i] = c[i] * (1 - refill) + this.s.loaded[i] * refill
    this.lastUnder = under
  }

  private lastUnder: Float32Array | null = null

  /** The colour laid down at a pixel of the current stamp. */
  readonly sampler: Sampler = (_x, _y, out) => {
    const c = this.carried
    if (this.s.mode === 'mixer') {
      const u = this.lastUnder
      const m = u ? this.s.mix : 0
      out[0] = c[0] * (1 - m) + (u ? u[0] : c[0]) * m
      out[1] = c[1] * (1 - m) + (u ? u[1] : c[1]) * m
      out[2] = c[2] * (1 - m) + (u ? u[2] : c[2]) * m
      out[3] = 1
      return true
    }
    out[0] = c[0]
    out[1] = c[1]
    out[2] = c[2]
    out[3] = c[3]
    return c[3] > 0
  }
}

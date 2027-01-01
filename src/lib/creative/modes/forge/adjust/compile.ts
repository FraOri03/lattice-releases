import { linearToSrgb, srgbToLinear } from '../../../services/color'
import { monotoneCurve } from '../raster/curve'
import { HUE_RANGES, SELECTIVE_RANGES, type Adjustment, type LevelsChannel } from './types'

/**
 * Adjustments as arithmetic (28.8).
 *
 * Every adjustment is a function of one pixel's colour — straight RGB in the
 * document's **working space** (linear light when the document blends there,
 * else gamma-encoded), the same space the compositor blends in, decided once
 * in 28.1 and never per adjustment (#166). Two kinds are defined by their
 * nature in another space, and convert to it: Exposure is stops of light, so
 * it works in linear light whatever the document's space; a colour lookup
 * table (.cube) maps the encoded values its format assumes.
 *
 * `compileAdjustment` returns the CPU function (exact: what export, the
 * reference compositor and the tests use) and what the GPU shader needs:
 * a mode, a 4,096-entry table for the per-channel and luma kinds, a matrix,
 * a 3D table, or a few numbers. The shader (`render/shaders.ts`) spells the
 * same arithmetic; where it reads a table the CPU computes exactly, which
 * differs only between two table entries — below a 16-bit level.
 */

export const TABLE_SIZE = 4096

/**
 * How far below a switching value Posterize and Threshold still switch: the
 * GPU's projections are half floats, which hold an 8-bit value a few
 * ten-thousandths off, so without it a value exactly at a step would land on
 * one side on screen and the other in export. A tenth of an 8-bit level.
 */
export const SWITCH_TOLERANCE = 0.002

export enum AdjustMode {
  Channels = 0,
  Luma = 1,
  Matrix = 2,
  PhotoFilter = 3,
  Vibrance = 4,
  HueSaturation = 5,
  ColorBalance = 6,
  BlackWhite = 7,
  SelectiveColor = 8,
  Lut3d = 9,
  Invert = 10,
  Posterize = 11,
  Threshold = 12,
  Develop = 13,
}

export interface CompiledAdjustment {
  mode: AdjustMode
  /** `TABLE_SIZE` × 4: per-channel outputs (r, g, b, −) for Channels; colour by luma for Luma. */
  table: Float32Array | null
  /** Row-major 4 × 4: out = M · (r, g, b, 1). */
  matrix: Float32Array | null
  /** A 3D table, `size³` RGB, red fastest, outputs encoded as the file wrote them. */
  lut: { size: number; data: Float32Array } | null
  params: Float32Array
  /** The exact arithmetic: straight working colour in, out (clamped to 0..1). */
  apply(r: number, g: number, b: number, out: Float32Array): void
}

/* ------------------------------------------------------------------ */
/* Shared arithmetic (the shader spells each of these the same way)     */
/* ------------------------------------------------------------------ */

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/** Rec. 709 weights, in the working space: luminance when it is linear, luma when encoded. */
export function luma(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  if (d <= 1e-9) return [0, 0, l]
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h: number
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0)
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  return [h * 60, s, l]
}

function hueToRgb(p: number, q: number, t: number): number {
  let x = t
  if (x < 0) x += 1
  if (x > 1) x -= 1
  if (x < 1 / 6) return p + (q - p) * 6 * x
  if (x < 1 / 2) return q
  if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6
  return p
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s <= 0) return [l, l, l]
  const hh = ((((h % 360) + 360) % 360) / 360)
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  return [hueToRgb(p, q, hh + 1 / 3), hueToRgb(p, q, hh), hueToRgb(p, q, hh - 1 / 3)]
}

/** How much a hue belongs to a range centred at `centre`: whole within 15°, fading to nothing at 45° (the reference editors' default range). */
export function hueWeight(h: number, centre: number): number {
  let d = Math.abs(((h - centre + 540) % 360) - 180)
  if (d <= 15) return 1
  if (d >= 45) return 0
  d = (45 - d) / 30
  return d
}

/**
 * A colour taken apart as the reference editors' Black & White and Selective
 * Colour do: its grey part (the minimum), its secondary part (mid − min, a mix
 * of the two strongest channels: yellow, cyan or magenta) and its primary part
 * (max − mid: red, green or blue). Returns the parts and which ranges they are.
 */
export function decompose(r: number, g: number, b: number): { min: number; secondary: number; primary: number; primaryRange: number; secondaryRange: number; max: number } {
  // ranges: 0 reds, 1 yellows, 2 greens, 3 cyans, 4 blues, 5 magentas
  let max: number
  let mid: number
  let min: number
  let primaryRange: number
  let secondaryRange: number
  if (r >= g && r >= b) {
    max = r
    primaryRange = 0
    if (g >= b) {
      mid = g
      min = b
      secondaryRange = 1
    } else {
      mid = b
      min = g
      secondaryRange = 5
    }
  } else if (g >= r && g >= b) {
    max = g
    primaryRange = 2
    if (r >= b) {
      mid = r
      min = b
      secondaryRange = 1
    } else {
      mid = b
      min = r
      secondaryRange = 3
    }
  } else {
    max = b
    primaryRange = 4
    if (r >= g) {
      mid = r
      min = g
      secondaryRange = 5
    } else {
      mid = g
      min = r
      secondaryRange = 3
    }
  }
  return { min, secondary: mid - min, primary: max - mid, primaryRange, secondaryRange, max }
}

/* ------------------------------------------------------------------ */
/* Per-channel and luma functions                                      */
/* ------------------------------------------------------------------ */

function levelsFn(c: LevelsChannel): (x: number) => number {
  const span = Math.max(1e-6, c.inWhite - c.inBlack)
  const inv = 1 / Math.max(0.01, c.gamma)
  return (x) => {
    const v = clamp01((x - c.inBlack) / span)
    return c.outBlack + (c.outWhite - c.outBlack) * Math.pow(v, inv)
  }
}

function smoothS(x: number): number {
  return x * x * (3 - 2 * x)
}

/** The per-channel functions of a kind that has them, else null. */
function channelFns(adj: Adjustment, linear: boolean): [(x: number) => number, (x: number) => number, (x: number) => number] | null {
  switch (adj.kind) {
    case 'levels': {
      const m = levelsFn(adj.master)
      const ch = [levelsFn(adj.red), levelsFn(adj.green), levelsFn(adj.blue)]
      // the channel's own levels, then the composite's
      return [(x) => m(ch[0](x)), (x) => m(ch[1](x)), (x) => m(ch[2](x))]
    }
    case 'curves': {
      const m = monotoneCurve(adj.master)
      const ch = [monotoneCurve(adj.red), monotoneCurve(adj.green), monotoneCurve(adj.blue)]
      return [(x) => clamp01(m(clamp01(ch[0](x)))), (x) => clamp01(m(clamp01(ch[1](x)))), (x) => clamp01(m(clamp01(ch[2](x))))]
    }
    case 'exposure': {
      // stops are factors of light: computed in linear light whatever the working space
      const gain = Math.pow(2, adj.exposure)
      const inv = 1 / Math.max(0.01, adj.gamma)
      const f = (x: number) => {
        const lin = linear ? x : srgbToLinear(clamp01(x))
        const y = Math.pow(Math.max(0, lin * gain + adj.offset), inv)
        return clamp01(linear ? y : linearToSrgb(Math.min(1, y)))
      }
      return [f, f, f]
    }
    case 'brightnessContrast': {
      // brightness bends the tones and keeps black and white; contrast is an S about the middle (or a flattening)
      const e = Math.pow(2, -adj.brightness / 100)
      const k = adj.contrast / 100
      const f = (x: number) => {
        const v = Math.pow(clamp01(x), e)
        return clamp01(k >= 0 ? v + (smoothS(v) - v) * k : 0.5 + (v - 0.5) * (1 + k))
      }
      return [f, f, f]
    }
    case 'colorLookup': {
      if (adj.dimension !== 1) return null
      const fns = [0, 1, 2].map((c) => {
        const n = adj.size
        const lo = adj.domainMin[c]
        const span = adj.domainMax[c] - lo || 1
        return (x: number) => {
          const enc = linear ? linearToSrgb(clamp01(x)) : clamp01(x)
          const f = clamp01((enc - lo) / span) * (n - 1)
          const i = Math.min(n - 2, Math.floor(f))
          const t = f - i
          const v = adj.data[i * 3 + c] * (1 - t) + adj.data[(i + 1) * 3 + c] * t
          return clamp01(linear ? srgbToLinear(clamp01(v)) : v)
        }
      })
      return [fns[0], fns[1], fns[2]]
    }
    default:
      return null
  }
}

/**
 * Develop's per-channel part (28.12): white balance and exposure as gains on
 * linear light, then the tone controls on encoded values — what those
 * controls are defined on, whatever the document blends in.
 *
 * - **Temperature and tint** shift the channels by up to half a stop each way
 *   (warmer: more red, less blue; towards magenta: less green), normalised so
 *   a grey keeps its brightness. A relative shift, −100..100, as a raw
 *   developer's own controls are for a file already rendered: without the
 *   sensor's data there is no white point in kelvin to set.
 * - **Blacks and whites** move the end points, like Levels' input sliders, by
 *   up to a tenth of the range.
 * - **Contrast, shadows and highlights** are one monotone curve through the
 *   quarter and three-quarter tones, middle grey fixed: it cannot turn a tone
 *   over, however far the sliders go. It is a global curve, not local tone
 *   mapping, and it cannot bring back what clipped: a rendered image holds
 *   nothing above white.
 */
function developFns(adj: Extract<Adjustment, { kind: 'develop' }>, linear: boolean): [(x: number) => number, (x: number) => number, (x: number) => number] {
  const t = adj.temperature / 100
  const m = adj.tint / 100
  const raw = [Math.pow(2, 0.5 * t), Math.pow(2, -0.5 * m), Math.pow(2, -0.5 * t)]
  const grey = luma(raw[0], raw[1], raw[2])
  const ev = Math.pow(2, adj.exposure)
  const black = -0.1 * (adj.blacks / 100)
  const white = 1 - 0.1 * (adj.whites / 100)
  const span = white - black
  const c = adj.contrast / 100
  const tone = monotoneCurve([
    { x: 0, y: 0 },
    { x: 0.25, y: 0.25 + 0.15 * (adj.shadows / 100) - 0.08 * c },
    { x: 0.5, y: 0.5 },
    { x: 0.75, y: 0.75 + 0.15 * (adj.highlights / 100) + 0.08 * c },
    { x: 1, y: 1 },
  ])
  const channel = (gain: number) => (x: number) => {
    const lin = linear ? Math.max(0, x) : srgbToLinear(clamp01(x))
    const v = clamp01(tone(clamp01((linearToSrgb(lin * gain) - black) / span)))
    return linear ? srgbToLinear(v) : v
  }
  return [channel((raw[0] / grey) * ev), channel((raw[1] / grey) * ev), channel((raw[2] / grey) * ev)]
}

/** Vibrance favours what is least saturated; saturation is even. The Vibrance adjustment's, and Develop's. */
function applyVibrance(vibrance: number, saturation: number, r: number, g: number, b: number, out: Float32Array): void {
  const l = luma(r, g, b)
  const sat = Math.max(r, g, b) - Math.min(r, g, b)
  const v = vibrance / 100
  const k = (1 + (v >= 0 ? v * (1 - sat) : v)) * (1 + saturation / 100)
  out[0] = clamp01(l + (r - l) * k)
  out[1] = clamp01(l + (g - l) * k)
  out[2] = clamp01(l + (b - l) * k)
}

/** The colour a gradient map gives a luma, in the working space. */
function gradientFn(adj: Extract<Adjustment, { kind: 'gradientMap' }>, linear: boolean): (l: number) => [number, number, number] {
  const stops = [...adj.stops].sort((a, b) => a.pos - b.pos).map((s) => ({ pos: s.pos, color: s.color.map((v) => (linear ? srgbToLinear(v) : v)) as [number, number, number] }))
  return (l: number) => {
    const t = adj.reverse ? 1 - clamp01(l) : clamp01(l)
    if (t <= stops[0].pos) return stops[0].color
    for (let i = 1; i < stops.length; i++) {
      const a = stops[i - 1]
      const b = stops[i]
      if (t <= b.pos) {
        const k = b.pos > a.pos ? (t - a.pos) / (b.pos - a.pos) : 1
        return [a.color[0] + (b.color[0] - a.color[0]) * k, a.color[1] + (b.color[1] - a.color[1]) * k, a.color[2] + (b.color[2] - a.color[2]) * k]
      }
    }
    return stops[stops.length - 1].color
  }
}

/* ------------------------------------------------------------------ */
/* The kinds that mix channels                                         */
/* ------------------------------------------------------------------ */

function applyHueSaturation(p: Float32Array, r: number, g: number, b: number, out: Float32Array): void {
  if (p[21] > 0.5) {
    // colorize: one hue and saturation, the pixel's own lightness
    let l = luma(r, g, b)
    const light = p[24] / 100
    l = light >= 0 ? l + (1 - l) * light : l * (1 + light)
    const c = hslToRgb(p[22], p[23] / 100, clamp01(l))
    out[0] = clamp01(c[0])
    out[1] = clamp01(c[1])
    out[2] = clamp01(c[2])
    return
  }
  const [h, s, l] = rgbToHsl(r, g, b)
  let dh = p[0]
  let ds = p[1]
  let dl = p[2]
  for (let i = 0; i < 6; i++) {
    const w = hueWeight(h, i * 60)
    if (w <= 0) continue
    dh += w * p[3 + i * 3]
    ds += w * p[4 + i * 3]
    dl += w * p[5 + i * 3]
  }
  const s2 = clamp01(s * (1 + ds / 100))
  const l2 = clamp01(dl >= 0 ? l + (1 - l) * (dl / 100) : l * (1 + dl / 100))
  const c = hslToRgb(h + dh, s2, l2)
  out[0] = clamp01(c[0])
  out[1] = clamp01(c[1])
  out[2] = clamp01(c[2])
}

function applyColorBalance(p: Float32Array, r: number, g: number, b: number, out: Float32Array): void {
  const l0 = luma(r, g, b)
  const ws = 1 - smoothS(clamp01(l0 / 0.5))
  const wh = smoothS(clamp01((l0 - 0.5) / 0.5))
  const wm = clamp01(1 - Math.abs(l0 - 0.5) * 2)
  const k = 0.3 / 100
  let nr = r + (ws * p[0] + wm * p[3] + wh * p[6]) * k
  let ng = g + (ws * p[1] + wm * p[4] + wh * p[7]) * k
  let nb = b + (ws * p[2] + wm * p[5] + wh * p[8]) * k
  if (p[9] > 0.5) {
    const d = l0 - luma(nr, ng, nb)
    nr += d
    ng += d
    nb += d
  }
  out[0] = clamp01(nr)
  out[1] = clamp01(ng)
  out[2] = clamp01(nb)
}

function applyBlackWhite(p: Float32Array, r: number, g: number, b: number, out: Float32Array): void {
  const d = decompose(r, g, b)
  const grey = clamp01(d.min + d.secondary * (p[d.secondaryRange] / 100) + d.primary * (p[d.primaryRange] / 100))
  if (p[6] > 0.5) {
    const c = hslToRgb(p[7], p[8] / 100, grey)
    out[0] = clamp01(c[0])
    out[1] = clamp01(c[1])
    out[2] = clamp01(c[2])
    return
  }
  out[0] = out[1] = out[2] = grey
}

function applySelectiveColor(p: Float32Array, r: number, g: number, b: number, out: Float32Array): void {
  const d = decompose(r, g, b)
  const v = [r, g, b]
  const weights = new Float32Array(9)
  weights[d.primaryRange] += d.primary
  weights[d.secondaryRange] += d.secondary
  const min = d.min
  const max = d.max
  weights[6] = min > 0.5 ? (min - 0.5) * 2 : 0
  weights[8] = max < 0.5 ? (0.5 - max) * 2 : 0
  weights[7] = clamp01(1 - (Math.abs(max - 0.5) + Math.abs(min - 0.5)))
  const relative = p[36] > 0.5
  const out3 = [r, g, b]
  for (let range = 0; range < 9; range++) {
    const w = weights[range]
    if (w <= 0) continue
    const k = p[range * 4 + 3] / 100
    for (let c = 0; c < 3; c++) {
      // more of the channel's ink (cyan for red, magenta for green, yellow for blue) or more black: less of the channel
      const ink = p[range * 4 + c] / 100 + k
      out3[c] -= w * ink * (relative ? 1 - v[c] : 1)
    }
  }
  out[0] = clamp01(out3[0])
  out[1] = clamp01(out3[1])
  out[2] = clamp01(out3[2])
}

/** Trilinear lookup in a cube of `size³`, red fastest. */
export function lut3dSample(data: ArrayLike<number>, size: number, r: number, g: number, b: number, out: Float32Array): void {
  const n = size - 1
  const fr = clamp01(r) * n
  const fg = clamp01(g) * n
  const fb = clamp01(b) * n
  const r0 = Math.min(n - 1, Math.floor(fr))
  const g0 = Math.min(n - 1, Math.floor(fg))
  const b0 = Math.min(n - 1, Math.floor(fb))
  const tr = fr - r0
  const tg = fg - g0
  const tb = fb - b0
  for (let c = 0; c < 3; c++) {
    const at = (ri: number, gi: number, bi: number) => data[((bi * size + gi) * size + ri) * 3 + c]
    const c00 = at(r0, g0, b0) * (1 - tr) + at(r0 + 1, g0, b0) * tr
    const c10 = at(r0, g0 + 1, b0) * (1 - tr) + at(r0 + 1, g0 + 1, b0) * tr
    const c01 = at(r0, g0, b0 + 1) * (1 - tr) + at(r0 + 1, g0, b0 + 1) * tr
    const c11 = at(r0, g0 + 1, b0 + 1) * (1 - tr) + at(r0 + 1, g0 + 1, b0 + 1) * tr
    out[c] = (c00 * (1 - tg) + c10 * tg) * (1 - tb) + (c01 * (1 - tg) + c11 * tg) * tb
  }
}

/* ------------------------------------------------------------------ */
/* Compiling                                                           */
/* ------------------------------------------------------------------ */

const CACHE = new WeakMap<Adjustment, Map<boolean, CompiledAdjustment>>()

/** An adjustment as arithmetic for a document's working space. Cached by the adjustment's identity: adjustments are never mutated. */
export function compileAdjustment(adj: Adjustment, linear: boolean): CompiledAdjustment {
  let byLinear = CACHE.get(adj)
  const known = byLinear?.get(linear)
  if (known) return known
  const compiled = compile(adj, linear)
  if (!byLinear) {
    byLinear = new Map()
    CACHE.set(adj, byLinear)
  }
  byLinear.set(linear, compiled)
  return compiled
}

function compile(adj: Adjustment, linear: boolean): CompiledAdjustment {
  const params = new Float32Array(64)
  const base = { table: null as Float32Array | null, matrix: null as Float32Array | null, lut: null as CompiledAdjustment['lut'], params }
  const fns = channelFns(adj, linear)
  if (fns) {
    const table = new Float32Array(TABLE_SIZE * 4)
    for (let i = 0; i < TABLE_SIZE; i++) {
      const x = i / (TABLE_SIZE - 1)
      table[i * 4] = fns[0](x)
      table[i * 4 + 1] = fns[1](x)
      table[i * 4 + 2] = fns[2](x)
    }
    return {
      ...base,
      mode: AdjustMode.Channels,
      table,
      apply: (r, g, b, out) => {
        out[0] = fns[0](r)
        out[1] = fns[1](g)
        out[2] = fns[2](b)
      },
    }
  }
  switch (adj.kind) {
    case 'gradientMap': {
      const f = gradientFn(adj, linear)
      const table = new Float32Array(TABLE_SIZE * 4)
      for (let i = 0; i < TABLE_SIZE; i++) table.set(f(i / (TABLE_SIZE - 1)), i * 4)
      return {
        ...base,
        mode: AdjustMode.Luma,
        table,
        apply: (r, g, b, out) => {
          const c = f(luma(r, g, b))
          out[0] = clamp01(c[0])
          out[1] = clamp01(c[1])
          out[2] = clamp01(c[2])
        },
      }
    }
    case 'channelMixer': {
      const rows = adj.monochrome ? [adj.gray, adj.gray, adj.gray] : [adj.red, adj.green, adj.blue]
      const m = new Float32Array(16)
      rows.forEach((row, i) => {
        m[i * 4] = row[0] / 100
        m[i * 4 + 1] = row[1] / 100
        m[i * 4 + 2] = row[2] / 100
        m[i * 4 + 3] = row[3] / 100
      })
      m[15] = 1
      return {
        ...base,
        mode: AdjustMode.Matrix,
        matrix: m,
        apply: (r, g, b, out) => {
          out[0] = clamp01(m[0] * r + m[1] * g + m[2] * b + m[3])
          out[1] = clamp01(m[4] * r + m[5] * g + m[6] * b + m[7])
          out[2] = clamp01(m[8] * r + m[9] * g + m[10] * b + m[11])
        },
      }
    }
    case 'photoFilter': {
      const f = adj.color.map((v) => (linear ? srgbToLinear(v) : v))
      params.set([f[0], f[1], f[2], adj.density, adj.preserveLuminosity ? 1 : 0])
      return {
        ...base,
        mode: AdjustMode.PhotoFilter,
        apply: (r, g, b, out) => {
          const d = adj.density
          let nr = r + (r * f[0] - r) * d
          let ng = g + (g * f[1] - g) * d
          let nb = b + (b * f[2] - b) * d
          if (adj.preserveLuminosity) {
            const l1 = luma(nr, ng, nb)
            const k = l1 > 1e-6 ? luma(r, g, b) / l1 : 1
            nr *= k
            ng *= k
            nb *= k
          }
          out[0] = clamp01(nr)
          out[1] = clamp01(ng)
          out[2] = clamp01(nb)
        },
      }
    }
    case 'vibrance': {
      params.set([adj.vibrance, adj.saturation])
      return {
        ...base,
        mode: AdjustMode.Vibrance,
        apply: (r, g, b, out) => applyVibrance(adj.vibrance, adj.saturation, r, g, b, out),
      }
    }
    case 'develop': {
      const f = developFns(adj, linear)
      const table = new Float32Array(TABLE_SIZE * 4)
      for (let i = 0; i < TABLE_SIZE; i++) {
        const x = i / (TABLE_SIZE - 1)
        table[i * 4] = f[0](x)
        table[i * 4 + 1] = f[1](x)
        table[i * 4 + 2] = f[2](x)
      }
      params.set([adj.vibrance, adj.saturation])
      return {
        ...base,
        mode: AdjustMode.Develop,
        table,
        apply: (r, g, b, out) => applyVibrance(adj.vibrance, adj.saturation, f[0](r), f[1](g), f[2](b), out),
      }
    }
    case 'hueSaturation': {
      params.set([adj.master.hue, adj.master.saturation, adj.master.lightness])
      HUE_RANGES.forEach((name, i) => params.set([adj[name].hue, adj[name].saturation, adj[name].lightness], 3 + i * 3))
      params.set([adj.colorize ? 1 : 0, adj.colorizeHue, adj.colorizeSaturation, adj.colorizeLightness], 21)
      return { ...base, mode: AdjustMode.HueSaturation, apply: (r, g, b, out) => applyHueSaturation(params, r, g, b, out) }
    }
    case 'colorBalance': {
      params.set([...adj.shadows, ...adj.midtones, ...adj.highlights, adj.preserveLuminosity ? 1 : 0])
      return { ...base, mode: AdjustMode.ColorBalance, apply: (r, g, b, out) => applyColorBalance(params, r, g, b, out) }
    }
    case 'blackWhite': {
      params.set([adj.reds, adj.yellows, adj.greens, adj.cyans, adj.blues, adj.magentas, adj.tint ? 1 : 0, adj.tintHue, adj.tintSaturation])
      return { ...base, mode: AdjustMode.BlackWhite, apply: (r, g, b, out) => applyBlackWhite(params, r, g, b, out) }
    }
    case 'selectiveColor': {
      SELECTIVE_RANGES.forEach((name, i) => params.set(adj.ranges[name], i * 4))
      params[36] = adj.relative ? 1 : 0
      return { ...base, mode: AdjustMode.SelectiveColor, apply: (r, g, b, out) => applySelectiveColor(params, r, g, b, out) }
    }
    case 'colorLookup': {
      // 3D: the file's encoded domain in, its encoded values out
      const data = Float32Array.from(adj.data)
      params.set([...adj.domainMin, ...adj.domainMax, adj.size, linear ? 1 : 0])
      const tmp = new Float32Array(3)
      return {
        ...base,
        mode: AdjustMode.Lut3d,
        lut: { size: adj.size, data },
        apply: (r, g, b, out) => {
          const enc = linear ? [linearToSrgb(clamp01(r)), linearToSrgb(clamp01(g)), linearToSrgb(clamp01(b))] : [r, g, b]
          const u = [0, 1, 2].map((c) => (enc[c] - adj.domainMin[c]) / (adj.domainMax[c] - adj.domainMin[c] || 1))
          lut3dSample(data, adj.size, u[0], u[1], u[2], tmp)
          for (let c = 0; c < 3; c++) out[c] = clamp01(linear ? srgbToLinear(clamp01(tmp[c])) : tmp[c])
        },
      }
    }
    case 'invert':
      return {
        ...base,
        mode: AdjustMode.Invert,
        apply: (r, g, b, out) => {
          out[0] = 1 - clamp01(r)
          out[1] = 1 - clamp01(g)
          out[2] = 1 - clamp01(b)
        },
      }
    case 'posterize': {
      const n = adj.levels
      params[0] = n
      // a value exactly at a step (51/255 for five levels) is that step, on the GPU too, whose half-float
      // projections hold it a few ten-thousandths lower: a hair of tolerance decides the tie the same way
      const f = (x: number) => Math.min(n - 1, Math.floor(clamp01(x) * n + SWITCH_TOLERANCE)) / (n - 1)
      return {
        ...base,
        mode: AdjustMode.Posterize,
        apply: (r, g, b, out) => {
          out[0] = f(r)
          out[1] = f(g)
          out[2] = f(b)
        },
      }
    }
    case 'threshold': {
      params[0] = adj.level
      return {
        ...base,
        mode: AdjustMode.Threshold,
        apply: (r, g, b, out) => {
          const v = luma(r, g, b) >= adj.level - SWITCH_TOLERANCE / 5 ? 1 : 0
          out[0] = out[1] = out[2] = v
        },
      }
    }
    default:
      // unreachable: every kind is handled above or by its channel functions
      return { ...base, mode: AdjustMode.Channels, apply: (r, g, b, out) => out.set([r, g, b]) }
  }
}

/**
 * The adjustment's effect on a whole cube of colours, as a `.cube` would hold
 * it: `size³` samples over the encoded domain 0..1, red fastest. What Export
 * as LUT writes.
 */
export function sampleCube(adj: Adjustment, size: number): Float32Array {
  const c = compileAdjustment(adj, false)
  const out = new Float32Array(size * size * size * 3)
  const px = new Float32Array(3)
  let i = 0
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        c.apply(r / (size - 1), g / (size - 1), b / (size - 1), px)
        out[i++] = px[0]
        out[i++] = px[1]
        out[i++] = px[2]
      }
    }
  }
  return out
}

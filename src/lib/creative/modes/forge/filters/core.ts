import { gaussianBlur } from '../raster/blur'
import { registerFilter, type FilterContext, type FilterDefinition } from './registry'

/**
 * The core filter set (28.9): blur (Gaussian, motion, radial, lens,
 * surface), sharpen (unsharp mask, smart sharpen), noise (add, reduce),
 * distort (lens correction, twirl, pinch, ripple), stylize (emboss, find edges, solarize) and
 * render (clouds, gradient, pattern) — each a registration through the
 * filter interface, and nothing more.
 *
 * Every `run` works on premultiplied working-space floats and returns a
 * buffer the size of its input; the caller trusts only the part its reach
 * allows. Lengths are document pixels at full resolution, scaled by
 * `ctx.scale` for a proxy. Gaussian Blur's radius means what Trace's does —
 * σ = radius / 2 — so the word means one thing across the suite (25.3).
 */

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/** Premultiplied RGBA at a point, bilinear, the region's edge extended. */
function sample(ctx: FilterContext, x: number, y: number, out: Float32Array | number[], k = 1, add = false): void {
  const { src, width: w, height: h } = ctx
  const fx = Math.min(w - 1, Math.max(0, x - 0.5))
  const fy = Math.min(h - 1, Math.max(0, y - 0.5))
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const x1 = Math.min(w - 1, x0 + 1)
  const y1 = Math.min(h - 1, y0 + 1)
  const ax = fx - x0
  const ay = fy - y0
  for (let c = 0; c < 4; c++) {
    const a = src[(y0 * w + x0) * 4 + c] * (1 - ax) + src[(y0 * w + x1) * 4 + c] * ax
    const b = src[(y1 * w + x0) * 4 + c] * (1 - ax) + src[(y1 * w + x1) * 4 + c] * ax
    const v = (a * (1 - ay) + b * ay) * k
    out[c] = add ? out[c] + v : v
  }
}

/** A stable value in 0..1 for an integer point and a seed. */
function hash(x: number, y: number, seed: number): number {
  let n = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1442695041)
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}

function eachPixel(ctx: FilterContext, f: (x: number, y: number, i: number, out: Float32Array) => void): Float32Array {
  const out = new Float32Array(ctx.src.length)
  for (let y = 0; y < ctx.height; y++) for (let x = 0; x < ctx.width; x++) f(x, y, (y * ctx.width + x) * 4, out)
  return out
}

const num = (ctx: FilterContext, key: string) => ctx.params[key] as number

/* ------------------------------------------------------------------ */
/* Blur                                                                */
/* ------------------------------------------------------------------ */

const gaussian: FilterDefinition = {
  id: 'gaussianBlur',
  family: 'blur',
  nameKey: 'gaussianBlur',
  params: [{ key: 'radius', kind: 'number', default: 4, min: 0, max: 250, step: 0.1, labelKey: 'radius', unit: 'px', length: true, animatable: true }],
  reach: (p) => Math.ceil(((p.radius as number) / 2) * 3) + 1,
  grows: true,
  run: (ctx) => gaussianBlur(ctx.src, ctx.width, ctx.height, 4, (num(ctx, 'radius') / 2) * ctx.scale),
}

const motion: FilterDefinition = {
  id: 'motionBlur',
  family: 'blur',
  nameKey: 'motionBlur',
  params: [
    { key: 'angle', kind: 'number', default: 0, min: -180, max: 180, labelKey: 'angle', unit: '°', animatable: true },
    { key: 'distance', kind: 'number', default: 20, min: 0, max: 500, labelKey: 'distance', unit: 'px', length: true, animatable: true },
  ],
  reach: (p) => Math.ceil((p.distance as number) / 2) + 1,
  grows: true,
  run: (ctx) => {
    const d = num(ctx, 'distance') * ctx.scale
    if (d < 0.5) return ctx.src.slice()
    const t = (num(ctx, 'angle') * Math.PI) / 180
    const dx = Math.cos(t)
    const dy = -Math.sin(t)
    const n = Math.max(2, Math.ceil(d))
    const acc = [0, 0, 0, 0]
    return eachPixel(ctx, (x, y, i, out) => {
      acc[0] = acc[1] = acc[2] = acc[3] = 0
      for (let s = 0; s < n; s++) {
        const o = (s / (n - 1) - 0.5) * d
        sample(ctx, x + 0.5 + dx * o, y + 0.5 + dy * o, acc, 1 / n, true)
      }
      out.set(acc, i)
    })
  },
}

const radial: FilterDefinition = {
  id: 'radialBlur',
  family: 'blur',
  nameKey: 'radialBlur',
  params: [
    { key: 'amount', kind: 'number', default: 10, min: 1, max: 100, labelKey: 'amount', animatable: true },
    { key: 'method', kind: 'choice', default: 'spin', choices: ['spin', 'zoom'], labelKey: 'method' },
    { key: 'centerX', kind: 'number', default: 50, min: 0, max: 100, labelKey: 'centerX', unit: '%', animatable: true },
    { key: 'centerY', kind: 'number', default: 50, min: 0, max: 100, labelKey: 'centerY', unit: '%', animatable: true },
  ],
  reach: () => 'canvas',
  grows: true,
  run: (ctx) => {
    const cx = (num(ctx, 'centerX') / 100) * ctx.canvasWidth - ctx.originX
    const cy = (num(ctx, 'centerY') / 100) * ctx.canvasHeight - ctx.originY
    const amount = num(ctx, 'amount') / 100
    const spin = ctx.params.method === 'spin'
    const n = 24
    const acc = [0, 0, 0, 0]
    return eachPixel(ctx, (x, y, i, out) => {
      const px = x + 0.5 - cx
      const py = y + 0.5 - cy
      acc[0] = acc[1] = acc[2] = acc[3] = 0
      for (let s = 0; s < n; s++) {
        const u = s / (n - 1) - 0.5
        if (spin) {
          // along an arc about the centre: up to a sixth of a turn either way
          const a = u * amount * (Math.PI / 3)
          const c = Math.cos(a)
          const si = Math.sin(a)
          sample(ctx, cx + px * c - py * si, cy + px * si + py * c, acc, 1 / n, true)
        } else {
          // along the ray to the centre: up to a third of the way
          const k = 1 + u * amount * 0.66
          sample(ctx, cx + px * k, cy + py * k, acc, 1 / n, true)
        }
      }
      out.set(acc, i)
    })
  },
}

/** A disc of sample points (a Vogel spiral): an even bokeh at any radius for a fixed cost. */
const DISC = Array.from({ length: 64 }, (_, k) => {
  const r = Math.sqrt((k + 0.5) / 64)
  const a = k * 2.399963229728653
  return [r * Math.cos(a), r * Math.sin(a)]
})

const lens: FilterDefinition = {
  id: 'lensBlur',
  family: 'blur',
  nameKey: 'lensBlur',
  params: [{ key: 'radius', kind: 'number', default: 8, min: 0, max: 100, labelKey: 'radius', unit: 'px', length: true, animatable: true }],
  reach: (p) => Math.ceil(p.radius as number) + 1,
  grows: true,
  run: (ctx) => {
    const r = num(ctx, 'radius') * ctx.scale
    if (r < 0.5) return ctx.src.slice()
    const acc = [0, 0, 0, 0]
    return eachPixel(ctx, (x, y, i, out) => {
      acc[0] = acc[1] = acc[2] = acc[3] = 0
      for (const [u, v] of DISC) sample(ctx, x + 0.5 + u * r, y + 0.5 + v * r, acc, 1 / DISC.length, true)
      out.set(acc, i)
    })
  },
}

const surface: FilterDefinition = {
  id: 'surfaceBlur',
  family: 'blur',
  nameKey: 'surfaceBlur',
  params: [
    { key: 'radius', kind: 'number', default: 5, min: 1, max: 100, labelKey: 'radius', unit: 'px', length: true, animatable: true },
    { key: 'threshold', kind: 'number', default: 15, min: 2, max: 255, labelKey: 'threshold', animatable: true },
  ],
  reach: (p) => Math.ceil(p.radius as number) + 1,
  run: (ctx) => {
    // smooths what is alike and keeps edges: neighbours count less the more they differ, nothing past the threshold
    const r = Math.max(1, num(ctx, 'radius') * ctx.scale)
    const step = Math.max(1, Math.round(r / 4))
    const ri = Math.ceil(r)
    const t = num(ctx, 'threshold') / 255
    const { src, width: w, height: h } = ctx
    return eachPixel(ctx, (x, y, i, out) => {
      const a0 = src[i + 3]
      const l0 = a0 > 0 ? (0.2126 * src[i] + 0.7152 * src[i + 1] + 0.0722 * src[i + 2]) / a0 : 0
      let wsum = 0
      let r0 = 0
      let g0 = 0
      let b0 = 0
      let al = 0
      for (let dy = -ri; dy <= ri; dy += step) {
        for (let dx = -ri; dx <= ri; dx += step) {
          if (dx * dx + dy * dy > r * r) continue
          const xx = Math.min(w - 1, Math.max(0, x + dx))
          const yy = Math.min(h - 1, Math.max(0, y + dy))
          const j = (yy * w + xx) * 4
          const a = src[j + 3]
          const l = a > 0 ? (0.2126 * src[j] + 0.7152 * src[j + 1] + 0.0722 * src[j + 2]) / a : 0
          const diff = Math.abs(l - l0)
          if (diff >= t) continue
          const wt = 1 - diff / t
          wsum += wt
          r0 += src[j] * wt
          g0 += src[j + 1] * wt
          b0 += src[j + 2] * wt
          al += a * wt
        }
      }
      if (wsum <= 0) out.set(src.subarray(i, i + 4), i)
      else out.set([r0 / wsum, g0 / wsum, b0 / wsum, al / wsum], i)
    })
  },
}

/* ------------------------------------------------------------------ */
/* Sharpen                                                             */
/* ------------------------------------------------------------------ */

/** Straight colour minus its blur, amplified, where the difference passes a threshold — on premultiplied buffers. */
function sharpen(ctx: FilterContext, sigma: number, amount: number, detail: (d: number) => number): Float32Array {
  const blurred = gaussianBlur(ctx.src, ctx.width, ctx.height, 4, sigma)
  const { src } = ctx
  return eachPixel(ctx, (_x, _y, i, out) => {
    const a = src[i + 3]
    if (a <= 0) return
    const ba = blurred[i + 3] > 0 ? blurred[i + 3] : a
    for (let c = 0; c < 3; c++) {
      const v = src[i + c] / a
      const b = blurred[i + c] / ba
      out[i + c] = clamp01(v + amount * detail(v - b)) * a
    }
    out[i + 3] = a
  })
}

const unsharp: FilterDefinition = {
  id: 'unsharpMask',
  family: 'sharpen',
  nameKey: 'unsharpMask',
  params: [
    { key: 'amount', kind: 'number', default: 100, min: 1, max: 500, labelKey: 'amount', unit: '%', animatable: true },
    { key: 'radius', kind: 'number', default: 1, min: 0.1, max: 250, step: 0.1, labelKey: 'radius', unit: 'px', length: true, animatable: true },
    { key: 'threshold', kind: 'number', default: 0, min: 0, max: 255, labelKey: 'threshold', animatable: true },
  ],
  reach: (p) => Math.ceil((p.radius as number) * 3) + 1,
  run: (ctx) => {
    const t = num(ctx, 'threshold') / 255
    return sharpen(ctx, num(ctx, 'radius') * ctx.scale, num(ctx, 'amount') / 100, (d) => (Math.abs(d) >= t ? d : 0))
  },
}

const smart: FilterDefinition = {
  id: 'smartSharpen',
  family: 'sharpen',
  nameKey: 'smartSharpen',
  params: [
    { key: 'amount', kind: 'number', default: 150, min: 1, max: 500, labelKey: 'amount', unit: '%', animatable: true },
    { key: 'radius', kind: 'number', default: 1, min: 0.1, max: 64, step: 0.1, labelKey: 'radius', unit: 'px', length: true, animatable: true },
    { key: 'reduceNoise', kind: 'number', default: 10, min: 0, max: 100, labelKey: 'reduceNoise', unit: '%', animatable: true },
  ],
  reach: (p) => Math.ceil((p.radius as number) * 3) + 1,
  run: (ctx) => {
    // detail below the noise floor fades in softly instead of being amplified with the rest
    const floor = (num(ctx, 'reduceNoise') / 100) * 0.03
    const soft = (d: number) => {
      if (floor <= 0) return d
      const m = Math.abs(d)
      const k = m >= 2 * floor ? 1 : m <= floor ? 0 : (m - floor) / floor
      return d * k * k * (3 - 2 * k)
    }
    return sharpen(ctx, num(ctx, 'radius') * ctx.scale, num(ctx, 'amount') / 100, soft)
  },
}

/* ------------------------------------------------------------------ */
/* Noise                                                               */
/* ------------------------------------------------------------------ */

const addNoise: FilterDefinition = {
  id: 'addNoise',
  family: 'noise',
  nameKey: 'addNoise',
  params: [
    { key: 'amount', kind: 'number', default: 12.5, min: 0, max: 400, step: 0.1, labelKey: 'amount', unit: '%', animatable: true },
    { key: 'distribution', kind: 'choice', default: 'uniform', choices: ['uniform', 'gaussian'], labelKey: 'distribution' },
    { key: 'monochromatic', kind: 'boolean', default: false, labelKey: 'monochromatic' },
  ],
  reach: () => 0,
  run: (ctx) => {
    const a = (num(ctx, 'amount') / 100) * 0.5
    const gauss = ctx.params.distribution === 'gaussian'
    const mono = ctx.params.monochromatic === true
    const { src } = ctx
    const inv = 1 / ctx.scale
    return eachPixel(ctx, (x, y, i, out) => {
      const al = src[i + 3]
      if (al <= 0) return
      // the same grain wherever the tile edges fall: seeded by the document position
      const px = Math.floor((ctx.originX + x) * inv)
      const py = Math.floor((ctx.originY + y) * inv)
      const draw = (c: number) => {
        const u = hash(px, py, ctx.seed + c * 7919)
        if (!gauss) return (u - 0.5) * 2 * a
        const v = hash(px, py, ctx.seed + c * 7919 + 104729)
        return Math.sqrt(-2 * Math.log(Math.max(1e-9, u))) * Math.cos(2 * Math.PI * v) * a * 0.5
      }
      const m = mono ? draw(0) : 0
      for (let c = 0; c < 3; c++) out[i + c] = clamp01(src[i + c] / al + (mono ? m : draw(c))) * al
      out[i + 3] = al
    })
  },
}

const reduceNoise: FilterDefinition = {
  id: 'reduceNoise',
  family: 'noise',
  nameKey: 'reduceNoise',
  params: [
    { key: 'strength', kind: 'number', default: 6, min: 0, max: 10, step: 0.1, labelKey: 'strength', animatable: true },
    { key: 'preserveDetails', kind: 'number', default: 60, min: 0, max: 100, labelKey: 'preserveDetails', unit: '%', animatable: true },
  ],
  reach: () => 3,
  run: (ctx) => {
    const strength = num(ctx, 'strength') / 10
    const range = 0.02 + 0.25 * (1 - num(ctx, 'preserveDetails') / 100)
    const { src, width: w, height: h } = ctx
    return eachPixel(ctx, (x, y, i, out) => {
      const a0 = src[i + 3]
      if (a0 <= 0) return
      const c0 = [src[i] / a0, src[i + 1] / a0, src[i + 2] / a0]
      const acc = [0, 0, 0]
      let wsum = 0
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const xx = Math.min(w - 1, Math.max(0, x + dx))
          const yy = Math.min(h - 1, Math.max(0, y + dy))
          const j = (yy * w + xx) * 4
          const a = src[j + 3]
          if (a <= 0) continue
          const d = Math.abs(src[j] / a - c0[0]) + Math.abs(src[j + 1] / a - c0[1]) + Math.abs(src[j + 2] / a - c0[2])
          const wt = Math.exp(-(dx * dx + dy * dy) / 4.5) * Math.exp(-(d * d) / (2 * range * range))
          wsum += wt
          for (let c = 0; c < 3; c++) acc[c] += (src[j + c] / a) * wt
        }
      }
      for (let c = 0; c < 3; c++) out[i + c] = (c0[c] + ((wsum > 0 ? acc[c] / wsum : c0[c]) - c0[c]) * strength) * a0
      out[i + 3] = a0
    })
  },
}

/* ------------------------------------------------------------------ */
/* Distort                                                             */
/* ------------------------------------------------------------------ */

/** A distortion: each pixel reads the source at a point a mapping gives, in this level's pixels. */
function remap(ctx: FilterContext, map: (x: number, y: number) => [number, number]): Float32Array {
  return eachPixel(ctx, (x, y, i, out) => {
    const [sx, sy] = map(ctx.originX + x + 0.5, ctx.originY + y + 0.5)
    sample(ctx, sx - ctx.originX, sy - ctx.originY, out.subarray(i, i + 4))
  })
}

const twirl: FilterDefinition = {
  id: 'twirl',
  family: 'distort',
  nameKey: 'twirl',
  params: [{ key: 'angle', kind: 'number', default: 50, min: -999, max: 999, labelKey: 'angle', unit: '°', animatable: true }],
  reach: () => 'canvas',
  run: (ctx) => {
    const cx = ctx.canvasWidth / 2
    const cy = ctx.canvasHeight / 2
    const R = Math.min(cx, cy)
    const t = (num(ctx, 'angle') * Math.PI) / 180
    return remap(ctx, (x, y) => {
      const dx = x - cx
      const dy = y - cy
      const d = Math.hypot(dx, dy)
      if (d >= R) return [x, y]
      const a = -t * (1 - d / R)
      return [cx + dx * Math.cos(a) - dy * Math.sin(a), cy + dx * Math.sin(a) + dy * Math.cos(a)]
    })
  },
}

/**
 * A lens put right (2026-12-31): barrel (above zero) or pincushion taken out by the
 * one-term radial model, scaled so no edge comes up empty, and the light a lens
 * loses towards the corners given back or, below zero, taken. Zero is nothing
 * at all: the source as it came.
 */
const lensCorrection: FilterDefinition = {
  id: 'lens',
  family: 'distort',
  nameKey: 'lens',
  params: [
    { key: 'distortion', kind: 'number', default: 0, min: -100, max: 100, labelKey: 'distortion', animatable: true },
    { key: 'vignette', kind: 'number', default: 0, min: -100, max: 100, labelKey: 'vignette', animatable: true },
  ],
  reach: (p) => (p.distortion ? 'canvas' : 0),
  run: (ctx) => {
    const cx = ctx.canvasWidth / 2
    const cy = ctx.canvasHeight / 2
    const R = Math.hypot(cx, cy)
    const k = (num(ctx, 'distortion') / 100) * 0.3
    // the point furthest out that is read stays on the picture: the corner for a barrel, the nearer edge's middle for a pincushion
    const near = Math.min(cx, cy) / R
    const fit = k > 0 ? 1 / (1 + k) : 1 / (1 + k * near * near)
    const light = num(ctx, 'vignette') / 100
    const out = k
      ? remap(ctx, (x, y) => {
          const dx = x - cx
          const dy = y - cy
          const r = Math.hypot(dx, dy) / R
          const m = (1 + k * r * r) * fit
          return [cx + dx * m, cy + dy * m]
        })
      : new Float32Array(ctx.src)
    if (!light) return out
    return eachPixel({ ...ctx, src: out }, (x, y, i, px) => {
      const a = out[i + 3]
      const r = Math.hypot(ctx.originX + x + 0.5 - cx, ctx.originY + y + 0.5 - cy) / R
      const gain = light > 0 ? 1 + light * r * r * r : 1 + light * r * r
      for (let c = 0; c < 3; c++) px[i + c] = Math.min(a, Math.max(0, out[i + c] * gain))
      px[i + 3] = a
    })
  },
}

const pinch: FilterDefinition = {
  id: 'pinch',
  family: 'distort',
  nameKey: 'pinch',
  params: [{ key: 'amount', kind: 'number', default: 50, min: -100, max: 100, labelKey: 'amount', unit: '%', animatable: true }],
  reach: () => 'canvas',
  run: (ctx) => {
    const cx = ctx.canvasWidth / 2
    const cy = ctx.canvasHeight / 2
    const R = Math.min(cx, cy)
    const k = num(ctx, 'amount') / 100
    // pinching draws the middle in: a point reads from further out, the more so the nearer the centre
    const e = k >= 0 ? 1 / (1 + k) : 1 - k
    return remap(ctx, (x, y) => {
      const dx = x - cx
      const dy = y - cy
      const d = Math.hypot(dx, dy)
      if (d >= R || d <= 0) return [x, y]
      const s = Math.pow(d / R, e) * R
      return [cx + (dx / d) * s, cy + (dy / d) * s]
    })
  },
}

const ripple: FilterDefinition = {
  id: 'ripple',
  family: 'distort',
  nameKey: 'ripple',
  params: [
    { key: 'amount', kind: 'number', default: 100, min: -999, max: 999, labelKey: 'amount', unit: '%', animatable: true },
    { key: 'size', kind: 'choice', default: 'medium', choices: ['small', 'medium', 'large'], labelKey: 'size' },
  ],
  reach: (p) => Math.ceil((Math.abs(p.amount as number) / 100) * 4) + 1,
  run: (ctx) => {
    const amp = (num(ctx, 'amount') / 100) * 4 * ctx.scale
    const wave = (ctx.params.size === 'small' ? 8 : ctx.params.size === 'large' ? 32 : 16) * ctx.scale
    return remap(ctx, (x, y) => [x + amp * Math.sin((2 * Math.PI * y) / wave), y + amp * Math.sin((2 * Math.PI * x) / wave)])
  },
}

/* ------------------------------------------------------------------ */
/* Stylize                                                             */
/* ------------------------------------------------------------------ */

function lumaAt(ctx: FilterContext, x: number, y: number): number {
  const p = [0, 0, 0, 0]
  sample(ctx, x, y, p)
  return p[3] > 0 ? (0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]) / p[3] : 0
}

const emboss: FilterDefinition = {
  id: 'emboss',
  family: 'stylize',
  nameKey: 'emboss',
  params: [
    { key: 'angle', kind: 'number', default: 135, min: -180, max: 180, labelKey: 'angle', unit: '°', animatable: true },
    { key: 'height', kind: 'number', default: 3, min: 1, max: 100, labelKey: 'height', unit: 'px', length: true, animatable: true },
    { key: 'amount', kind: 'number', default: 100, min: 1, max: 500, labelKey: 'amount', unit: '%', animatable: true },
  ],
  reach: (p) => Math.ceil(p.height as number) + 1,
  run: (ctx) => {
    const t = (num(ctx, 'angle') * Math.PI) / 180
    const h = num(ctx, 'height') * ctx.scale
    const dx = Math.cos(t) * h
    const dy = -Math.sin(t) * h
    const k = num(ctx, 'amount') / 100
    return eachPixel(ctx, (x, y, i, out) => {
      const a = ctx.src[i + 3]
      if (a <= 0) return
      // light from the angle: a surface rising towards it is lit, one falling away is shaded; flat is grey
      const g = clamp01(0.5 + k * (lumaAt(ctx, x + 0.5 + dx, y + 0.5 + dy) - lumaAt(ctx, x + 0.5 - dx, y + 0.5 - dy)))
      out[i] = out[i + 1] = out[i + 2] = g * a
      out[i + 3] = a
    })
  },
}

const findEdges: FilterDefinition = {
  id: 'findEdges',
  family: 'stylize',
  nameKey: 'findEdges',
  params: [],
  reach: () => 1,
  run: (ctx) => {
    const { src, width: w, height: h } = ctx
    const at = (x: number, y: number, c: number) => {
      const j = (Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))) * 4
      return src[j + 3] > 0 ? src[j + c] / src[j + 3] : 0
    }
    return eachPixel(ctx, (x, y, i, out) => {
      const a = src[i + 3]
      if (a <= 0) return
      for (let c = 0; c < 3; c++) {
        const gx = at(x + 1, y - 1, c) + 2 * at(x + 1, y, c) + at(x + 1, y + 1, c) - at(x - 1, y - 1, c) - 2 * at(x - 1, y, c) - at(x - 1, y + 1, c)
        const gy = at(x - 1, y + 1, c) + 2 * at(x, y + 1, c) + at(x + 1, y + 1, c) - at(x - 1, y - 1, c) - 2 * at(x, y - 1, c) - at(x + 1, y - 1, c)
        // edges dark on white, in their own colour
        out[i + c] = clamp01(1 - Math.hypot(gx, gy) / 4) * a
      }
      out[i + 3] = a
    })
  },
}

const solarize: FilterDefinition = {
  id: 'solarize',
  family: 'stylize',
  nameKey: 'solarize',
  params: [],
  reach: () => 0,
  run: (ctx) =>
    eachPixel(ctx, (_x, _y, i, out) => {
      const a = ctx.src[i + 3]
      if (a <= 0) return
      for (let c = 0; c < 3; c++) {
        const v = ctx.src[i + c] / a
        out[i + c] = (v > 0.5 ? 1 - v : v) * a
      }
      out[i + 3] = a
    }),
}

/* ------------------------------------------------------------------ */
/* Render                                                              */
/* ------------------------------------------------------------------ */

/** Smooth value noise in 0..1, octaves summed: clouds. */
function fractal(x: number, y: number, seed: number): number {
  let sum = 0
  let amp = 0.5
  let f = 1
  for (let o = 0; o < 5; o++) {
    const fx = x * f
    const fy = y * f
    const ix = Math.floor(fx)
    const iy = Math.floor(fy)
    const tx = fx - ix
    const ty = fy - iy
    const sx = tx * tx * (3 - 2 * tx)
    const sy = ty * ty * (3 - 2 * ty)
    const a = hash(ix, iy, seed + o) + (hash(ix + 1, iy, seed + o) - hash(ix, iy, seed + o)) * sx
    const b = hash(ix, iy + 1, seed + o) + (hash(ix + 1, iy + 1, seed + o) - hash(ix, iy + 1, seed + o)) * sx
    sum += (a + (b - a) * sy) * amp
    amp /= 2
    f *= 2
  }
  return sum / 0.96875
}

const clouds: FilterDefinition = {
  id: 'clouds',
  family: 'render',
  nameKey: 'clouds',
  params: [
    { key: 'scale', kind: 'number', default: 100, min: 10, max: 400, labelKey: 'scale', unit: '%', animatable: true },
    { key: 'foreground', kind: 'color', default: '#000000', labelKey: 'foreground' },
    { key: 'background', kind: 'color', default: '#ffffff', labelKey: 'background' },
  ],
  reach: () => 0,
  run: (ctx) => {
    const cell = 128 * (num(ctx, 'scale') / 100)
    const inv = 1 / ctx.scale
    return eachPixel(ctx, (x, y, i, out) => {
      const t = fractal(((ctx.originX + x) * inv) / cell, ((ctx.originY + y) * inv) / cell, ctx.seed)
      for (let c = 0; c < 3; c++) out[i + c] = ctx.foreground[c] + (ctx.background[c] - ctx.foreground[c]) * t
      out[i + 3] = 1
    })
  },
}

const gradient: FilterDefinition = {
  id: 'renderGradient',
  family: 'render',
  nameKey: 'renderGradient',
  params: [
    { key: 'angle', kind: 'number', default: 90, min: -180, max: 180, labelKey: 'angle', unit: '°', animatable: true },
    { key: 'foreground', kind: 'color', default: '#000000', labelKey: 'foreground' },
    { key: 'background', kind: 'color', default: '#ffffff', labelKey: 'background' },
  ],
  reach: () => 0,
  run: (ctx) => {
    const t = (num(ctx, 'angle') * Math.PI) / 180
    const ux = Math.cos(t)
    const uy = -Math.sin(t)
    // the projection of the canvas's corners on the direction: the gradient spans exactly the canvas
    const corners = [0, ctx.canvasWidth].flatMap((x) => [0, ctx.canvasHeight].map((y) => x * ux + y * uy))
    const lo = Math.min(...corners)
    const span = Math.max(...corners) - lo || 1
    return eachPixel(ctx, (x, y, i, out) => {
      const p = clamp01(((ctx.originX + x + 0.5) * ux + (ctx.originY + y + 0.5) * uy - lo) / span)
      for (let c = 0; c < 3; c++) out[i + c] = ctx.foreground[c] + (ctx.background[c] - ctx.foreground[c]) * p
      out[i + 3] = 1
    })
  },
}

const pattern: FilterDefinition = {
  id: 'renderPattern',
  family: 'render',
  nameKey: 'renderPattern',
  params: [
    { key: 'pattern', kind: 'choice', default: 'checker', choices: ['checker', 'stripes', 'dots'], labelKey: 'pattern' },
    { key: 'size', kind: 'number', default: 32, min: 2, max: 1000, labelKey: 'cell', unit: 'px', length: true, animatable: true },
    { key: 'foreground', kind: 'color', default: '#000000', labelKey: 'foreground' },
    { key: 'background', kind: 'color', default: '#ffffff', labelKey: 'background' },
  ],
  reach: () => 0,
  run: (ctx) => {
    const s = Math.max(1, num(ctx, 'size') * ctx.scale)
    const kind = ctx.params.pattern
    return eachPixel(ctx, (x, y, i, out) => {
      const gx = (ctx.originX + x + 0.5) / s
      const gy = (ctx.originY + y + 0.5) / s
      let on: boolean
      if (kind === 'stripes') on = Math.floor(gx) % 2 === 0
      else if (kind === 'dots') on = Math.hypot(gx - Math.floor(gx) - 0.5, gy - Math.floor(gy) - 0.5) < 0.3
      else on = (Math.floor(gx) + Math.floor(gy)) % 2 === 0
      const c = on ? ctx.foreground : ctx.background
      out.set([c[0], c[1], c[2], 1], i)
    })
  },
}

/** The render filters cover every pixel of the canvas, not only the layer's own. */
export const FILLS = new Set(['clouds', 'renderGradient', 'renderPattern'])

let registered = false

/** Register the core set (once). */
export function registerCoreFilters(): void {
  if (registered) return
  registered = true
  for (const def of [gaussian, motion, radial, lens, surface, unsharp, smart, addNoise, reduceNoise, lensCorrection, twirl, pinch, ripple, emboss, findEdges, solarize, clouds, gradient, pattern]) registerFilter(def)
}

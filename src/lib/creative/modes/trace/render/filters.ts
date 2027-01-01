import type { Matrix } from '../../../object/transform'
import type { BlendMode } from '../model/types'
import type { Filter, RGBA } from './displayList'

/**
 * Raster effects on pixels (26.6) — the reference the GPU is held to.
 *
 * A layer's pixels go through its filters in order. A blur replaces them. A
 * drop shadow and an outer glow are made from the layer's **alpha** — shifted,
 * blurred, coloured — and go *beneath* the layer, composited onto what is under
 * it with their own blend mode. An inner shadow and an inner glow are made from
 * the alpha's **complement** — what is outside the shape, shifted and blurred,
 * or the shape's edge blurred inwards — masked by the alpha, and go *on top*.
 *
 * The blur is a true Gaussian, separable, out to three standard deviations,
 * with the edges treated as transparent. The standard deviation is half the
 * radius a person types, so a 10-unit blur spreads visibly about 15 units.
 */

export interface Plane {
  width: number
  height: number
  /** Premultiplied RGBA, 0..1. */
  data: Float32Array
}

function gaussianKernel(sigma: number): Float32Array {
  const r = Math.max(1, Math.ceil(sigma * 3))
  const k = new Float32Array(r * 2 + 1)
  let sum = 0
  for (let i = -r; i <= r; i++) {
    const w = Math.exp(-(i * i) / (2 * sigma * sigma))
    k[i + r] = w
    sum += w
  }
  for (let i = 0; i < k.length; i++) k[i] /= sum
  return k
}

/** A separable Gaussian blur of every channel, in place, `sigma` in pixels. */
export function gaussianBlur(p: Plane, sigma: number): Plane {
  if (!(sigma > 0.25)) return p
  const { width: w, height: h } = p
  const k = gaussianKernel(sigma)
  const r = (k.length - 1) / 2
  const tmp = new Float32Array(p.data.length)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let a0 = 0
      let a1 = 0
      let a2 = 0
      let a3 = 0
      for (let i = -r; i <= r; i++) {
        const xx = x + i
        if (xx < 0 || xx >= w) continue
        const wgt = k[i + r]
        const o = (y * w + xx) * 4
        a0 += p.data[o] * wgt
        a1 += p.data[o + 1] * wgt
        a2 += p.data[o + 2] * wgt
        a3 += p.data[o + 3] * wgt
      }
      const o = (y * w + x) * 4
      tmp[o] = a0
      tmp[o + 1] = a1
      tmp[o + 2] = a2
      tmp[o + 3] = a3
    }
  }
  const out = new Float32Array(p.data.length)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let a0 = 0
      let a1 = 0
      let a2 = 0
      let a3 = 0
      for (let i = -r; i <= r; i++) {
        const yy = y + i
        if (yy < 0 || yy >= h) continue
        const wgt = k[i + r]
        const o = (yy * w + x) * 4
        a0 += tmp[o] * wgt
        a1 += tmp[o + 1] * wgt
        a2 += tmp[o + 2] * wgt
        a3 += tmp[o + 3] * wgt
      }
      const o = (y * w + x) * 4
      out[o] = a0
      out[o + 1] = a1
      out[o + 2] = a2
      out[o + 3] = a3
    }
  }
  return { width: w, height: h, data: out }
}

/** The alpha of `p`, shifted by (dx, dy) pixels with bilinear sampling, optionally complemented. */
function shiftedAlpha(p: Plane, dx: number, dy: number, complement: boolean): Float32Array {
  const { width: w, height: h } = p
  const out = new Float32Array(w * h)
  const at = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return 0
    return p.data[(y * w + x) * 4 + 3]
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sx = x - dx
      const sy = y - dy
      const x0 = Math.floor(sx)
      const y0 = Math.floor(sy)
      const fx = sx - x0
      const fy = sy - y0
      const a = (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy
      out[y * w + x] = complement ? 1 - a : a
    }
  }
  return out
}

/** A plane of one colour at the given per-pixel alpha, times `opacity`. */
function colourise(alpha: Float32Array, width: number, height: number, color: RGBA, opacity: number): Plane {
  const data = new Float32Array(width * height * 4)
  const k = color.a * opacity
  for (let i = 0; i < alpha.length; i++) {
    const a = Math.min(1, Math.max(0, alpha[i])) * k
    data[i * 4] = color.r * a
    data[i * 4 + 1] = color.g * a
    data[i * 4 + 2] = color.b * a
    data[i * 4 + 3] = a
  }
  return { width, height, data }
}

function alphaPlane(a: Float32Array, width: number, height: number): Plane {
  const data = new Float32Array(width * height * 4)
  for (let i = 0; i < a.length; i++) data[i * 4 + 3] = a[i]
  return { width, height, data }
}

function alphaOf(p: Plane): Float32Array {
  const out = new Float32Array(p.width * p.height)
  for (let i = 0; i < out.length; i++) out[i] = p.data[i * 4 + 3]
  return out
}

export interface Filtered {
  layer: Plane
  /** Planes composited beneath the layer, onto what is under it. */
  under: { plane: Plane; blend: BlendMode }[]
  /** Planes composited onto the layer itself. */
  over: { plane: Plane; blend: BlendMode }[]
}

/**
 * Run a layer through its filters at `pixelsPerUnit`. `linear` maps a
 * document offset to pixels — a shadow's (dx, dy) turns with the view.
 */
export function applyFilters(layer: Plane, filters: readonly Filter[], pixelsPerUnit: number, linear: Matrix): Filtered {
  let current = layer
  const under: Filtered['under'] = []
  const over: { plane: Plane; blend: BlendMode }[] = []
  const { width: w, height: h } = layer
  for (const f of filters) {
    const sigma = f.sigma * pixelsPerUnit
    switch (f.kind) {
      case 'blur':
        current = gaussianBlur(current, sigma)
        break
      case 'dropShadow': {
        const dx = linear[0] * f.dx + linear[2] * f.dy
        const dy = linear[1] * f.dx + linear[3] * f.dy
        const a = gaussianBlur(alphaPlane(shiftedAlpha(current, dx, dy, false), w, h), sigma)
        under.push({ plane: colourise(alphaOf(a), w, h, f.color, f.opacity), blend: f.blend })
        break
      }
      case 'outerGlow': {
        const a = gaussianBlur(alphaPlane(alphaOf(current), w, h), sigma)
        under.push({ plane: colourise(alphaOf(a), w, h, f.color, f.opacity), blend: f.blend })
        break
      }
      case 'innerShadow': {
        const dx = linear[0] * f.dx + linear[2] * f.dy
        const dy = linear[1] * f.dx + linear[3] * f.dy
        const inside = alphaOf(current)
        const a = alphaOf(gaussianBlur(alphaPlane(shiftedAlpha(current, dx, dy, true), w, h), sigma))
        for (let i = 0; i < a.length; i++) a[i] *= inside[i]
        over.push({ plane: colourise(a, w, h, f.color, f.opacity), blend: f.blend })
        break
      }
      case 'innerGlow': {
        const inside = alphaOf(current)
        const a = alphaOf(gaussianBlur(alphaPlane(inside, w, h), sigma))
        for (let i = 0; i < a.length; i++) a[i] = (1 - a[i]) * inside[i]
        over.push({ plane: colourise(a, w, h, f.color, f.opacity), blend: f.blend })
        break
      }
    }
  }
  return { layer: current, under, over }
}

/** Bilinear resampling of a plane to a new size — for filtering at the document's raster resolution. */
export function resample(p: Plane, width: number, height: number): Plane {
  const out = new Float32Array(width * height * 4)
  const sx = p.width / width
  const sy = p.height / height
  for (let y = 0; y < height; y++) {
    const fy = (y + 0.5) * sy - 0.5
    const y0 = Math.max(0, Math.min(p.height - 1, Math.floor(fy)))
    const y1 = Math.min(p.height - 1, y0 + 1)
    const ty = Math.min(1, Math.max(0, fy - y0))
    for (let x = 0; x < width; x++) {
      const fx = (x + 0.5) * sx - 0.5
      const x0 = Math.max(0, Math.min(p.width - 1, Math.floor(fx)))
      const x1 = Math.min(p.width - 1, x0 + 1)
      const tx = Math.min(1, Math.max(0, fx - x0))
      for (let c = 0; c < 4; c++) {
        const a = p.data[(y0 * p.width + x0) * 4 + c] * (1 - tx) + p.data[(y0 * p.width + x1) * 4 + c] * tx
        const b = p.data[(y1 * p.width + x0) * 4 + c] * (1 - tx) + p.data[(y1 * p.width + x1) * 4 + c] * tx
        out[(y * width + x) * 4 + c] = a * (1 - ty) + b * ty
      }
    }
  }
  return { width, height, data: out }
}

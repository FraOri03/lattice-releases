import type { ImagePixels } from '../../../services/images'
import { applyToPoint, compose, invert, translation, type Matrix } from '../../../object/transform'
import { compositeInto } from './blend'
import { applyFilters, resample, type Plane } from './filters'
import type { BlendMode } from '../model/types'
import type { DisplayNode, DrawOp, LayerOp, RGBA } from './displayList'
import { flattenOps, tileOffset, tilesCovering } from './displayOps'
import { maskOpacity } from './mask'
import { gradientPosition, sampleGrid, sampleRamp } from './paint'
import { tessellation, toleranceForScale } from './tessellate'

/**
 * The deterministic software rasteriser for Trace display lists (26.1).
 *
 * It does what the WebGL2 renderer does, the same way — stencil the coverage,
 * then cover it — in plain arithmetic with a fixed sample pattern:
 *
 *  - **16 samples per pixel** on a 4×4 grid, nudged by irrational-looking
 *    offsets so no sample sits exactly on an edge built from the round numbers
 *    fixtures are made of. That is what makes coverage exact without a
 *    tie-breaking rule for shared edges, and why two runs are byte-identical.
 *  - **the same triangles** the GPU gets, from the same tessellation cache —
 *    so a tessellation bug fails here, not only on screen.
 *  - **the same compositing**: premultiplied source-over in the display space,
 *    with layers composed and faded as a whole.
 *
 * It exists for visual regression (25.8's software-rasteriser path) and for
 * the GPU parity check, which renders the same list both ways in a browser and
 * compares. It is not fast and does not try to be: a rasteriser whose own
 * correctness is in question cannot be the thing that judges a renderer.
 *
 * ## 26.5: it is the reference for paint
 *
 * Gradients and patterns are evaluated at each pixel's centre through
 * `render/paint.ts`, the functions the shaders mirror; blend modes use
 * `render/blend.ts`, checked against the specification; aligned strokes are
 * clipped per sample, as the GPU's stencil clips them; knockout groups replace
 * what each child covers before the child is drawn. The fixture matrix renders
 * with this, so it is where "correct at render" is decided.
 */

export interface SoftSurface {
  width: number
  height: number
  /** Premultiplied RGBA, 0..1, row-major. */
  data: Float32Array
}

const GRID = 4
const SAMPLES = GRID * GRID
const OFFSET_X = 1 / 997
const OFFSET_Y = 1 / 991

export function createSoftSurface(width: number, height: number, background?: RGBA): SoftSurface {
  const data = new Float32Array(width * height * 4)
  if (background) {
    const a = background.a
    for (let i = 0; i < width * height; i++) {
      data[i * 4] = background.r * a
      data[i * 4 + 1] = background.g * a
      data[i * 4 + 2] = background.b * a
      data[i * 4 + 3] = a
    }
  }
  return { width, height, data }
}

function transformTriangles(tris: Float64Array, m: Matrix): Float64Array {
  const out = new Float64Array(tris.length)
  for (let i = 0; i < tris.length; i += 2) {
    const x = tris[i]
    const y = tris[i + 1]
    out[i] = m[0] * x + m[2] * y + m[4]
    out[i + 1] = m[1] * x + m[3] * y + m[5]
  }
  return out
}

interface Region {
  x0: number
  y0: number
  w: number
  h: number
}

/** The pixel box a set of triangles can touch, clipped to the surface. */
function regionOf(tris: Float64Array, width: number, height: number): Region | null {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i < tris.length; i += 2) {
    if (tris[i] < minX) minX = tris[i]
    if (tris[i] > maxX) maxX = tris[i]
    if (tris[i + 1] < minY) minY = tris[i + 1]
    if (tris[i + 1] > maxY) maxY = tris[i + 1]
  }
  const x0 = Math.max(0, Math.floor(minX))
  const y0 = Math.max(0, Math.floor(minY))
  const x1 = Math.min(width, Math.ceil(maxX) + 1)
  const y1 = Math.min(height, Math.ceil(maxY) + 1)
  if (x1 <= x0 || y1 <= y0) return null
  return { x0, y0, w: x1 - x0, h: y1 - y0 }
}

/**
 * Which of the region's samples a set of triangles covers under a stencil
 * rule — one byte per sample, 1 where the stencil test would pass.
 */
function sampleMask(tris: Float64Array, rule: 'nonzero' | 'evenodd' | 'union', r: Region): Uint8Array {
  const { x0, y0, w, h } = r
  const x1 = x0 + w
  const y1 = y0 + h
  const stencil = new Int16Array(w * h * SAMPLES)
  for (let t = 0; t < tris.length; t += 6) {
    const ax = tris[t]
    const ay = tris[t + 1]
    const bx = tris[t + 2]
    const by = tris[t + 3]
    const cx = tris[t + 4]
    const cy = tris[t + 5]
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
    if (area === 0) continue
    const sign = area > 0 ? 1 : -1
    const tx0 = Math.max(x0, Math.floor(Math.min(ax, bx, cx)))
    const ty0 = Math.max(y0, Math.floor(Math.min(ay, by, cy)))
    const tx1 = Math.min(x1 - 1, Math.floor(Math.max(ax, bx, cx)))
    const ty1 = Math.min(y1 - 1, Math.floor(Math.max(ay, by, cy)))
    for (let py = ty0; py <= ty1; py++) {
      for (let px = tx0; px <= tx1; px++) {
        const base = ((py - y0) * w + (px - x0)) * SAMPLES
        for (let s = 0; s < SAMPLES; s++) {
          const sx = px + ((s % GRID) + 0.5) / GRID + OFFSET_X
          const sy = py + (Math.floor(s / GRID) + 0.5) / GRID + OFFSET_Y
          const e0 = (bx - ax) * (sy - ay) - (by - ay) * (sx - ax)
          const e1 = (cx - bx) * (sy - by) - (cy - by) * (sx - bx)
          const e2 = (ax - cx) * (sy - cy) - (ay - cy) * (sx - cx)
          const inside = sign > 0 ? e0 > 0 && e1 > 0 && e2 > 0 : e0 < 0 && e1 < 0 && e2 < 0
          if (!inside) continue
          const k = base + s
          if (rule === 'nonzero') stencil[k] += sign
          else if (rule === 'evenodd') stencil[k] ^= 1
          else stencil[k] = 1
        }
      }
    }
  }
  const mask = new Uint8Array(stencil.length)
  for (let i = 0; i < stencil.length; i++) mask[i] = stencil[i] !== 0 ? 1 : 0
  return mask
}

/** Per-sample coverage of one draw operation, aligned strokes clipped by their fill. */
function opMask(op: DrawOp, view: Matrix, width: number, height: number, tolerance: number): { region: Region; mask: Uint8Array } | null {
  const docTris =
    op.coverage === 'fill'
      ? tessellation.fill(op.geometry, op.world, tolerance)
      : tessellation.stroke(op.geometry, op.world, op.stroke!, tolerance)
  if (!docTris.length) return null
  const tris = transformTriangles(docTris, view)
  const region = regionOf(tris, width, height)
  if (!region) return null
  if (op.rule === 'inside' || op.rule === 'outside') {
    const stroke = sampleMask(tris, 'union', region)
    const fill = sampleMask(transformTriangles(tessellation.fill(op.geometry, op.world, tolerance), view), op.clipRule ?? 'nonzero', region)
    const keep = op.rule === 'inside' ? 1 : 0
    for (let i = 0; i < stroke.length; i++) stroke[i] = stroke[i] && fill[i] === keep ? 1 : 0
    return { region, mask: stroke }
  }
  return { region, mask: sampleMask(tris, op.rule, region) }
}

function fractions(mask: Uint8Array, r: Region): Float32Array {
  const cov = new Float32Array(r.w * r.h)
  for (let i = 0; i < r.w * r.h; i++) {
    let n = 0
    const base = i * SAMPLES
    for (let s = 0; s < SAMPLES; s++) n += mask[base + s]
    cov[i] = n / SAMPLES
  }
  return cov
}

/** The straight colour a paint puts at document point `(x, y)`. */
function paintAt(op: DrawOp, x: number, y: number): RGBA {
  const p = op.paint
  switch (p.kind) {
    case 'solid':
      return p.color
    case 'gradient': {
      const m = p.toFrame
      const fx = m[0] * x + m[2] * y + m[4]
      const fy = m[1] * x + m[3] * y + m[5]
      return sampleRamp(p.ramp, gradientPosition(p.shape, fx, fy))
    }
    case 'freeform': {
      const m = p.toUnit
      return sampleGrid(p.grid, m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5])
    }
    case 'image': {
      const m = p.toUnit
      return sampleImage(p.image, m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5])
    }
    case 'pattern':
      return { r: 0, g: 0, b: 0, a: 0 }
  }
}

/**
 * An image at unit-square `(u, v)`, bilinear between pixel centres and clamped
 * at the edges — interpolated premultiplied, as a GPU's filtered texture of
 * premultiplied pixels is, so a transparent pixel's colour does not bleed.
 */
function sampleImage(image: ImagePixels, u: number, v: number): RGBA {
  const { width: w, height: h, data } = image
  const fx = Math.min(w - 1, Math.max(0, u * w - 0.5))
  const fy = Math.min(h - 1, Math.max(0, v * h - 0.5))
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const x1 = Math.min(w - 1, x0 + 1)
  const y1 = Math.min(h - 1, y0 + 1)
  const tx = fx - x0
  const ty = fy - y0
  let r = 0
  let g = 0
  let b = 0
  let a = 0
  const add = (x: number, y: number, f: number) => {
    if (f === 0) return
    const i = (y * w + x) * 4
    const pa = (data[i + 3] / 255) * f
    r += (data[i] / 255) * pa
    g += (data[i + 1] / 255) * pa
    b += (data[i + 2] / 255) * pa
    a += pa
  }
  add(x0, y0, (1 - tx) * (1 - ty))
  add(x1, y0, tx * (1 - ty))
  add(x0, y1, (1 - tx) * ty)
  add(x1, y1, tx * ty)
  return a > 1e-9 ? { r: r / a, g: g / a, b: b / a, a } : { r: 0, g: 0, b: 0, a: 0 }
}

/** The pattern's tiles over a region, rendered at the surface's resolution. */
function patternLayer(surface: SoftSurface, op: DrawOp, view: Matrix, region: Region, opts: RenderOptions): SoftSurface | null {
  const p = op.paint
  if (p.kind !== 'pattern') return null
  const inverseView = invert(view)
  const toPattern = invert(p.toDocument)
  if (!inverseView || !toPattern) return null
  const layer = createSoftSurface(surface.width, surface.height)
  const docCorners = [
    applyToPoint(inverseView, { x: region.x0, y: region.y0 }),
    applyToPoint(inverseView, { x: region.x0 + region.w, y: region.y0 }),
    applyToPoint(inverseView, { x: region.x0, y: region.y0 + region.h }),
    applyToPoint(inverseView, { x: region.x0 + region.w, y: region.y0 + region.h }),
  ]
  const xs = docCorners.map((c) => c.x)
  const ys = docCorners.map((c) => c.y)
  const docBox = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }
  const tiles = tilesCovering(p.pattern, toPattern, docBox)
  const base = compose(view, p.toDocument)
  for (let r = tiles.r0; r <= tiles.r1; r++) {
    for (let c = tiles.c0; c <= tiles.c1; c++) {
      const o = tileOffset(p.pattern, c, r)
      const tileView = compose(base, translation(o.x, o.y))
      const scale = Math.sqrt(Math.abs(tileView[0] * tileView[3] - tileView[1] * tileView[2]))
      renderNodes(layer, p.art, tileView, toleranceForScale(scale), opts)
    }
  }
  return layer
}

function drawOp(surface: SoftSurface, op: DrawOp, view: Matrix, tolerance: number, opts: RenderOptions = {}): void {
  const m = opMask(op, view, surface.width, surface.height, tolerance)
  if (!m) return
  const { region, mask } = m
  const cov = fractions(mask, region)
  const d = surface.data
  const pattern = op.paint.kind === 'pattern' ? patternLayer(surface, op, view, region, opts) : null
  const inverseView = op.paint.kind === 'gradient' || op.paint.kind === 'freeform' || op.paint.kind === 'image' ? invert(view) : null
  for (let y = 0; y < region.h; y++) {
    for (let x = 0; x < region.w; x++) {
      const k = cov[y * region.w + x]
      if (k === 0) continue
      const px = region.x0 + x
      const py = region.y0 + y
      const i = (py * surface.width + px) * 4
      let pr: number
      let pg: number
      let pb: number
      let pa: number
      if (pattern) {
        const f = k * op.opacity
        pr = pattern.data[i] * f
        pg = pattern.data[i + 1] * f
        pb = pattern.data[i + 2] * f
        pa = pattern.data[i + 3] * f
      } else {
        let color: RGBA
        if (inverseView) {
          // the colour at the pixel's centre, as the fragment shader evaluates it
          const doc = applyToPoint(inverseView, { x: px + 0.5, y: py + 0.5 })
          color = paintAt(op, doc.x, doc.y)
        } else color = paintAt(op, 0, 0)
        const alpha = color.a * op.opacity * k
        pr = color.r * alpha
        pg = color.g * alpha
        pb = color.b * alpha
        pa = alpha
      }
      if (pa <= 0) continue
      compositeInto(d, i, pr, pg, pb, pa, 'normal')
    }
  }
}

function composite(dst: Plane, src: Plane, opacity: number, blend: BlendMode): void {
  const d = dst.data
  const s = src.data
  for (let i = 0; i < d.length; i += 4) {
    const sa = s[i + 3] * opacity
    if (sa === 0) continue
    compositeInto(d, i, s[i] * opacity, s[i + 1] * opacity, s[i + 2] * opacity, sa, blend)
  }
}

/** Options every nested render shares. */
interface RenderOptions {
  /**
   * Pixels per document unit raster effects are computed at (26.6). Absent:
   * the view's own. Export passes the document's raster resolution, so a
   * document's shadows and blurs come out the same on every machine.
   */
  rasterScale?: number
}

/**
 * A layer's raster effects: filtered at the raster resolution, resampled to
 * the view's; what goes beneath is composited onto the surface first.
 */
function filterLayer(surface: SoftSurface, layer: SoftSurface, node: LayerOp, view: Matrix, opts: RenderOptions): SoftSurface {
  const s = Math.sqrt(Math.abs(view[0] * view[3] - view[1] * view[2])) || 1
  const r = opts.rasterScale ?? s
  const f = r / s
  const changed = Math.abs(f - 1) > 1e-3
  const w = Math.max(1, Math.round(layer.width * f))
  const h = Math.max(1, Math.round(layer.height * f))
  const work: Plane = changed ? resample(layer, w, h) : layer
  const linear: Matrix = [view[0] * f, view[1] * f, view[2] * f, view[3] * f, 0, 0]
  const out = applyFilters(work, node.filters!, r, linear)
  for (const o of out.over) composite(out.layer, o.plane, 1, o.blend)
  const back = (p: Plane): Plane => (changed ? resample(p, layer.width, layer.height) : p)
  for (const u of out.under) composite(surface, back(u.plane), node.opacity, u.blend)
  const result = back(out.layer)
  return { width: result.width, height: result.height, data: result.data }
}

/** Per-pixel fraction of a node's shape — everything it covers, whatever its paint. */
function shapeOf(node: DisplayNode, view: Matrix, width: number, height: number, tolerance: number): Float32Array {
  const shape = new Uint8Array(width * height * SAMPLES)
  for (const op of flattenOps([node])) {
    const m = opMask(op, view, width, height, tolerance)
    if (!m) continue
    const { region, mask } = m
    for (let y = 0; y < region.h; y++) {
      for (let x = 0; x < region.w; x++) {
        const src = (y * region.w + x) * SAMPLES
        const dst = ((region.y0 + y) * width + region.x0 + x) * SAMPLES
        for (let s = 0; s < SAMPLES; s++) if (mask[src + s]) shape[dst + s] = 1
      }
    }
  }
  return fractions(shape, { x0: 0, y0: 0, w: width, h: height })
}

function renderLayer(surface: SoftSurface, node: LayerOp, view: Matrix, tolerance: number, opts: RenderOptions): void {
  let layer = createSoftSurface(surface.width, surface.height)
  if (node.backdrop) layer.data.set(surface.data)
  if (!node.knockout) {
    renderNodes(layer, node.children, view, tolerance, opts)
  } else {
    // each child replaces, where it covers, what earlier children left there
    // with the group's initial backdrop, then draws over that
    const initial = node.backdrop ? surface.data : null
    for (const child of node.children) {
      const fs = shapeOf(child, view, surface.width, surface.height, tolerance)
      const g = layer.data
      for (let p = 0; p < fs.length; p++) {
        const f = fs[p]
        if (f === 0) continue
        const i = p * 4
        for (let c = 0; c < 4; c++) g[i + c] = g[i + c] * (1 - f) + (initial ? initial[i + c] * f : 0)
      }
      renderNodes(layer, [child], view, tolerance, opts)
    }
  }
  // clipping and masks (26.7), on the layer's own pixels before any filter
  const backdrop = node.backdrop ? surface.data : null
  if (node.clip) keep(layer, clipCoverage(node.clip, view, layer.width, layer.height, tolerance), backdrop)
  if (node.mask) keep(layer, maskCoverage(node.mask, view, layer.width, layer.height, tolerance, opts), backdrop)
  if (node.backdrop) {
    // a non-isolated group already holds what is beneath it
    surface.data.set(layer.data)
    return
  }
  if (node.filters?.length) layer = filterLayer(surface, layer, node, view, opts)
  composite(surface, layer, node.opacity, node.blend)
}

/** Per-pixel fraction of a clipping path's fill, 16 samples a pixel like everything else. */
function clipCoverage(clip: NonNullable<LayerOp['clip']>, view: Matrix, width: number, height: number, tolerance: number): Float32Array {
  const cov = new Float32Array(width * height)
  const tris = transformTriangles(tessellation.fill(clip.geometry, clip.world, tolerance), view)
  const region = tris.length ? regionOf(tris, width, height) : null
  if (!region) return cov
  const f = fractions(sampleMask(tris, clip.rule, region), region)
  for (let y = 0; y < region.h; y++) cov.set(f.subarray(y * region.w, (y + 1) * region.w), (region.y0 + y) * width + region.x0)
  return cov
}

/** Per-pixel opacity of a mask: its artwork rendered, read as luminance (`render/mask.ts`). */
function maskCoverage(mask: NonNullable<LayerOp['mask']>, view: Matrix, width: number, height: number, tolerance: number, opts: RenderOptions): Float32Array {
  const art = createSoftSurface(width, height)
  renderNodes(art, mask.nodes, view, tolerance, opts)
  const cov = new Float32Array(width * height)
  const d = art.data
  for (let p = 0; p < cov.length; p++) {
    const i = p * 4
    cov[p] = maskOpacity(d[i], d[i + 1], d[i + 2], d[i + 3], mask.invert, mask.clip)
  }
  return cov
}

/** Keep a fraction of each pixel of a layer — the rest is nothing, or what was beneath. */
function keep(layer: SoftSurface, cov: Float32Array, backdrop: Float32Array | null): void {
  const g = layer.data
  for (let p = 0; p < cov.length; p++) {
    const c = cov[p]
    if (c === 1) continue
    const i = p * 4
    for (let k = 0; k < 4; k++) g[i + k] = g[i + k] * c + (backdrop ? backdrop[i + k] * (1 - c) : 0)
  }
}

function renderNodes(surface: SoftSurface, nodes: readonly DisplayNode[], view: Matrix, tolerance: number, opts: RenderOptions = {}): void {
  for (const node of nodes) {
    if (node.kind === 'draw') drawOp(surface, node, view, tolerance, opts)
    else renderLayer(surface, node, view, tolerance, opts)
  }
}

/**
 * Render a display list. `view` maps document space to pixels; the flattening
 * tolerance follows its scale, exactly as the GPU renderer's does.
 */
export function softRender(
  nodes: readonly DisplayNode[],
  view: Matrix,
  width: number,
  height: number,
  background?: RGBA,
  options: RenderOptions = {},
): SoftSurface {
  const surface = createSoftSurface(width, height, background)
  const scale = Math.sqrt(Math.abs(view[0] * view[3] - view[1] * view[2]))
  renderNodes(surface, nodes, view, toleranceForScale(scale), options)
  return surface
}

/** 8-bit RGBA, straight alpha — what a PNG would hold. */
export function toRgba8(surface: SoftSurface): Uint8ClampedArray {
  const out = new Uint8ClampedArray(surface.width * surface.height * 4)
  const d = surface.data
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3]
    out[i + 3] = Math.round(a * 255)
    if (a > 0) {
      out[i] = Math.round((d[i] / a) * 255)
      out[i + 1] = Math.round((d[i + 1] / a) * 255)
      out[i + 2] = Math.round((d[i + 2] / a) * 255)
    }
  }
  return out
}

/** The pixel at `(x, y)` as 8-bit straight RGBA. */
export function pixelAt(surface: SoftSurface, x: number, y: number): [number, number, number, number] {
  const i = (y * surface.width + x) * 4
  const d = surface.data
  const a = d[i + 3]
  if (a === 0) return [0, 0, 0, 0]
  return [
    Math.round((d[i] / a) * 255),
    Math.round((d[i + 1] / a) * 255),
    Math.round((d[i + 2] / a) * 255),
    Math.round(a * 255),
  ]
}

/**
 * A short, stable fingerprint of a surface (FNV-1a over the 8-bit pixels).
 * Small enough to commit beside a fixture; any single-value change moves it.
 */
export function surfaceHash(surface: SoftSurface): string {
  const bytes = toRgba8(surface)
  let h = 0x811c9dc5
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i]
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

/** How many pixels differ between two surfaces, at 8-bit precision. */
export function diffPixels(a: SoftSurface, b: SoftSurface, tolerance = 0): number {
  if (a.width !== b.width || a.height !== b.height) return Math.max(a.width * a.height, b.width * b.height)
  const x = toRgba8(a)
  const y = toRgba8(b)
  let n = 0
  for (let i = 0; i < x.length; i += 4) {
    if (
      Math.abs(x[i] - y[i]) > tolerance ||
      Math.abs(x[i + 1] - y[i + 1]) > tolerance ||
      Math.abs(x[i + 2] - y[i + 2]) > tolerance ||
      Math.abs(x[i + 3] - y[i + 3]) > tolerance
    ) {
      n++
    }
  }
  return n
}

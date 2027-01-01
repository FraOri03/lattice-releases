import type { TileMap } from '../model/types'
import { buildMap, readRegion, type TileInterner } from './region'
import type { TileResolver } from './composite'
import { intersectRect, isEmptyRect, maxValue, TILE, tileKey, tilesInRect, unionRect, uniformTileId, type Depth, type PixelRect } from './tiles'

/**
 * Selection masks (28.2): a selection is a **mask**, never a binary region.
 *
 * While an operation works on it, a mask is a dense rectangle of floats in
 * 0..1 (`MaskRegion`) covering only where it can be non-zero; stored, it is a
 * one-channel tile map at the document's depth, absent tiles meaning
 * "not selected". So an anti-aliased edge and a feather keep every value they
 * have — 8 bits in an 8-bit document, 16 in a 16-bit one — and a selection of
 * a small area of a large picture costs the tiles it touches.
 *
 * Every operation here is pure: a region in, a region out. The editor turns
 * the result into a selection, and a tool or a menu command is one call.
 */

export interface MaskRegion {
  rect: PixelRect
  /** `rect.width × rect.height` values in 0..1, row by row. */
  data: Float32Array
  /**
   * Every value in `rect` is 1, and `data` is not made until something asks
   * for it. A marquee across an 8000 × 8000 picture is otherwise 256 MB of
   * ones (28.15): five seconds on the main thread to say what four numbers say.
   * Never write through `data` of a solid mask.
   */
  solid?: boolean
}

/** A solid rectangle, its values made only if something needs them as values. */
export function solidMask(rect: PixelRect): MaskRegion {
  let data: Float32Array | null = null
  return {
    rect,
    solid: true,
    get data() {
      return (data ??= newMask(rect, 1).data)
    },
  }
}

export const EMPTY_MASK: MaskRegion = { rect: { x: 0, y: 0, width: 0, height: 0 }, data: new Float32Array(0) }

export function maskIsEmpty(m: MaskRegion): boolean {
  if (isEmptyRect(m.rect)) return true
  if (m.solid) return false
  for (let i = 0; i < m.data.length; i++) if (m.data[i] > 0) return false
  return true
}

export function newMask(rect: PixelRect, fill = 0): MaskRegion {
  const data = new Float32Array(Math.max(0, rect.width * rect.height))
  if (fill) data.fill(fill)
  return { rect, data }
}

/** The value at a document pixel. */
export function maskAt(m: MaskRegion, x: number, y: number): number {
  const lx = x - m.rect.x
  const ly = y - m.rect.y
  if (lx < 0 || ly < 0 || lx >= m.rect.width || ly >= m.rect.height) return 0
  if (m.solid) return 1
  return m.data[ly * m.rect.width + lx]
}

/** The same mask over a different rectangle: values copied where the two overlap, 0 elsewhere. */
export function reframe(m: MaskRegion, rect: PixelRect): MaskRegion {
  const out = newMask(rect)
  const part = intersectRect(m.rect, rect)
  if (isEmptyRect(part)) return out
  for (let y = part.y; y < part.y + part.height; y++) {
    const s = (y - m.rect.y) * m.rect.width + (part.x - m.rect.x)
    const o = (y - rect.y) * rect.width + (part.x - rect.x)
    out.data.set(m.data.subarray(s, s + part.width), o)
  }
  return out
}

/** The tight rectangle of non-zero values, or an empty one. */
export function trim(m: MaskRegion): MaskRegion {
  if (m.solid) return m
  const { rect, data } = m
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (let y = 0; y < rect.height; y++) {
    for (let x = 0; x < rect.width; x++) {
      if (data[y * rect.width + x] <= 0) continue
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
  }
  if (!Number.isFinite(x0)) return EMPTY_MASK
  return reframe(m, { x: rect.x + x0, y: rect.y + y0, width: x1 - x0 + 1, height: y1 - y0 + 1 })
}

/* ------------------------------------------------------------------ */
/* Combining: new, add, subtract, intersect                            */
/* ------------------------------------------------------------------ */

export type SelectionMode = 'new' | 'add' | 'subtract' | 'intersect'

/**
 * Combine a new shape with the selection, by the shared modifier conventions
 * (25.3): Shift adds, Alt subtracts, both intersect. On soft values the
 * operations are the fuzzy-set ones — add is the larger, subtract multiplies
 * by the complement, intersect is the product — so a feathered edge combines
 * without a seam.
 */
export function combine(current: MaskRegion, shape: MaskRegion, mode: SelectionMode): MaskRegion {
  if (mode === 'new') return shape
  if (mode === 'add') {
    if (maskIsEmpty(current)) return shape
    const rect = unionRect(current.rect, shape.rect)
    const a = reframe(current, rect)
    const b = reframe(shape, rect)
    for (let i = 0; i < a.data.length; i++) a.data[i] = Math.max(a.data[i], b.data[i])
    return a
  }
  if (mode === 'subtract') {
    const a = reframe(current, current.rect)
    const b = reframe(shape, current.rect)
    for (let i = 0; i < a.data.length; i++) a.data[i] = a.data[i] * (1 - b.data[i])
    return trim(a)
  }
  const rect = intersectRect(current.rect, shape.rect)
  const a = reframe(current, rect)
  const b = reframe(shape, rect)
  for (let i = 0; i < a.data.length; i++) a.data[i] = a.data[i] * b.data[i]
  return trim(a)
}

/** Everything not selected, within the canvas. */
export function invert(m: MaskRegion, canvas: { width: number; height: number }): MaskRegion {
  const rect = { x: 0, y: 0, width: canvas.width, height: canvas.height }
  const a = reframe(m, rect)
  for (let i = 0; i < a.data.length; i++) a.data[i] = 1 - a.data[i]
  return trim(a)
}

/* ------------------------------------------------------------------ */
/* Shapes, anti-aliased                                                */
/* ------------------------------------------------------------------ */

/** Sub-samples per pixel side when rasterising a shape: 4 × 4, sixteen levels of edge. */
const SS = 4

/**
 * A rectangle, with exact coverage at fractional edges. `antialias: false`
 * snaps it to whole pixels — the marquee's hard edge.
 */
export function rectShape(x: number, y: number, w: number, h: number, antialias = true): MaskRegion {
  if (w < 0) {
    x += w
    w = -w
  }
  if (h < 0) {
    y += h
    h = -h
  }
  if (!antialias) {
    const r = { x: Math.round(x), y: Math.round(y), width: Math.round(x + w) - Math.round(x), height: Math.round(y + h) - Math.round(y) }
    return r.width > 0 && r.height > 0 ? solidMask(r) : EMPTY_MASK
  }
  const rect = { x: Math.floor(x), y: Math.floor(y), width: Math.ceil(x + w) - Math.floor(x), height: Math.ceil(y + h) - Math.floor(y) }
  if (rect.width <= 0 || rect.height <= 0) return EMPTY_MASK
  // on whole pixels every value is 1, antialiased or not
  if (Number.isInteger(x) && Number.isInteger(y) && Number.isInteger(w) && Number.isInteger(h)) return solidMask(rect)
  const m = newMask(rect)
  for (let py = 0; py < rect.height; py++) {
    const cy = Math.max(0, Math.min(rect.y + py + 1, y + h) - Math.max(rect.y + py, y))
    for (let px = 0; px < rect.width; px++) {
      const cx = Math.max(0, Math.min(rect.x + px + 1, x + w) - Math.max(rect.x + px, x))
      m.data[py * rect.width + px] = cx * cy
    }
  }
  return m
}

/** An ellipse inscribed in a rectangle, coverage by 4 × 4 sub-samples. */
export function ellipseShape(x: number, y: number, w: number, h: number, antialias = true): MaskRegion {
  if (w < 0) {
    x += w
    w = -w
  }
  if (h < 0) {
    y += h
    h = -h
  }
  const rect = { x: Math.floor(x), y: Math.floor(y), width: Math.ceil(x + w) - Math.floor(x), height: Math.ceil(y + h) - Math.floor(y) }
  if (rect.width <= 0 || rect.height <= 0 || w <= 0 || h <= 0) return EMPTY_MASK
  const m = newMask(rect)
  const cx = x + w / 2
  const cy = y + h / 2
  const rx = w / 2
  const ry = h / 2
  const n = antialias ? SS : 1
  for (let py = 0; py < rect.height; py++) {
    for (let px = 0; px < rect.width; px++) {
      let hits = 0
      for (let sy = 0; sy < n; sy++) {
        const yy = (rect.y + py + (sy + 0.5) / n - cy) / ry
        for (let sx = 0; sx < n; sx++) {
          const xx = (rect.x + px + (sx + 0.5) / n - cx) / rx
          if (xx * xx + yy * yy <= 1) hits++
        }
      }
      m.data[py * rect.width + px] = hits / (n * n)
    }
  }
  return m
}

/**
 * A polygon — what the lasso and the polygonal lasso draw — filled by the
 * non-zero rule, coverage by 4 × 4 sub-samples per pixel (an edge table per
 * sub-scanline, so the cost follows the outline, not the area times the edges).
 */
export function polygonShape(points: readonly { x: number; y: number }[], antialias = true): MaskRegion {
  if (points.length < 3) return EMPTY_MASK
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const p of points) {
    x0 = Math.min(x0, p.x)
    y0 = Math.min(y0, p.y)
    x1 = Math.max(x1, p.x)
    y1 = Math.max(y1, p.y)
  }
  const rect = { x: Math.floor(x0), y: Math.floor(y0), width: Math.ceil(x1) - Math.floor(x0) + 1, height: Math.ceil(y1) - Math.floor(y0) + 1 }
  const m = newMask(rect)
  const n = antialias ? SS : 1
  const edges: { x0: number; y0: number; x1: number; y1: number; dir: number }[] = []
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    if (a.y === b.y) continue
    edges.push(a.y < b.y ? { x0: a.x, y0: a.y, x1: b.x, y1: b.y, dir: 1 } : { x0: b.x, y0: b.y, x1: a.x, y1: a.y, dir: -1 })
  }
  const cover = new Float32Array(rect.width)
  const crossings: { x: number; dir: number }[] = []
  for (let py = 0; py < rect.height; py++) {
    cover.fill(0)
    for (let sy = 0; sy < n; sy++) {
      const yy = rect.y + py + (sy + 0.5) / n
      crossings.length = 0
      for (const e of edges) {
        if (yy < e.y0 || yy >= e.y1) continue
        crossings.push({ x: e.x0 + ((yy - e.y0) / (e.y1 - e.y0)) * (e.x1 - e.x0), dir: e.dir })
      }
      if (crossings.length < 2) continue
      crossings.sort((a, b) => a.x - b.x)
      let winding = 0
      for (let k = 0; k < crossings.length - 1; k++) {
        winding += crossings[k].dir
        if (winding === 0) continue
        // the span [xa, xb) at this sub-scanline, in sub-sample columns
        const xa = crossings[k].x - rect.x
        const xb = crossings[k + 1].x - rect.x
        const sa = Math.max(0, Math.ceil(xa * n - 0.5))
        const sb = Math.min(rect.width * n, Math.ceil(xb * n - 0.5))
        for (let s = sa; s < sb; s++) cover[(s / n) | 0] += 1
      }
    }
    const total = n * n
    for (let px = 0; px < rect.width; px++) m.data[py * rect.width + px] = Math.min(1, cover[px] / total)
  }
  return trim(m)
}

/* ------------------------------------------------------------------ */
/* Refining                                                            */
/* ------------------------------------------------------------------ */

/** A separable Gaussian blur of a mask, grown by 3σ so nothing is cut. */
export function blur(m: MaskRegion, sigma: number): MaskRegion {
  if (sigma <= 0 || maskIsEmpty(m)) return m
  const r = Math.ceil(sigma * 3)
  const rect = { x: m.rect.x - r, y: m.rect.y - r, width: m.rect.width + 2 * r, height: m.rect.height + 2 * r }
  const src = reframe(m, rect)
  const kernel = new Float32Array(2 * r + 1)
  let sum = 0
  for (let i = -r; i <= r; i++) sum += kernel[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma))
  for (let i = 0; i < kernel.length; i++) kernel[i] /= sum
  const w = rect.width
  const h = rect.height
  const tmp = new Float32Array(w * h)
  const data = src.data
  // Across. A selection is mostly runs of one value, and inside a run, past the
  // kernel's reach of either end, the blur changes nothing: at 8000 × 8000 a
  // marquee's feather is a few hundred thousand pixels' work, not 64 million's (28.15).
  const across = (row: number, from: number, to: number) => {
    for (let x = from; x < to; x++) {
      let acc = 0
      const k0 = Math.max(-r, -x)
      const k1 = Math.min(r, w - 1 - x)
      for (let k = k0; k <= k1; k++) acc += data[row + x + k] * kernel[k + r]
      tmp[row + x] = Math.min(1, acc)
    }
  }
  for (let y = 0; y < h; y++) {
    const row = y * w
    let start = 0
    while (start < w) {
      const v = data[row + start]
      let end = start + 1
      while (end < w && data[row + end] === v) end++
      // `rect` has `r` zeros all round, so a run that touches the edge is zeros, and what is past the edge counts as zero
      const lo = start === 0 && v === 0 ? 0 : start + r
      const hi = end === w && v === 0 ? w : end - r
      if (hi > lo) {
        across(row, start, lo)
        if (v !== 0) tmp.fill(v, row + lo, row + hi)
        across(row, hi, end)
      } else across(row, start, end)
      start = end
    }
  }
  // Down, a row at a time and not a column at a time: the memory is read in the order it lies in.
  // A row whose whole reach is one row repeated is that row: most of them, across a marquee.
  const sameAsNext = new Uint8Array(h)
  for (let y = 0; y + 1 < h; y++) {
    const a = y * w
    const b = a + w
    let same = 1
    for (let x = 0; x < w; x++) {
      if (tmp[a + x] !== tmp[b + x]) {
        same = 0
        break
      }
    }
    sameAsNext[y] = same
  }
  const out = newMask(rect)
  const totals = new Float64Array(w)
  // how many rows after this one are the same as it
  const runs = new Int32Array(h)
  for (let y = h - 2; y >= 0; y--) runs[y] = sameAsNext[y] ? runs[y + 1] + 1 : 0
  let changedAbove = -Infinity
  for (let y = 0; y < h; y++) {
    if (y > 0 && !sameAsNext[y - 1]) changedAbove = y
    const row = y * w
    // the rows from y - r to y + r, all inside the rectangle, all the same as this one
    if (y - r >= 0 && y + r < h && y - changedAbove >= r && runs[y] >= r) {
      out.data.set(tmp.subarray(row, row + w), row)
      continue
    }
    totals.fill(0)
    for (let k = Math.max(-r, -y); k <= Math.min(r, h - 1 - y); k++) {
      const weight = kernel[k + r]
      const from = (y + k) * w
      for (let x = 0; x < w; x++) totals[x] += tmp[from + x] * weight
    }
    for (let x = 0; x < w; x++) out.data[row + x] = totals[x] < 1 ? totals[x] : 1
  }
  return trim(out)
}

/**
 * Feather by a radius in pixels: a Gaussian whose σ is half the radius, so the
 * edge's 12–88 % ramp is about the radius wide — the convention the reference
 * editors' Feather dialogue follows closely enough to read the same.
 */
export function feather(m: MaskRegion, radius: number): MaskRegion {
  return blur(m, radius / 2)
}

/** Felzenszwalb's 1-D squared distance transform, in place on `f` (length n), using scratch buffers. */
function edt1d(f: Float32Array, n: number, d: Float32Array, v: Int32Array, z: Float32Array): void {
  let k = 0
  v[0] = 0
  z[0] = -Infinity
  z[1] = Infinity
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k])
    while (s <= z[k]) {
      k--
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k])
    }
    k++
    v[k] = q
    z[k] = s
    z[k + 1] = Infinity
  }
  k = 0
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]]
  }
  for (let q = 0; q < n; q++) f[q] = d[q]
}

/** The Euclidean distance, per pixel, to the nearest pixel where `inside` is true. */
export function distanceTo(inside: Uint8Array, w: number, h: number): Float32Array {
  const INF = 1e20
  const grid = new Float32Array(w * h)
  for (let i = 0; i < grid.length; i++) grid[i] = inside[i] ? 0 : INF
  const n = Math.max(w, h)
  const f = new Float32Array(n)
  const d = new Float32Array(n)
  const v = new Int32Array(n)
  const z = new Float32Array(n + 1)
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = grid[y * w + x]
    edt1d(f, h, d, v, z)
    for (let y = 0; y < h; y++) grid[y * w + x] = f[y]
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = grid[y * w + x]
    edt1d(f, w, d, v, z)
    for (let x = 0; x < w; x++) grid[y * w + x] = Math.sqrt(f[x])
  }
  return grid
}

/**
 * Expand (positive) or contract (negative) by a radius in pixels, by the
 * exact Euclidean distance to the selection's edge — so a corner rounds the
 * way a disc rolled around it would, and the new edge is anti-aliased by its
 * sub-pixel distance rather than stair-stepped.
 */
export function expand(m: MaskRegion, by: number, canvas: { width: number; height: number }): MaskRegion {
  if (!by || maskIsEmpty(m)) return m
  const r = Math.ceil(Math.abs(by)) + 1
  const rect = by > 0 ? intersectRect({ x: m.rect.x - r, y: m.rect.y - r, width: m.rect.width + 2 * r, height: m.rect.height + 2 * r }, { x: 0, y: 0, ...canvas }) : m.rect
  const src = reframe(m, rect)
  const w = rect.width
  const h = rect.height
  const inside = new Uint8Array(w * h)
  if (by > 0) {
    for (let i = 0; i < inside.length; i++) inside[i] = src.data[i] >= 0.5 ? 1 : 0
    const dist = distanceTo(inside, w, h)
    const out = newMask(rect)
    // a pixel `by` away from the edge is in; the one beyond is partly in by how far it reaches
    for (let i = 0; i < out.data.length; i++) out.data[i] = Math.max(src.data[i], Math.min(1, Math.max(0, by + 1 - dist[i])))
    return trim(out)
  }
  for (let i = 0; i < inside.length; i++) inside[i] = src.data[i] < 0.5 ? 1 : 0
  // what is outside the region is outside the selection too
  const pad = { x: rect.x - 1, y: rect.y - 1, width: w + 2, height: h + 2 }
  const padded = new Uint8Array(pad.width * pad.height).fill(1)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) padded[(y + 1) * pad.width + x + 1] = inside[y * w + x]
  const dist = distanceTo(padded, pad.width, pad.height)
  const out = newMask(rect)
  const amount = -by
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      out.data[i] = Math.min(src.data[i], Math.min(1, Math.max(0, dist[(y + 1) * pad.width + x + 1] - amount)))
    }
  }
  return trim(out)
}

/** Smooth: round off small corners and specks — blur by the radius, then back to an edge at half. */
export function smooth(m: MaskRegion, radius: number): MaskRegion {
  if (radius <= 0) return m
  const b = blur(m, radius / 2)
  for (let i = 0; i < b.data.length; i++) {
    const v = (b.data[i] - 0.5) * 4 + 0.5
    b.data[i] = Math.min(1, Math.max(0, v))
  }
  return trim(b)
}

/** Border: a band of `width` pixels along the selection's edge, half inside and half outside. */
export function border(m: MaskRegion, width: number, canvas: { width: number; height: number }): MaskRegion {
  const outer = expand(m, width / 2, canvas)
  const inner = expand(m, -width / 2, canvas)
  return combine(outer, inner, 'subtract')
}

/* ------------------------------------------------------------------ */
/* Stored form                                                         */
/* ------------------------------------------------------------------ */

/** A mask region as a one-channel tile map at a depth. */
export function maskToMap(m: MaskRegion, depth: Depth, intern: TileInterner): TileMap {
  if (maskIsEmpty(m)) return {}
  const max = maxValue(depth)
  if (m.solid) {
    // a tile wholly inside is one id and no pixels; only the edges are written
    const { x, y, width, height } = m.rect
    const whole = uniformTileId(depth, 1, [max])
    const map: Record<string, string> = {}
    for (const { tx, ty } of tilesInRect(m.rect)) {
      const x0 = Math.max(x, tx * TILE)
      const y0 = Math.max(y, ty * TILE)
      const x1 = Math.min(x + width, (tx + 1) * TILE)
      const y1 = Math.min(y + height, (ty + 1) * TILE)
      if (x1 - x0 === TILE && y1 - y0 === TILE) {
        map[tileKey(tx, ty)] = whole
        continue
      }
      const tile = depth === 16 ? new Uint16Array(TILE * TILE) : new Uint8ClampedArray(TILE * TILE)
      for (let py = y0; py < y1; py++) tile.fill(max, (py - ty * TILE) * TILE + (x0 - tx * TILE), (py - ty * TILE) * TILE + (x1 - tx * TILE))
      const id = intern(tile, depth, 1)
      if (id) map[tileKey(tx, ty)] = id
    }
    return map
  }
  return buildMap(
    m.rect,
    depth,
    1,
    (tx, ty) => {
      const tile = depth === 16 ? new Uint16Array(TILE * TILE) : new Uint8ClampedArray(TILE * TILE)
      let any = false
      for (let y = 0; y < TILE; y++) {
        const dy = ty * TILE + y - m.rect.y
        if (dy < 0 || dy >= m.rect.height) continue
        for (let x = 0; x < TILE; x++) {
          const dx = tx * TILE + x - m.rect.x
          if (dx < 0 || dx >= m.rect.width) continue
          const v = m.data[dy * m.rect.width + dx]
          if (v <= 0) continue
          tile[y * TILE + x] = Math.round(v * max)
          any = true
        }
      }
      return any ? tile : null
    },
    intern,
  )
}

/** A one-channel tile map (a stored selection, a channel, a layer mask) back to a region over `rect`. */
export function mapToMask(map: TileMap, rect: PixelRect, depth: Depth, resolver: TileResolver, background = 0): MaskRegion | null {
  if (isEmptyRect(rect)) return EMPTY_MASK
  const px = readRegion(map, rect, depth, 1, resolver, Math.round(background * maxValue(depth)))
  if (!px) return null
  const inv = 1 / maxValue(depth)
  const out = newMask(rect)
  for (let i = 0; i < px.length; i++) out.data[i] = px[i] * inv
  return out
}

/** A layer's transparency as a mask — "load selection from transparency". */
export function alphaToMask(map: TileMap, rect: PixelRect, depth: Depth, resolver: TileResolver): MaskRegion | null {
  const px = readRegion(map, rect, depth, 4, resolver)
  if (!px) return null
  const inv = 1 / maxValue(depth)
  const out = newMask(rect)
  for (let i = 0; i < out.data.length; i++) out.data[i] = px[i * 4 + 3] * inv
  return trim(out)
}

/* ------------------------------------------------------------------ */
/* The outline: marching ants                                          */
/* ------------------------------------------------------------------ */

/**
 * The selection's edge as segments in document coordinates, where the mask
 * crosses one half — marching squares over a mask sampled every `step`
 * pixels (the overlay asks for a step that keeps the outline at screen
 * precision, so a whole-canvas selection is not a million segments at fit).
 */
export function outline(m: MaskRegion, step = 1): Float32Array {
  if (m.solid && !isEmptyRect(m.rect)) {
    // what marching squares finds, without the squares
    const { x, y, width, height } = m.rect
    const r = x + width
    const b = y + height
    return new Float32Array([x, y, r, y, r, y, r, b, r, b, x, b, x, b, x, y])
  }
  const { rect, data } = m
  if (isEmptyRect(rect)) return new Float32Array(0)
  const s = Math.max(1, Math.floor(step))
  const w = Math.ceil(rect.width / s) + 2
  const h = Math.ceil(rect.height / s) + 2
  // a frame of zeros all round, so the outline closes at the region's edge
  const grid = new Float32Array(w * h)
  for (let gy = 1; gy < h - 1; gy++) {
    for (let gx = 1; gx < w - 1; gx++) {
      const x = Math.min(rect.width - 1, (gx - 1) * s)
      const y = Math.min(rect.height - 1, (gy - 1) * s)
      grid[gy * w + gx] = data[y * rect.width + x]
    }
  }
  const segs: number[] = []
  const t = 0.5
  const lerp = (a: number, b: number) => (a === b ? 0.5 : (t - a) / (b - a))
  const px = (gx: number) => rect.x + (gx - 1) * s + s / 2
  const py = (gy: number) => rect.y + (gy - 1) * s + s / 2
  for (let gy = 0; gy < h - 1; gy++) {
    for (let gx = 0; gx < w - 1; gx++) {
      const a = grid[gy * w + gx]
      const b = grid[gy * w + gx + 1]
      const c = grid[(gy + 1) * w + gx + 1]
      const d = grid[(gy + 1) * w + gx]
      const code = (a >= t ? 8 : 0) | (b >= t ? 4 : 0) | (c >= t ? 2 : 0) | (d >= t ? 1 : 0)
      if (code === 0 || code === 15) continue
      const top: [number, number] = [px(gx) + lerp(a, b) * s, py(gy)]
      const right: [number, number] = [px(gx + 1), py(gy) + lerp(b, c) * s]
      const bottom: [number, number] = [px(gx) + lerp(d, c) * s, py(gy + 1)]
      const left: [number, number] = [px(gx), py(gy) + lerp(a, d) * s]
      const add = (p: [number, number], q: [number, number]) => segs.push(p[0], p[1], q[0], q[1])
      switch (code) {
        case 1:
        case 14:
          add(left, bottom)
          break
        case 2:
        case 13:
          add(bottom, right)
          break
        case 3:
        case 12:
          add(left, right)
          break
        case 4:
        case 11:
          add(top, right)
          break
        case 5:
          add(left, top)
          add(bottom, right)
          break
        case 6:
        case 9:
          add(top, bottom)
          break
        case 7:
        case 8:
          add(left, top)
          break
        case 10:
          add(top, right)
          add(left, bottom)
          break
      }
    }
  }
  return new Float32Array(segs)
}

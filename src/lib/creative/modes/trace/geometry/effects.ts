import { applyToPoint, compose, rotation, scaling, translation, type Matrix } from '../../../object/transform'
import type { Rect } from '../../../object/bounds'
import type { Effect, GeometricEffect, WarpEffect } from '../model/types'
import { arcLength, lineCubic, paramAtLength, subCurve, tangentAt, type Cubic } from './cubic'
import { segmentsToAnchors } from './fit'
import { offsetGeometry } from './offset'
import {
  anchorCount,
  flattenGeometry,
  geometryBounds,
  segmentAt,
  segmentCount,
  subpathFrom,
  transformGeometry,
  type Anchor,
  type FillRule,
  type PathGeometry,
  type Subpath,
} from './path'
import type { Vec } from './vec'

/**
 * Geometric live effects (26.6): functions from an outline to an outline.
 *
 * An effect never touches the stored path. It is evaluated when something
 * asks what the object paints — the renderer, the hit test, the bounds — and
 * its result is cached by the identity of the geometry and the value of the
 * effects, so an unchanged object costs a lookup (25.7: an effect stack
 * re-evaluated every frame would not meet the budget). Editing the path or
 * an effect's parameters is a new key, and only that object is re-evaluated.
 *
 * Every effect that needs a frame of reference — the Transform effect's
 * centre, a warp's envelope, a free distort's corners — takes the **box** it
 * is given: the object's own geometric box, or its group's for an effect on a
 * group, so an envelope over a group bends the group as one thing.
 *
 * Nonlinear maps (warp, distort) cut every segment into short pieces and map
 * the pieces' control points; at the piece lengths used the result is within
 * a small fraction of a unit of the exact image, and it stays a path of
 * cubics that renders, hit-tests and expands like any other.
 *
 * Randomness (roughen, scribble) comes from a seeded generator whose seed is
 * stored in the effect, so a document looks the same on every machine.
 */

export interface Effected {
  geometry: PathGeometry
  fillRule: FillRule
  /** Scribble turned the fill into lines: paint them as a stroke this wide. */
  scribble?: { width: number }
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

/** Mulberry32: small, fast, and the same sequence on every engine. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0 || 0x9e3779b9
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Cubics joined end to end, as a subpath; a closed one's last anchor is its first. */
function cubicsToSubpath(cubics: readonly Cubic[], closed: boolean, smooth: boolean): Subpath {
  const anchors = segmentsToAnchors(cubics, smooth)
  if (closed && anchors.length > 1) {
    const last = anchors.pop()!
    anchors[0] = { ...anchors[0], inX: last.inX, inY: last.inY, kind: smooth ? 's' : anchors[0].kind }
  }
  return subpathFrom(anchors, closed)
}

function segmentsOf(sp: Subpath): Cubic[] {
  const out: Cubic[] = []
  for (let i = 0; i < segmentCount(sp); i++) out.push(segmentAt(sp, i))
  return out
}

/** Points to a path: straight between them, or a smooth Catmull-Rom curve through them. */
function throughPoints(points: readonly Vec[], closed: boolean, smooth: boolean): Subpath {
  const n = points.length
  if (!smooth || n < 3) return subpathFrom(points.map((p) => ({ x: p.x, y: p.y, inX: 0, inY: 0, outX: 0, outY: 0, kind: 'c' as const })), closed)
  const anchors: Anchor[] = points.map((p, i) => {
    const prev = points[closed ? (i - 1 + n) % n : Math.max(0, i - 1)]
    const next = points[closed ? (i + 1) % n : Math.min(n - 1, i + 1)]
    const tx = (next.x - prev.x) / 6
    const ty = (next.y - prev.y) / 6
    return { x: p.x, y: p.y, inX: -tx, inY: -ty, outX: tx, outY: ty, kind: 's' as const }
  })
  if (!closed) {
    anchors[0] = { ...anchors[0], inX: 0, inY: 0 }
    anchors[n - 1] = { ...anchors[n - 1], outX: 0, outY: 0 }
  }
  return subpathFrom(anchors, closed)
}

/**
 * A subpath resampled at equal steps along its length — at least one point
 * per anchor's worth of length, from a fine flattening so bends are kept.
 */
function resample(sp: Subpath, step: number): { points: Vec[]; closed: boolean } {
  const [line] = flattenGeometry({ subpaths: [sp] }, Math.max(step * 0.02, 1e-3))
  if (!line) return { points: [], closed: sp.closed }
  const xs: number[] = []
  const ys: number[] = []
  for (let i = 0; i < line.pts.length; i += 2) {
    xs.push(line.pts[i])
    ys.push(line.pts[i + 1])
  }
  if (sp.closed) {
    xs.push(xs[0])
    ys.push(ys[0])
  }
  let total = 0
  const cum = [0]
  for (let i = 1; i < xs.length; i++) {
    total += Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1])
    cum.push(total)
  }
  if (total <= 0) return { points: [{ x: xs[0], y: ys[0] }], closed: sp.closed }
  const count = Math.max(sp.closed ? 3 : 2, Math.round(total / Math.max(step, 1e-6)))
  const points: Vec[] = []
  const last = sp.closed ? count : count + 1
  let k = 1
  for (let j = 0; j < last; j++) {
    const s = (total * j) / count
    while (k < cum.length - 1 && cum[k] < s) k++
    const span = cum[k] - cum[k - 1] || 1
    const t = Math.min(1, Math.max(0, (s - cum[k - 1]) / span))
    points.push({ x: xs[k - 1] + (xs[k] - xs[k - 1]) * t, y: ys[k - 1] + (ys[k] - ys[k - 1]) * t })
  }
  return { points, closed: sp.closed }
}

/** Map a geometry through a point function, cutting segments short enough for the map to stay faithful. */
export function mapGeometry(geometry: PathGeometry, f: (p: Vec) => Vec, box: Rect, piecesPerBox = 24): PathGeometry {
  const reach = Math.max(Math.hypot(box.width, box.height) / piecesPerBox, 1e-6)
  return {
    subpaths: geometry.subpaths.map((sp) => {
      const pieces: Cubic[] = []
      for (const c of segmentsOf(sp)) {
        const n = Math.max(1, Math.min(64, Math.ceil(arcLength(c, 0, 1, 1e-6) / reach)))
        for (let i = 0; i < n; i++) {
          const q = subCurve(c, i / n, (i + 1) / n)
          const p0 = f({ x: q.x0, y: q.y0 })
          const p1 = f({ x: q.x1, y: q.y1 })
          const p2 = f({ x: q.x2, y: q.y2 })
          const p3 = f({ x: q.x3, y: q.y3 })
          pieces.push({ x0: p0.x, y0: p0.y, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, x3: p3.x, y3: p3.y })
        }
      }
      return pieces.length ? cubicsToSubpath(pieces, sp.closed, false) : sp
    }),
  }
}

/* ------------------------------------------------------------------ */
/* The effects                                                         */
/* ------------------------------------------------------------------ */

export function transformEffect(geometry: PathGeometry, e: Extract<GeometricEffect, { type: 'transform' }>, box: Rect): PathGeometry {
  const c = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const step: Matrix = compose(
    translation(c.x + e.moveX, c.y + e.moveY),
    compose(rotation((e.rotate * Math.PI) / 180), compose(scaling(e.scaleX, e.scaleY), translation(-c.x, -c.y))),
  )
  const copies = Math.max(0, Math.min(100, Math.round(e.copies)))
  // with no copies the object itself is transformed; with copies, the original stays and each copy steps further
  if (copies === 0) return transformGeometry(geometry, step)
  const out: Subpath[] = [...geometry.subpaths]
  let m: Matrix = step
  for (let k = 1; k <= copies; k++) {
    out.push(...transformGeometry(geometry, m).subpaths)
    m = compose(step, m)
  }
  return { subpaths: out }
}

/** The warp's displacement in the unit square, for the bend running across `u`. */
function warpUnit(style: WarpEffect['style'], b: number, u: number, v: number): Vec {
  const arch = 1 - (2 * u - 1) ** 2
  switch (style) {
    case 'arc':
      return { x: u, y: v - b * 0.5 * arch }
    case 'arch':
      return { x: u, y: v - b * 0.5 * arch * (1 - v) }
    case 'bulge':
      return { x: u, y: v - b * 0.5 * arch * (1 - 2 * v) }
    case 'flag':
      return { x: u, y: v + b * 0.25 * Math.sin(2 * Math.PI * u) }
    case 'wave':
      return { x: u, y: v + b * 0.15 * Math.sin(4 * Math.PI * u) * (1 - Math.abs(2 * v - 1) * 0.5) }
    case 'rise':
      return { x: u, y: v - b * 0.5 * u }
    case 'inflate': {
      const k = b * 0.5
      return { x: 0.5 + (u - 0.5) * (1 + k * (1 - (2 * v - 1) ** 2)), y: 0.5 + (v - 0.5) * (1 + k * arch) }
    }
    case 'squeeze':
      return { x: 0.5 + (u - 0.5) * (1 - b * 0.5 * (1 - (2 * v - 1) ** 2)), y: v }
  }
}

export function warpEffect(geometry: PathGeometry, e: WarpEffect, box: Rect): PathGeometry {
  if (!(box.width > 0) || !(box.height > 0)) return geometry
  const bend = Math.max(-1, Math.min(1, e.bend))
  const f = (p: Vec): Vec => {
    let u = (p.x - box.x) / box.width
    let v = (p.y - box.y) / box.height
    if (e.axis === 'vertical') [u, v] = [v, u]
    let w = warpUnit(e.style, bend, u, v)
    // the distortions: a perspective-like narrowing along each axis
    w = { x: 0.5 + (w.x - 0.5) * (1 + e.horizontal * (w.y - 0.5)), y: 0.5 + (w.y - 0.5) * (1 + e.vertical * (w.x - 0.5)) }
    if (e.axis === 'vertical') w = { x: w.y, y: w.x }
    return { x: box.x + w.x * box.width, y: box.y + w.y * box.height }
  }
  return mapGeometry(geometry, f, box)
}

export function distortEffect(geometry: PathGeometry, e: Extract<GeometricEffect, { type: 'distort' }>, box: Rect): PathGeometry {
  if (!(box.width > 0) || !(box.height > 0)) return geometry
  const [tl, tr, br, bl] = e.corners
  const f = (p: Vec): Vec => {
    const u = (p.x - box.x) / box.width
    const v = (p.y - box.y) / box.height
    const x = (1 - u) * (1 - v) * tl.x + u * (1 - v) * tr.x + u * v * br.x + (1 - u) * v * bl.x
    const y = (1 - u) * (1 - v) * tl.y + u * (1 - v) * tr.y + u * v * br.y + (1 - u) * v * bl.y
    return { x: box.x + x * box.width, y: box.y + y * box.height }
  }
  return mapGeometry(geometry, f, box)
}

export function roughenEffect(geometry: PathGeometry, e: Extract<GeometricEffect, { type: 'roughen' }>): PathGeometry {
  const step = 100 / Math.max(0.1, e.detail)
  const random = seeded(e.seed)
  return {
    subpaths: geometry.subpaths.map((sp) => {
      if (anchorCount(sp) < 2) return sp
      const { points, closed } = resample(sp, step)
      const moved = points.map((p) => ({ x: p.x + (random() * 2 - 1) * e.size, y: p.y + (random() * 2 - 1) * e.size }))
      return throughPoints(moved, closed, e.smooth)
    }),
  }
}

export function zigzagEffect(geometry: PathGeometry, e: Extract<GeometricEffect, { type: 'zigzag' }>): PathGeometry {
  const ridges = Math.max(1, Math.min(100, Math.round(e.ridges)))
  return {
    subpaths: geometry.subpaths.map((sp) => {
      if (anchorCount(sp) < 2) return sp
      const points: Vec[] = []
      let sign = 1
      const segs = segmentsOf(sp)
      segs.forEach((c, si) => {
        const total = arcLength(c, 0, 1, 1e-6)
        const n = ridges * 2
        for (let j = 0; j < n; j++) {
          if (j === 0 && si > 0) continue
          const t = total > 0 ? paramAtLength(c, (total * j) / n, total) : j / n
          const p = pointOn(c, t)
          if (j % 2 === 1) {
            const d = tangentAt(c, t)
            p.x += -d.y * e.size * sign
            p.y += d.x * e.size * sign
            sign = -sign
          }
          points.push(p)
        }
      })
      if (!sp.closed) {
        const last = segs[segs.length - 1]
        points.push({ x: last.x3, y: last.y3 })
      }
      return throughPoints(points, sp.closed, e.smooth)
    }),
  }
}

function pointOn(c: Cubic, t: number): Vec {
  const mt = 1 - t
  return {
    x: mt * mt * mt * c.x0 + 3 * mt * mt * t * c.x1 + 3 * mt * t * t * c.x2 + t * t * t * c.x3,
    y: mt * mt * mt * c.y0 + 3 * mt * mt * t * c.y1 + 3 * mt * t * t * c.y2 + t * t * t * c.y3,
  }
}

/**
 * Round every corner — every anchor where the tangents in and out differ —
 * with an arc of `radius`, pulled back along both segments by as much, and
 * never past half a segment.
 */
export function roundCornersEffect(geometry: PathGeometry, radius: number): PathGeometry {
  if (!(radius > 0)) return geometry
  return {
    subpaths: geometry.subpaths.map((sp) => {
      const segs = segmentsOf(sp)
      const n = segs.length
      if (n < 1) return sp
      const lengths = segs.map((c) => arcLength(c, 0, 1, 1e-6))
      // corner k joins segs[k-1] (end) and segs[k] (start); open ends have none
      const cornerAt = (k: number): boolean => {
        if (!sp.closed && (k === 0 || k === n)) return false
        const a = segs[(k - 1 + n) % n]
        const b = segs[k % n]
        const u = tangentAt(a, 1)
        const v = tangentAt(b, 0)
        return u.x * v.x + u.y * v.y < 1 - 1e-6
      }
      const trimStart = segs.map((_, i) => (cornerAt(i) ? Math.min(radius, lengths[i] / 2) : 0))
      const trimEnd = segs.map((_, i) => (cornerAt(i + 1) ? Math.min(radius, lengths[i] / 2) : 0))
      const out: Cubic[] = []
      for (let i = 0; i < n; i++) {
        const c = segs[i]
        const t0 = trimStart[i] > 0 ? paramAtLength(c, trimStart[i], lengths[i]) : 0
        const t1 = trimEnd[i] > 0 ? paramAtLength(c, lengths[i] - trimEnd[i], lengths[i]) : 1
        const kept = t1 > t0 ? subCurve(c, t0, t1) : lineCubic(pointOn(c, t0), pointOn(c, t0))
        out.push(kept)
        const next = sp.closed ? (i + 1) % n : i + 1
        if (next < n && trimEnd[i] > 0 && (next !== 0 || sp.closed)) {
          // the arc from here to where the next segment now starts, its handles along both tangents
          const nb = segs[next]
          const s0 = trimStart[next] > 0 ? paramAtLength(nb, trimStart[next], lengths[next]) : 0
          const a = { x: kept.x3, y: kept.y3 }
          const b = pointOn(nb, s0)
          const ta = tangentAt(c, t1)
          const tb = tangentAt(nb, s0)
          const turn = Math.acos(Math.max(-1, Math.min(1, ta.x * tb.x + ta.y * tb.y)))
          const chord = Math.hypot(b.x - a.x, b.y - a.y)
          // the handle of a circular arc through the turn: (4/3)·tan(turn/4)·R, with R from the chord
          const r = turn > 1e-6 ? chord / (2 * Math.sin(turn / 2)) : 0
          const h = (4 / 3) * Math.tan(turn / 4) * r
          out.push({ x0: a.x, y0: a.y, x1: a.x + ta.x * h, y1: a.y + ta.y * h, x2: b.x - tb.x * h, y2: b.y - tb.y * h, x3: b.x, y3: b.y })
        }
      }
      return cubicsToSubpath(out, sp.closed, false)
    }),
  }
}

/**
 * Scribble: the fill as back-and-forth strokes. The shape is turned so the
 * strokes run level, cut into lines `spacing` apart, and each line's runs
 * inside the shape are joined to the next line's into zig-zags; then turned
 * back. The runs overshoot the outline by `overlap`.
 */
export function scribbleEffect(geometry: PathGeometry, fillRule: FillRule, e: Extract<GeometricEffect, { type: 'scribble' }>): PathGeometry {
  const spacing = Math.max(0.25, e.spacing)
  const angle = (e.angle * Math.PI) / 180
  const toLevel = rotation(-angle)
  const back = rotation(angle)
  const level = transformGeometry(geometry, toLevel)
  const b = geometryBounds(level)
  if (!(b.height > 0)) return { subpaths: [] }
  const lines = flattenGeometry(level, spacing * 0.05)
  const random = seeded(e.seed)
  type Run = { x0: number; x1: number; y: number }
  const rows: Run[][] = []
  for (let y = b.y + spacing / 2; y < b.y + b.height; y += spacing * (1 + (random() * 2 - 1) * Math.min(1, e.variation) * 0.5)) {
    // crossings of the level line with the outline, and their winding
    const hits: { x: number; w: number }[] = []
    for (const line of lines) {
      const p = line.pts
      const m = p.length / 2
      const segs = line.closed ? m : m - 1
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % m
        const ya = p[i * 2 + 1]
        const yb = p[j * 2 + 1]
        if ((ya <= y && yb > y) || (yb <= y && ya > y)) {
          const t = (y - ya) / (yb - ya)
          hits.push({ x: p[i * 2] + (p[j * 2] - p[i * 2]) * t, w: yb > ya ? 1 : -1 })
        }
      }
    }
    hits.sort((a, c) => a.x - c.x)
    const runs: Run[] = []
    let w = 0
    let start = 0
    for (const h of hits) {
      const before = fillRule === 'nonzero' ? w !== 0 : (w & 1) === 1
      w += h.w
      const after = fillRule === 'nonzero' ? w !== 0 : (w & 1) === 1
      if (!before && after) start = h.x
      else if (before && !after) runs.push({ x0: start - e.overlap, x1: h.x + e.overlap, y })
    }
    rows.push(runs)
  }
  // join each run to an overlapping run on the next line, back and forth
  const chains: { points: Vec[]; last: Run; rightward: boolean }[] = []
  let active: typeof chains = []
  for (const runs of rows) {
    const next: typeof chains = []
    for (const run of runs) {
      const chain = active.find((c) => !next.includes(c) && c.last.x0 < run.x1 && run.x0 < c.last.x1)
      if (chain) {
        chain.rightward = !chain.rightward
        chain.points.push(chain.rightward ? { x: run.x0, y: run.y } : { x: run.x1, y: run.y }, chain.rightward ? { x: run.x1, y: run.y } : { x: run.x0, y: run.y })
        chain.last = run
        next.push(chain)
      } else {
        const fresh = { points: [{ x: run.x0, y: run.y }, { x: run.x1, y: run.y }], last: run, rightward: true }
        chains.push(fresh)
        next.push(fresh)
      }
    }
    active = next
  }
  const subpaths = chains.map((c) => throughPoints(c.points.map((p) => applyToPoint(back, p)), false, false))
  return { subpaths }
}

/* ------------------------------------------------------------------ */
/* The chain, cached                                                   */
/* ------------------------------------------------------------------ */

const CACHE = new WeakMap<PathGeometry, Map<string, Effected>>()
const BOXES = new WeakMap<PathGeometry, Rect>()
const EFFECT_KEYS = new WeakMap<Effect, string>()

function boxKey(box: Rect): string {
  return `${box.x},${box.y},${box.width},${box.height}`
}

/** An effect's value as a key — computed once per effect value, which is immutable. */
function effectKey(e: Effect): string {
  let k = EFFECT_KEYS.get(e)
  if (!k) {
    k = JSON.stringify(e)
    EFFECT_KEYS.set(e, k)
  }
  return k
}

function ownBox(geometry: PathGeometry): Rect {
  let b = BOXES.get(geometry)
  if (!b) {
    b = geometryBounds(geometry)
    BOXES.set(geometry, b)
  }
  return b
}

/**
 * Apply the visible geometric effects of a chain, in order, to a geometry.
 * `forStroke`: a scribble turns fills into lines and leaves strokes alone.
 * `box` defaults to the geometry's own box.
 */
export function applyGeometricEffects(
  geometry: PathGeometry,
  fillRule: FillRule,
  effects: readonly Effect[] | undefined,
  options: { forStroke?: boolean; box?: Rect } = {},
): Effected {
  const chain = (effects ?? []).filter((e): e is GeometricEffect => e.visible && isGeometric(e))
  if (!chain.length) return { geometry, fillRule }
  const box = options.box ?? ownBox(geometry)
  const key = `${options.forStroke ? 's' : 'f'}|${fillRule}|${options.box ? boxKey(box) : ''}|${chain.map(effectKey).join('|')}`
  let byKey = CACHE.get(geometry)
  if (!byKey) {
    byKey = new Map()
    CACHE.set(geometry, byKey)
  }
  const hit = byKey.get(key)
  if (hit) return hit
  let g = geometry
  let rule = fillRule
  let scribble: Effected['scribble']
  for (const e of chain) {
    switch (e.type) {
      case 'transform':
        g = transformEffect(g, e, box)
        break
      case 'offset':
        g = offsetGeometry(g, e.distance, { join: e.join, miterLimit: e.miterLimit })
        rule = 'nonzero'
        break
      case 'warp':
        g = warpEffect(g, e, box)
        break
      case 'distort':
        g = distortEffect(g, e, box)
        break
      case 'roughen':
        g = roughenEffect(g, e)
        break
      case 'zigzag':
        g = zigzagEffect(g, e)
        break
      case 'roundCorners':
        g = roundCornersEffect(g, e.radius)
        break
      case 'scribble':
        if (options.forStroke) break
        g = scribbleEffect(g, rule, e)
        scribble = { width: Math.max(0.01, e.width) }
        break
    }
  }
  const result: Effected = { geometry: g, fillRule: rule, ...(scribble ? { scribble } : {}) }
  if (byKey.size > 16) byKey.clear()
  byKey.set(key, result)
  return result
}

const GEOMETRIC = new Set(['transform', 'offset', 'warp', 'distort', 'roughen', 'zigzag', 'roundCorners', 'scribble'])

export function isGeometric(e: Effect): e is GeometricEffect {
  return GEOMETRIC.has(e.type)
}

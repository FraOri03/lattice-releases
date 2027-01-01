import { cubic, pointAt, derivativeAt, secondDerivativeAt, nearest, type Cubic } from './cubic'
import { flattenInto } from './cubic'
import { anchorCount, segmentAt, segmentCount, subpathFrom, type Anchor, type Subpath } from './path'
import { add, distance, dot, length, normalize, scale, sub, type Vec } from './vec'

/**
 * Curve fitting (26.3): turning points into Béziers.
 *
 * Three things need it: the Pencil, which turns a freehand stroke into a path
 * a person can edit; path simplification, which refits an existing path with
 * fewer anchors; and deleting an anchor while keeping the shape, which fits
 * one curve where there were two.
 *
 * The algorithm is Schneider's ("An Algorithm for Automatically Fitting
 * Digitized Curves", Graphics Gems, 1990) — least-squares cubics with fixed
 * end tangents, Newton reparameterisation, and a split at the worst point
 * when one cubic is not enough. It is what every editor that has a pencil
 * tool uses, because its one parameter means something a person can reason
 * about: **the fitted curve is never further than `tolerance` from any input
 * point**. The tolerance is given in document units; the Pencil derives it
 * from a number of *screen* pixels the person chose, because a fixed
 * tolerance is always wrong for someone.
 */

const MAX_ITERATIONS = 4

/** Chord-length parameters for `points[first..last]`, 0 to 1. */
function chordParams(points: readonly Vec[], first: number, last: number): number[] {
  const u = [0]
  for (let i = first + 1; i <= last; i++) u.push(u[u.length - 1] + distance(points[i], points[i - 1]))
  const total = u[u.length - 1]
  return total === 0 ? u.map((_, i) => i / Math.max(1, u.length - 1)) : u.map((v) => v / total)
}

function bernstein(t: number): [number, number, number, number] {
  const s = 1 - t
  return [s * s * s, 3 * t * s * s, 3 * t * t * s, t * t * t]
}

/**
 * The least-squares cubic through `points[first..last]` with the end tangents
 * `t1` (leaving the first point) and `t2` (arriving at the last, pointing
 * backwards), at parameters `u`.
 */
export function fitWithTangents(
  points: readonly Vec[],
  first: number,
  last: number,
  u: readonly number[],
  t1: Vec,
  t2: Vec,
): Cubic {
  const p0 = points[first]
  const p3 = points[last]
  let c00 = 0
  let c01 = 0
  let c11 = 0
  let x0 = 0
  let x1 = 0
  for (let i = 0; i < u.length; i++) {
    const [b0, b1, b2, b3] = bernstein(u[i])
    const a1 = scale(t1, b1)
    const a2 = scale(t2, b2)
    c00 += dot(a1, a1)
    c01 += dot(a1, a2)
    c11 += dot(a2, a2)
    const tmp = sub(points[first + i], add(scale(p0, b0 + b1), scale(p3, b2 + b3)))
    x0 += dot(a1, tmp)
    x1 += dot(a2, tmp)
  }
  const det = c00 * c11 - c01 * c01
  let alpha1 = det === 0 ? 0 : (x0 * c11 - x1 * c01) / det
  let alpha2 = det === 0 ? 0 : (c00 * x1 - c01 * x0) / det
  const segLength = distance(p0, p3)
  const epsilon = 1e-6 * segLength
  // a degenerate or backwards solution falls back to the classic third of the chord
  if (alpha1 < epsilon || alpha2 < epsilon) {
    alpha1 = segLength / 3
    alpha2 = segLength / 3
  }
  return cubic(p0, add(p0, scale(t1, alpha1)), add(p3, scale(t2, alpha2)), p3)
}

function maxError(points: readonly Vec[], first: number, last: number, c: Cubic, u: readonly number[]) {
  let worst = 0
  let at = Math.floor((last - first + 1) / 2) + first
  for (let i = first + 1; i < last; i++) {
    const p = pointAt(c, u[i - first])
    const d = (p.x - points[i].x) ** 2 + (p.y - points[i].y) ** 2
    if (d >= worst) {
      worst = d
      at = i
    }
  }
  return { error: worst, at }
}

function reparameterize(points: readonly Vec[], first: number, c: Cubic, u: readonly number[]): number[] {
  return u.map((t, i) => {
    const p = points[first + i]
    const q = pointAt(c, t)
    const d1 = derivativeAt(c, t)
    const d2 = secondDerivativeAt(c, t)
    const num = (q.x - p.x) * d1.x + (q.y - p.y) * d1.y
    const den = d1.x * d1.x + d1.y * d1.y + (q.x - p.x) * d2.x + (q.y - p.y) * d2.y
    if (den === 0) return t
    const next = t - num / den
    return Number.isFinite(next) ? Math.min(1, Math.max(0, next)) : t
  })
}

/**
 * One cubic through all of `points` with the given end tangents, refined by
 * Newton reparameterisation until the parameters stop improving it — what
 * deleting an anchor while keeping the shape needs: one curve, the best one.
 */
export function refitOne(points: readonly Vec[], t1: Vec, t2: Vec, iterations = 12): Cubic {
  let u = chordParams(points, 0, points.length - 1)
  let c = fitWithTangents(points, 0, points.length - 1, u, t1, t2)
  let error = maxError(points, 0, points.length - 1, c, u).error
  for (let i = 0; i < iterations; i++) {
    const nu = reparameterize(points, 0, c, u)
    const nc = fitWithTangents(points, 0, points.length - 1, nu, t1, t2)
    const ne = maxError(points, 0, points.length - 1, nc, nu).error
    if (ne >= error) break
    u = nu
    c = nc
    error = ne
  }
  return c
}

function leftTangent(points: readonly Vec[], i: number): Vec {
  return normalize(sub(points[i + 1], points[i]))
}

function rightTangent(points: readonly Vec[], i: number): Vec {
  return normalize(sub(points[i - 1], points[i]))
}

function centerTangent(points: readonly Vec[], i: number): Vec {
  const v = sub(points[i - 1], points[i + 1])
  const n = length(v)
  return n === 0 ? leftTangent(points, i) : scale(v, 1 / n)
}

function fitRange(
  points: readonly Vec[],
  first: number,
  last: number,
  t1: Vec,
  t2: Vec,
  errorSq: number,
  out: Cubic[],
  depth = 0,
): void {
  if (last - first === 1) {
    const d = distance(points[first], points[last]) / 3
    out.push(cubic(points[first], add(points[first], scale(t1, d)), add(points[last], scale(t2, d)), points[last]))
    return
  }
  let u = chordParams(points, first, last)
  let c = fitWithTangents(points, first, last, u, t1, t2)
  let { error, at } = maxError(points, first, last, c, u)
  if (error <= errorSq) {
    out.push(c)
    return
  }
  // close enough to be worth reparameterising rather than splitting
  if (error <= errorSq * 16) {
    for (let i = 0; i < MAX_ITERATIONS; i++) {
      u = reparameterize(points, first, c, u)
      c = fitWithTangents(points, first, last, u, t1, t2)
      ;({ error, at } = maxError(points, first, last, c, u))
      if (error <= errorSq) {
        out.push(c)
        return
      }
    }
  }
  if (depth > 64 || at <= first || at >= last) {
    out.push(c)
    return
  }
  const center = centerTangent(points, at)
  fitRange(points, first, at, t1, center, errorSq, out, depth + 1)
  fitRange(points, at, last, scale(center, -1), t2, errorSq, out, depth + 1)
}

/** Remove consecutive points closer than `minGap`. The first and last are kept. */
export function dedupe(points: readonly Vec[], minGap = 1e-9): Vec[] {
  const out: Vec[] = []
  for (const p of points) {
    if (!out.length || distance(out[out.length - 1], p) > minGap) out.push(p)
  }
  if (out.length > 1 && points.length && distance(out[out.length - 1], points[points.length - 1]) > 0) {
    out[out.length - 1] = points[points.length - 1]
  }
  return out
}

/**
 * The indices where a stroke turns so sharply that it is a corner, not a
 * curve: the angle between the incoming and outgoing directions over a small
 * window exceeds `cornerDegrees`. A pencil stroke that draws a "V" should
 * give a V, not a U.
 */
export function corners(points: readonly Vec[], cornerDegrees = 70, window = 2): number[] {
  const out: number[] = []
  const cos = Math.cos((cornerDegrees * Math.PI) / 180)
  for (let i = window; i < points.length - window; i++) {
    const a = normalize(sub(points[i], points[i - window]))
    const b = normalize(sub(points[i + window], points[i]))
    if (length(a) === 0 || length(b) === 0) continue
    if (dot(a, b) < cos) {
      // keep the sharpest of a run of neighbours
      if (out.length && i - out[out.length - 1] <= window) {
        const prev = out[out.length - 1]
        const pa = normalize(sub(points[prev], points[prev - window]))
        const pb = normalize(sub(points[prev + window], points[prev]))
        if (dot(a, b) < dot(pa, pb)) out[out.length - 1] = i
      } else out.push(i)
    }
  }
  return out
}

/** Cubic segments, joined end to end, as anchors with relative handles. */
export function segmentsToAnchors(segments: readonly Cubic[], smoothJoins: boolean): Anchor[] {
  const anchors: Anchor[] = []
  segments.forEach((s, i) => {
    if (i === 0) {
      anchors.push({ x: s.x0, y: s.y0, inX: 0, inY: 0, outX: s.x1 - s.x0, outY: s.y1 - s.y0, kind: 'c' })
    } else {
      const a = anchors[anchors.length - 1]
      a.outX = s.x1 - s.x0
      a.outY = s.y1 - s.y0
    }
    anchors.push({
      x: s.x3,
      y: s.y3,
      inX: s.x2 - s.x3,
      inY: s.y2 - s.y3,
      outX: 0,
      outY: 0,
      kind: 'c',
    })
  })
  if (smoothJoins) {
    for (let i = 1; i < anchors.length - 1; i++) anchors[i].kind = 's'
  }
  return anchors
}

/**
 * Fit a polyline with cubics, no further than `tolerance` from any point.
 * Corners (see {@link corners}) are kept as corners; everywhere else the
 * joins are smooth. `closed` fits a loop, whose first point is its last.
 */
export function fitPoints(
  input: readonly Vec[],
  tolerance: number,
  options: {
    closed?: boolean
    cornerDegrees?: number
    /** The direction the curve must leave the first point in. */
    startTangent?: Vec
    /** The direction the curve must arrive at the last point *from*, pointing backwards. */
    endTangent?: Vec
  } = {},
): Anchor[] {
  const points = dedupe(input, tolerance * 1e-3)
  if (points.length < 2) return points.map((p) => ({ x: p.x, y: p.y, inX: 0, inY: 0, outX: 0, outY: 0, kind: 'c' as const }))
  const errorSq = tolerance * tolerance
  const breaks = [0, ...corners(points, options.cornerDegrees ?? 70), points.length - 1]
  const anchors: Anchor[] = []
  for (let k = 0; k + 1 < breaks.length; k++) {
    const first = breaks[k]
    const last = breaks[k + 1]
    if (last <= first) continue
    const segments: Cubic[] = []
    const t1 = k === 0 && options.startTangent ? options.startTangent : leftTangent(points, first)
    const t2 = k + 2 === breaks.length && options.endTangent ? options.endTangent : rightTangent(points, last)
    fitRange(points, first, last, t1, t2, errorSq, segments)
    const run = segmentsToAnchors(segments, true)
    if (anchors.length) {
      // the corner between two runs: the previous run's last anchor is this run's first
      const joint = anchors[anchors.length - 1]
      joint.outX = run[0].outX
      joint.outY = run[0].outY
      joint.kind = 'c'
      anchors.push(...run.slice(1))
    } else anchors.push(...run)
  }
  if (options.closed && anchors.length > 2) {
    const first = anchors[0]
    const last = anchors[anchors.length - 1]
    if (distance(first, last) <= tolerance) {
      first.inX = last.inX
      first.inY = last.inY
      anchors.pop()
    }
  }
  return anchors
}

/**
 * Simplify a subpath: fewer anchors, within `tolerance` of the original.
 * Corner anchors whose handles are not collinear stay; the smooth runs
 * between them are flattened finely and refitted.
 */
export function simplifySubpath(sp: Subpath, tolerance: number): Subpath {
  const n = anchorCount(sp)
  const count = segmentCount(sp)
  if (n < 3 || count < 2) return sp
  const keep = new Set<number>()
  for (let i = 0; i < n; i++) if (isCorner(sp, i)) keep.add(i)
  if (!sp.closed) {
    keep.add(0)
    keep.add(n - 1)
  }
  if (!keep.size) keep.add(0)
  const starts = [...keep].sort((a, b) => a - b)
  const fine = Math.max(tolerance / 8, 1e-6)
  const anchors: Anchor[] = []
  const runs: [number, number][] = []
  for (let k = 0; k < starts.length; k++) {
    const from = starts[k]
    const to = k + 1 < starts.length ? starts[k + 1] : sp.closed ? starts[0] + n : -1
    if (to < 0) break
    runs.push([from, to])
  }
  for (const [from, to] of runs) {
    const pts: number[] = []
    const a = segmentAt(sp, from % n)
    pts.push(a.x0, a.y0)
    for (let s = from; s < to; s++) flattenInto(segmentAt(sp, s % n), fine, pts)
    const poly: Vec[] = []
    for (let i = 0; i < pts.length; i += 2) poly.push({ x: pts[i], y: pts[i + 1] })
    // the curve leaves and arrives in the directions it did, so an anchor that
    // was smooth stays smooth
    const leaving = normalize(derivativeAt(segmentAt(sp, from % n), 0))
    const arriving = normalize(scale(derivativeAt(segmentAt(sp, (to - 1) % n), 1), -1))
    const fitted = fitPoints(poly, tolerance, {
      cornerDegrees: 181,
      startTangent: length(leaving) ? leaving : undefined,
      endTangent: length(arriving) ? arriving : undefined,
    })
    const first = sp.pts.slice((from % n) * 6, (from % n) * 6 + 6)
    const last = sp.pts.slice((to % n) * 6, (to % n) * 6 + 6)
    // the kept anchors keep their outer handles
    fitted[0].inX = first[2]
    fitted[0].inY = first[3]
    fitted[0].kind = (sp.kinds[from % n] as Anchor['kind']) ?? 'c'
    fitted[fitted.length - 1].outX = last[4]
    fitted[fitted.length - 1].outY = last[5]
    fitted[fitted.length - 1].kind = (sp.kinds[to % n] as Anchor['kind']) ?? 'c'
    if (anchors.length) {
      const joint = anchors[anchors.length - 1]
      joint.outX = fitted[0].outX
      joint.outY = fitted[0].outY
      anchors.push(...fitted.slice(1))
    } else anchors.push(...fitted)
  }
  if (sp.closed && anchors.length > 1) {
    const first = anchors[0]
    const last = anchors.pop()!
    first.inX = last.inX
    first.inY = last.inY
  }
  return anchors.length < n ? subpathFrom(anchors, sp.closed) : sp
}

/** A corner is an anchor whose two handles do not line up. */
function isCorner(sp: Subpath, i: number): boolean {
  const o = i * 6
  const inV = { x: sp.pts[o + 2], y: sp.pts[o + 3] }
  const outV = { x: sp.pts[o + 4], y: sp.pts[o + 5] }
  const li = length(inV)
  const lo = length(outV)
  if (li === 0 || lo === 0) {
    // a retracted handle on a curve is a corner only if the curve turns there
    const n = anchorCount(sp)
    if (!sp.closed && (i === 0 || i === n - 1)) return true
    const prev = segmentAt(sp, (i - 1 + n) % n)
    const next = segmentAt(sp, i % n)
    const a = normalize(sub({ x: prev.x3, y: prev.y3 }, { x: prev.x2, y: prev.y2 }))
    const b = normalize(sub({ x: next.x1, y: next.y1 }, { x: next.x0, y: next.y0 }))
    const ta = length(a) ? a : normalize(sub({ x: prev.x3, y: prev.y3 }, { x: prev.x0, y: prev.y0 }))
    const tb = length(b) ? b : normalize(sub({ x: next.x3, y: next.y3 }, { x: next.x0, y: next.y0 }))
    return dot(ta, tb) < 0.999
  }
  return dot(scale(inV, 1 / li), scale(outV, 1 / lo)) > -0.999
}

/** The largest distance from any of `points` to the subpath: what a fit is judged by. */
export function maxDistanceTo(points: readonly Vec[], sp: Subpath): number {
  let worst = 0
  const count = segmentCount(sp)
  for (const p of points) {
    let best = Infinity
    for (let s = 0; s < count; s++) best = Math.min(best, nearest(segmentAt(sp, s), p, 24).distance)
    worst = Math.max(worst, best)
  }
  return worst
}

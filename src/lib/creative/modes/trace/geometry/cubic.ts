import type { Matrix } from '../../../object/transform.js'
import type { Rect } from '../../../object/bounds.js'
import { bracketRoot, inUnitInterval, solveCubic, solveQuadratic } from './roots.js'
import { distanceSq, type Vec } from './vec.js'

/**
 * The cubic Bézier segment — the one curve primitive of the Trace engine (26.1).
 *
 * Every path is a chain of these. A straight segment is a cubic whose handles
 * are retracted; a quadratic from an imported font is raised to a cubic on the
 * way in. One primitive rather than a line/quad/cubic/arc zoo, because every
 * algorithm above this file — flattening, stroking, hit testing, offsetting,
 * booleans — then has one case to get right instead of four, and the cases
 * that break a vector engine are always in the combinations.
 *
 * Coordinates are stored as eight numbers rather than four point records: a
 * segment is built and discarded millions of times while a large document is
 * tessellated, and a flat record is both cheaper to allocate and trivially
 * cloneable across a worker boundary.
 */
export interface Cubic {
  x0: number
  y0: number
  x1: number
  y1: number
  x2: number
  y2: number
  x3: number
  y3: number
}

export function cubic(p0: Vec, p1: Vec, p2: Vec, p3: Vec): Cubic {
  return { x0: p0.x, y0: p0.y, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, x3: p3.x, y3: p3.y }
}

/** A straight segment as a cubic with its handles at the thirds. */
export function lineCubic(a: Vec, b: Vec): Cubic {
  return {
    x0: a.x,
    y0: a.y,
    x1: a.x + (b.x - a.x) / 3,
    y1: a.y + (b.y - a.y) / 3,
    x2: a.x + ((b.x - a.x) * 2) / 3,
    y2: a.y + ((b.y - a.y) * 2) / 3,
    x3: b.x,
    y3: b.y,
  }
}

/** Degree elevation: the quadratic `p0 p1 p2` as the identical cubic. */
export function quadraticToCubic(p0: Vec, p1: Vec, p2: Vec): Cubic {
  return {
    x0: p0.x,
    y0: p0.y,
    x1: p0.x + ((p1.x - p0.x) * 2) / 3,
    y1: p0.y + ((p1.y - p0.y) * 2) / 3,
    x2: p2.x + ((p1.x - p2.x) * 2) / 3,
    y2: p2.y + ((p1.y - p2.y) * 2) / 3,
    x3: p2.x,
    y3: p2.y,
  }
}

export function start(c: Cubic): Vec {
  return { x: c.x0, y: c.y0 }
}

export function end(c: Cubic): Vec {
  return { x: c.x3, y: c.y3 }
}

/** The point at parameter `t`. */
export function pointAt(c: Cubic, t: number): Vec {
  const mt = 1 - t
  const a = mt * mt * mt
  const b = 3 * mt * mt * t
  const d = 3 * mt * t * t
  const e = t * t * t
  return {
    x: a * c.x0 + b * c.x1 + d * c.x2 + e * c.x3,
    y: a * c.y0 + b * c.y1 + d * c.y2 + e * c.y3,
  }
}

/** The first derivative at `t` — the tangent, not normalised. */
export function derivativeAt(c: Cubic, t: number): Vec {
  const mt = 1 - t
  const a = 3 * mt * mt
  const b = 6 * mt * t
  const d = 3 * t * t
  return {
    x: a * (c.x1 - c.x0) + b * (c.x2 - c.x1) + d * (c.x3 - c.x2),
    y: a * (c.y1 - c.y0) + b * (c.y2 - c.y1) + d * (c.y3 - c.y2),
  }
}

export function secondDerivativeAt(c: Cubic, t: number): Vec {
  const mt = 1 - t
  return {
    x: 6 * mt * (c.x2 - 2 * c.x1 + c.x0) + 6 * t * (c.x3 - 2 * c.x2 + c.x1),
    y: 6 * mt * (c.y2 - 2 * c.y1 + c.y0) + 6 * t * (c.y3 - 2 * c.y2 + c.y1),
  }
}

/**
 * The unit tangent at `t`. At an end whose handle is retracted the first
 * derivative vanishes, so the direction is taken from the next control point
 * that differs — which is the direction the curve actually leaves in. Only a
 * segment whose four points coincide has no direction, and answers zero.
 */
export function tangentAt(c: Cubic, t: number): Vec {
  let d = derivativeAt(c, t)
  let l = Math.hypot(d.x, d.y)
  if (l < 1e-12) {
    if (t < 0.5) {
      d = firstDifferent(c.x0, c.y0, [c.x1, c.y1, c.x2, c.y2, c.x3, c.y3])
    } else {
      const back = firstDifferent(c.x3, c.y3, [c.x2, c.y2, c.x1, c.y1, c.x0, c.y0])
      d = { x: -back.x, y: -back.y }
    }
    l = Math.hypot(d.x, d.y)
  }
  return l > 0 ? { x: d.x / l, y: d.y / l } : { x: 0, y: 0 }
}

function firstDifferent(x: number, y: number, rest: number[]): Vec {
  for (let i = 0; i < rest.length; i += 2) {
    const dx = rest[i] - x
    const dy = rest[i + 1] - y
    if (Math.abs(dx) > 1e-12 || Math.abs(dy) > 1e-12) return { x: dx, y: dy }
  }
  return { x: 0, y: 0 }
}

/** Split at `t` by de Casteljau. Exact up to floating point, and the halves meet. */
export function split(c: Cubic, t: number): [Cubic, Cubic] {
  const x01 = c.x0 + (c.x1 - c.x0) * t
  const y01 = c.y0 + (c.y1 - c.y0) * t
  const x12 = c.x1 + (c.x2 - c.x1) * t
  const y12 = c.y1 + (c.y2 - c.y1) * t
  const x23 = c.x2 + (c.x3 - c.x2) * t
  const y23 = c.y2 + (c.y3 - c.y2) * t
  const x012 = x01 + (x12 - x01) * t
  const y012 = y01 + (y12 - y01) * t
  const x123 = x12 + (x23 - x12) * t
  const y123 = y12 + (y23 - y12) * t
  const x = x012 + (x123 - x012) * t
  const y = y012 + (y123 - y012) * t
  return [
    { x0: c.x0, y0: c.y0, x1: x01, y1: y01, x2: x012, y2: y012, x3: x, y3: y },
    { x0: x, y0: y, x1: x123, y1: y123, x2: x23, y2: y23, x3: c.x3, y3: c.y3 },
  ]
}

/** The piece of `c` between parameters `t0 < t1`. */
export function subCurve(c: Cubic, t0: number, t1: number): Cubic {
  if (t0 <= 0 && t1 >= 1) return c
  if (t0 <= 0) return split(c, t1)[0]
  if (t1 >= 1) return split(c, t0)[1]
  const [, right] = split(c, t0)
  return split(right, (t1 - t0) / (1 - t0))[0]
}

export function reverse(c: Cubic): Cubic {
  return { x0: c.x3, y0: c.y3, x1: c.x2, y1: c.y2, x2: c.x1, y2: c.y1, x3: c.x0, y3: c.y0 }
}

export function transform(c: Cubic, m: Matrix): Cubic {
  return {
    x0: m[0] * c.x0 + m[2] * c.y0 + m[4],
    y0: m[1] * c.x0 + m[3] * c.y0 + m[5],
    x1: m[0] * c.x1 + m[2] * c.y1 + m[4],
    y1: m[1] * c.x1 + m[3] * c.y1 + m[5],
    x2: m[0] * c.x2 + m[2] * c.y2 + m[4],
    y2: m[1] * c.x2 + m[3] * c.y2 + m[5],
    x3: m[0] * c.x3 + m[2] * c.y3 + m[4],
    y3: m[1] * c.x3 + m[3] * c.y3 + m[5],
  }
}

/** Power-basis coefficients of one coordinate: `a t³ + b t² + c t + d`. */
export function coefficients(p0: number, p1: number, p2: number, p3: number): [number, number, number, number] {
  return [-p0 + 3 * p1 - 3 * p2 + p3, 3 * p0 - 6 * p1 + 3 * p2, -3 * p0 + 3 * p1, p0]
}

/**
 * Is this segment straight — every control point on the chord, within
 * `epsilon`? Both handles retracted is the common case; handles lying along
 * the chord is the one an imported file produces.
 */
export function isStraight(c: Cubic, epsilon = 1e-9): boolean {
  const dx = c.x3 - c.x0
  const dy = c.y3 - c.y0
  const len = Math.hypot(dx, dy)
  if (len < epsilon) {
    return (
      Math.hypot(c.x1 - c.x0, c.y1 - c.y0) < epsilon && Math.hypot(c.x2 - c.x0, c.y2 - c.y0) < epsilon
    )
  }
  const d1 = Math.abs((c.x1 - c.x0) * dy - (c.y1 - c.y0) * dx) / len
  const d2 = Math.abs((c.x2 - c.x0) * dy - (c.y2 - c.y0) * dx) / len
  if (d1 > epsilon || d2 > epsilon) return false
  // on the line, but also within the segment — a handle that overshoots the
  // chord makes the curve double back, which is not straight
  const t1 = ((c.x1 - c.x0) * dx + (c.y1 - c.y0) * dy) / (len * len)
  const t2 = ((c.x2 - c.x0) * dx + (c.y2 - c.y0) * dy) / (len * len)
  return t1 >= -epsilon && t1 <= 1 + epsilon && t2 >= -epsilon && t2 <= 1 + epsilon
}

/** Parameters in (0, 1) where one coordinate has a turning point. */
export function extremaOf(p0: number, p1: number, p2: number, p3: number): number[] {
  // derivative of the power form: 3a t² + 2b t + c
  const [a, b, c] = coefficients(p0, p1, p2, p3)
  return solveQuadratic(3 * a, 2 * b, c).filter((t) => t > 1e-12 && t < 1 - 1e-12)
}

/**
 * The tight axis-aligned box of the curve — not of its control points, which
 * can sit far outside it. Selection, snapping and alignment read the geometric
 * box, and a box built from control points makes a gentle arc snap to a point
 * nowhere near it.
 */
export function bounds(c: Cubic): Rect {
  let minX = Math.min(c.x0, c.x3)
  let maxX = Math.max(c.x0, c.x3)
  let minY = Math.min(c.y0, c.y3)
  let maxY = Math.max(c.y0, c.y3)
  // only look inside the hull when the hull pokes out of the endpoint box
  if (c.x1 < minX || c.x1 > maxX || c.x2 < minX || c.x2 > maxX) {
    for (const t of extremaOf(c.x0, c.x1, c.x2, c.x3)) {
      const x = pointAt(c, t).x
      if (x < minX) minX = x
      if (x > maxX) maxX = x
    }
  }
  if (c.y1 < minY || c.y1 > maxY || c.y2 < minY || c.y2 > maxY) {
    for (const t of extremaOf(c.y0, c.y1, c.y2, c.y3)) {
      const y = pointAt(c, t).y
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

/** The box of the control polygon: cheap, never smaller than `bounds`. */
export function hullBounds(c: Cubic): Rect {
  const minX = Math.min(c.x0, c.x1, c.x2, c.x3)
  const minY = Math.min(c.y0, c.y1, c.y2, c.y3)
  return {
    x: minX,
    y: minY,
    width: Math.max(c.x0, c.x1, c.x2, c.x3) - minX,
    height: Math.max(c.y0, c.y1, c.y2, c.y3) - minY,
  }
}

/**
 * How many uniform steps in `t` keep a polyline within `tolerance` of the
 * curve — Wang's formula.
 *
 * Chosen over recursive subdivision for two properties that matter more than
 * the handful of extra points it sometimes costs: it is **deterministic**
 * (the same curve at the same tolerance always produces the same vertices,
 * which is what makes the visual-regression fixtures byte-stable) and it is a
 * **bound**, not an estimate — the chord never deviates by more than the
 * tolerance, at any zoom, which is the property that stops a curve shimmering
 * at 400%.
 */
export function flattenSteps(c: Cubic, tolerance: number): number {
  const ddx1 = c.x0 - 2 * c.x1 + c.x2
  const ddy1 = c.y0 - 2 * c.y1 + c.y2
  const ddx2 = c.x1 - 2 * c.x2 + c.x3
  const ddy2 = c.y1 - 2 * c.y2 + c.y3
  const m = Math.max(Math.hypot(ddx1, ddy1), Math.hypot(ddx2, ddy2))
  if (m <= 0 || !Number.isFinite(m)) return 1
  const n = Math.ceil(Math.sqrt((0.75 * m) / Math.max(tolerance, 1e-9)))
  // a cap, not a quality setting: past it a single segment is longer than the
  // document, and the tolerance asked for is below what a float can resolve
  return Math.max(1, Math.min(n, 4096))
}

/**
 * Append the flattened curve to `out` as `x, y` pairs, **excluding** the start
 * point (the caller already has it) and including the end point. Straight
 * segments contribute exactly one point.
 */
export function flattenInto(c: Cubic, tolerance: number, out: number[]): void {
  if (isStraight(c, tolerance * 1e-3)) {
    out.push(c.x3, c.y3)
    return
  }
  const n = flattenSteps(c, tolerance)
  const [ax, bx, cx, dx] = coefficients(c.x0, c.x1, c.x2, c.x3)
  const [ay, by, cy, dy] = coefficients(c.y0, c.y1, c.y2, c.y3)
  for (let i = 1; i < n; i++) {
    const t = i / n
    out.push(((ax * t + bx) * t + cx) * t + dx, ((ay * t + by) * t + cy) * t + dy)
  }
  // the exact end point rather than the polynomial evaluated at 1, so a closed
  // path closes and two adjacent segments share a vertex bit for bit
  out.push(c.x3, c.y3)
}

/* ------------------------------------------------------------------ */
/* Length                                                              */
/* ------------------------------------------------------------------ */

// 8-point Gauss–Legendre on [-1, 1]
const GL_X = [
  -0.9602898564975363, -0.7966664774136267, -0.5255324099163290, -0.1834346424956498,
  0.1834346424956498, 0.525532409916329, 0.7966664774136267, 0.9602898564975363,
]
const GL_W = [
  0.1012285362903763, 0.2223810344533745, 0.3137066458778873, 0.362683783378362,
  0.362683783378362, 0.3137066458778873, 0.2223810344533745, 0.1012285362903763,
]

function speed(c: Cubic, t: number): number {
  const d = derivativeAt(c, t)
  return Math.hypot(d.x, d.y)
}

function gauss(c: Cubic, t0: number, t1: number): number {
  const half = (t1 - t0) / 2
  const mid = (t0 + t1) / 2
  let sum = 0
  for (let i = 0; i < 8; i++) sum += GL_W[i] * speed(c, mid + half * GL_X[i])
  return sum * half
}

/**
 * Arc length between two parameters, by adaptive Gauss–Legendre quadrature.
 *
 * Dash patterns, text on a path and path-length readouts all need it, and all
 * three are visibly wrong when it is approximated from the chord: dashes crowd
 * on the outside of a bend and a line of text drifts along its baseline.
 */
export function arcLength(c: Cubic, t0 = 0, t1 = 1, tolerance = 1e-9): number {
  if (t1 <= t0) return 0
  const whole = gauss(c, t0, t1)
  const mid = (t0 + t1) / 2
  const halves = gauss(c, t0, mid) + gauss(c, mid, t1)
  if (Math.abs(whole - halves) <= tolerance * Math.max(1, halves) || t1 - t0 < 1e-6) return halves
  return arcLength(c, t0, mid, tolerance) + arcLength(c, mid, t1, tolerance)
}

/**
 * The parameter at which the arc length from the start equals `s`. Newton on
 * the length function, safeguarded by bisection so that a segment with a cusp
 * (where the speed is zero) cannot send it out of the unit interval.
 */
export function paramAtLength(c: Cubic, s: number, total = arcLength(c)): number {
  if (s <= 0) return 0
  if (s >= total) return 1
  let lo = 0
  let hi = 1
  let t = s / total
  for (let i = 0; i < 24; i++) {
    const err = arcLength(c, 0, t) - s
    if (Math.abs(err) < 1e-9 * Math.max(1, total)) return t
    if (err > 0) hi = t
    else lo = t
    const v = speed(c, t)
    let next = v > 1e-12 ? t - err / v : (lo + hi) / 2
    if (!(next > lo && next < hi)) next = (lo + hi) / 2
    t = next
  }
  return t
}

/* ------------------------------------------------------------------ */
/* Nearest point                                                       */
/* ------------------------------------------------------------------ */

/**
 * The point on the curve nearest to `p`: coarse sampling to find the basin,
 * then Newton on the squared distance. A quintic has no closed form, and this
 * is what every editor that has to answer "which part of the path did you
 * click" ends up doing.
 */
export function nearest(c: Cubic, p: Vec, samples = 16): { t: number; point: Vec; distance: number } {
  let bestT = 0
  let bestD = Infinity
  for (let i = 0; i <= samples; i++) {
    const t = i / samples
    const d = distanceSq(pointAt(c, t), p)
    if (d < bestD) {
      bestD = d
      bestT = t
    }
  }
  let t = bestT
  for (let i = 0; i < 8; i++) {
    const q = pointAt(c, t)
    const d1 = derivativeAt(c, t)
    const d2 = secondDerivativeAt(c, t)
    const rx = q.x - p.x
    const ry = q.y - p.y
    const f = rx * d1.x + ry * d1.y
    const df = d1.x * d1.x + d1.y * d1.y + rx * d2.x + ry * d2.y
    if (df === 0) break
    const next = Math.max(0, Math.min(1, t - f / df))
    if (Math.abs(next - t) < 1e-12) {
      t = next
      break
    }
    t = next
  }
  const point = pointAt(c, t)
  const d = Math.sqrt(distanceSq(point, p))
  // Newton can settle on a local minimum; the sampled basin is the fallback
  if (d * d > bestD + 1e-12) {
    const q = pointAt(c, bestT)
    return { t: bestT, point: q, distance: Math.sqrt(bestD) }
  }
  return { t, point, distance: d }
}

/* ------------------------------------------------------------------ */
/* Crossings with axis-aligned lines                                    */
/* ------------------------------------------------------------------ */

/** Parameters in [0, 1] where `y(t) = y`. */
export function paramsAtY(c: Cubic, y: number): number[] {
  const [a, b, cc, d] = coefficients(c.y0, c.y1, c.y2, c.y3)
  return inUnitInterval(solveCubic(a, b, cc, d - y))
}

/** Parameters in [0, 1] where `x(t) = x`. */
export function paramsAtX(c: Cubic, x: number): number[] {
  const [a, b, cc, d] = coefficients(c.x0, c.x1, c.x2, c.x3)
  return inUnitInterval(solveCubic(a, b, cc, d - x))
}

/**
 * Split points that make each piece monotone in y. The winding computation
 * works piece by piece, because a monotone piece crosses a horizontal ray at
 * most once — which is the property that makes the half-open crossing rule
 * exact at vertices and tangencies.
 */
export function yMonotoneParams(c: Cubic): number[] {
  return extremaOf(c.y0, c.y1, c.y2, c.y3)
}

/** Inverse of a y-monotone piece: the parameter where it reaches `y`. */
export function paramAtYMonotone(c: Cubic, y: number, t0: number, t1: number): number {
  const fy = (t: number) => pointAt(c, t).y - y
  return bracketRoot(fy, t0, t1)
}

/** The curve's inflection parameters in (0, 1). */
export function inflections(c: Cubic): number[] {
  const ax = c.x1 - c.x0
  const ay = c.y1 - c.y0
  const bx = c.x2 - 2 * c.x1 + c.x0
  const by = c.y2 - 2 * c.y1 + c.y0
  const cx = c.x3 + 3 * (c.x1 - c.x2) - c.x0
  const cy = c.y3 + 3 * (c.y1 - c.y2) - c.y0
  // cross(B'(t), B''(t)) = 0, as a quadratic in t
  const qa = bx * cy - by * cx
  const qb = ax * cy - ay * cx
  const qc = ax * by - ay * bx
  return solveQuadratic(qa, qb, qc).filter((t) => t > 1e-9 && t < 1 - 1e-9)
}

/**
 * The segment's contribution to the signed area of a closed path:
 * `½ ∫ (x dy − y dx)` in closed form, so summing it over a closed chain gives
 * the enclosed area exactly — the shoelace formula, generalised to cubics.
 * Positive for a counter-clockwise loop in a y-up frame, which is a clockwise
 * one on a y-down screen.
 */
export function signedArea(c: Cubic): number {
  return (
    (3 *
      ((c.y3 - c.y0) * (c.x1 + c.x2) -
        (c.x3 - c.x0) * (c.y1 + c.y2) +
        c.y1 * (c.x0 - c.x2) -
        c.x1 * (c.y0 - c.y2) +
        c.y3 * (c.x2 + c.x0 / 3) -
        c.x3 * (c.y2 + c.y0 / 3))) /
    20
  )
}

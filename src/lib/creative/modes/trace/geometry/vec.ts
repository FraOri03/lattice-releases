/**
 * Two-dimensional points and vectors for the Trace geometry core (26.1).
 *
 * Plain `{ x, y }` records and free functions rather than a class, for the
 * same reason `object/transform.ts` uses six numbers: geometry here is data
 * that crosses a worker boundary, a structured clone and a CRDT, and a class
 * instance survives none of them intact.
 *
 * Nothing in this file allocates more than it returns, and nothing reads a
 * global. That is what lets the flattening, stroking and boolean code built on
 * it run on the main thread today and in a worker later without a rewrite.
 */

export interface Vec {
  x: number
  y: number
}

export const ORIGIN: Vec = { x: 0, y: 0 }

export function vec(x: number, y: number): Vec {
  return { x, y }
}

export function add(a: Vec, b: Vec): Vec {
  return { x: a.x + b.x, y: a.y + b.y }
}

export function sub(a: Vec, b: Vec): Vec {
  return { x: a.x - b.x, y: a.y - b.y }
}

export function scale(a: Vec, k: number): Vec {
  return { x: a.x * k, y: a.y * k }
}

export function dot(a: Vec, b: Vec): number {
  return a.x * b.x + a.y * b.y
}

/** The z component of the 3-D cross product: positive when `b` turns left of `a` in a y-up frame. */
export function cross(a: Vec, b: Vec): number {
  return a.x * b.y - a.y * b.x
}

export function length(a: Vec): number {
  return Math.hypot(a.x, a.y)
}

export function lengthSq(a: Vec): number {
  return a.x * a.x + a.y * a.y
}

export function distance(a: Vec, b: Vec): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

export function distanceSq(a: Vec, b: Vec): number {
  const dx = a.x - b.x
  const dy = a.y - b.y
  return dx * dx + dy * dy
}

/**
 * The unit vector along `a`, or the zero vector when `a` has no length.
 *
 * Zero rather than `NaN`, because a zero-length handle is a legal, common
 * state (a retracted handle is exactly that) and a `NaN` that escapes into a
 * tessellator produces a triangle nobody can see and nobody can find.
 */
export function normalize(a: Vec): Vec {
  const l = Math.hypot(a.x, a.y)
  return l > 0 ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 }
}

/** `a` rotated a quarter turn: counter-clockwise in y-up, clockwise on a y-down screen. */
export function perp(a: Vec): Vec {
  return { x: -a.y, y: a.x }
}

export function lerp(a: Vec, b: Vec, t: number): Vec {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

export function negate(a: Vec): Vec {
  return { x: -a.x, y: -a.y }
}

export function rotate(a: Vec, radians: number): Vec {
  const c = Math.cos(radians)
  const s = Math.sin(radians)
  return { x: a.x * c - a.y * s, y: a.x * s + a.y * c }
}

/** Angle of `a` from the +x axis, in (-π, π]. */
export function angle(a: Vec): number {
  return Math.atan2(a.y, a.x)
}

export function equals(a: Vec, b: Vec, epsilon = 1e-9): boolean {
  return Math.abs(a.x - b.x) <= epsilon && Math.abs(a.y - b.y) <= epsilon
}

export function isFiniteVec(a: Vec): boolean {
  return Number.isFinite(a.x) && Number.isFinite(a.y)
}

/**
 * The point on segment `ab` closest to `p`, and the parameter along it.
 * A degenerate segment answers with its one point rather than dividing by zero.
 */
export function closestOnSegment(p: Vec, a: Vec, b: Vec): { t: number; point: Vec } {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  if (len2 === 0) return { t: 0, point: { x: a.x, y: a.y } }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2))
  return { t, point: { x: a.x + dx * t, y: a.y + dy * t } }
}

export function distanceToSegment(p: Vec, a: Vec, b: Vec): number {
  return distance(p, closestOnSegment(p, a, b).point)
}

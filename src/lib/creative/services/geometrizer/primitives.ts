import type { Pt } from '../construction/geom.js'

/**
 * What the geometrizer rebuilds an outline from: lines and circular arcs, as
 * a compass and a ruler draw them, each with the direction the outline runs
 * along it. The direction is what makes "these two touch without a corner" one
 * equation, with no case for which side a circle lies on.
 *
 * Shared with the server: relative imports, with `.js`.
 */

/**
 * A line: every `p` with `n·p = d`. It runs along `(cos φ, sin φ)` and `n` is
 * the normal on its left.
 */
export interface LinePrim {
  kind: 'line'
  phi: number
  d: number
}

/** An arc of a circle; `s` is 1 when it runs counter-clockwise (y up), −1 when clockwise. */
export interface ArcPrim {
  kind: 'arc'
  cx: number
  cy: number
  r: number
  s: 1 | -1
}

export type Prim = LinePrim | ArcPrim

export const normalOf = (phi: number): Pt => [-Math.sin(phi), Math.cos(phi)]

/** A point's distance from a primitive, signed. */
export function offsetFrom(p: Prim, x: number, y: number): number {
  return p.kind === 'line' ? -Math.sin(p.phi) * x + Math.cos(p.phi) * y - p.d : Math.hypot(x - p.cx, y - p.cy) - p.r
}

/** Which way the outline runs where a primitive passes nearest to a point. */
export function directionAt(p: Prim, x: number, y: number): Pt {
  if (p.kind === 'line') return [Math.cos(p.phi), Math.sin(p.phi)]
  const dx = x - p.cx
  const dy = y - p.cy
  const l = Math.hypot(dx, dy) || 1
  return [(-dy / l) * p.s, (dx / l) * p.s]
}

export function project(p: Prim, x: number, y: number): Pt {
  if (p.kind === 'line') {
    const e = offsetFrom(p, x, y)
    const n = normalOf(p.phi)
    return [x - n[0] * e, y - n[1] * e]
  }
  const dx = x - p.cx
  const dy = y - p.cy
  const l = Math.hypot(dx, dy)
  return l < 1e-12 ? [p.cx + p.r, p.cy] : [p.cx + (dx / l) * p.r, p.cy + (dy / l) * p.r]
}

/** The angle between two directions, 0 – π. */
export const angleBetween = (a: Pt, b: Pt): number => Math.abs(Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]))

/** An angle brought into (−π, π]. */
export function wrap(a: number): number {
  const t = a % (Math.PI * 2)
  return t > Math.PI ? t - Math.PI * 2 : t <= -Math.PI ? t + Math.PI * 2 : t
}

/* ------------------------------------------------------------------ */
/* Isometries                                                          */
/* ------------------------------------------------------------------ */

/** A rotation by `angle` (or a reflection over the axis at `angle / 2`), then a shift. */
export interface Iso {
  mirror: boolean
  angle: number
  tx: number
  ty: number
}

export const SAME: Iso = { mirror: false, angle: 0, tx: 0, ty: 0 }

function linear(g: Iso, x: number, y: number): Pt {
  const c = Math.cos(g.angle)
  const s = Math.sin(g.angle)
  return g.mirror ? [c * x + s * y, s * x - c * y] : [c * x - s * y, s * x + c * y]
}

export function applyIso(g: Iso, x: number, y: number): Pt {
  const [a, b] = linear(g, x, y)
  return [a + g.tx, b + g.ty]
}

/** `a` after `b`. */
export function composeIso(a: Iso, b: Iso): Iso {
  const [tx, ty] = applyIso(a, b.tx, b.ty)
  return { mirror: a.mirror !== b.mirror, angle: a.mirror ? a.angle - b.angle : a.angle + b.angle, tx, ty }
}

export function invertIso(g: Iso): Iso {
  const back: Iso = { mirror: g.mirror, angle: g.mirror ? g.angle : -g.angle, tx: 0, ty: 0 }
  const [x, y] = linear(back, g.tx, g.ty)
  return { ...back, tx: -x, ty: -y }
}

export function turnAbout(c: Pt, angle: number): Iso {
  const g: Iso = { mirror: false, angle, tx: 0, ty: 0 }
  const [x, y] = linear(g, c[0], c[1])
  return { ...g, tx: c[0] - x, ty: c[1] - y }
}

export function mirrorOver(c: Pt, axis: number): Iso {
  const g: Iso = { mirror: true, angle: axis * 2, tx: 0, ty: 0 }
  const [x, y] = linear(g, c[0], c[1])
  return { ...g, tx: c[0] - x, ty: c[1] - y }
}

/**
 * A primitive moved by an isometry. An outline seen in a mirror is walked the
 * other way, so that a counter stays a counter: a reflection also reverses.
 */
export function movePrim(g: Iso, p: Prim): Prim {
  if (p.kind === 'arc') {
    const [cx, cy] = applyIso(g, p.cx, p.cy)
    return { kind: 'arc', cx, cy, r: p.r, s: p.s }
  }
  const phi = wrap(g.mirror ? g.angle - p.phi + Math.PI : p.phi + g.angle)
  const n = normalOf(phi)
  return { kind: 'line', phi, d: p.d + n[0] * g.tx + n[1] * g.ty }
}

/* ------------------------------------------------------------------ */
/* Where two meet                                                      */
/* ------------------------------------------------------------------ */

/** The point two primitives touch at, when they touch. */
export function touchPoint(a: Prim, b: Prim): Pt | null {
  if (a.kind === 'line' && b.kind === 'line') return null
  if (a.kind === 'line') return project(a, (b as ArcPrim).cx, (b as ArcPrim).cy)
  if (b.kind === 'line') return project(b, a.cx, a.cy)
  const dx = b.cx - a.cx
  const dy = b.cy - a.cy
  const l = Math.hypot(dx, dy)
  if (l < 1e-9) return null
  // inside one another the larger circle's own side decides, outside it is between the two
  const k = a.s === b.s && a.r < b.r ? -a.r : a.r
  return [a.cx + (dx / l) * k, a.cy + (dy / l) * k]
}

/** Where two primitives cross, nearest to `near`; null when they do not. */
export function crossing(a: Prim, b: Prim, near: Pt): Pt | null {
  if (a.kind === 'line' && b.kind === 'line') {
    const na = normalOf(a.phi)
    const nb = normalOf(b.phi)
    const det = na[0] * nb[1] - na[1] * nb[0]
    if (Math.abs(det) < 1e-9) return null
    return [(a.d * nb[1] - na[1] * b.d) / det, (na[0] * b.d - a.d * nb[0]) / det]
  }
  let base: Pt
  let along: Pt
  let half: number
  if (a.kind === 'line' || b.kind === 'line') {
    const line = (a.kind === 'line' ? a : b) as LinePrim
    const arc = (a.kind === 'line' ? b : a) as ArcPrim
    const e = offsetFrom(line, arc.cx, arc.cy)
    half = arc.r * arc.r - e * e
    base = project(line, arc.cx, arc.cy)
    along = [Math.cos(line.phi), Math.sin(line.phi)]
  } else {
    const dx = b.cx - a.cx
    const dy = b.cy - a.cy
    const l = Math.hypot(dx, dy)
    if (l < 1e-9) return null
    const t = (l * l + a.r * a.r - b.r * b.r) / (2 * l)
    half = a.r * a.r - t * t
    base = [a.cx + (dx / l) * t, a.cy + (dy / l) * t]
    along = [-dy / l, dx / l]
  }
  if (half < 0) {
    // a hair apart is touching: the solver stops at a tolerance, not at zero
    if (half < -1e-9) return null
    half = 0
  }
  const h = Math.sqrt(half)
  const p: Pt = [base[0] + along[0] * h, base[1] + along[1] * h]
  const q: Pt = [base[0] - along[0] * h, base[1] - along[1] * h]
  return Math.hypot(p[0] - near[0], p[1] - near[1]) <= Math.hypot(q[0] - near[0], q[1] - near[1]) ? p : q
}

import type { Pt } from '../construction/geom.js'
import type { VectorPath, VectorPoint } from '../construction/items.js'
import type { EllipseShape } from './fit.js'
import type { ArcPrim } from './primitives.js'
import type { Layout, Whole } from './work.js'

/**
 * The rebuilt outline as a path: an anchor where two parts meet and, on an
 * arc, where it turns upright or level, which is where somebody who draws
 * letters puts them. Nothing else.
 */

const QUARTER = Math.PI / 2
/** An arc's end this near to a quarter takes the quarter's place. */
const SLIVER = (9 * Math.PI) / 180

/** The angles an arc is cut at, its two ends with them. */
function cuts(from: number, sweep: number, s: 1 | -1): number[] {
  const out = [0]
  const first = s > 0 ? Math.ceil(from / QUARTER + 1e-9) * QUARTER : Math.floor(from / QUARTER - 1e-9) * QUARTER
  for (let a = Math.abs(first - from); a < sweep - SLIVER; a += QUARTER) if (a > SLIVER) out.push(a)
  out.push(sweep)
  return out.map((t) => from + t * s)
}

function arcPoints(p: ArcPrim, a: Pt, b: Pt, sweep: number): { out: Pt; points: VectorPoint[]; into: Pt } {
  const angles = cuts(Math.atan2(a[1] - p.cy, a[0] - p.cx), sweep, p.s)
  const spot = (t: number): Pt => [p.cx + p.r * Math.cos(t), p.cy + p.r * Math.sin(t)]
  const points: VectorPoint[] = []
  let out: Pt = a
  let into: Pt = b
  for (let i = 0; i + 1 < angles.length; i++) {
    const [t0, t1] = [angles[i], angles[i + 1]]
    const k = (4 / 3) * Math.tan((t1 - t0) / 4) * p.r
    const p0 = i === 0 ? a : spot(t0)
    const p1 = i + 2 === angles.length ? b : spot(t1)
    const h0: Pt = [p0[0] - Math.sin(t0) * k, p0[1] + Math.cos(t0) * k]
    const h1: Pt = [p1[0] + Math.sin(t1) * k, p1[1] - Math.cos(t1) * k]
    if (i === 0) out = h0
    else points[points.length - 1].right = h0
    if (i + 2 === angles.length) into = h1
    else points.push({ anchor: p1, left: h1, right: p1, smooth: true })
  }
  return { out, points, into }
}

export function pathOf(key: string, w: Whole, l: Layout): VectorPath {
  const points: VectorPoint[] = []
  const n = w.prims.length
  const first: VectorPoint = { anchor: l.from[0], left: l.from[0], right: l.from[0], smooth: w.closed && w.joints[n - 1].smooth }
  points.push(first)
  for (let k = 0; k < n; k++) {
    const p = w.prims[k]
    const head = points[points.length - 1]
    const last = k === n - 1
    const tail: VectorPoint = last && w.closed ? first : { anchor: l.to[k], left: l.to[k], right: l.to[k], smooth: !last && w.joints[k].smooth }
    if (p.kind === 'arc') {
      const arc = arcPoints(p, l.from[k], l.to[k], l.sweep[k])
      head.right = arc.out
      points.push(...arc.points)
      tail.left = arc.into
    }
    if (tail !== first) points.push(tail)
  }
  return { kind: 'path', key, closed: w.closed, points }
}

/** A whole circle or ellipse: four anchors, at its ends. */
export function ellipsePath(key: string, e: EllipseShape, s: 1 | -1): VectorPath {
  const c = Math.cos(e.rotation)
  const sn = Math.sin(e.rotation)
  const k = (4 / 3) * Math.tan(Math.PI / 8)
  const at = (x: number, y: number): Pt => [e.cx + x * c - y * sn, e.cy + x * sn + y * c]
  const points = Array.from({ length: 4 }, (_, i): VectorPoint => {
    const t = i * QUARTER * s
    const [x, y] = [Math.round(Math.cos(t)), Math.round(Math.sin(t))]
    const [hx, hy] = [-y * k * s, x * k * s]
    return { anchor: at(x * e.rx, y * e.ry), left: at((x - hx) * e.rx, (y - hy) * e.ry), right: at((x + hx) * e.rx, (y + hy) * e.ry), smooth: true }
  })
  return { kind: 'path', key, closed: true, points }
}

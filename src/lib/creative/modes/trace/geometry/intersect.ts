import { derivativeAt, hullBounds, isStraight, nearest, pointAt, split, type Cubic } from './cubic'
import { inUnitInterval, solveCubic } from './roots'
import type { Vec } from './vec'

/**
 * Where curves meet (26.3): what the Pen snaps to, and where the Knife cuts.
 *
 * Two answers, each exact where it is cheap to be:
 *
 *  - **a curve and a straight line** reduce to the roots of one cubic — rotate
 *    the line onto the x-axis and ask where the curve's y is zero — solved in
 *    closed form by `roots.ts`, which is what the Knife's straight pieces need;
 *  - **two curves** have no closed form (a degree-nine resultant), so they are
 *    found by subdivision: halve whichever curve is larger until the two
 *    control hulls either stop overlapping or shrink below the tolerance. The
 *    hull contains the curve, so nothing is missed; the tolerance is in
 *    document units and the caller sets it from the screen.
 *
 * 26.4's boolean engine needs the same answers and builds on these.
 */

export interface CurveHit {
  /** Parameter on the first curve. */
  ta: number
  /** Parameter on the second curve (or along the line, 0 to 1). */
  tb: number
  point: Vec
}

function overlaps(a: Cubic, b: Cubic, slack: number): boolean {
  const ra = hullBounds(a)
  const rb = hullBounds(b)
  return (
    ra.x <= rb.x + rb.width + slack &&
    rb.x <= ra.x + ra.width + slack &&
    ra.y <= rb.y + rb.height + slack &&
    rb.y <= ra.y + ra.height + slack
  )
}

/**
 * Whether a line along either curve's chord parts the two. Boxes alone keep
 * two slanted curves running side by side "overlapping" until the pieces are
 * as small as the gap between them, which spends the budget long before the
 * crossing further along is found.
 */
function parted(a: Cubic, b: Cubic, slack: number): boolean {
  for (const [l, o] of [
    [a, b],
    [b, a],
  ]) {
    const dx = l.x3 - l.x0
    const dy = l.y3 - l.y0
    const len = Math.hypot(dx, dy)
    if (len === 0) continue
    const off = (x: number, y: number) => ((x - l.x0) * dy - (y - l.y0) * dx) / len
    const l1 = off(l.x1, l.y1)
    const l2 = off(l.x2, l.y2)
    const o0 = off(o.x0, o.y0)
    const o1 = off(o.x1, o.y1)
    const o2 = off(o.x2, o.y2)
    const o3 = off(o.x3, o.y3)
    if (Math.min(o0, o1, o2, o3) > Math.max(0, l1, l2) + slack) return true
    if (Math.max(o0, o1, o2, o3) < Math.min(0, l1, l2) - slack) return true
  }
  return false
}

function size(c: Cubic): number {
  const r = hullBounds(c)
  return Math.max(r.width, r.height)
}

/** Parameters where the cubic crosses the infinite line through `a` and `b`, with the parameter along `ab`. */
export function cubicLine(c: Cubic, a: Vec, b: Vec): { t: number; s: number; point: Vec }[] {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  if (len2 === 0) return []
  // signed distance of each control point from the line, scaled by |ab|
  const d = (x: number, y: number) => (x - a.x) * dy - (y - a.y) * dx
  const p0 = d(c.x0, c.y0)
  const p1 = d(c.x1, c.y1)
  const p2 = d(c.x2, c.y2)
  const p3 = d(c.x3, c.y3)
  const A = -p0 + 3 * p1 - 3 * p2 + p3
  const B = 3 * p0 - 6 * p1 + 3 * p2
  const C = -3 * p0 + 3 * p1
  const D = p0
  const roots = inUnitInterval(solveCubic(A, B, C, D))
  return roots.map((t) => {
    const point = pointAt(c, t)
    const s = ((point.x - a.x) * dx + (point.y - a.y) * dy) / len2
    return { t, s, point }
  })
}

/** Crossings of a cubic and the segment `ab` (both ends included). */
export function cubicSegment(c: Cubic, a: Vec, b: Vec): { t: number; s: number; point: Vec }[] {
  return cubicLine(c, a, b).filter((h) => h.s >= -1e-9 && h.s <= 1 + 1e-9)
}

/**
 * Where two curves that run along each other *stop* doing so: each one's end
 * points that lie on the other. Overlapping curves meet at infinitely many
 * points; what a boolean needs is to split both where the shared stretch
 * begins and ends, and then the shared pieces are one edge.
 */
function overlapEnds(a: Cubic, b: Cubic, tolerance: number): CurveHit[] {
  const out: CurveHit[] = []
  for (const [t, p] of [
    [0, { x: a.x0, y: a.y0 }],
    [1, { x: a.x3, y: a.y3 }],
  ] as [number, Vec][]) {
    const n = nearest(b, p, 32)
    if (n.distance <= tolerance) out.push({ ta: t, tb: n.t, point: p })
  }
  for (const [t, p] of [
    [0, { x: b.x0, y: b.y0 }],
    [1, { x: b.x3, y: b.y3 }],
  ] as [number, Vec][]) {
    const n = nearest(a, p, 32)
    if (n.distance <= tolerance) out.push({ ta: n.t, tb: t, point: p })
  }
  return out
}

function collinear(a: Cubic, b: Cubic, tolerance: number): boolean {
  const dx = a.x3 - a.x0
  const dy = a.y3 - a.y0
  const len = Math.hypot(dx, dy)
  if (len === 0) return false
  const dist = (x: number, y: number) => Math.abs((x - a.x0) * dy - (y - a.y0) * dx) / len
  return dist(b.x0, b.y0) <= tolerance && dist(b.x3, b.y3) <= tolerance
}

/**
 * The parameter of a point on a straight cubic, given its fraction `s` along
 * the chord. The projection of a straight cubic onto its chord is a cubic in
 * `t`; solving it gives the parameter exactly, and the ends are the ends.
 */
export function onStraight(c: Cubic, s: number, point: Vec): number {
  if (s <= 1e-12) return 0
  if (s >= 1 - 1e-12) return 1
  const dx = c.x3 - c.x0
  const dy = c.y3 - c.y0
  const len2 = dx * dx + dy * dy
  if (len2 === 0) return s
  const proj = (x: number, y: number) => ((x - c.x0) * dx + (y - c.y0) * dy) / len2
  const p0 = 0
  const p1 = proj(c.x1, c.y1)
  const p2 = proj(c.x2, c.y2)
  const p3 = 1
  const A = -p0 + 3 * p1 - 3 * p2 + p3
  const B = 3 * p0 - 6 * p1 + 3 * p2
  const C = -3 * p0 + 3 * p1
  const roots = inUnitInterval(solveCubic(A, B, C, p0 - s))
  if (roots.length) return roots[0]
  return nearest(c, point, 32).t
}

/** Subdivision steps before two curves are taken to run along each other. */
const SUBDIVISION_BUDGET = 20000

/**
 * Intersections of two cubics, within `tolerance` document units. A pair of
 * straight segments is answered exactly — including the collinear pair, whose
 * answer is where their overlap begins and ends; anything curved by
 * subdivision, with a budget: two curves that still overlap after that many
 * steps run along each other, and are answered the same way.
 */
export function cubicCubic(a: Cubic, b: Cubic, tolerance = 1e-6): CurveHit[] {
  const straightA = isStraight(a)
  const straightB = isStraight(b)
  if (straightA && straightB && collinear(a, b, Math.max(tolerance, 1e-9))) return overlapEnds(a, b, Math.max(tolerance * 10, 1e-9))
  // a straight segment is a cubic too, and unless its handles sit at the
  // thirds its parameter is not the fraction of its length: the crossing's
  // parameter *on the segment's own cubic* is what splitting it needs
  if (straightB) {
    return cubicSegment(a, { x: b.x0, y: b.y0 }, { x: b.x3, y: b.y3 }).map((h) => ({
      ta: h.t,
      tb: onStraight(b, h.s, h.point),
      point: h.point,
    }))
  }
  if (straightA) {
    return cubicSegment(b, { x: a.x0, y: a.y0 }, { x: a.x3, y: a.y3 }).map((h) => ({
      ta: onStraight(a, h.s, h.point),
      tb: h.t,
      point: h.point,
    }))
  }
  const out: CurveHit[] = []
  let budget = SUBDIVISION_BUDGET
  const walk = (ca: Cubic, a0: number, a1: number, cb: Cubic, b0: number, b1: number, depth: number) => {
    if (budget-- <= 0) return
    if (!overlaps(ca, cb, tolerance) || parted(ca, cb, tolerance)) return
    const sa = size(ca)
    const sb = size(cb)
    if ((sa <= tolerance && sb <= tolerance) || depth > 48) {
      const ta = (a0 + a1) / 2
      const tb = (b0 + b1) / 2
      out.push({ ta, tb, point: pointAt(a, ta) })
      return
    }
    const shared = sharedStretch(ca, cb, tolerance)
    if (shared) {
      const ta = a0 + (a1 - a0) * shared.ta
      out.push({ ta, tb: b0 + (b1 - b0) * shared.tb, point: pointAt(a, ta) })
      return
    }
    if (sa >= sb) {
      const [l, r] = split(ca, 0.5)
      const m = (a0 + a1) / 2
      walk(l, a0, m, cb, b0, b1, depth + 1)
      walk(r, m, a1, cb, b0, b1, depth + 1)
    } else {
      const [l, r] = split(cb, 0.5)
      const m = (b0 + b1) / 2
      walk(ca, a0, a1, l, b0, m, depth + 1)
      walk(ca, a0, a1, r, m, b1, depth + 1)
    }
  }
  walk(a, 0, 1, b, 0, 1, 0)
  if (budget <= 0) {
    // the curves run along each other: split where the overlap starts and ends
    return dedupeHits(overlapEnds(a, b, Math.max(tolerance * 1000, 1e-7)), tolerance)
  }
  // one crossing is found several times by neighbouring leaves: keep one per place
  return mergeContacts(a, b, dedupeHits(out, tolerance), tolerance)
}

/**
 * Where two pieces lie along one line within the tolerance, the middle of the
 * stretch they share; null when they do not. Halving such a pair further only
 * finds the same contact again, once per halving.
 */
function sharedStretch(a: Cubic, b: Cubic, tolerance: number): { ta: number; tb: number } | null {
  const l = Math.hypot(a.x3 - a.x0, a.y3 - a.y0) >= Math.hypot(b.x3 - b.x0, b.y3 - b.y0) ? a : b
  const len = Math.hypot(l.x3 - l.x0, l.y3 - l.y0)
  if (len <= tolerance) return null
  const ux = (l.x3 - l.x0) / len
  const uy = (l.y3 - l.y0) / len
  const off = (x: number, y: number) => Math.abs((x - l.x0) * uy - (y - l.y0) * ux) > tolerance
  for (const c of [a, b]) {
    if (off(c.x0, c.y0) || off(c.x1, c.y1) || off(c.x2, c.y2) || off(c.x3, c.y3)) return null
  }
  const along = (x: number, y: number) => (x - l.x0) * ux + (y - l.y0) * uy
  const a0 = along(a.x0, a.y0)
  const a1 = along(a.x3, a.y3)
  const b0 = along(b.x0, b.y0)
  const b1 = along(b.x3, b.y3)
  const mid = (Math.max(Math.min(a0, a1), Math.min(b0, b1)) + Math.min(Math.max(a0, a1), Math.max(b0, b1))) / 2
  const at = { x: l.x0 + ux * mid, y: l.y0 + uy * mid }
  return { ta: nearest(a, at, 4).t, tb: nearest(b, at, 4).t }
}

/**
 * One hit per place the curves touch. Two curves that share a tangent stay
 * within the tolerance of each other for a stretch around the contact — two
 * circles of radius 100 and 200, touching from the inside, for a hundredth of
 * a unit at 26.4's tolerance — and subdivision answers all along it. Splitting
 * at each answer leaves slivers no side probe can classify, and the loop they
 * sit on is lost. So hits joined by a stretch where the curves never part are
 * one contact: at whichever ends of the curves fall in it, since those are
 * vertices already, or else at its middle.
 */
function mergeContacts(a: Cubic, b: Cubic, found: CurveHit[], tolerance: number): CurveHit[] {
  if (!found.length) return found
  // two leaves can answer from three tolerances apart, each way along both axes
  const apart = tolerance * 8
  const hits = [
    ...found.map((hit) => ({ hit, end: false })),
    ...overlapEnds(a, b, apart).map((hit) => ({ hit, end: true })),
  ].sort((g, h) => g.hit.ta - h.hit.ta)
  const joined = (g: CurveHit, h: CurveHit) => nearest(b, pointAt(a, (g.ta + h.ta) / 2), 32).distance <= apart
  const out: CurveHit[] = []
  for (let i = 0; i < hits.length; ) {
    let j = i
    while (j + 1 < hits.length && joined(hits[j].hit, hits[j + 1].hit)) j++
    const contact = hits.slice(i, j + 1)
    const ends = contact.filter((h) => h.end).map((h) => h.hit)
    if (ends.length) out.push(...dedupeHits(ends, tolerance))
    else out.push(contact[contact.length >> 1].hit)
    i = j + 1
  }
  return out
}

function dedupeHits(hits: CurveHit[], tolerance: number): CurveHit[] {
  const merged: CurveHit[] = []
  for (const h of hits.sort((x, y) => x.ta - y.ta)) {
    const last = merged[merged.length - 1]
    if (last && Math.hypot(last.point.x - h.point.x, last.point.y - h.point.y) <= tolerance * 4) continue
    merged.push(h)
  }
  return merged
}

/**
 * Points on `c` where a line from `from` touches it — the Pen's tangent snap.
 * The condition is `(C(t) − from) × C′(t) = 0`, a quintic: sampled for sign
 * changes and refined by bisection.
 */
export function tangentPoints(c: Cubic, from: Vec, samples = 48): { t: number; point: Vec }[] {
  const f = (t: number) => {
    const p = pointAt(c, t)
    const d = derivativeAt(c, t)
    return (p.x - from.x) * d.y - (p.y - from.y) * d.x
  }
  const out: { t: number; point: Vec }[] = []
  let prevT = 0
  let prev = f(0)
  for (let i = 1; i <= samples; i++) {
    const t = i / samples
    const v = f(t)
    if (prev === 0) out.push({ t: prevT, point: pointAt(c, prevT) })
    else if (prev * v < 0) {
      let lo = prevT
      let hi = t
      let flo = prev
      for (let k = 0; k < 50; k++) {
        const mid = (lo + hi) / 2
        const fm = f(mid)
        if (flo * fm <= 0) hi = mid
        else {
          lo = mid
          flo = fm
        }
      }
      const root = (lo + hi) / 2
      out.push({ t: root, point: pointAt(c, root) })
    }
    prevT = t
    prev = v
  }
  // the end points are tangent trivially only if the curve heads at `from`; not a snap
  return out.filter((h) => h.t > 1e-6 && h.t < 1 - 1e-6)
}

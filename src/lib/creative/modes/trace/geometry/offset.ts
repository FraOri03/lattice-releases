import { booleanOp } from './boolean'
import { derivativeAt, isStraight, pointAt, signedArea, subCurve, type Cubic } from './cubic'
import { cubicCubic } from './intersect'
import { fitPoints } from './fit'
import {
  anchorAt,
  anchorCount,
  containsPoint,
  fillSegments,
  reverseSubpath,
  segmentAt,
  segmentCount,
  subpathFrom,
  type Anchor,
  type PathGeometry,
  type Subpath,
} from './path'
import type { LineCap, LineJoin } from './stroke'
import type { Vec } from './vec'

/**
 * Offsetting (26.4): Offset Path and Outline Stroke, which #148 notes are the
 * same geometry problem — so they are one implementation here.
 *
 * ## One side of a curve
 *
 * The offset of a cubic by a distance is not a cubic. Each segment's offset is
 * sampled — the point plus the normal times the distance — and fitted back
 * into cubics with the Pencil's fitter (`fit.ts`), with the segment's own end
 * tangents, within a tolerance proportional to the distance. A straight
 * segment's offset is straight and written as such. Curves stay curves.
 *
 * ## Corners
 *
 * Where two segments meet at an angle, the outside of the turn gets a join —
 * **miter** (up to the miter limit, then bevel, as a stroke's is), **round**
 * (an arc of the offset's radius, with true arc handles) or **bevel** — and
 * the inside is connected straight, which leaves a small loop the next step
 * removes.
 *
 * ## Cleaning
 *
 * A raw offset loop crosses itself wherever the distance exceeds an inner
 * curve's radius or passes a concave corner. Those loops wind the other way
 * from the shape, so the boolean engine keeps only the region of *positive*
 * winding: exactly the offset shape, curves intact. Holes — outlines nested
 * an odd number of times — are offset the other way, so growing a donut
 * narrows its hole.
 */

export interface OffsetOptions {
  join: LineJoin
  miterLimit: number
  /** Fitting tolerance, in the geometry's units. Defaults to a hundredth of the distance. */
  tolerance?: number
}

function unit(v: Vec): Vec {
  const l = Math.hypot(v.x, v.y)
  return l < 1e-12 ? { x: 0, y: 0 } : { x: v.x / l, y: v.y / l }
}

/** The right-hand normal of a direction: outward for a counter-clockwise loop. */
function rightNormal(d: Vec): Vec {
  const u = unit(d)
  return { x: u.y, y: -u.x }
}

function tangentAt(c: Cubic, t: number): Vec {
  let d = derivativeAt(c, t)
  if (Math.hypot(d.x, d.y) < 1e-12) {
    // a retracted handle: the direction is towards the far control point
    d = t < 0.5 ? { x: c.x2 - c.x0, y: c.y2 - c.y0 } : { x: c.x3 - c.x1, y: c.y3 - c.y1 }
    if (Math.hypot(d.x, d.y) < 1e-12) d = { x: c.x3 - c.x0, y: c.y3 - c.y0 }
  }
  return unit(d)
}

const plain = (p: Vec): Anchor => ({ x: p.x, y: p.y, inX: 0, inY: 0, outX: 0, outY: 0, kind: 'c' })

/** The offset of one segment, as anchors whose first and last lie on the segment's offset ends. */
function offsetSegment(c: Cubic, d: number, tolerance: number): Anchor[] {
  if (isStraight(c)) {
    const n = rightNormal({ x: c.x3 - c.x0, y: c.y3 - c.y0 })
    return [plain({ x: c.x0 + n.x * d, y: c.y0 + n.y * d }), plain({ x: c.x3 + n.x * d, y: c.y3 + n.y * d })]
  }
  const samples = 48
  const pts: Vec[] = []
  for (let i = 0; i <= samples; i++) {
    const t = i / samples
    const p = pointAt(c, t)
    const n = rightNormal(tangentAt(c, t))
    pts.push({ x: p.x + n.x * d, y: p.y + n.y * d })
  }
  const start = tangentAt(c, 0)
  const end = tangentAt(c, 1)
  return fitPoints(pts, tolerance, { cornerDegrees: 181, startTangent: start, endTangent: { x: -end.x, y: -end.y } })
}

/** An arc of radius `r` about `centre` from `a` to `b` the short way, with its end points. */
function arc(centre: Vec, a: Vec, b: Vec, r: number): Anchor[] {
  const a0 = Math.atan2(a.y - centre.y, a.x - centre.x)
  const a1 = Math.atan2(b.y - centre.y, b.x - centre.x)
  let sweep = a1 - a0
  while (sweep > Math.PI) sweep -= Math.PI * 2
  while (sweep <= -Math.PI) sweep += Math.PI * 2
  const pieces = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9))
  const step = sweep / pieces
  const k = (4 / 3) * Math.tan(Math.abs(step) / 4) * r
  const s = Math.sign(sweep) || 1
  const out: Anchor[] = []
  for (let i = 0; i <= pieces; i++) {
    const ang = a0 + step * i
    const tx = -Math.sin(ang) * s * k
    const ty = Math.cos(ang) * s * k
    out.push({
      x: centre.x + Math.cos(ang) * r,
      y: centre.y + Math.sin(ang) * r,
      inX: i === 0 ? 0 : -tx,
      inY: i === 0 ? 0 : -ty,
      outX: i === pieces ? 0 : tx,
      outY: i === pieces ? 0 : ty,
      kind: i === 0 || i === pieces ? 'c' : 's',
    })
  }
  return out
}

/** The join at a corner of the source, on the outside of the turn; the inside connects straight. */
function joinAt(corner: Vec, incoming: Vec, outgoing: Vec, d: number, options: OffsetOptions): Anchor[] {
  const nIn = rightNormal(incoming)
  const nOut = rightNormal(outgoing)
  const a = { x: corner.x + nIn.x * d, y: corner.y + nIn.y * d }
  const b = { x: corner.x + nOut.x * d, y: corner.y + nOut.y * d }
  const cross = incoming.x * outgoing.y - incoming.y * outgoing.x
  // the offset side is outside the turn when the path turns away from it
  const outside = d > 0 ? cross > 1e-12 : cross < -1e-12
  if (!outside || options.join === 'bevel') return []
  if (options.join === 'round') return arc(corner, a, b, Math.abs(d))
  const denom = incoming.x * outgoing.y - incoming.y * outgoing.x
  if (Math.abs(denom) < 1e-12) return []
  const t = ((b.x - a.x) * outgoing.y - (b.y - a.y) * outgoing.x) / denom
  const tip = { x: a.x + incoming.x * t, y: a.y + incoming.y * t }
  if (Math.hypot(tip.x - corner.x, tip.y - corner.y) / Math.abs(d) > options.miterLimit) return []
  return [plain(tip)]
}

/**
 * A chain of anchors that merges a run's first anchor into the previous run's
 * last when they are one place — keeping the arriving handle and taking the
 * leaving one — so runs, joins and caps butt together without zero-length
 * segments.
 */
class Chain {
  readonly anchors: Anchor[] = []
  /**
   * `snap`: ends closer than this are one place. The offset uses its fitting
   * tolerance: across a join the curve barely turns at — the anchors of a
   * warped or distorted outline are only nearly smooth — the two offset ends
   * are a hair apart, and joining them by a segment that doubles back leaves a
   * sliver at every anchor for the cleanup to trip over (26.6).
   */
  push(run: readonly Anchor[], snap = 1e-9): void {
    for (const a of run) {
      const last = this.anchors[this.anchors.length - 1]
      if (last && Math.hypot(last.x - a.x, last.y - a.y) < snap) {
        last.outX = a.outX
        last.outY = a.outY
        last.kind = 'c'
        continue
      }
      this.anchors.push({ ...a })
    }
  }
  close(snap = 1e-9): Subpath {
    const anchors = this.anchors
    if (anchors.length > 1) {
      const first = anchors[0]
      const last = anchors[anchors.length - 1]
      if (Math.hypot(first.x - last.x, first.y - last.y) < snap) {
        first.inX = last.inX
        first.inY = last.inY
        anchors.pop()
      }
    }
    return subpathFrom(anchors, true)
  }
}

/** The cubic from anchor `a` to anchor `b`, handles relative. */
function span(a: Anchor, b: Anchor): Cubic {
  return { x0: a.x, y0: a.y, x1: a.x + a.outX, y1: a.y + a.outY, x2: b.x + b.inX, y2: b.y + b.inY, x3: b.x, y3: b.y }
}

/** Replace the span between anchors `a` and `b` with cubic `c` (same ends moved). */
function setSpan(a: Anchor, b: Anchor, c: Cubic): void {
  a.x = c.x0
  a.y = c.y0
  a.outX = c.x1 - c.x0
  a.outY = c.y1 - c.y0
  b.x = c.x3
  b.y = c.y3
  b.inX = c.x2 - c.x3
  b.inY = c.y2 - c.y3
}

/**
 * On the inside of a turn the two offset runs overlap: the first overshoots
 * the corner, the next starts before it. Joining them straight leaves a
 * bow-tie the cleanup must remove — and at the dozens of nearly smooth
 * anchors of a warped or roughened outline (26.6), or a real corner between
 * two fitted curves, those bow-ties are small and shallow enough to be
 * classified inconsistently. So the runs are cut where they cross: the
 * crossing is looked for on each run's last and first two spans, exactly.
 */
function trimInside(prev: Anchor[], next: Anchor[], tolerance: number): void {
  if (prev.length < 2 || next.length < 2) return
  for (let i = prev.length - 2; i >= Math.max(0, prev.length - 3); i--) {
    for (let j = 0; j <= Math.min(1, next.length - 2); j++) {
      const a = span(prev[i], prev[i + 1])
      const b = span(next[j], next[j + 1])
      const hits = cubicCubic(a, b, tolerance * 1e-3).filter((h) => h.ta > 1e-9 && h.tb < 1 - 1e-9)
      if (!hits.length) continue
      // the crossing nearest the join: latest on the first run, earliest on the next
      const hit = hits.reduce((best, h) => (h.ta - h.tb > best.ta - best.tb ? h : best))
      setSpan(prev[i], prev[i + 1], subCurve(a, 0, hit.ta))
      prev.length = i + 2
      setSpan(next[j], next[j + 1], subCurve(b, hit.tb, 1))
      next.splice(0, j)
      return
    }
  }
}

/** One raw offset loop of a closed, counter-clockwise subpath — not yet cleaned. */
function rawOffsetLoop(sp: Subpath, d: number, options: OffsetOptions): Subpath {
  const segs = fillSegments(sp)
  const tol = options.tolerance ?? Math.max(Math.abs(d) * 0.01, 1e-6)
  const runs = segs.map((c) => offsetSegment(c, d, tol).map((a) => ({ ...a })))
  const joins = segs.map((c, i) => {
    const next = segs[(i + 1) % segs.length]
    const incoming = tangentAt(c, 1)
    const outgoing = tangentAt(next, 0)
    const cross = incoming.x * outgoing.y - incoming.y * outgoing.x
    const turns = Math.abs(cross) > 1e-9 || incoming.x * outgoing.x + incoming.y * outgoing.y < 0
    const inside = turns && (d > 0 ? cross < -1e-12 : cross > 1e-12)
    return { anchors: turns ? joinAt({ x: c.x3, y: c.y3 }, incoming, outgoing, d, options) : [], inside }
  })
  joins.forEach((j, i) => {
    if (j.inside) trimInside(runs[i], runs[(i + 1) % runs.length], tol)
  })
  const chain = new Chain()
  runs.forEach((run, i) => {
    chain.push(run, tol)
    chain.push(joins[i].anchors, tol)
  })
  return chain.close(tol)
}

function areaOf(sp: Subpath): number {
  let area = 0
  for (const c of fillSegments(sp)) area += signedArea(c)
  return area
}

/** Outer outlines counter-clockwise, holes (nested an odd number of times) clockwise. */
function oriented(geometry: PathGeometry): { loop: Subpath; hole: boolean }[] {
  const closed = geometry.subpaths.filter((sp) => anchorCount(sp) >= 2)
  return closed.map((sp, i) => {
    const probe = anchorAt(sp, 0)
    let depth = 0
    closed.forEach((other, j) => {
      if (i !== j && containsPoint({ subpaths: [other] }, probe, 'nonzero')) depth++
    })
    const hole = depth % 2 === 1
    const ccw = areaOf(sp) >= 0 ? sp : reverseSubpath(sp)
    return { loop: hole ? reverseSubpath(ccw) : ccw, hole }
  })
}

/**
 * Offset a path by `d`: positive grows it, negative shrinks it. Open
 * subpaths are offset as the filled regions they close into.
 */
export function offsetGeometry(geometry: PathGeometry, d: number, options: OffsetOptions): PathGeometry {
  if (d === 0) return geometry
  const loops = oriented(geometry).map(({ loop, hole }) =>
    // a hole grows inwards — it is wound the other way, so its right is its inside
    hole ? reverseSubpath(rawOffsetLoop(reverseSubpath(loop), -d, options)) : rawOffsetLoop(loop, d, options),
  )
  return booleanOp([{ geometry: { subpaths: loops }, rule: 'positive' }], 'union')
}

function cap(end: Vec, dir: Vec, h: number, style: LineCap): Anchor[] {
  const n = rightNormal(dir)
  const right = { x: end.x + n.x * h, y: end.y + n.y * h }
  const left = { x: end.x - n.x * h, y: end.y - n.y * h }
  if (style === 'butt') return [plain(right), plain(left)]
  if (style === 'square') {
    return [
      plain(right),
      plain({ x: right.x + dir.x * h, y: right.y + dir.y * h }),
      plain({ x: left.x + dir.x * h, y: left.y + dir.y * h }),
      plain(left),
    ]
  }
  // a half circle from the right side round the tip to the left side
  const tip = { x: end.x + dir.x * h, y: end.y + dir.y * h }
  // both quarter arcs whole: the chain merges them at the tip, keeping the
  // first's arriving handle and the second's leaving one
  return [...arc(end, right, tip, h), ...arc(end, tip, left, h)]
}

export interface OutlineOptions extends OffsetOptions {
  width: number
  cap: LineCap
}

/**
 * The outline of a stroke, as a filled shape. A closed subpath: the region
 * between its outward and inward offsets. An open one: the right side, the
 * end cap, the left side back, the start cap — one loop — cleaned. A dashed
 * stroke is outlined as if it were solid.
 */
export function outlineStroke(geometry: PathGeometry, options: OutlineOptions): PathGeometry {
  const h = options.width / 2
  const pieces: PathGeometry[] = []
  const tol = options.tolerance ?? Math.max(h * 0.01, 1e-6)
  for (const sp of geometry.subpaths) {
    if (anchorCount(sp) < 2) continue
    if (sp.closed) {
      const ccw = areaOf(sp) >= 0 ? sp : reverseSubpath(sp)
      pieces.push(
        booleanOp(
          [
            { geometry: { subpaths: [rawOffsetLoop(ccw, h, options)] }, rule: 'positive' },
            { geometry: { subpaths: [rawOffsetLoop(ccw, -h, options)] }, rule: 'positive' },
          ],
          'subtract',
        ),
      )
      continue
    }
    const count = segmentCount(sp)
    const side = (s: Subpath, chain: Chain) => {
      for (let i = 0; i < count; i++) {
        const c = segmentAt(s, i)
        chain.push(offsetSegment(c, h, tol), tol)
        if (i + 1 < count) chain.push(joinAt({ x: c.x3, y: c.y3 }, tangentAt(c, 1), tangentAt(segmentAt(s, i + 1), 0), h, options), tol)
      }
    }
    const chain = new Chain()
    const last = segmentAt(sp, count - 1)
    const first = segmentAt(sp, 0)
    // right side forwards; the left side is the right side of the reversed path
    side(sp, chain)
    chain.push(cap({ x: last.x3, y: last.y3 }, tangentAt(last, 1), h, options.cap))
    side(reverseSubpath(sp), chain)
    const back = tangentAt(first, 0)
    chain.push(cap({ x: first.x0, y: first.y0 }, { x: -back.x, y: -back.y }, h, options.cap))
    pieces.push(booleanOp([{ geometry: { subpaths: [chain.close()] }, rule: 'nonzero' }], 'union'))
  }
  if (pieces.length <= 1) return pieces[0] ?? { subpaths: [] }
  return booleanOp(
    pieces.map((g) => ({ geometry: g, rule: 'nonzero' as const })),
    'union',
  )
}

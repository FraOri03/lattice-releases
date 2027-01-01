import type { ConstructionModel, DiagonalLine } from './analyze'
import {
  bezAt,
  circleRMS,
  dist,
  pointLineDist,
  segToLine,
  snapCircleIfCoherent,
  type CircleCandidate,
  type Cluster,
  type Pt,
} from './geom'
import { itemBounds, translateItem, type Bounds, type Box, type VectorItem, type VectorPath } from './items'

/**
 * Geometrization (26.17) — Logo Construction's `lc-regularize.jsx`: a
 * non-destructive, constraint-based regularization of a copy of the artwork.
 *
 * A square grid — 16 × 16, or 64 × 64 with the same nine one-eighth nodes for
 * geometry — is centred on the artwork's dominant mass, and every anchor is
 * planned against it:
 *
 * - a **corner** goes to the nearest grid node within the strength's reach —
 *   a real 2D node, never a half-snapped x-only or y-only coordinate;
 * - a **curved** anchor never goes to an arbitrary node: it may only move onto
 *   a reliable construction circle that its own arc produced, and when two
 *   circles nearly tie it stays where it is;
 * - a whole path is refused — left as it was — when the plan would cross it,
 *   invert a notch, change its perimeter or mass beyond what reads as the same
 *   shape, or bend its curves out of character;
 * - counters follow their letter rigidly; a small detached part moves whole to
 *   the grid unless that would make it collide with a neighbour;
 * - a line meeting a curve almost tangentially is made exactly tangent; a
 *   corner meant as a corner is left alone.
 *
 * The planner is pure. The plugin's DOM adapter (`applyToItems`) edits vector
 * items here (`items.ts`), which an environment writes back.
 */

export type Strength = 'conservative' | 'balanced' | 'geometric'

export interface ConstructionGrid {
  step: number
  cols: number
  rows: number
  divisions?: number
  /** Geometry snaps every `snapEvery` cells: the one-eighth nodes. */
  snapEvery?: number
  x0: number
  y0: number
  x1: number
  y1: number
  coreBounds?: Box
}

export interface Targets {
  x: number[]
  y: number[]
}

export function nearestTarget(v: number, values: readonly number[]): { value: number; distance: number; index: number } {
  let best = v
  let dBest = Infinity
  let idx = -1
  values.forEach((value, i) => {
    const d = Math.abs(v - value)
    if (d < dBest) {
      dBest = d
      best = value
      idx = i
    }
  })
  return { value: best, distance: dBest, index: idx }
}

export function nearest(v: number, values: readonly number[], maxDist: number): number {
  const n = nearestTarget(v, values)
  return n.distance <= maxDist ? n.value : v
}

/**
 * The grid's frame: centred on the dominant connected mass — a tiny detached
 * terminal must not drag the optical centre — then grown symmetrically until
 * every selected component fits.
 */
export function robustGridFrame(model: Pick<ConstructionModel, 'bounds'> & { componentBoxes?: ConstructionModel['componentBoxes'] }): {
  cx: number
  cy: number
  side: number
  core: Box
} {
  const b = model.bounds
  const boxes = model.componentBoxes || []
  let maxArea = 0
  for (const q of boxes) if ((q.area || 0) > maxArea) maxArea = q.area || 0
  let core: Box | null = null
  for (const q of boxes) {
    if (maxArea > 0 && (q.area || 0) < maxArea * 0.12) continue
    if (!core) core = { l: q.l, t: q.t, r: q.r, b: q.b }
    else {
      if (q.l < core.l) core.l = q.l
      if (q.t > core.t) core.t = q.t
      if (q.r > core.r) core.r = q.r
      if (q.b < core.b) core.b = q.b
    }
  }
  if (!core) core = { l: b[0], t: b[1], r: b[2], b: b[3] }
  const cx = (core.l + core.r) / 2
  const cy = (core.t + core.b) / 2
  const side = Math.max(core.r - core.l, core.t - core.b, 2 * Math.abs(cx - b[0]), 2 * Math.abs(b[2] - cx), 2 * Math.abs(cy - b[3]), 2 * Math.abs(b[1] - cy))
  return { cx, cy, side, core }
}

/** The 16 × 16 or 64 × 64 square grid; both snap geometry on the same nine one-eighth nodes. */
export function buildGrid(model: Parameters<typeof robustGridFrame>[0], requestedDivisions?: number): ConstructionGrid {
  const frame = robustGridFrame(model)
  const divisions = requestedDivisions === 64 ? 64 : 16
  const side = frame.side
  let step = side / divisions
  if (!(step > 0)) step = 1
  const { cx, cy } = frame
  return {
    step,
    cols: divisions,
    rows: divisions,
    divisions,
    snapEvery: divisions / 8,
    x0: cx - side / 2,
    y0: cy - side / 2,
    x1: cx + side / 2,
    y1: cy + side / 2,
    coreBounds: frame.core,
  }
}

/** The snap coordinates: every `snapEvery`-th grid line. */
export function targets(model: Partial<Pick<ConstructionModel, 'constructionGrid'>> & Parameters<typeof robustGridFrame>[0], grid?: ConstructionGrid): Targets {
  const g = grid || model.constructionGrid || buildGrid(model)
  const every = g.snapEvery || 1
  const xs: number[] = []
  const ys: number[] = []
  for (let i = 0; i <= g.cols; i += every) xs.push(g.x0 + i * g.step)
  for (let i = 0; i <= g.rows; i += every) ys.push(g.y0 + i * g.step)
  return { x: xs, y: ys }
}

function uniqueCoords(values: number[]): number[] {
  values.sort((a, b) => a - b)
  const out: number[] = []
  for (const v of values) if (!out.length || Math.abs(v - out[out.length - 1]) > 0.0001) out.push(v)
  return out
}

/**
 * The grid as the plugin materialised it — one row of real squares, the rest
 * that row duplicated and moved down — with each square's four corners and
 * each row's bounds, in the same arithmetic. A geometrized board draws these
 * squares, and their corners are where geometry snaps.
 */
export interface SquareBundle {
  /** The first row's squares, each its four corners — the plugin read its snap x from them. */
  squares: Pt[][]
  /** Every row, as `[left, top, right, bottom]` — the plugin read its snap y from them. */
  rows: Bounds[]
  grid: ConstructionGrid
}

export function gridSquares(grid: ConstructionGrid): SquareBundle {
  const squares: Pt[][] = []
  const top = grid.y1
  for (let col = 0; col < grid.cols; col++) {
    const left = grid.x0 + col * grid.step
    squares.push([
      [left, top],
      [left + grid.step, top],
      [left + grid.step, top - grid.step],
      [left, top - grid.step],
    ])
  }
  const rows: Bounds[] = []
  for (let row = 0; row < grid.rows; row++) {
    const dy = -row * grid.step
    rows.push([grid.x0, top + dy, grid.x0 + grid.cols * grid.step, top - grid.step + dy])
  }
  return { squares, rows, grid }
}

/** The snap coordinates read back from the squares' corners, filtered to the one-eighth cadence. */
export function targetsFromSquares(input: readonly (readonly Pt[])[] | SquareBundle, grid?: Pick<ConstructionGrid, 'x0' | 'y0' | 'step' | 'snapEvery'>): Targets {
  const bundle = Array.isArray(input) ? null : (input as SquareBundle)
  const squares = bundle ? bundle.squares : (input as readonly (readonly Pt[])[])
  let xs: number[] = []
  let ys: number[] = []
  for (const sq of squares) {
    for (const a of sq) {
      xs.push(a[0])
      ys.push(a[1])
    }
  }
  if (bundle && bundle.rows.length > 1) {
    ys = []
    for (const r of bundle.rows) ys.push(r[1], r[3])
  }
  xs = uniqueCoords(xs)
  ys = uniqueCoords(ys)
  if (grid && (grid.snapEvery ?? 1) > 1) {
    const step = grid.step * (grid.snapEvery ?? 1)
    xs = xs.filter((x) => Math.abs((x - grid.x0) / step - Math.round((x - grid.x0) / step)) < 0.0001)
    ys = ys.filter((y) => Math.abs((y - grid.y0) / step - Math.round((y - grid.y0) / step)) < 0.0001)
  }
  return { x: xs, y: ys }
}

function reviewPointMatch(p: Pt, list: readonly Pt[] | undefined, tol: number): boolean {
  for (const q of list || []) if (dist(p[0], p[1], q[0], q[1]) <= tol) return true
  return false
}

/**
 * How well a circle is supported: its fit alone is not enough — how much of
 * it is visible and how densely it was sampled count too.
 */
export function circleEvidence(c: CircleCandidate, tolBase: number): number {
  if (c.confidence !== undefined && c.confidence !== null) return Math.max(0, Math.min(1, c.confidence))
  if (!c.samples || c.samples.length < 3) return 1 // legacy or test input
  const span = c.span || 0
  const rms = c.rms !== undefined ? c.rms : circleRMS(c.samples, c)
  const fitTol = Math.max(tolBase * 1.35, c.r * 0.022)
  const fitScore = Math.max(0, 1 - rms / Math.max(fitTol, 0.0001))
  const coverage = Math.min(1, span / (Math.PI / 2))
  const sampleScore = Math.min(1, c.samples.length / 12)
  return Math.max(0, Math.min(1, fitScore * (0.28 + 0.62 * coverage) + 0.1 * sampleScore))
}

/** A circle moves only the arc it was sampled from — not a curve elsewhere with a similar radius. */
function circleSupportsPoint(c: CircleCandidate, p: Pt, curveLimit: number, tolBase: number): boolean {
  if (!c.samples || !c.samples.length) return true
  const supportTol = Math.max(tolBase * 2.5, curveLimit * 1.75, c.r * 0.12)
  let dBest = Infinity
  for (const s of c.samples) {
    const d = dist(p[0], p[1], s[0], s[1])
    if (d < dBest) dBest = d
  }
  return dBest <= supportTol
}

export interface PointPlan {
  point: Pt
  distance: number
  reviewed?: 'protected' | 'forced' | null
  ambiguous?: boolean
  primitiveConfidence?: number
}

type PlanModel = Pick<ConstructionModel, 'tolBase' | 'circles'> & { reviewConstraints?: ConstructionModel['reviewConstraints'] }

/**
 * Where one anchor goes. Grid attraction competes with circle attraction and
 * the smaller valid move wins, so a curved point is never forced onto an axis.
 */
export function planPoint(p: Pt, model: PlanModel, maxMove: number, gridTargets: Targets, curved: boolean): PointPlan {
  const review = model.reviewConstraints || null
  const reviewTol = Math.max(0.05, model.tolBase * 0.55)
  if (review && reviewPointMatch(p, review.protectedPoints, reviewTol)) return { point: [p[0], p[1]], distance: 0, reviewed: 'protected' }
  const forceGrid = !!review && reviewPointMatch(p, review.forcedPoints, reviewTol)
  const nx = nearestTarget(p[0], gridTargets.x)
  const ny = nearestTarget(p[1], gridTargets.y)
  let best: Pt = [nx.value, ny.value]
  let bestD = dist(p[0], p[1], best[0], best[1])
  // a construction point is always a real 2D node: never x-only or y-only
  if (bestD > maxMove) {
    best = [p[0], p[1]]
    bestD = 0
  }
  if (!curved || forceGrid) return { point: best, distance: bestD, reviewed: forceGrid ? 'forced' : null }
  // a Bézier anchor is not a lattice corner: sending it to a node while only
  // translating its handles makes the hooks and double contours seen round
  // rounded terminals. It may move only onto a reliable construction circle.
  best = [p[0], p[1]]
  bestD = 0
  const curveLimit = Math.min(maxMove, Math.max(model.tolBase * 1.5, maxMove * 0.42))
  let radial: Pt | null = null
  let radialD = curveLimit + 1
  const ranked: { point: Pt; distance: number; score: number; confidence: number }[] = []
  for (const c of model.circles) {
    const evidence = circleEvidence(c, model.tolBase)
    if (c.priority === 'local' || evidence < 0.68) continue
    if (!circleSupportsPoint(c, p, curveLimit, model.tolBase)) continue
    const dx = p[0] - c.cx
    const dy = p[1] - c.cy
    const rr = Math.sqrt(dx * dx + dy * dy)
    if (rr < 1e-8 || Math.abs(rr - c.r) > curveLimit) continue
    const qx = c.cx + (dx * c.r) / rr
    const qy = c.cy + (dy * c.r) / rr
    const d = dist(p[0], p[1], qx, qy)
    const score = d / Math.max(curveLimit, 0.0001) + (1 - evidence) * 0.7 + (c.priority === 'secondary' ? 0.04 : 0)
    if (d <= curveLimit) ranked.push({ point: [qx, qy], distance: d, score, confidence: evidence })
  }
  ranked.sort((a, b) => a.score - b.score)
  if (ranked.length) {
    radial = ranked[0].point
    radialD = ranked[0].distance
    // near-tied primitives leading to materially different points are
    // ambiguous: automatic mode keeps the anchor, a guided review may choose
    if (
      ranked.length > 1 &&
      ranked[1].score - ranked[0].score < 0.1 &&
      dist(ranked[0].point[0], ranked[0].point[1], ranked[1].point[0], ranked[1].point[1]) > Math.max(model.tolBase * 0.5, curveLimit * 0.2)
    ) {
      return { point: [p[0], p[1]], distance: 0, ambiguous: true }
    }
  }
  if (radial) {
    best = radial
    bestD = radialD
  }
  return { point: best, distance: bestD, primitiveConfidence: ranked.length ? ranked[0].confidence : 0 }
}

export function strengthLimit(model: Pick<ConstructionModel, 'tolBase' | 'diag'>, strength: Strength): number {
  const f = strength === 'conservative' ? 0.0035 : strength === 'geometric' ? 0.015 : 0.0075
  return Math.max(model.tolBase, model.diag * f)
}

/* ------------------------------------------------------------------ */
/* Audits                                                              */
/* ------------------------------------------------------------------ */

export function signedArea(pts: readonly Pt[]): number {
  let a = 0
  for (let i = 0; i < pts.length; i++) {
    const j = (i + 1) % pts.length
    a += pts[i][0] * pts[j][1] - pts[j][0] * pts[i][1]
  }
  return a / 2
}

function orient(a: Pt, b: Pt, c: Pt): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}

function segmentsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o1 = orient(a, b, c)
  const o2 = orient(a, b, d)
  const o3 = orient(c, d, a)
  const o4 = orient(c, d, b)
  const eps = 1e-8
  const onSeg = (p: Pt, q: Pt, r: Pt) =>
    q[0] >= Math.min(p[0], r[0]) - eps && q[0] <= Math.max(p[0], r[0]) + eps && q[1] >= Math.min(p[1], r[1]) - eps && q[1] <= Math.max(p[1], r[1]) + eps
  if (((o1 > eps && o2 < -eps) || (o1 < -eps && o2 > eps)) && ((o3 > eps && o4 < -eps) || (o3 < -eps && o4 > eps))) return true
  if (Math.abs(o1) <= eps && onSeg(a, c, b)) return true
  if (Math.abs(o2) <= eps && onSeg(a, d, b)) return true
  if (Math.abs(o3) <= eps && onSeg(c, a, d)) return true
  if (Math.abs(o4) <= eps && onSeg(c, b, d)) return true
  return false
}

export function isSimplePolygon(pts: readonly Pt[]): boolean {
  const n = pts.length
  if (n < 3) return false
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (dist(pts[i][0], pts[i][1], pts[j][0], pts[j][1]) < 1e-7) return false
  for (let i = 0; i < n; i++) {
    const i2 = (i + 1) % n
    if (dist(pts[i][0], pts[i][1], pts[i2][0], pts[i2][1]) < 1e-7) return false
    for (let j = i + 1; j < n; j++) {
      const j2 = (j + 1) % n
      if (i === j || i2 === j || j2 === i) continue
      if (i === 0 && j2 === 0) continue
      if (segmentsCross(pts[i], pts[i2], pts[j], pts[j2])) return false
    }
  }
  return true
}

export function validPolygon(original: readonly Pt[], planned: readonly Pt[]): boolean {
  const a0 = signedArea(original)
  const a1 = signedArea(planned)
  if (Math.abs(a0) < 1e-8 || Math.abs(a1) < Math.abs(a0) * 0.55 || Math.abs(a1) > Math.abs(a0) * 1.45) return false
  if (a0 < 0 !== a1 < 0) return false
  if (!isSimplePolygon(planned)) return false
  if (!cornerTopologyAudit(original, planned)) return false
  return opticalAudit(original, planned)
}

/**
 * Every meaningful straight corner keeps its convex or concave signature:
 * winding and self-intersection checks alone miss an inverted notch that is
 * still a formally valid polygon.
 */
export function cornerTopologyAudit(original: readonly Pt[], planned: readonly Pt[]): boolean {
  if (original.length < 3 || original.length !== planned.length) return false
  const m = polygonMetrics(original)
  const eps = Math.max(1e-8, m.diag * m.diag * 0.0012)
  const n = original.length
  for (let i = 0; i < n; i++) {
    const p0 = original[(i - 1 + n) % n]
    const p1 = original[i]
    const p2 = original[(i + 1) % n]
    const q0 = planned[(i - 1 + n) % n]
    const q1 = planned[i]
    const q2 = planned[(i + 1) % n]
    const c0 = orient(p0, p1, p2)
    const c1 = orient(q0, q1, q2)
    if (Math.abs(c0) > eps && (Math.abs(c1) <= eps * 0.18 || c0 < 0 !== c1 < 0)) return false
    const l0 = dist(p1[0], p1[1], p2[0], p2[1])
    const l1 = dist(q1[0], q1[1], q2[0], q2[1])
    if (l0 > m.diag * 0.025) {
      const ratio = l1 / l0
      if (ratio < 0.42 || ratio > 1.85) return false
    }
  }
  return true
}

function polygonMetrics(pts: readonly Pt[]): { perimeter: number; cx: number; cy: number; diag: number } {
  let p = 0
  let minX = pts[0][0]
  let maxX = pts[0][0]
  let minY = pts[0][1]
  let maxY = pts[0][1]
  let sx = 0
  let sy = 0
  for (let i = 0; i < pts.length; i++) {
    const j = (i + 1) % pts.length
    p += dist(pts[i][0], pts[i][1], pts[j][0], pts[j][1])
    sx += pts[i][0]
    sy += pts[i][1]
    if (pts[i][0] < minX) minX = pts[i][0]
    if (pts[i][0] > maxX) maxX = pts[i][0]
    if (pts[i][1] < minY) minY = pts[i][1]
    if (pts[i][1] > maxY) maxY = pts[i][1]
  }
  return { perimeter: p, cx: sx / pts.length, cy: sy / pts.length, diag: Math.sqrt((maxX - minX) * (maxX - minX) + (maxY - minY) * (maxY - minY)) }
}

/**
 * A valid polygon can still look wrong: a change that alters the rhythm, the
 * perimeter or where the visual mass sits beyond a conservative fraction of
 * the silhouette is refused.
 */
export function opticalAudit(original: readonly Pt[], planned: readonly Pt[]): boolean {
  if (original.length < 3 || planned.length !== original.length) return false
  const a = polygonMetrics(original)
  const b = polygonMetrics(planned)
  if (a.perimeter < 1e-8 || a.diag < 1e-8) return false
  const pr = b.perimeter / a.perimeter
  if (pr < 0.72 || pr > 1.28) return false
  if (dist(a.cx, a.cy, b.cx, b.cy) > a.diag * 0.12) return false
  return true
}

function isRetracted(a: Pt, h: Pt): boolean {
  return dist(a[0], a[1], h[0], h[1]) <= 0.01
}

export interface RegularizeStats {
  paths: number
  moved: number
  totalMove: number
  maxMove: number
  rejectedPaths: number
  opticalRejected: number
  tangenciesAdjusted: number
  protectedHoles: number
  tangenciesSkipped: number
  curveRejected: number
  rigidComponents: number
  rigidMove: number
  collisionRejected: number
  limit: number
  gridStep: number
  gridCols: number
  gridRows: number
}

/**
 * At a line-to-curve junction, an already-near tangent made exact (within
 * 12°). A larger turn would reread an intentional corner as a smooth join,
 * and could swing a handle back across the outline.
 */
function enforceTangencies(path: VectorPath, stats: RegularizeStats): void {
  const pp = path.points
  const n = pp.length
  const closed = path.closed
  if (n < 2) return
  const minDot = Math.cos((12 * Math.PI) / 180)
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) continue
    const prev = pp[(i - 1 + n) % n]
    const next = pp[(i + 1) % n]
    const a = pp[i].anchor
    const pa = prev.anchor
    const na = next.anchor
    const incomingStraight = isRetracted(pa, prev.right) && isRetracted(a, pp[i].left)
    const outgoingStraight = isRetracted(a, pp[i].right) && isRetracted(na, next.left)
    if (incomingStraight && !outgoingStraight) {
      const h = pp[i].right
      let len = dist(a[0], a[1], h[0], h[1])
      const vx = a[0] - pa[0]
      const vy = a[1] - pa[1]
      const vl = Math.sqrt(vx * vx + vy * vy)
      if (len > 0.01 && vl > 0.01) {
        const hx = h[0] - a[0]
        const hy = h[1] - a[1]
        const dot = (hx * vx + hy * vy) / (len * vl)
        if (dot >= minDot) {
          const maxLen = dist(a[0], a[1], na[0], na[1]) * 0.48
          if (len > maxLen && maxLen > 0.01) len = maxLen
          pp[i].right = [a[0] + (vx * len) / vl, a[1] + (vy * len) / vl]
          stats.tangenciesAdjusted++
        } else stats.tangenciesSkipped++
      }
    } else if (!incomingStraight && outgoingStraight) {
      const h = pp[i].left
      let len = dist(a[0], a[1], h[0], h[1])
      const vx = na[0] - a[0]
      const vy = na[1] - a[1]
      const vl = Math.sqrt(vx * vx + vy * vy)
      if (len > 0.01 && vl > 0.01) {
        const hx = h[0] - a[0]
        const hy = h[1] - a[1]
        const dot = (hx * -vx + hy * -vy) / (len * vl)
        if (dot >= minDot) {
          const maxLen = dist(pa[0], pa[1], a[0], a[1]) * 0.48
          if (len > maxLen && maxLen > 0.01) len = maxLen
          pp[i].left = [a[0] - (vx * len) / vl, a[1] - (vy * len) / vl]
          stats.tangenciesAdjusted++
        } else stats.tangenciesSkipped++
      }
    }
  }
}

function pathSamples(A: readonly Pt[], L: readonly Pt[], R: readonly Pt[], closed: boolean, steps: number): Pt[] {
  const out: Pt[] = []
  const n = A.length
  const segs = closed ? n : n - 1
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n
    for (let k = 0; k < steps; k++) out.push(bezAt(A[i], R[i], L[j], A[j], k / steps))
  }
  if (!closed && n) out.push([A[n - 1][0], A[n - 1][1]])
  return out
}

function sampleMetrics(pts: readonly Pt[], closed: boolean): { len: number; w: number; h: number } {
  const n = pts.length
  const end = closed ? n : n - 1
  let len = 0
  let minX = pts[0][0]
  let maxX = pts[0][0]
  let minY = pts[0][1]
  let maxY = pts[0][1]
  for (let i = 0; i < n; i++) {
    if (i < end) {
      const j = (i + 1) % n
      len += dist(pts[i][0], pts[i][1], pts[j][0], pts[j][1])
    }
    if (pts[i][0] < minX) minX = pts[i][0]
    if (pts[i][0] > maxX) maxX = pts[i][0]
    if (pts[i][1] < minY) minY = pts[i][1]
    if (pts[i][1] > maxY) maxY = pts[i][1]
  }
  return { len, w: maxX - minX, h: maxY - minY }
}

function simplePolyline(pts: readonly Pt[], closed: boolean): boolean {
  const n = pts.length
  const segs = closed ? n : n - 1
  for (let i = 0; i < segs; i++) {
    const i2 = (i + 1) % n
    for (let j = i + 1; j < segs; j++) {
      const j2 = (j + 1) % n
      if (i === j || i2 === j || j2 === i || (closed && i === 0 && j2 === 0)) continue
      if (segmentsCross(pts[i], pts[i2], pts[j], pts[j2])) return false
    }
  }
  return true
}

function turningProfile(pts: readonly Pt[], closed: boolean): { pos: number; neg: number; flips: number; dominant: number } {
  let pos = 0
  let neg = 0
  let flips = 0
  let last = 0
  const n = pts.length
  const from = closed ? 0 : 1
  const to = closed ? n : n - 1
  for (let i = from; i < to; i++) {
    const z = orient(pts[(i - 1 + n) % n], pts[i % n], pts[(i + 1) % n])
    if (Math.abs(z) < 1e-8) continue
    if (z > 0) pos += z
    else neg += -z
    const sign = z > 0 ? 1 : -1
    if (last && sign !== last) flips++
    last = sign
  }
  return { pos, neg, flips, dominant: pos > neg * 1.35 ? 1 : neg > pos * 1.35 ? -1 : 0 }
}

function curveAudit(before: readonly Pt[] | null, after: readonly Pt[], closed: boolean, limit: number, tolBase: number): boolean {
  if (!before || !before.length || before.length !== after.length) return false
  const a = sampleMetrics(before, closed)
  const b = sampleMetrics(after, closed)
  if (a.len < 1e-8 || b.len / a.len < 0.88 || b.len / a.len > 1.12) return false
  if (a.w > 1e-8 && (b.w < a.w * 0.86 || b.w > a.w * 1.14 + limit)) return false
  if (a.h > 1e-8 && (b.h < a.h * 0.86 || b.h > a.h * 1.14 + limit)) return false
  let maxD = 0
  for (let i = 0; i < before.length; i++) {
    const d = dist(before[i][0], before[i][1], after[i][0], after[i][1])
    if (d > maxD) maxD = d
  }
  if (maxD > Math.max(limit * 1.4, tolBase * 2.5)) return false
  if (closed && simplePolyline(before, true) && !simplePolyline(after, true)) return false
  const ta = turningProfile(before, closed)
  const tb = turningProfile(after, closed)
  if (ta.dominant && tb.dominant && ta.dominant !== tb.dominant) return false
  if (tb.flips > ta.flips + 2) return false
  return true
}

type ApplyModel = PlanModel & Pick<ConstructionModel, 'tolBase'>

function applyPath(path: VectorPath, model: ApplyModel, limit: number, tg: Targets, stats: RegularizeStats): { accepted: boolean; dx: number; dy: number; moved: number } {
  const pp = path.points
  const originals: Pt[] = []
  const originalLeft: Pt[] = []
  const originalRight: Pt[] = []
  const plans: PointPlan[] = []
  const curvedFlags: boolean[] = []
  let hasCurves = false
  for (const pt of pp) {
    const a: Pt = [pt.anchor[0], pt.anchor[1]]
    const dl = dist(a[0], a[1], pt.left[0], pt.left[1])
    const dr = dist(a[0], a[1], pt.right[0], pt.right[1])
    const curved = dl > 0.01 || dr > 0.01
    originals.push(a)
    originalLeft.push([pt.left[0], pt.left[1]])
    originalRight.push([pt.right[0], pt.right[1]])
    curvedFlags.push(curved)
    if (curved) hasCurves = true
    plans.push(planPoint(a, model, limit, tg, curved))
  }
  const closed = path.closed
  const beforeSamples = hasCurves ? pathSamples(originals, originalLeft, originalRight, closed, 8) : null
  if (closed && originals.length >= 3) {
    const allStraight = !curvedFlags.some(Boolean)
    const plannedPts = plans.map((p) => p.point)
    if (!opticalAudit(originals, plannedPts) || (allStraight && !validPolygon(originals, plannedPts))) {
      stats.rejectedPaths++
      stats.opticalRejected++
      stats.paths++
      return { accepted: false, dx: 0, dy: 0, moved: 0 }
    }
  }
  const statsBefore = {
    moved: stats.moved,
    totalMove: stats.totalMove,
    maxMove: stats.maxMove,
    tangenciesAdjusted: stats.tangenciesAdjusted,
    tangenciesSkipped: stats.tangenciesSkipped,
  }
  let sumDX = 0
  let sumDY = 0
  let movedHere = 0
  pp.forEach((pt, i) => {
    const a = originals[i]
    const planned = plans[i]
    if (planned.distance < 1e-7) return
    const dx = planned.point[0] - a[0]
    const dy = planned.point[1] - a[1]
    // the handles move with the anchor: tangent direction and local curvature survive the correction
    const l: Pt = [pt.left[0] + dx, pt.left[1] + dy]
    const r: Pt = [pt.right[0] + dx, pt.right[1] + dy]
    pt.anchor = planned.point
    pt.left = l
    pt.right = r
    stats.moved++
    stats.totalMove += planned.distance
    sumDX += dx
    sumDY += dy
    movedHere++
    if (planned.distance > stats.maxMove) stats.maxMove = planned.distance
  })
  enforceTangencies(path, stats)
  if (hasCurves) {
    const afterSamples = pathSamples(
      pp.map((p) => [p.anchor[0], p.anchor[1]]),
      pp.map((p) => [p.left[0], p.left[1]]),
      pp.map((p) => [p.right[0], p.right[1]]),
      closed,
      8,
    )
    if (!curveAudit(beforeSamples, afterSamples, closed, limit, model.tolBase)) {
      pp.forEach((pt, i) => {
        pt.anchor = originals[i]
        pt.left = originalLeft[i]
        pt.right = originalRight[i]
      })
      stats.moved = statsBefore.moved
      stats.totalMove = statsBefore.totalMove
      stats.maxMove = statsBefore.maxMove
      stats.tangenciesAdjusted = statsBefore.tangenciesAdjusted
      stats.tangenciesSkipped = statsBefore.tangenciesSkipped
      stats.rejectedPaths++
      stats.opticalRejected++
      stats.curveRejected++
      stats.paths++
      return { accepted: false, dx: 0, dy: 0, moved: 0 }
    }
  }
  stats.paths++
  return { accepted: true, dx: pp.length ? sumDX / pp.length : 0, dy: pp.length ? sumDY / pp.length : 0, moved: movedHere }
}

function translatePath(path: VectorPath, dx: number, dy: number, stats: RegularizeStats): void {
  const d = Math.sqrt(dx * dx + dy * dy)
  for (const p of path.points) {
    p.anchor = [p.anchor[0] + dx, p.anchor[1] + dy]
    p.left = [p.left[0] + dx, p.left[1] + dy]
    p.right = [p.right[0] + dx, p.right[1] + dy]
    if (d > 1e-8) {
      stats.moved++
      stats.totalMove += d
      if (d > stats.maxMove) stats.maxMove = d
    }
  }
  stats.paths++
}

function pathAnchorArea(path: VectorPath): number {
  const pts = path.points.map((p) => p.anchor)
  return pts.length >= 3 ? Math.abs(signedArea(pts)) : 0
}

/** Counters are protected: only the dominant contour is reshaped, and the others follow its mean move rigidly. */
function applyCompound(paths: readonly VectorPath[], model: ApplyModel, limit: number, tg: Targets, stats: RegularizeStats): void {
  let main = -1
  let best = -1
  paths.forEach((p, i) => {
    const area = pathAnchorArea(p)
    if (area > best) {
      best = area
      main = i
    }
  })
  if (main < 0) return
  const result = applyPath(paths[main], model, limit, tg, stats)
  paths.forEach((p, i) => {
    if (i === main) return
    translatePath(p, result.accepted ? result.dx : 0, result.accepted ? result.dy : 0, stats)
  })
  stats.protectedHoles += Math.max(0, paths.length - 1)
}

function rectOverlap(a: Bounds, b: Bounds): boolean {
  return a[0] < b[2] && a[2] > b[0] && a[3] < b[1] && a[1] > b[3]
}

function rectGap(a: Bounds, b: Bounds): number {
  const gx = Math.max(0, Math.max(a[0], b[0]) - Math.min(a[2], b[2]))
  const gy = Math.max(0, Math.max(a[3], b[3]) - Math.min(a[1], b[1]))
  return Math.sqrt(gx * gx + gy * gy)
}

interface Peer {
  item: VectorItem
  box: Bounds
}

function peerBoxes(items: readonly VectorItem[]): Peer[] {
  const out: Peer[] = []
  for (const item of items) {
    const box = itemBounds(item)
    if (box) out.push({ item, box })
  }
  return out
}

/** A small part moved whole to the grid — unless that would collide with, or nearly touch, a neighbour. */
function rigidSnapItem(item: VectorItem, grid: ConstructionGrid, tg: Targets, limit: number, stats: RegularizeStats, peers: Peer[]): number {
  const gb = itemBounds(item)
  if (!gb || Math.max(gb[2] - gb[0], gb[1] - gb[3]) > (grid.x1 - grid.x0) * 0.16) return 0
  const cx = (gb[0] + gb[2]) / 2
  const cy = (gb[1] + gb[3]) / 2
  const nx = nearestTarget(cx, tg.x)
  const ny = nearestTarget(cy, tg.y)
  const dx = nx.value - cx
  const dy = ny.value - cy
  const d = Math.sqrt(dx * dx + dy * dy)
  if (d > limit || d < 1e-7) return 0
  const candidate: Bounds = [gb[0] + dx, gb[1] + dy, gb[2] + dx, gb[3] + dy]
  for (const peer of peers) {
    if (peer.item === item) continue
    const other = peer.box
    if (!rectOverlap(gb, other) && rectOverlap(candidate, other)) {
      stats.collisionRejected++
      return -1
    }
    const beforeGap = rectGap(gb, other)
    const afterGap = rectGap(candidate, other)
    if (beforeGap > 0 && afterGap < beforeGap * 0.25 && afterGap < grid.step * (grid.snapEvery || 1) * 0.08) {
      stats.collisionRejected++
      return -1
    }
  }
  translateItem(item, dx, dy)
  for (const peer of peers) if (peer.item === item) peer.box = candidate
  stats.rigidComponents++
  stats.rigidMove += d
  if (d > stats.maxMove) stats.maxMove = d
  return 1
}

function walk(item: VectorItem, model: ApplyModel, limit: number, tg: Targets, stats: RegularizeStats, depth: number, allowRigid: boolean, grid: ConstructionGrid, peers: Peer[]): void {
  if (depth > 24) return
  const rigidResult = allowRigid ? rigidSnapItem(item, grid, tg, limit, stats, peers) : 0
  if (rigidResult !== 0) return
  if (item.kind === 'path') {
    if (!item.guides && !item.clipping) applyPath(item, model, limit, tg, stats)
  } else if (item.kind === 'compound') {
    applyCompound(item.paths, model, limit, tg, stats)
  } else if (item.kind === 'group') {
    const childPeers = peerBoxes(item.children)
    for (const child of item.children) walk(child, model, limit, tg, stats, depth + 1, item.children.length > 1, grid, childPeers)
  }
}

/** Regularize vector items in place — a copy, which the environment writes back. */
export function applyToItems(
  items: readonly VectorItem[],
  model: ApplyModel & Parameters<typeof buildGrid>[0] & Pick<ConstructionModel, 'diag'> & { constructionGrid?: ConstructionGrid },
  strength: Strength,
  grid?: ConstructionGrid,
  squareTargets?: Targets,
): RegularizeStats {
  const g = grid || buildGrid(model)
  let limit = strengthLimit(model, strength)
  // a fraction of one cell: no long jumps when many detected axes compete
  const snapStep = g.step * (g.snapEvery || 1)
  const cellLimit = snapStep * (strength === 'conservative' ? 0.16 : strength === 'geometric' ? 0.708 : 0.38)
  // geometric reaches the farthest point inside a lattice cell: half its diagonal
  if (strength === 'geometric') limit = cellLimit
  else if (limit > cellLimit) limit = cellLimit
  const tg = squareTargets || targets(model, g)
  model.constructionGrid = g
  const stats: RegularizeStats = {
    paths: 0,
    moved: 0,
    totalMove: 0,
    maxMove: 0,
    rejectedPaths: 0,
    opticalRejected: 0,
    tangenciesAdjusted: 0,
    protectedHoles: 0,
    tangenciesSkipped: 0,
    curveRejected: 0,
    rigidComponents: 0,
    rigidMove: 0,
    collisionRejected: 0,
    limit,
    gridStep: g.step,
    gridCols: g.cols,
    gridRows: g.rows,
  }
  const topPeers = peerBoxes(items)
  for (const item of items) walk(item, model, limit, tg, stats, 0, items.length > 1, g, topPeers)
  return stats
}

/* ------------------------------------------------------------------ */
/* The primitives a geometrized copy is built on                     */
/* ------------------------------------------------------------------ */

function angleDistance(a: number, b: number): number {
  const d = Math.abs(a - b)
  return d > Math.PI / 2 ? Math.PI - d : d
}

interface DiagonalWork extends DiagonalLine {
  pathIds: Set<string>
  componentIds: Set<string>
}

/**
 * A hierarchy of diagonals rather than every oblique segment extended as a
 * global line of equal weight: exact collinear evidence merges; near-parallel
 * lines share a family and keep their real offsets.
 */
export function allDiagonals(snap: { straightSegs: readonly import('./geom').StraightSeg[] }, diag: number, grid?: ConstructionGrid): DiagonalLine[] {
  const out: DiagonalWork[] = []
  const eps = Math.PI / 180
  const lineTol = Math.max(0.0001, diag * 0.000001)
  const nearLineTol = Math.max(lineTol, diag * 0.004)
  snap.straightSegs.forEach((s, i) => {
    if (dist(s.x1, s.y1, s.x2, s.y2) < 0.01) return
    let ang = Math.atan2(s.y2 - s.y1, s.x2 - s.x1)
    if (ang < 0) ang += Math.PI
    if (ang < eps || Math.abs(ang - Math.PI / 2) < eps || ang > Math.PI - eps) return
    const L = segToLine(s.x1, s.y1, s.x2, s.y2)
    const dx = Math.cos(L.theta)
    const dy = Math.sin(L.theta)
    let t1 = s.x1 * dx + s.y1 * dy
    let t2 = s.x2 * dx + s.y2 * dy
    if (t1 > t2) {
      const tt = t1
      t1 = t2
      t2 = tt
    }
    let found: DiagonalWork | null = null
    for (const o of out) {
      let da = Math.abs(L.theta - o.theta)
      if (da > Math.PI / 2) da = Math.PI - da
      if (
        (da < 0.000001 && Math.abs(L.offset - o.offset) <= lineTol) ||
        (da <= (1.5 * Math.PI) / 180 && pointLineDist(s.x1, s.y1, o.theta, o.offset) <= nearLineTol && pointLineDist(s.x2, s.y2, o.theta, o.offset) <= nearLineTol)
      ) {
        found = o
        break
      }
    }
    if (!found) {
      found = {
        theta: L.theta,
        offset: L.offset,
        support: L.len,
        segCount: 1,
        minT: t1,
        maxT: t2,
        angleScatter: 0,
        offsetScatter: 0,
        pathIds: new Set(),
        componentIds: new Set(),
      }
      out.push(found)
    } else {
      const oldSupport = found.support
      found.angleScatter = (found.angleScatter ?? 0) + angleDistance(L.theta, found.theta) * L.len
      found.offsetScatter = (found.offsetScatter ?? 0) + Math.abs(L.offset - found.offset) * L.len
      found.theta = (found.theta * oldSupport + L.theta * L.len) / (oldSupport + L.len)
      found.offset = (found.offset * oldSupport + L.offset * L.len) / (oldSupport + L.len)
      found.support += L.len
      found.segCount++
      if (t1 < found.minT) found.minT = t1
      if (t2 > found.maxT) found.maxT = t2
    }
    found.pathIds.add(`p${s.pathId === undefined ? i : s.pathId}`)
    found.componentIds.add(`c${s.componentId === undefined ? 0 : s.componentId}`)
  })

  out.sort((a, b) => b.support - a.support)
  const families: { id: number; theta: number; support: number; members: DiagonalWork[]; best: DiagonalWork }[] = []
  const famTol = (1.5 * Math.PI) / 180
  for (const line of out) {
    let found = families.find((f) => angleDistance(line.theta, f.theta) <= famTol) ?? null
    if (!found) {
      found = { id: families.length, theta: line.theta, support: 0, members: [], best: line }
      families.push(found)
    }
    found.members.push(line)
    found.support += line.support
    if (line.support > found.best.support) found.best = line
    line.familyId = found.id
  }
  const minLocal = Math.max(diag * 0.025, grid ? grid.step * 0.75 : 0)
  const kept: DiagonalWork[] = []
  let primaryCount = 0
  for (const line of out) {
    const best = families[line.familyId!].best
    line.pathCount = line.pathIds.size
    line.componentCount = line.componentIds.size
    line.score = line.support / Math.max(diag, 1) + Math.max(0, line.segCount - 1) * 0.3 + Math.max(0, line.componentCount - 1) * 0.45
    const supportScore = Math.min(1, line.support / Math.max(diag * 0.32, 0.0001))
    const repeatScore = Math.min(1, Math.max(0, line.segCount - 1) / 2)
    const componentScore = Math.min(1, Math.max(0, line.componentCount - 1))
    const meanAngleError = (line.angleScatter ?? 0) / Math.max(line.support, 0.0001)
    const meanOffsetError = (line.offsetScatter ?? 0) / Math.max(line.support, 0.0001)
    const fitScore = Math.max(0, 1 - meanAngleError / ((1.5 * Math.PI) / 180) - meanOffsetError / Math.max(nearLineTol, 0.0001))
    line.confidence = Math.max(0, Math.min(1, supportScore * 0.5 + repeatScore * 0.22 + componentScore * 0.1 + fitScore * 0.18))
    line.ambiguous = line.confidence < 0.56
    line.evidenceClass = line.ambiguous ? 'ambiguous' : 'reliable'
    if (line === best && primaryCount < 6 && line.confidence >= 0.48 && (line.support >= diag * 0.18 || line.segCount >= 2 || line.componentCount >= 2)) {
      line.role = 'primary'
      line.drawMode = 'full'
      primaryCount++
    } else if (line.support >= diag * 0.07 || line.segCount >= 2) {
      line.role = 'secondary'
      line.drawMode = 'local'
    } else {
      line.role = 'local'
      line.drawMode = 'local'
    }
    // very short single observations are noise, not a construction family:
    // they stay in the artwork, not in the explanation of it
    if ((line.support >= minLocal || line.segCount >= 2) && line.confidence >= 0.2) kept.push(line)
  }
  const rank = (l: DiagonalLine) => (l.role === 'primary' ? 0 : l.role === 'secondary' ? 1 : 2)
  kept.sort((a, b) => (rank(a) !== rank(b) ? rank(a) - rank(b) : (b.score ?? 0) - (a.score ?? 0)))
  if (kept.length > 24) kept.length = 24
  return kept.map(({ pathIds, componentIds, ...line }) => {
    void pathIds
    void componentIds
    return line
  })
}

function copyCircle(c: CircleCandidate): CircleCandidate {
  return { ...c }
}

/**
 * Disconnected components share a radius family only on an exceptionally
 * strong match; merely similar radii keep their local geometry apart.
 */
function canShareRadius(a: CircleCandidate, b: CircleCandidate): boolean {
  if (a.componentId === undefined || b.componentId === undefined || a.componentId === b.componentId) return true
  const rel = Math.abs(a.r - b.r) / Math.max(a.r, b.r, 0.0001)
  return (a.confidence ?? 0) >= 0.82 && (b.confidence ?? 0) >= 0.82 && rel <= 0.0125
}

/**
 * Confidence filtering, radius families and coherent centre snapping: similar
 * radii become equal only where the shared circle still explains every
 * sampled curve.
 */
export function refineCircles(circles: readonly CircleCandidate[] | null | undefined, gridTargets: Targets | null, tolBase: number, grid?: ConstructionGrid): CircleCandidate[] {
  const clean: CircleCandidate[] = []
  const families: { radius: number; members: CircleCandidate[] }[] = []
  for (const source of circles || []) {
    const c = copyCircle(source)
    const span = c.span || 0
    if (!c.samples || c.samples.length < 3 || !(c.r > 0)) continue
    const rms = circleRMS(c.samples, c)
    const conf = circleEvidence(c, tolBase)
    if (span < (25 * Math.PI) / 180 || conf < 0.42) continue
    c.rms = rms
    c.confidence = conf
    c.ambiguous = conf < 0.68
    c.evidenceClass = c.ambiguous ? 'ambiguous' : 'reliable'
    c.priority = span >= Math.PI * 1.66 ? 'primary' : span >= Math.PI / 2 ? 'secondary' : 'local'
    clean.push(c)
  }
  clean.sort((a, b) => a.r - b.r)
  for (const c of clean) {
    let f: (typeof families)[number] | null = null
    for (const family of families) {
      const tol = Math.max(tolBase * 2, family.radius * 0.035)
      if (Math.abs(c.r - family.radius) <= tol && canShareRadius(c, family.members[0])) {
        f = family
        break
      }
    }
    if (!f) {
      f = { radius: c.r, members: [] }
      families.push(f)
    }
    f.members.push(c)
    let sum = 0
    let wsum = 0
    for (const m of f.members) {
      const weight = Math.max(0.1, m.confidence ?? 0) * Math.max(0.25, m.span ?? 0)
      sum += m.r * weight
      wsum += weight
    }
    f.radius = sum / wsum
  }
  families.forEach((f, i) => {
    for (const c of f.members) {
      const candidate = copyCircle(c)
      candidate.r = f.radius
      if (circleRMS(candidate.samples!, candidate) <= Math.max(tolBase * 1.5, candidate.r * 0.025)) c.r = f.radius
      c.radiusFamily = i
    }
  })
  if (gridTargets && gridTargets.x && gridTargets.y) {
    const xc: Cluster[] = gridTargets.x.map((val) => ({ val, count: 1 }))
    const yc: Cluster[] = gridTargets.y.map((val) => ({ val, count: 1 }))
    const snapTol = grid ? grid.step * (grid.snapEvery || 1) * 0.35 : tolBase * 2
    for (let i = 0; i < clean.length; i++) {
      const meta = clean[i]
      const next = snapCircleIfCoherent(clean[i], xc, yc, snapTol, tolBase)
      next.confidence = Math.min(meta.confidence ?? 0, circleEvidence(next, tolBase))
      next.priority = meta.priority
      next.radiusFamily = meta.radiusFamily
      next.rms = meta.rms
      next.ambiguous = next.confidence < 0.68
      next.evidenceClass = next.ambiguous ? 'ambiguous' : 'reliable'
      next.pathId = meta.pathId
      next.componentId = meta.componentId
      clean[i] = next
    }
  }
  // centre snapping can shift the best radius slightly: each family is
  // reconciled once more, again guarded by every member's sample residual
  families.forEach((_, i) => {
    let sum = 0
    let wsum = 0
    for (const c of clean) {
      if (c.radiusFamily !== i) continue
      const finalWeight = Math.max(0.1, c.confidence ?? 0) * Math.max(0.25, c.span ?? 0)
      sum += c.r * finalWeight
      wsum += finalWeight
    }
    if (!(wsum > 0)) return
    const finalRadius = sum / wsum
    for (const c of clean) {
      if (c.radiusFamily !== i) continue
      const finalCandidate = copyCircle(c)
      finalCandidate.r = finalRadius
      if (circleRMS(finalCandidate.samples!, finalCandidate) <= Math.max(tolBase * 1.5, finalRadius * 0.025)) c.r = finalRadius
    }
  })
  const rank = (c: CircleCandidate) => (c.priority === 'primary' ? 0 : c.priority === 'secondary' ? 1 : 2)
  clean.sort((a, b) => (rank(a) !== rank(b) ? rank(a) - rank(b) : (b.confidence ?? 0) - (a.confidence ?? 0)))
  return clean
}

export interface PrimitiveSummary {
  total: number
  reliable: number
  ambiguous: number
}

export function primitiveSummary(model: { diagonals?: readonly DiagonalLine[]; circles?: readonly CircleCandidate[] }): PrimitiveSummary {
  let high = 0
  let ambiguous = 0
  let total = 0
  const lists: readonly (readonly { ambiguous?: boolean; confidence?: number }[])[] = [model.diagonals || [], model.circles || []]
  for (const list of lists) {
    for (const c of list) {
      total++
      if (c.ambiguous || (c.confidence !== undefined && c.confidence < 0.68)) ambiguous++
      else high++
    }
  }
  return { total, reliable: high, ambiguous }
}

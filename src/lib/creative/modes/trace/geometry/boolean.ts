import { derivativeAt, hullBounds, isStraight, pointAt, signedArea, split, subCurve, type Cubic } from './cubic'
import { cubicCubic } from './intersect'
import {
  containsPoint,
  fillSegments,
  segmentWinding,
  windingNumber,
  subpathFrom,
  type Anchor,
  type FillRule,
  type PathGeometry,
  type Subpath,
} from './path'
import type { Vec } from './vec'

/**
 * Boolean operations on curves (26.4) — the decision #148 asks to be closed.
 *
 * ## In-house, on the curves
 *
 * The libraries that are proven (Clipper and its descendants) work on
 * polygons: a curve goes in flattened and comes out as a hundred straight
 * segments, and re-applying an operation re-flattens what is left — the
 * geometry "degrades every time it is re-edited", which #148 rules out by
 * name. The libraries that work on curves (Paper.js) bring a scene graph, a
 * DOM layer and ~200 kB with them for one function. So the operation is
 * implemented here, on cubic Béziers, by the method those curve libraries
 * use:
 *
 *  1. **Split** every curve of every operand at every point where it meets
 *     another curve — or itself. The pieces are exact sub-curves (de
 *     Casteljau), never approximations.
 *  2. **Classify** each piece by what is on either side of it: probe a point a
 *     hair to its left and to its right, and ask each operand whether it
 *     contains that point, *with the operand's own fill rule* — which is what
 *     makes a self-intersecting or even-odd operand come out right. A piece is
 *     part of the result's boundary exactly when the result is on one side and
 *     not the other; it is oriented with the result on its left.
 *  3. **Trace** the kept pieces into closed loops, taking at each vertex the
 *     first outgoing piece clockwise from where it arrived, so each loop
 *     bounds one face.
 *  4. **Rejoin** consecutive pieces that were one curve before step 1, so the
 *     result has the anchors the artwork had and not one per crossing.
 *
 * Because nothing is flattened, union(A, B) re-applied to its own result is
 * the same curves again — tested ten times over.
 *
 * ## The tolerance policy
 *
 * All tolerances are relative to the size of the operands' combined box, `S`:
 *
 * | What | Tolerance |
 * |---|---|
 * | two curves meet | control hulls smaller than `1e-9·S` |
 * | two crossing points are one | closer than `1e-7·S` |
 * | a piece is degenerate | shorter than `1e-7·S` |
 * | the side probe | `1e-7·S` off the piece, less on a piece shorter than that |
 *
 * Coincident edges — a square sharing a side with another — produce the same
 * piece twice, classified identically; the duplicate is dropped. A tangency
 * that does not cross produces one split and nothing else, however long the
 * curves stay within the tolerance of each other around it. A self-intersecting
 * operand is split at its own crossings like any other.
 */

export type BooleanOp = 'union' | 'subtract' | 'intersect' | 'exclude'

export const BOOLEAN_OPS: readonly BooleanOp[] = ['union', 'subtract', 'intersect', 'exclude']

/**
 * One operand: its geometry in the common space, and the rule its inside is
 * decided by. `positive` counts only a positive winding as inside — what an
 * offset outline needs, where the loops a concave corner throws inward wind
 * the other way and are not part of the shape.
 */
export interface Operand {
  geometry: PathGeometry
  rule: FillRule | 'positive'
}

interface Piece {
  c: Cubic
  /** Which operand the piece came from. */
  operand: number
  /** Which original curve, and which part of it, for rejoining. */
  source: number
  t0: number
  t1: number
}

/* ------------------------------------------------------------------ */
/* Splitting                                                           */
/* ------------------------------------------------------------------ */

function curvesOf(operands: readonly Operand[]): { c: Cubic; operand: number }[] {
  const out: { c: Cubic; operand: number }[] = []
  operands.forEach((o, operand) => {
    for (const sp of o.geometry.subpaths) {
      // an open subpath is filled as if closed, so it has a closing edge
      for (const c of fillSegments(sp)) out.push({ c, operand })
    }
  })
  return out
}

function extent(curves: readonly { c: Cubic }[]): number {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const { c } of curves) {
    const b = hullBounds(c)
    minX = Math.min(minX, b.x)
    minY = Math.min(minY, b.y)
    maxX = Math.max(maxX, b.x + b.width)
    maxY = Math.max(maxY, b.y + b.height)
  }
  return Math.max(maxX - minX, maxY - minY, 1e-9)
}

function length(c: Cubic): number {
  let total = 0
  let prev = { x: c.x0, y: c.y0 }
  for (let i = 1; i <= 8; i++) {
    const p = pointAt(c, i / 8)
    total += Math.hypot(p.x - prev.x, p.y - prev.y)
    prev = p
  }
  return total
}

function boxesMeet(a: Cubic, b: Cubic, slack: number): boolean {
  const ra = hullBounds(a)
  const rb = hullBounds(b)
  return (
    ra.x <= rb.x + rb.width + slack &&
    rb.x <= ra.x + ra.width + slack &&
    ra.y <= rb.y + rb.height + slack &&
    rb.y <= ra.y + ra.height + slack
  )
}

/** A cubic that crosses itself, split where it does. */
function selfCrossings(c: Cubic, tol: number): number[] {
  if (isStraight(c)) return []
  const [l, r] = split(c, 0.5)
  const out: number[] = []
  for (const h of cubicCubic(l, r, tol)) {
    const ta = h.ta * 0.5
    const tb = 0.5 + h.tb * 0.5
    // the halves meet at t = 0.5 by construction; that is not a crossing
    if (Math.abs(ta - 0.5) < 1e-6 && Math.abs(tb - 0.5) < 1e-6) continue
    out.push(ta, tb)
  }
  return out
}

function splitAll(operands: readonly Operand[]): { pieces: Piece[]; size: number } {
  const curves = curvesOf(operands)
  const size = extent(curves)
  const meet = 1e-9 * size
  const same = 1e-7 * size
  const params: number[][] = curves.map(() => [])
  // sweep along x: only curves whose boxes overlap in x are ever compared,
  // which keeps two long outlines from costing every pair of their curves
  const boxes = curves.map(({ c }) => hullBounds(c))
  const byLeft = curves.map((_, i) => i).sort((a, b) => boxes[a].x - boxes[b].x)
  for (let k = 0; k < byLeft.length; k++) {
    const i = byLeft[k]
    params[i].push(...selfCrossings(curves[i].c, meet))
    const right = boxes[i].x + boxes[i].width + same
    for (let m = k + 1; m < byLeft.length; m++) {
      const j = byLeft[m]
      if (boxes[j].x > right) break
      if (!boxesMeet(curves[i].c, curves[j].c, same)) continue
      for (const h of cubicCubic(curves[i].c, curves[j].c, meet)) {
        params[i].push(h.ta)
        params[j].push(h.tb)
      }
    }
  }
  const pieces: Piece[] = []
  curves.forEach(({ c, operand }, source) => {
    // merge crossing parameters that land on one point, and drop the ends
    const ts = [...params[source]].filter((t) => t > 1e-9 && t < 1 - 1e-9).sort((a, b) => a - b)
    const cuts: number[] = []
    for (const t of ts) {
      const last = cuts.length ? cuts[cuts.length - 1] : 0
      const a = pointAt(c, last)
      const b = pointAt(c, t)
      if (Math.hypot(a.x - b.x, a.y - b.y) <= same) continue
      cuts.push(t)
    }
    const end = pointAt(c, 1)
    while (cuts.length) {
      const p = pointAt(c, cuts[cuts.length - 1])
      if (Math.hypot(p.x - end.x, p.y - end.y) > same) break
      cuts.pop()
    }
    const bounds = [0, ...cuts, 1]
    for (let k = 0; k + 1 < bounds.length; k++) {
      const piece = subCurve(c, bounds[k], bounds[k + 1])
      if (length(piece) <= same) continue
      pieces.push({ c: piece, operand, source, t0: bounds[k], t1: bounds[k + 1] })
    }
  })
  return { pieces, size }
}

/* ------------------------------------------------------------------ */
/* Classification                                                      */
/* ------------------------------------------------------------------ */

/**
 * An operand's curves indexed by their vertical extent, so the winding at a
 * probe — which only counts curves the horizontal ray through it crosses —
 * looks at those curves and not at all of them. Classification asks this
 * twice per piece, which without the index is every piece against every
 * curve.
 */
class WindingIndex {
  private readonly segs: { c: Cubic; minY: number; maxY: number }[]
  private readonly byMin: number[]
  private readonly maxSpan: number

  constructor(readonly operand: Operand) {
    this.segs = []
    for (const sp of operand.geometry.subpaths) {
      for (const c of fillSegments(sp)) {
        this.segs.push({ c, minY: Math.min(c.y0, c.y1, c.y2, c.y3), maxY: Math.max(c.y0, c.y1, c.y2, c.y3) })
      }
    }
    this.byMin = this.segs.map((_, i) => i).sort((a, b) => this.segs[a].minY - this.segs[b].minY)
    this.maxSpan = this.segs.reduce((m, s) => Math.max(m, s.maxY - s.minY), 0)
  }

  winding(p: Vec): number {
    // every segment starting no lower than y − the tallest span, up to y
    let lo = 0
    let hi = this.byMin.length
    const from = p.y - this.maxSpan
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (this.segs[this.byMin[mid]].minY < from) lo = mid + 1
      else hi = mid
    }
    let w = 0
    for (let k = lo; k < this.byMin.length; k++) {
      const s = this.segs[this.byMin[k]]
      if (s.minY > p.y) break
      if (s.maxY < p.y) continue
      w += segmentWinding(s.c, p)
    }
    return w
  }

  contains(p: Vec): boolean {
    const w = this.winding(p)
    if (this.operand.rule === 'positive') return w > 0
    return this.operand.rule === 'nonzero' ? w !== 0 : (w & 1) === 1
  }
}

function inside(operand: Operand, p: Vec): boolean {
  if (operand.rule === 'positive') return windingNumber(operand.geometry, p) > 0
  return containsPoint(operand.geometry, p, operand.rule)
}

export function combine(op: BooleanOp, flags: readonly boolean[]): boolean {
  switch (op) {
    case 'union':
      return flags.some(Boolean)
    case 'intersect':
      return flags.length > 0 && flags.every(Boolean)
    case 'subtract':
      return flags[0] && !flags.slice(1).some(Boolean)
    case 'exclude':
      return flags.filter(Boolean).length % 2 === 1
  }
}

/** Points just left and right of a piece's middle. */
function probes(c: Cubic, size: number): { left: Vec; right: Vec; mid: Vec } {
  const mid = pointAt(c, 0.5)
  let d = derivativeAt(c, 0.5)
  let len = Math.hypot(d.x, d.y)
  if (len < 1e-12) {
    d = { x: c.x3 - c.x0, y: c.y3 - c.y0 }
    len = Math.hypot(d.x, d.y) || 1
  }
  // a hair off the curve: far enough to be off it numerically, and near
  // enough not to reach the next feature of a small piece
  const eps = Math.min(1e-7 * size, length(c) * 0.05)
  const nx = -d.y / len
  const ny = d.x / len
  return { mid, left: { x: mid.x + nx * eps, y: mid.y + ny * eps }, right: { x: mid.x - nx * eps, y: mid.y - ny * eps } }
}

function reverseCubic(c: Cubic): Cubic {
  return { x0: c.x3, y0: c.y3, x1: c.x2, y1: c.y2, x2: c.x1, y2: c.y1, x3: c.x0, y3: c.y0 }
}

interface Edge {
  c: Cubic
  source: number
  t0: number
  t1: number
  reversed: boolean
}

function classify(operands: readonly Operand[], op: BooleanOp, pieces: readonly Piece[], size: number): Edge[] {
  const indexes = operands.map((o) => new WindingIndex(o))
  const kept: Edge[] = []
  const seen = new Map<string, true>()
  const q = (v: number) => Math.round(v / (1e-6 * size))
  for (const piece of pieces) {
    const { left, right, mid } = probes(piece.c, size)
    const inLeft = combine(op, indexes.map((x) => x.contains(left)))
    const inRight = combine(op, indexes.map((x) => x.contains(right)))
    if (inLeft === inRight) continue
    // coincident pieces from different operands are one boundary, once
    const a = inLeft ? { x: piece.c.x0, y: piece.c.y0 } : { x: piece.c.x3, y: piece.c.y3 }
    const b = inLeft ? { x: piece.c.x3, y: piece.c.y3 } : { x: piece.c.x0, y: piece.c.y0 }
    const key = `${q(a.x)},${q(a.y)}|${q(mid.x)},${q(mid.y)}|${q(b.x)},${q(b.y)}`
    if (seen.has(key)) continue
    seen.set(key, true)
    kept.push({ c: inLeft ? piece.c : reverseCubic(piece.c), source: piece.source, t0: piece.t0, t1: piece.t1, reversed: !inLeft })
  }
  return kept
}

/* ------------------------------------------------------------------ */
/* Tracing                                                             */
/* ------------------------------------------------------------------ */

function start(c: Cubic): Vec {
  return { x: c.x0, y: c.y0 }
}

function end(c: Cubic): Vec {
  return { x: c.x3, y: c.y3 }
}

/** Direction leaving the start of a curve. */
function outDir(c: Cubic): number {
  let d = { x: c.x1 - c.x0, y: c.y1 - c.y0 }
  if (Math.hypot(d.x, d.y) < 1e-12) d = { x: c.x2 - c.x0, y: c.y2 - c.y0 }
  if (Math.hypot(d.x, d.y) < 1e-12) d = { x: c.x3 - c.x0, y: c.y3 - c.y0 }
  return Math.atan2(d.y, d.x)
}

/** Edges leaving a vertex within this angle of each other are told apart by where they go, not how they start. */
const TANGENT = 1e-2

/** The direction from a curve's start to where it first is `radius` away, somewhere in its first quarter. */
function dirAt(c: Cubic, radius: number): number {
  let lo = 0
  let hi = 0.25
  for (let i = 0; i < 40; i++) {
    const t = (lo + hi) / 2
    const p = pointAt(c, t)
    if (Math.hypot(p.x - c.x0, p.y - c.y0) < radius) lo = t
    else hi = t
  }
  const p = pointAt(c, hi)
  return Math.atan2(p.y - c.y0, p.x - c.x0)
}

/**
 * How far clockwise each curve leaves from `back`, all of them starting at one
 * vertex: over 0, up to a full turn for `back` itself. Curves that touch leave
 * in the same direction, and there the tangent says nothing of which is on
 * which side; since edges never cross between vertices, their order a short
 * way out does.
 */
function turnsFrom(back: Cubic, curves: readonly Cubic[]): number[] {
  const turn = (from: number, to: number) => {
    let d = from - to
    while (d <= 1e-12) d += Math.PI * 2
    while (d > Math.PI * 2 + 1e-12) d -= Math.PI * 2
    return d
  }
  const from = outDir(back)
  const turns = curves.map((c) => turn(from, outDir(c)))
  if (curves.length < 2) return turns
  const sorted = [0, ...turns, Math.PI * 2].sort((a, b) => a - b)
  if (!sorted.some((v, i) => i > 0 && v - sorted[i - 1] < TANGENT)) return turns
  const reach = (c: Cubic) => {
    const p = pointAt(c, 0.25)
    return Math.hypot(p.x - c.x0, p.y - c.y0)
  }
  const radius = Math.min(reach(back), ...curves.map(reach))
  const start = dirAt(back, radius)
  return curves.map((c) => turn(start, dirAt(c, radius)))
}

/**
 * Trace oriented edges into closed loops, each bounding one face on its left.
 * At a vertex, the next edge is the first outgoing one clockwise from the
 * reversed incoming direction — which stays on the face being walked where
 * two faces touch at a point.
 */
export function traceLoops(edges: readonly Edge[], size: number): Edge[][] {
  const tol = 1e-7 * size
  const cell = tol * 4
  const key = (p: Vec) => `${Math.round(p.x / cell)},${Math.round(p.y / cell)}`
  const byStart = new Map<string, number[]>()
  const vertexOf = (p: Vec): string => {
    // snap to an existing vertex within the tolerance, looking in neighbouring cells
    const cx = Math.round(p.x / cell)
    const cy = Math.round(p.y / cell)
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const k = `${cx + dx},${cy + dy}`
        if (byStart.has(k)) {
          const e = byStart.get(k)![0]
          if (e !== undefined) {
            const s = start(edges[e].c)
            if (Math.hypot(s.x - p.x, s.y - p.y) <= tol * 4) return k
          }
        }
      }
    }
    return key(p)
  }
  edges.forEach((e, i) => {
    const k = vertexOf(start(e.c))
    if (!byStart.has(k)) byStart.set(k, [])
    byStart.get(k)!.push(i)
  })
  // Prune dangling edges before tracing. A sliver loop far below the
  // tolerance — three nearly collinear pieces a hundredth of a unit long, the
  // kind an offset leaves at a jagged concave corner — can be classified
  // inconsistently, and an edge that arrives where nothing leaves (or leaves
  // where nothing arrives) is a dead end that would lose the whole loop it
  // sits on. No closed loop can use such an edge, so it goes, and so on
  // until every vertex has something in and something out.
  const used = new Array(edges.length).fill(false)
  {
    const endKey = edges.map((e) => vertexOf(end(e.c)))
    const startKey = edges.map((e) => vertexOf(start(e.c)))
    const ins = new Map<string, number[]>()
    edges.forEach((_, i) => {
      if (!ins.has(endKey[i])) ins.set(endKey[i], [])
      ins.get(endKey[i])!.push(i)
    })
    const alive = (list: number[] | undefined) => (list ?? []).filter((j) => !used[j]).length
    let changed = true
    while (changed) {
      changed = false
      for (let i = 0; i < edges.length; i++) {
        if (used[i]) continue
        if (!alive(ins.get(startKey[i])) || !alive(byStart.get(endKey[i]))) {
          used[i] = true
          changed = true
        }
      }
    }
  }
  const loops: Edge[][] = []
  for (let i = 0; i < edges.length; i++) {
    if (used[i]) continue
    const loop: Edge[] = []
    let current = i
    const first = vertexOf(start(edges[i].c))
    let guard = 0
    while (guard++ <= edges.length) {
      used[current] = true
      loop.push(edges[current])
      const at = vertexOf(end(edges[current].c))
      if (at === first && loop.length > 0) break
      const candidates = (byStart.get(at) ?? []).filter((j) => !used[j])
      if (!candidates.length) break
      // clockwise from the reversed incoming direction: the smallest positive turn
      let best = candidates[0]
      let bestTurn = Infinity
      turnsFrom(reverseCubic(edges[current].c), candidates.map((j) => edges[j].c)).forEach((turn, k) => {
        if (turn < bestTurn) {
          bestTurn = turn
          best = candidates[k]
        }
      })
      current = best
    }
    const closes = vertexOf(end(loop[loop.length - 1].c)) === first
    if (closes && loop.length) loops.push(loop)
  }
  return loops
}

/* ------------------------------------------------------------------ */
/* Back to geometry                                                    */
/* ------------------------------------------------------------------ */

/** Consecutive edges that were one curve before splitting, as one curve again. */
function rejoin(loop: Edge[], curves: readonly Cubic[]): Cubic[] {
  const out: { c: Cubic; source: number; t0: number; t1: number; reversed: boolean }[] = []
  for (const e of loop) {
    const last = out[out.length - 1]
    if (
      last &&
      last.source === e.source &&
      last.reversed === e.reversed &&
      ((!e.reversed && Math.abs(last.t1 - e.t0) < 1e-12) || (e.reversed && Math.abs(last.t0 - e.t1) < 1e-12))
    ) {
      const t0 = Math.min(last.t0, e.t0)
      const t1 = Math.max(last.t1, e.t1)
      const whole = subCurve(curves[e.source], t0, t1)
      out[out.length - 1] = { c: e.reversed ? reverseCubic(whole) : whole, source: e.source, t0, t1, reversed: e.reversed }
    } else out.push({ ...e })
  }
  // the loop's last and first may be one curve too
  if (out.length > 1) {
    const a = out[out.length - 1]
    const b = out[0]
    if (
      a.source === b.source &&
      a.reversed === b.reversed &&
      ((!a.reversed && Math.abs(a.t1 - b.t0) < 1e-12) || (a.reversed && Math.abs(a.t0 - b.t1) < 1e-12))
    ) {
      const t0 = Math.min(a.t0, b.t0)
      const t1 = Math.max(a.t1, b.t1)
      const whole = subCurve(curves[a.source], t0, t1)
      out[0] = { c: a.reversed ? reverseCubic(whole) : whole, source: a.source, t0, t1, reversed: a.reversed }
      out.pop()
    }
  }
  return out.map((e) => e.c)
}

/** A closed loop of cubics, end to end, as a subpath. */
export function loopToSubpath(curves: readonly Cubic[]): Subpath {
  const anchors: Anchor[] = curves.map((c, i) => {
    const prev = curves[(i - 1 + curves.length) % curves.length]
    const inX = prev.x2 - prev.x3
    const inY = prev.y2 - prev.y3
    const outX = c.x1 - c.x0
    const outY = c.y1 - c.y0
    // collinear handles are what a smooth anchor is; the rest are corners
    const li = Math.hypot(inX, inY)
    const lo = Math.hypot(outX, outY)
    const smooth = li > 1e-9 && lo > 1e-9 && (inX * outX + inY * outY) / (li * lo) < -0.99999
    return { x: c.x0, y: c.y0, inX, inY, outX, outY, kind: smooth ? 's' : 'c' }
  })
  return subpathFrom(anchors, true)
}

/** The boolean `op` of the operands, as one geometry filled nonzero. */
export function booleanOp(operands: readonly Operand[], op: BooleanOp): PathGeometry {
  if (!operands.length) return { subpaths: [] }
  const { pieces, size } = splitAll(operands)
  const curves = curvesOf(operands).map((x) => x.c)
  const edges = classify(operands, op, pieces, size)
  const loops = traceLoops(edges, size)
  return { subpaths: loops.map((loop) => loopToSubpath(rejoin(loop, curves))).filter((sp) => sp.pts.length >= 12) }
}

/**
 * The faces of the operands' arrangement — every region their outlines
 * divide the plane into — each with which operands contain it. What Divide,
 * Trim, Merge, Crop and the Shape Builder are made of. Faces inside no
 * operand (holes, and the outside) are left out; a face with a hole carries
 * the hole as a second subpath.
 */
export function arrangement(operands: readonly Operand[]): { geometry: PathGeometry; inside: boolean[] }[] {
  const { pieces, size } = splitAll(operands)
  const curves = curvesOf(operands).map((x) => x.c)
  // every piece bounds two faces: one on each side
  const seen = new Set<string>()
  const q = (v: number) => Math.round(v / (1e-6 * size))
  const edges: Edge[] = []
  for (const p of pieces) {
    const mid = pointAt(p.c, 0.5)
    const k = [q(p.c.x0), q(p.c.y0), q(mid.x), q(mid.y), q(p.c.x3), q(p.c.y3)].join(',')
    const kr = [q(p.c.x3), q(p.c.y3), q(mid.x), q(mid.y), q(p.c.x0), q(p.c.y0)].join(',')
    if (seen.has(k) || seen.has(kr)) continue
    seen.add(k)
    edges.push({ c: p.c, source: p.source, t0: p.t0, t1: p.t1, reversed: false })
    edges.push({ c: reverseCubic(p.c), source: p.source, t0: p.t0, t1: p.t1, reversed: true })
  }
  // each loop's own side is a hair to the left of its longest piece — found
  // before pieces are rejoined, since the middle of a rejoined curve can be
  // the very point where another outline touches it
  const withArea = traceLoops(edges, size).map((loop) => {
    const whole = rejoin(loop, curves)
    return { curves: whole, area: loopArea(whole), beside: probes(longest(loop.map((e) => e.c)), size).left }
  })
  const faces = withArea.filter((l) => l.area > 1e-12 * size * size)
  const holes = withArea.filter((l) => l.area < -1e-12 * size * size)
  const result: { geometry: PathGeometry; inside: boolean[] }[] = []
  const faceGeoms = faces.map((f) => ({ ...f, subpaths: [loopToSubpath(f.curves)] }))
  // an inner component's outline, traced clockwise, is the hole of the
  // smallest face that contains it; the outermost outlines bound nothing
  for (const h of holes) {
    let owner: (typeof faceGeoms)[number] | null = null
    for (const f of faceGeoms) {
      if (Math.abs(f.area) <= Math.abs(h.area) + 1e-12) continue
      if (!containsPoint({ subpaths: [f.subpaths[0]] }, h.beside, 'nonzero')) continue
      if (!owner || f.area < owner.area) owner = f
    }
    if (owner) owner.subpaths.push(loopToSubpath(h.curves))
  }
  for (const f of faceGeoms) {
    const flags = operands.map((o) => inside(o, f.beside))
    if (!flags.some(Boolean)) continue
    result.push({ geometry: { subpaths: f.subpaths }, inside: flags })
  }
  return result
}

/** The exact signed area of a closed chain of cubics, by Green's theorem per curve. */
export function loopArea(curves: readonly Cubic[]): number {
  let s = 0
  for (const c of curves) s += signedArea(c)
  return s
}

function longest(curves: readonly Cubic[]): Cubic {
  let best = curves[0]
  let bestLen = -1
  for (const c of curves) {
    const l = length(c)
    if (l > bestLen) {
      bestLen = l
      best = c
    }
  }
  return best
}

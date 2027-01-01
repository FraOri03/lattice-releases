/**
 * The construction engine's geometry (26.17) — Logo Construction's
 * `lc-geom.jsx`, the Illustrator plugin's pure half, ported line for line.
 *
 * Nothing here reads a document: points are `[x, y]` pairs, curves are their
 * four control points. The engine works **y up**, as Illustrator does — a
 * bounding box is `[left, top, right, bottom]` with top above bottom — and an
 * environment flips its own y on the way in and out (`items.ts`), so every
 * tolerance, sign and orientation below is the plugin's own and its tests hold
 * unchanged.
 *
 * Ported faithfully rather than rewritten: the thresholds are the result of
 * the plugin's field reports (the circle that floated above an arch, the grid
 * invented from irregular spacing), and a rewrite would lose what they encode.
 * Where TypeScript needed a shape the plugin left implicit, the shape is named
 * and nothing else changes.
 */

export type Pt = [number, number]

export function dist(ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax
  const dy = by - ay
  return Math.sqrt(dx * dx + dy * dy)
}

/* ------------------------------------------------------------------ */
/* 1D clustering                                                       */
/* ------------------------------------------------------------------ */

export interface Cluster {
  val: number
  count: number
}

/**
 * Groups near-equal coordinates into weighted clusters, ascending. Two
 * passes: chain-build on sorted values, then a centroid merge — which avoids
 * the order-dependent drift of a single pass.
 */
export function cluster1D(values: readonly number[], tol: number): Cluster[] {
  const sorted = values.slice(0)
  sorted.sort((a, b) => a - b)

  const raw: Cluster[] = []
  let cur: { sum: number; count: number; last: number } | null = null
  for (const v of sorted) {
    if (cur !== null && v - cur.last <= tol) {
      cur.sum += v
      cur.count++
      cur.last = v
    } else {
      if (cur !== null) raw.push({ val: cur.sum / cur.count, count: cur.count })
      cur = { sum: v, count: 1, last: v }
    }
  }
  if (cur !== null) raw.push({ val: cur.sum / cur.count, count: cur.count })

  // merge clusters whose centroids still fall within tol (chain drift)
  const out: Cluster[] = []
  let prev: Cluster | null = null
  for (const r of raw) {
    if (prev !== null && r.val - prev.val < tol) {
      const c = prev.count + r.count
      prev.val = (prev.val * prev.count + r.val * r.count) / c
      prev.count = c
    } else {
      prev = { val: r.val, count: r.count }
      out.push(prev)
    }
  }
  return out
}

/** The nearest cluster value within tol, else the value itself. */
export function snapToClusters(val: number, clusters: readonly Cluster[], tol: number): number {
  let best = val
  let bestD = tol + 1
  for (const c of clusters) {
    const d = Math.abs(c.val - val)
    if (d < bestD) {
      bestD = d
      best = c.val
    }
  }
  return bestD <= tol ? best : val
}

/* ------------------------------------------------------------------ */
/* Cubic Bézier                                                        */
/* ------------------------------------------------------------------ */

export function bezAt(p0: Pt, p1: Pt, p2: Pt, p3: Pt, t: number): Pt {
  const u = 1 - t
  const a = u * u * u
  const b = 3 * u * u * t
  const c = 3 * u * t * t
  const d = t * t * t
  return [a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]]
}

/** Parameters in (0, 1) where one component's derivative is zero — the curve's extrema on that axis. */
function bezExtremaTs(a0: number, a1: number, a2: number, a3: number): number[] {
  const A = 3 * (-a0 + 3 * a1 - 3 * a2 + a3)
  const B = 6 * (a0 - 2 * a1 + a2)
  const C = 3 * (a1 - a0)
  const ts: number[] = []
  let t: number
  if (Math.abs(A) < 1e-9) {
    if (Math.abs(B) > 1e-9) {
      t = -C / B
      if (t > 0.001 && t < 0.999) ts.push(t)
    }
    return ts
  }
  let disc = B * B - 4 * A * C
  if (disc < 0) return ts
  disc = Math.sqrt(disc)
  t = (-B + disc) / (2 * A)
  if (t > 0.001 && t < 0.999) ts.push(t)
  t = (-B - disc) / (2 * A)
  if (t > 0.001 && t < 0.999) ts.push(t)
  return ts
}

/** The axis-aligned extrema (x and y) of one cubic segment. */
export function bezExtremaPoints(p0: Pt, p1: Pt, p2: Pt, p3: Pt): Pt[] {
  const pts: Pt[] = []
  for (const t of bezExtremaTs(p0[0], p1[0], p2[0], p3[0])) pts.push(bezAt(p0, p1, p2, p3, t))
  for (const t of bezExtremaTs(p0[1], p1[1], p2[1], p3[1])) pts.push(bezAt(p0, p1, p2, p3, t))
  return pts
}

export function bezSamples(p0: Pt, p1: Pt, p2: Pt, p3: Pt, n: number): Pt[] {
  const pts: Pt[] = []
  for (let i = 1; i < n; i++) pts.push(bezAt(p0, p1, p2, p3, i / n))
  return pts
}

/* ------------------------------------------------------------------ */
/* Circle fitting                                                      */
/* ------------------------------------------------------------------ */

/** Gaussian elimination, three equations in three unknowns (augmented 3 × 4). */
function solve3(m: number[][]): number[] | null {
  for (let i = 0; i < 3; i++) {
    let maxRow = i
    for (let k = i + 1; k < 3; k++) if (Math.abs(m[k][i]) > Math.abs(m[maxRow][i])) maxRow = k
    if (Math.abs(m[maxRow][i]) < 1e-12) return null
    const tmp = m[i]
    m[i] = m[maxRow]
    m[maxRow] = tmp
    for (let k = i + 1; k < 3; k++) {
      const f = m[k][i] / m[i][i]
      for (let j = i; j < 4; j++) m[k][j] -= f * m[i][j]
    }
  }
  const sol = [0, 0, 0]
  for (let i = 2; i >= 0; i--) {
    let f = m[i][3]
    for (let j = i + 1; j < 3; j++) f -= m[i][j] * sol[j]
    sol[i] = f / m[i][i]
  }
  return sol
}

export interface Circle {
  cx: number
  cy: number
  r: number
}

/**
 * Kåsa least-squares circle through three or more points: every point
 * contributes, so one noisy anchor does not ruin the fit.
 */
export function fitCircleLSQ(pts: readonly Pt[]): Circle | null {
  const n = pts.length
  if (n < 3) return null
  let sx = 0
  let sy = 0
  let sxx = 0
  let syy = 0
  let sxy = 0
  let sxz = 0
  let syz = 0
  let sz = 0
  for (const [x, y] of pts) {
    const z = x * x + y * y
    sx += x
    sy += y
    sxx += x * x
    syy += y * y
    sxy += x * y
    sxz += x * z
    syz += y * z
    sz += z
  }
  const sol = solve3([
    [sxx, sxy, sx, sxz],
    [sxy, syy, sy, syz],
    [sx, sy, n, sz],
  ])
  if (!sol) return null
  const cx = sol[0] / 2
  const cy = sol[1] / 2
  const r2 = sol[2] + cx * cx + cy * cy
  if (r2 <= 0) return null
  return { cx, cy, r: Math.sqrt(r2) }
}

/** The root-mean-square radial residual of points against a circle. */
export function circleRMS(pts: readonly Pt[], c: Circle): number {
  let sum = 0
  for (const p of pts) {
    const d = dist(p[0], p[1], c.cx, c.cy) - c.r
    sum += d * d
  }
  return Math.sqrt(sum / pts.length)
}

/* ------------------------------------------------------------------ */
/* Circular arcs from Bézier segments (the plugin's v2.1)             */
/* ------------------------------------------------------------------ */

/**
 * The tangent directions at a segment's ends, falling back along the control
 * polygon where a handle is retracted (the exact derivative, not a heuristic).
 */
export function bezEndTangents(p0: Pt, h1: Pt, h2: Pt, p3: Pt): [Pt, Pt] {
  const dir = (a: Pt, b: Pt, c: Pt, d: Pt): Pt => {
    let v: Pt = [b[0] - a[0], b[1] - a[1]]
    if (Math.abs(v[0]) < 1e-9 && Math.abs(v[1]) < 1e-9) v = [c[0] - a[0], c[1] - a[1]]
    if (Math.abs(v[0]) < 1e-9 && Math.abs(v[1]) < 1e-9) v = [d[0] - a[0], d[1] - a[1]]
    return v
  }
  return [dir(p0, h1, h2, p3), dir(p3, h2, h1, p0)]
}

/** The total angle an ordered run of samples travels round a centre, in radians. */
export function angularSpan(samples: readonly Pt[], c: Circle): number {
  let span = 0
  let prev = Math.atan2(samples[0][1] - c.cy, samples[0][0] - c.cx)
  for (let i = 1; i < samples.length; i++) {
    const a = Math.atan2(samples[i][1] - c.cy, samples[i][0] - c.cx)
    let d = a - prev
    while (d > Math.PI) d -= 2 * Math.PI
    while (d < -Math.PI) d += 2 * Math.PI
    span += Math.abs(d)
    prev = a
  }
  return span
}

/**
 * A circle the engine found, with what it knows of it. Every field past the
 * circle is optional because the plugin's stages add them as they go — the
 * arc fit its residual and span, the analysis its kind and provenance, the
 * regularizer its confidence and priority.
 */
export interface CircleCandidate extends Circle {
  rms?: number
  span?: number
  samples?: Pt[]
  kind?: 'full' | 'arc'
  segIds?: number[]
  pathId?: number
  componentId?: number
  confidence?: number
  ambiguous?: boolean
  evidenceClass?: 'ambiguous' | 'reliable' | 'reviewed'
  priority?: 'primary' | 'secondary' | 'local'
  radiusFamily?: number
  status?: ReviewStatus
}

export type ReviewStatus = 'candidate' | 'confirmed' | 'rejected'

export interface ArcFit extends CircleCandidate {
  rms: number
  span: number
  samples: Pt[]
}

/**
 * One cubic segment as a circular arc, or null: the radial residual over
 * eleven dense samples (an absolute floor, or 2 % of the radius) and the
 * tangent at both ends perpendicular to the radius, within about 14°.
 */
export function arcFromBezSeg(p0: Pt, h1: Pt, h2: Pt, p3: Pt, absTol: number): ArcFit | null {
  const samples: Pt[] = [p0, ...bezSamples(p0, h1, h2, p3, 10), p3]
  const fit = fitCircleLSQ(samples)
  if (!fit) return null
  const rms = circleRMS(samples, fit)
  if (rms > Math.max(absTol, fit.r * 0.02)) return null

  const tg = bezEndTangents(p0, h1, h2, p3)
  const ends = [p0, p3]
  for (let e = 0; e < 2; e++) {
    const t = tg[e]
    const rx = ends[e][0] - fit.cx
    const ry = ends[e][1] - fit.cy
    const tl = Math.sqrt(t[0] * t[0] + t[1] * t[1])
    const rl = Math.sqrt(rx * rx + ry * ry)
    if (tl < 1e-9 || rl < 1e-9) return null
    const cosA = Math.abs((t[0] * rx + t[1] * ry) / (tl * rl))
    if (cosA > 0.25) return null
  }
  return { cx: fit.cx, cy: fit.cy, r: fit.r, rms, span: angularSpan(samples, fit), samples }
}

/**
 * Two adjacent arcs as one circle, when they are: refit over both arcs'
 * samples and validate again. When it fails the arcs stay apart — which is
 * what keeps two different bowls from becoming one circle between them.
 */
export function mergeArcPair(a: ArcFit, b: ArcFit, absTol: number): ArcFit | null {
  const cTol = Math.max(absTol * 2, a.r * 0.05)
  if (Math.abs(a.r - b.r) > cTol) return null
  if (dist(a.cx, a.cy, b.cx, b.cy) > cTol) return null
  const samples = a.samples.concat(b.samples)
  const fit = fitCircleLSQ(samples)
  if (!fit) return null
  const rms = circleRMS(samples, fit)
  if (rms > Math.max(absTol, fit.r * 0.02)) return null
  return { cx: fit.cx, cy: fit.cy, r: fit.r, rms, span: a.span + b.span, samples }
}

/**
 * A circle's centre snapped to grid clusters, only when the snapped circle
 * still explains the arc's samples; otherwise the fit as it was. Like the
 * plugin, the snapped candidate carries the circle and its samples only.
 */
export function snapCircleIfCoherent(
  c: CircleCandidate,
  xClusters: readonly Cluster[],
  yClusters: readonly Cluster[],
  snapTol: number,
  absTol: number,
): CircleCandidate {
  const sx = snapToClusters(c.cx, xClusters, snapTol)
  const sy = snapToClusters(c.cy, yClusters, snapTol)
  if (sx === c.cx && sy === c.cy) return c
  if (!c.samples || c.samples.length < 3) return c
  let rr = 0
  for (const s of c.samples) rr += dist(s[0], s[1], sx, sy)
  rr /= c.samples.length
  const cand: CircleCandidate = { cx: sx, cy: sy, r: rr, span: c.span, samples: c.samples, kind: c.kind }
  return circleRMS(c.samples, cand) <= Math.max(absTol, rr * 0.03) ? cand : c
}

/* ------------------------------------------------------------------ */
/* Modular spacing (the plugin's v2.1)                                */
/* ------------------------------------------------------------------ */

export interface ModuleEstimate {
  size: number
  hits: number
  total: number
}

/**
 * A unit x such that most spans — widths, gaps, axis deltas — are near whole
 * multiples of it. Candidates are each span over a readable small count; the
 * winner is refined by least squares through the origin and must explain at
 * least 70 % of the spans, and three: finding none is preferred to inventing a
 * decorative grid.
 */
export function estimateModule(spans: readonly number[], relTol: number, minSize: number, maxMult: number, absFloor: number): ModuleEstimate | null {
  if (spans.length < 3) return null
  const cand: number[] = []
  const candidateDivisions = Math.min(maxMult, 8)
  for (const s of spans) {
    for (let k = 1; k <= candidateDivisions; k++) {
      const m = s / k
      if (m >= minSize) cand.push(m)
    }
  }
  const need = Math.max(3, Math.ceil(spans.length * 0.7))

  const score = (m0: number) => {
    let hits = 0
    let sumNS = 0
    let sumNN = 0
    for (const s of spans) {
      const n = Math.round(s / m0)
      if (n < 1 || n > maxMult) continue
      const err = Math.abs(s - n * m0)
      if (err <= Math.max(relTol * s, absFloor)) {
        hits++
        sumNS += n * s
        sumNN += n * n
      }
    }
    return { hits, refined: sumNN > 0 ? sumNS / sumNN : m0 }
  }

  let best: { size: number; hits: number; refined: number } | null = null
  for (const m of cand) {
    if (best && Math.abs(m - best.size) < best.size * 0.01) continue
    const sc = score(m)
    if (sc.hits < need) continue
    if (!best || sc.hits > best.hits || (sc.hits === best.hits && m > best.size)) best = { size: m, hits: sc.hits, refined: sc.refined }
  }
  if (!best) return null
  // refine with the least-squares module and validate again
  const sc = score(best.refined)
  let size = best.size
  let hits = best.hits
  if (sc.hits >= need) {
    size = best.refined
    hits = sc.hits
  }
  return { size, hits, total: spans.length }
}

export interface SemanticModule extends ModuleEstimate {
  widthUnits: number
  residual?: number
  score?: number
  confidence: number
}

/**
 * The module a construction is presented in. Unlike the integer estimator it
 * accepts intentional half units while penalising over-fine systems; totals
 * may resolve to quarter units, the module itself needs stronger half-unit
 * support, and a candidate must still explain 70 % of the widths and gaps.
 * It shapes the annotation only, never the regularizer's square grid.
 */
export function estimateSemanticModule(
  spans: readonly number[],
  totalSpan: number,
  relTol: number,
  minSize: number,
  maxUnits: number,
  absFloor: number,
): SemanticModule | null {
  if (spans.length < 3 || totalSpan <= 0) return null
  const candidates: number[] = []
  const maxLocal = Math.min(32, maxUnits || 32)
  for (const s of spans) {
    // 0.5x .. maxLocal, by halves
    for (let qi = 1; qi <= maxLocal * 2; qi++) {
      const m = s / (qi / 2)
      if (m >= minSize) candidates.push(m)
    }
  }
  // the overall width's candidates steady the choice when one component's box is large or unusual: 6x .. 64x
  for (let qi = 24; qi <= 256; qi++) {
    const m = totalSpan / (qi / 4)
    if (m >= minSize) candidates.push(m)
  }

  const need = Math.max(3, Math.ceil(spans.length * 0.7))
  let best: (SemanticModule & { residual: number; score: number }) | null = null
  for (const m of candidates) {
    const widthQ = totalSpan / m
    const widthQuarter = Math.round(widthQ * 4) / 4
    const widthErr = Math.abs(totalSpan - widthQuarter * m)
    if (widthQuarter < 6 || widthQuarter > 64 || widthErr > Math.max(relTol * totalSpan, absFloor * 2)) continue

    let hits = 0
    let residual = 0
    let integerHits = 0
    let halfHits = 0
    for (const s of spans) {
      const q = s / m
      const snapped = Math.round(q * 2) / 2
      if (snapped < 0.5 || snapped > maxLocal) continue
      const err = Math.abs(s - snapped * m)
      const allowed = Math.max(relTol * s, absFloor)
      if (err > allowed) continue
      hits++
      residual += err / Math.max(allowed, 0.0001)
      if (Math.abs(snapped - Math.round(snapped)) < 0.001) integerHits++
      else halfHits++
    }
    if (hits < need) continue

    const rangePenalty = widthQuarter < 8 ? (8 - widthQuarter) * 7 : widthQuarter > 40 ? (widthQuarter - 40) * 3 : 0
    const simplicity = integerHits * 3 + halfHits * 1.5
    // one more low-value match must not outweigh a much clearer, coarser system
    const scoreValue = hits * 25 + simplicity * 2 - residual * 8 - rangePenalty
    if (!best || scoreValue > best.score + 0.001 || (Math.abs(scoreValue - best.score) <= 0.001 && m > best.size)) {
      best = { size: m, hits, total: spans.length, widthUnits: widthQuarter, residual, score: scoreValue, confidence: 0 }
    }
  }
  if (!best) return null
  best.confidence = Math.max(0, Math.min(1, (best.hits / best.total) * (1 - (best.residual / Math.max(1, best.hits)) * 0.25)))
  return best
}

/* ------------------------------------------------------------------ */
/* Lines — Hough-style clustering for diagonals                        */
/* ------------------------------------------------------------------ */

/** A line as (theta, offset): theta in [0, π), offset the signed distance of the line from the origin along its normal. */
export interface Line {
  theta: number
  offset: number
}

export interface StraightSeg {
  x1: number
  y1: number
  x2: number
  y2: number
  pathId?: number
  componentId?: number
  segIndex?: number
}

export function segToLine(x1: number, y1: number, x2: number, y2: number): Line & { len: number } {
  let theta = Math.atan2(y2 - y1, x2 - x1)
  if (theta < 0) theta += Math.PI
  if (theta >= Math.PI) theta -= Math.PI
  const nx = -Math.sin(theta)
  const ny = Math.cos(theta)
  return { theta, offset: nx * x1 + ny * y1, len: dist(x1, y1, x2, y2) }
}

export function pointLineDist(px: number, py: number, theta: number, offset: number): number {
  const nx = -Math.sin(theta)
  const ny = Math.cos(theta)
  return Math.abs(nx * px + ny * py - offset)
}

export interface LineCluster extends Line {
  support: number
  segCount: number
  /** The extent along the line's direction, for drawing. */
  minT: number
  maxT: number
}

/** Straight segments clustered into shared infinite lines. */
export function clusterSegments(segs: readonly StraightSeg[], angTol: number, offTol: number): LineCluster[] {
  const lines: LineCluster[] = []
  for (const s of segs) {
    const L = segToLine(s.x1, s.y1, s.x2, s.y2)
    let found: LineCluster | null = null
    for (const line of lines) {
      let dxAng = Math.abs(L.theta - line.theta)
      if (dxAng > Math.PI / 2) dxAng = Math.PI - dxAng // wrap 0 ~ π
      if (dxAng <= angTol && Math.abs(L.offset - line.offset) <= offTol) {
        found = line
        break
      }
    }
    if (!found) {
      found = { theta: L.theta, offset: L.offset, support: 0, segCount: 0, minT: Infinity, maxT: -Infinity }
      lines.push(found)
    }
    // the representative line, weighted by length
    const w = found.support
    const lw = L.len
    found.theta = (found.theta * w + L.theta * lw) / (w + lw)
    found.offset = (found.offset * w + L.offset * lw) / (w + lw)
    found.support += lw
    found.segCount++
    // the extent: the endpoints projected on the line's direction
    const dl = [Math.cos(found.theta), Math.sin(found.theta)]
    let t1 = s.x1 * dl[0] + s.y1 * dl[1]
    let t2 = s.x2 * dl[0] + s.y2 * dl[1]
    if (t1 > t2) {
      const tt = t1
      t1 = t2
      t2 = tt
    }
    if (t1 < found.minT) found.minT = t1
    if (t2 > found.maxT) found.maxT = t2
  }
  return lines
}

/** The endpoints of a line drawn over [minT − ext, maxT + ext]. */
export function lineEndpoints(line: Line & { minT: number; maxT: number }, ext: number): [Pt, Pt] {
  const dx = Math.cos(line.theta)
  const dy = Math.sin(line.theta)
  const nx = -Math.sin(line.theta)
  const ny = Math.cos(line.theta)
  const ox = nx * line.offset
  const oy = ny * line.offset
  return [
    [ox + dx * (line.minT - ext), oy + dy * (line.minT - ext)],
    [ox + dx * (line.maxT + ext), oy + dy * (line.maxT + ext)],
  ]
}

export interface RectXY {
  x0: number
  y0: number
  x1: number
  y1: number
}

/** An infinite line clipped to a rectangle: its two farthest boundary crossings, or null. */
export function clipLineToRect(line: Line, rect: RectXY): [Pt, Pt] | null {
  const nx = -Math.sin(line.theta)
  const ny = Math.cos(line.theta)
  const pts: Pt[] = []
  const eps = 1e-7
  const add = (px: number, py: number) => {
    if (px < rect.x0 - eps || px > rect.x1 + eps || py < rect.y0 - eps || py > rect.y1 + eps) return
    for (const p of pts) if (dist(px, py, p[0], p[1]) <= eps) return
    pts.push([px, py])
  }
  if (Math.abs(ny) > eps) {
    add(rect.x0, (line.offset - nx * rect.x0) / ny)
    add(rect.x1, (line.offset - nx * rect.x1) / ny)
  }
  if (Math.abs(nx) > eps) {
    add((line.offset - ny * rect.y0) / nx, rect.y0)
    add((line.offset - ny * rect.y1) / nx, rect.y1)
  }
  let bestA: Pt | null = null
  let bestB: Pt | null = null
  let bestD = -1
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const dd = dist(pts[i][0], pts[i][1], pts[j][0], pts[j][1])
      if (dd > bestD) {
        bestD = dd
        bestA = pts[i]
        bestB = pts[j]
      }
    }
  }
  return bestA && bestB ? [bestA, bestB] : null
}

/* ------------------------------------------------------------------ */
/* Spatial hash and mirror symmetry                                   */
/* ------------------------------------------------------------------ */

interface Hash {
  cell: number
  map: Map<string, Pt[]>
}

function buildHash(pts: readonly Pt[], cell: number): Hash {
  const h: Hash = { cell, map: new Map() }
  for (const p of pts) {
    const key = `${Math.floor(p[0] / cell)}_${Math.floor(p[1] / cell)}`
    let bucket = h.map.get(key)
    if (!bucket) h.map.set(key, (bucket = []))
    bucket.push(p)
  }
  return h
}

function hasNear(h: Hash, x: number, y: number, tol: number): boolean {
  const cx = Math.floor(x / h.cell)
  const cy = Math.floor(y / h.cell)
  for (let i = -1; i <= 1; i++) {
    for (let j = -1; j <= 1; j++) {
      const b = h.map.get(`${cx + i}_${cy + j}`)
      if (!b) continue
      for (const p of b) if (dist(x, y, p[0], p[1]) <= tol) return true
    }
  }
  return false
}

/** The fraction of points whose mirror image — about x = c (`v`) or y = c (`h`) — has a counterpart within tol. */
export function symmetryScore(pts: readonly Pt[], axis: 'v' | 'h', c: number, tol: number): number {
  if (pts.length < 8) return 0
  const h = buildHash(pts, Math.max(tol * 2, 1))
  let hit = 0
  for (const p of pts) {
    const mx = axis === 'v' ? 2 * c - p[0] : p[0]
    const my = axis === 'v' ? p[1] : 2 * c - p[1]
    if (hasNear(h, mx, my, tol)) hit++
  }
  return hit / pts.length
}

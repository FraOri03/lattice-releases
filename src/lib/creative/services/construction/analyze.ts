import {
  arcFromBezSeg,
  bezSamples,
  circleRMS,
  cluster1D,
  clusterSegments,
  dist,
  estimateModule,
  estimateSemanticModule,
  fitCircleLSQ,
  mergeArcPair,
  snapCircleIfCoherent,
  symmetryScore,
  type ArcFit,
  type CircleCandidate,
  type Cluster,
  type LineCluster,
  type Pt,
  type StraightSeg,
} from './geom.js'
import type { Bounds, Box, ComponentBox, CurvePath, CurveSeg, ShapeRecord } from './items.js'
import type { ConstructionGrid } from './grid.js'

/**
 * The construction analysis (26.17) — Logo Construction's `lc-analyze.jsx`:
 * a snapshot in, a construction model out, as plain data.
 *
 * Every tolerance is relative to the artwork's diagonal, so a 24-unit icon and
 * a 2,000-point poster logo come out comparable. What it finds:
 *
 * - **axes** — the coordinates anchors and curve extrema cluster on, primary
 *   and secondary;
 * - **diagonals** — straight segments that share an oblique line;
 * - **circles and arcs** — each curved segment tested as an arc on its own,
 *   adjacent arcs of one circle merged, a circle reported only for a long
 *   enough visible arc (the plugin's fix for the circle that floated above an
 *   arch);
 * - **ellipses**, rotated ones included — fitted on consecutive segments,
 *   validated in geometric distance and by their tangents;
 * - **tangents** and **key points** where the circles and the axes meet;
 * - **symmetry** about the box's centre;
 * - **the x unit** — a module most widths and gaps are whole or half
 *   multiples of — with the dimensions written in it, or none at all where the
 *   spacing is irregular: never a decorative grid;
 * - **proportions** between the primary lines that are a familiar ratio.
 */

export type Density = 'minimal' | 'balanced' | 'detailed'
export type QuoteMode = 'essential' | 'detailed'

export interface DensitySettings {
  minSupport: number
  maxPrimary: number
  maxSecondary: number
  maxDiagonals: number
  diagMinSupport: number
  maxCircles: number
  keyPointCap: number
  minArcSpanDeg: number
}

export const DENSITY: Record<Density, DensitySettings> = {
  minimal: { minSupport: 4, maxPrimary: 4, maxSecondary: 3, maxDiagonals: 4, diagMinSupport: 3, maxCircles: 5, keyPointCap: 12, minArcSpanDeg: 45 },
  balanced: { minSupport: 3, maxPrimary: 8, maxSecondary: 8, maxDiagonals: 8, diagMinSupport: 2, maxCircles: 12, keyPointCap: 30, minArcSpanDeg: 30 },
  detailed: { minSupport: 2, maxPrimary: 14, maxSecondary: 18, maxDiagonals: 14, diagMinSupport: 2, maxCircles: 24, keyPointCap: 80, minArcSpanDeg: 20 },
}

/** Recurring design ratios the proportion annotator looks for. */
const RATIOS = [
  { v: 1.0, label: '1 : 1' },
  { v: 2.0, label: '1 : 2' },
  { v: 1.5, label: '2 : 3' },
  { v: 4 / 3, label: '3 : 4' },
  { v: 1.618, label: '1 : φ' },
  { v: 1.4142, label: '1 : √2' },
]
const RATIO_TOL = 0.04

/** What the analysis is asked to find. */
export interface ConstructionShow {
  axes: boolean
  diagonals: boolean
  circles: boolean
  ellipses: boolean
  tangents: boolean
  intersections: boolean
  bbox: boolean
  proportions: boolean
  handles: boolean
  modularGrid: boolean
  spacingRuler: boolean
}

export const EVERYTHING: ConstructionShow = {
  axes: true,
  diagonals: true,
  circles: true,
  ellipses: true,
  tangents: true,
  intersections: true,
  bbox: true,
  proportions: true,
  handles: true,
  modularGrid: true,
  spacingRuler: true,
}

export interface AnalysisSettings {
  /** 0.2 – 2: a multiplier on the scale-relative base tolerance. */
  tolerance: number
  density: Density
  quoteMode?: QuoteMode
  show: ConstructionShow
}

/** A diagonal: a line with the evidence for it, and — from the regularizer — its role. */
export interface DiagonalLine extends LineCluster {
  angleScatter?: number
  offsetScatter?: number
  pathCount?: number
  componentCount?: number
  familyId?: number
  score?: number
  confidence?: number
  ambiguous?: boolean
  evidenceClass?: 'ambiguous' | 'reliable' | 'reviewed'
  role?: 'primary' | 'secondary' | 'local'
  drawMode?: 'full' | 'local'
}

export interface EllipseFit {
  cx: number
  cy: number
  rx: number
  ry: number
  /** The major axis's angle, radians, y up. */
  rotation: number
  rms?: number
  maxError?: number
  span?: number
  samples?: Pt[]
  confidence?: number
  kind?: 'full' | 'arc'
  structuralHalf?: boolean
  pathId?: number
  componentId?: number
  segIds?: number[]
}

export interface ModuleInfo {
  size: number
  origin: number
  end: number
  ticks: number
  widthUnits: number
  widthLabel: string
  remainder: number
  /** Too many squares to read: one measured rectangle instead. */
  compact: boolean
  /** Ticks that fall on a real edge or axis. */
  anchored: boolean[]
  hits: number
  total: number
  confidence: number
}

export interface SpacingMark {
  from: number
  to: number
  label: string
  units: number
  kind: 'width' | 'gap'
  ambiguous: boolean
  confidence: number
  count?: number
  familyCode?: string
  displayLabel?: string
}

export interface VerticalMetric {
  kind: 'total' | 'body' | 'asc' | 'desc'
  from: number
  to: number
  units: number
  label: string
  priority: number
  approximate: boolean
}

export interface Proportion {
  axis: 'x' | 'y'
  aFrom: number
  aTo: number
  bFrom: number
  bTo: number
  label: string
  edge: number
}

export interface Tangent {
  x: number
  y: number
  axis: 'v' | 'h'
}

export interface LineSet {
  primary: Cluster[]
  secondary: Cluster[]
}

export interface ConstructionModel {
  bounds: Bounds
  diag: number
  tolBase: number
  /** How far construction lines run past the artwork. */
  ext: number
  center: Pt
  vLines: LineSet
  hLines: LineSet
  diagonals: DiagonalLine[]
  circles: CircleCandidate[]
  ellipses: EllipseFit[]
  tangents: Tangent[]
  keyPoints: Pt[]
  symmetry: { v: boolean; h: boolean }
  proportions: Proportion[]
  module: ModuleInfo | null
  spacing: SpacingMark[]
  verticalMetrics: VerticalMetric[]
  /** Computed for the dimensions, not drawn. */
  moduleHidden?: boolean
  handles?: { a: Pt; h: Pt }[]
  componentBoxes?: ComponentBox[]
  /** A geometrized copy's grid, drawn as lines: where its squares would be too many to draw one by one. */
  constructionGrid?: ConstructionGrid
  /** The same grid drawn as its squares, on a geometrized copy's board. */
  constructionSquares?: ConstructionGrid
  /** The rectangle a diagonal drawn in full is clipped to. */
  diagonalClip?: ConstructionGrid
  /** A copy's radii in squares of its grid, each where its circle's centre is. */
  radii?: { at: Pt; text: string }[]
}

/** What the geometrizer finds in an artwork as it is drawn: exact where the analysis of its anchors is a guess. */
export interface Recognised {
  circles: CircleCandidate[]
  ellipses: EllipseFit[]
  diagonals: DiagonalLine[]
  symmetry: { v: boolean; h: boolean }
}

/** What `build` reads of a snapshot: a test can hand it no more than that. */
export interface AnalysisSnapshot {
  anchors: Pt[]
  extrema: Pt[]
  straightSegs: StraightSeg[]
  shapes: ShapeRecord[]
  curvePaths?: CurvePath[]
  unitBoxes?: Box[]
  bounds: Bounds | null
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

/** A grid line that repeats a box edge or a centre axis — those are always drawn, styled their own way. */
function isReserved(val: number, reserved: readonly number[], tol: number): boolean {
  for (const r of reserved) if (Math.abs(val - r) <= tol) return true
  return false
}

function pickAxisLines(clusters: readonly Cluster[], reserved: readonly number[], tol: number, D: DensitySettings): LineSet {
  const cand: Cluster[] = []
  for (const c of clusters) if (c.count >= D.minSupport && !isReserved(c.val, reserved, tol)) cand.push(c)
  cand.sort((a, b) => b.count - a.count)
  const primary: Cluster[] = []
  const secondary: Cluster[] = []
  for (const c of cand) {
    if (primary.length < D.maxPrimary && c.count > D.minSupport) primary.push(c)
    else if (secondary.length < D.maxSecondary) secondary.push(c)
  }
  return { primary, secondary }
}

/** A circle added unless a near-identical one is there; of two, the one covering more visible arc stays. */
function pushCircleDeduped(list: CircleCandidate[], c: CircleCandidate, absTol: number): void {
  for (let i = 0; i < list.length; i++) {
    const tol = Math.max(absTol * 2, list[i].r * 0.05)
    if (Math.abs(list[i].cx - c.cx) < tol && Math.abs(list[i].cy - c.cy) < tol && Math.abs(list[i].r - c.r) < tol) {
      if ((c.span || 0) > (list[i].span || 0)) list[i] = c
      return
    }
  }
  list.push(c)
}

/**
 * The arc pipeline: every curved segment densely sampled and tested as an arc
 * on its own; adjacent compatible arcs along a path merged by a refit over
 * both. Points of different curves never share a fit, and a circle is only
 * reported for a real, long enough visible arc.
 */
function detectArcs(snap: AnalysisSnapshot, tolBase: number, D: DensitySettings, diag: number, circles: CircleCandidate[]): void {
  const minR = Math.max(tolBase * 2, diag * 0.015)
  const maxR = diag * 0.75
  const minSpan = (D.minArcSpanDeg * Math.PI) / 180
  for (const cp of snap.curvePaths || []) {
    // per-segment arcs, in path order (null: not circular)
    const segArcs: ({ arc: ArcFit; idx: number } | null)[] = cp.segs.map((sg) => {
      const a = arcFromBezSeg(sg.p0, sg.h1, sg.h2, sg.p3, tolBase)
      return a ? { arc: a, idx: sg.i } : null
    })

    // chain-merge the arcs of consecutive segments
    const chains: ArcFit[] = []
    let cur: ArcFit | null = null
    let prevIdx = -2
    for (const sa of segArcs) {
      if (!sa) {
        cur = null
        prevIdx = -2
        continue
      }
      if (cur !== null && sa.idx === prevIdx + 1) {
        const m = mergeArcPair(cur, sa.arc, tolBase)
        if (m) {
          m.segIds = (cur.segIds || []).concat([sa.idx])
          chains[chains.length - 1] = m
          cur = m
          prevIdx = sa.idx
          continue
        }
      }
      cur = sa.arc
      cur.segIds = [sa.idx]
      chains.push(cur)
      prevIdx = sa.idx
    }
    // on a closed path the last and the first chains may be one circle
    const first = segArcs[0]
    const last = segArcs[segArcs.length - 1]
    if (cp.closed && chains.length > 1 && first && last && first.idx === 0 && last.idx === cp.nSegs - 1) {
      const m = mergeArcPair(chains[chains.length - 1], chains[0], tolBase)
      if (m) {
        m.segIds = (chains[chains.length - 1].segIds || []).concat(chains[0].segIds || [])
        chains[0] = m
        chains.length = chains.length - 1
      }
    }

    for (const c of chains) {
      if (c.r < minR || c.r > maxR) continue
      if (c.span < minSpan) continue
      c.kind = c.span >= (Math.PI * 5) / 3 ? 'full' : 'arc' // ≥ 300°
      // provenance, so the regularizer cannot merge disconnected components into one primitive
      c.pathId = cp.pathId
      c.componentId = cp.componentId
      pushCircleDeduped(circles, c, tolBase)
    }
  }
}

/** A principal-axis ellipse over a whole closed curve — rotated ones included. */
function fitEllipsePCA(pts: readonly Pt[], minR: number): EllipseFit | null {
  if (!pts || pts.length < 6) return null
  let mx = 0
  let my = 0
  for (const p of pts) {
    mx += p[0]
    my += p[1]
  }
  mx /= pts.length
  my /= pts.length
  let xx = 0
  let xy = 0
  let yy = 0
  for (const p of pts) {
    const dx = p[0] - mx
    const dy = p[1] - my
    xx += dx * dx
    xy += dx * dy
    yy += dy * dy
  }
  let angle = 0.5 * Math.atan2(2 * xy, xx - yy)
  let ca = Math.cos(angle)
  let sa = Math.sin(angle)
  let minU = Infinity
  let maxU = -Infinity
  let minV = Infinity
  let maxV = -Infinity
  for (const p of pts) {
    const dx = p[0] - mx
    const dy = p[1] - my
    const u = dx * ca + dy * sa
    const v = -dx * sa + dy * ca
    if (u < minU) minU = u
    if (u > maxU) maxU = u
    if (v < minV) minV = v
    if (v > maxV) maxV = v
  }
  const cu = (minU + maxU) / 2
  const cv = (minV + maxV) / 2
  const cx = mx + cu * ca - cv * sa
  const cy = my + cu * sa + cv * ca
  let rx = (maxU - minU) / 2
  let ry = (maxV - minV) / 2
  if (rx < ry) {
    const tmp = rx
    rx = ry
    ry = tmp
    angle += Math.PI / 2
  }
  if (rx < minR || ry < minR || rx / Math.max(ry, 0.0001) > 12) return null
  ca = Math.cos(angle)
  sa = Math.sin(angle)
  let sumErr = 0
  let maxErr = 0
  for (const p of pts) {
    const dx = p[0] - cx
    const dy = p[1] - cy
    const u = dx * ca + dy * sa
    const v = -dx * sa + dy * ca
    const eq = (u * u) / (rx * rx) + (v * v) / (ry * ry)
    const err = Math.abs(eq - 1)
    sumErr += err
    if (err > maxErr) maxErr = err
  }
  if (sumErr / pts.length > 0.065 || maxErr > 0.18) return null
  return { cx, cy, rx, ry, rotation: angle, confidence: Math.max(0, 1 - sumErr / pts.length / 0.065) }
}

/** A small dense linear system, solved with partial pivoting. */
function solveN(a: number[][], b: number[]): number[] | null {
  const n = b.length
  const x: number[] = []
  for (let i = 0; i < n; i++) a[i] = a[i].slice(0).concat([b[i]])
  for (let i = 0; i < n; i++) {
    let pivot = i
    let best = Math.abs(a[i][i])
    for (let j = i + 1; j < n; j++) {
      if (Math.abs(a[j][i]) > best) {
        best = Math.abs(a[j][i])
        pivot = j
      }
    }
    if (best < 1e-10) return null
    if (pivot !== i) {
      const tmp = a[i]
      a[i] = a[pivot]
      a[pivot] = tmp
    }
    for (let j = i + 1; j < n; j++) {
      const f = a[j][i] / a[i][i]
      for (let k = i; k <= n; k++) a[j][k] -= f * a[i][k]
    }
  }
  for (let i = n - 1; i >= 0; i--) {
    let tmp = a[i][n]
    for (let j = i + 1; j < n; j++) tmp -= a[i][j] * x[j]
    x[i] = tmp / a[i][i]
  }
  return x
}

function ellipsePointError(e: EllipseFit, p: Pt): number {
  const dx = p[0] - e.cx
  const dy = p[1] - e.cy
  const ca = Math.cos(e.rotation)
  const sa = Math.sin(e.rotation)
  const u = dx * ca + dy * sa
  const v = -dx * sa + dy * ca
  const q = Math.sqrt((u * u) / (e.rx * e.rx) + (v * v) / (e.ry * e.ry))
  return Math.abs(q - 1) * Math.min(e.rx, e.ry)
}

function ellipseAngularSpan(pts: readonly Pt[], e: EllipseFit): number {
  const ca = Math.cos(e.rotation)
  const sa = Math.sin(e.rotation)
  let dx = pts[0][0] - e.cx
  let dy = pts[0][1] - e.cy
  let prev = Math.atan2((-dx * sa + dy * ca) / e.ry, (dx * ca + dy * sa) / e.rx)
  let span = 0
  for (let i = 1; i < pts.length; i++) {
    dx = pts[i][0] - e.cx
    dy = pts[i][1] - e.cy
    const u = dx * ca + dy * sa
    const v = -dx * sa + dy * ca
    const a = Math.atan2(v / e.ry, u / e.rx)
    let d = a - prev
    while (d > Math.PI) d -= Math.PI * 2
    while (d < -Math.PI) d += Math.PI * 2
    span += Math.abs(d)
    prev = a
  }
  return span
}

/**
 * An algebraic conic fit, normalised before solving and validated in
 * geometric distance — more accurate than the principal-axis fit for the
 * non-uniform samples of Bézier curves, and it takes long partial arcs too.
 */
function fitEllipseConic(pts: readonly Pt[], minR: number, absTol: number): EllipseFit | null {
  if (!pts || pts.length < 8) return null
  let mx = 0
  let my = 0
  for (const p of pts) {
    mx += p[0]
    my += p[1]
  }
  mx /= pts.length
  my /= pts.length
  let scale = 0
  for (const p of pts) {
    const dx = p[0] - mx
    const dy = p[1] - my
    scale += Math.sqrt(dx * dx + dy * dy)
  }
  scale /= pts.length
  if (scale < minR * 0.25) return null

  const ata: number[][] = []
  const atb: number[] = []
  for (let i = 0; i < 5; i++) {
    ata[i] = [0, 0, 0, 0, 0]
    atb[i] = 0
  }
  for (const p of pts) {
    const dx = (p[0] - mx) / scale
    const dy = (p[1] - my) / scale
    const row = [dx * dx, dx * dy, dy * dy, dx, dy]
    for (let j = 0; j < 5; j++) {
      atb[j] += row[j]
      for (let k = 0; k < 5; k++) ata[j][k] += row[j] * row[k]
    }
  }
  const sol = solveN(ata, atb)
  if (!sol) return null
  const [A, B, C, D, E] = sol
  const det = 4 * A * C - B * B
  if (det <= 1e-8) return null
  const cnx = (B * E - 2 * C * D) / det
  const cny = (B * D - 2 * A * E) / det
  const fc = A * cnx * cnx + B * cnx * cny + C * cny * cny + D * cnx + E * cny - 1
  const disc = Math.sqrt((A - C) * (A - C) + B * B)
  const l1 = (A + C - disc) / 2
  const l2 = (A + C + disc) / 2
  if (l1 <= 1e-8 || l2 <= 1e-8 || fc >= -1e-8) return null
  const rx = Math.sqrt(-fc / l1) * scale
  const ry = Math.sqrt(-fc / l2) * scale
  if (rx < minR || ry < minR || rx / Math.max(ry, 0.0001) > 12) return null
  // the smaller eigenvalue's direction is the major axis
  let angle = 0.5 * Math.atan2(B, A - C)
  const ca = Math.cos(angle)
  const sa = Math.sin(angle)
  const qa = A * ca * ca + B * ca * sa + C * sa * sa
  const qb = A * sa * sa - B * ca * sa + C * ca * ca
  if (qa > qb) angle += Math.PI / 2
  const e: EllipseFit = { cx: mx + cnx * scale, cy: my + cny * scale, rx, ry, rotation: angle }
  let sumSq = 0
  let maxErr = 0
  for (const p of pts) {
    const err = ellipsePointError(e, p)
    sumSq += err * err
    if (err > maxErr) maxErr = err
  }
  e.rms = Math.sqrt(sumSq / pts.length)
  e.maxError = maxErr
  e.span = ellipseAngularSpan(pts, e)
  e.samples = pts.slice()
  const allowed = Math.max(absTol * 0.7, Math.min(rx, ry) * 0.012)
  if (e.rms > allowed || e.maxError > allowed * 2.5) return null
  e.confidence = clamp(1 - e.rms / Math.max(allowed, 0.0001), 0, 1) * clamp(e.span / Math.PI, 0.35, 1)
  return e
}

function ellipseTangentCoherent(e: EllipseFit, segs: readonly CurveSeg[]): boolean {
  const ca = Math.cos(e.rotation)
  const sa = Math.sin(e.rotation)
  const endpointOK = (p: Pt, t: Pt) => {
    const dx = p[0] - e.cx
    const dy = p[1] - e.cy
    const u = dx * ca + dy * sa
    const v = -dx * sa + dy * ca
    const nxL = u / (e.rx * e.rx)
    const nyL = v / (e.ry * e.ry)
    const nx = nxL * ca - nyL * sa
    const ny = nxL * sa + nyL * ca
    const tl = Math.sqrt(t[0] * t[0] + t[1] * t[1])
    const nl = Math.sqrt(nx * nx + ny * ny)
    if (tl < 1e-9 || nl < 1e-9) return false
    return Math.abs((t[0] * nx + t[1] * ny) / (tl * nl)) <= 0.12
  }
  for (const z of segs) {
    if (!endpointOK(z.p0, [z.h1[0] - z.p0[0], z.h1[1] - z.p0[1]])) return false
    if (!endpointOK(z.p3, [z.p3[0] - z.h2[0], z.p3[1] - z.h2[1]])) return false
  }
  return true
}

function ellipseChains(cp: CurvePath): CurveSeg[][] {
  const chains: CurveSeg[][] = []
  let cur: CurveSeg[] | null = null
  let prev = -2
  for (const sg of cp.segs) {
    if (cur && sg.i === prev + 1) cur.push(sg)
    else {
      cur = [sg]
      chains.push(cur)
    }
    prev = sg.i
  }
  if (cp.closed && chains.length > 1 && chains[0][0].i === 0) {
    const lastChain = chains[chains.length - 1]
    if (lastChain[lastChain.length - 1].i === cp.nSegs - 1) {
      chains[0] = lastChain.concat(chains[0])
      chains.length--
    }
  }
  return chains
}

function chainSamples(chain: readonly CurveSeg[]): Pt[] {
  const pts: Pt[] = []
  chain.forEach((sg, i) => {
    if (i === 0) pts.push(sg.p0)
    for (const s of bezSamples(sg.p0, sg.h1, sg.h2, sg.p3, 12)) pts.push(s)
    pts.push(sg.p3)
  })
  return pts
}

/**
 * The structural half-ellipse of many simplified trademarks: one cubic joining
 * opposite axis ends, its end tangents parallel and normal to the chord. In
 * that strongly constrained case the axes give the centre and both radii more
 * accurately than a conic extrapolated over one visible side.
 */
function fitSingleHalfEllipse(seg: CurveSeg, pts: readonly Pt[], minR: number, absTol: number): EllipseFit | null {
  const vx = seg.p3[0] - seg.p0[0]
  const vy = seg.p3[1] - seg.p0[1]
  const chord = Math.sqrt(vx * vx + vy * vy)
  if (chord < minR * 2) return null
  const ux = vx / chord
  const uy = vy / chord
  const nx = -uy
  const ny = ux
  let t0x = seg.h1[0] - seg.p0[0]
  let t0y = seg.h1[1] - seg.p0[1]
  let t1x = seg.p3[0] - seg.h2[0]
  let t1y = seg.p3[1] - seg.h2[1]
  const l0 = Math.sqrt(t0x * t0x + t0y * t0y)
  const l1 = Math.sqrt(t1x * t1x + t1y * t1y)
  if (l0 < 1e-9 || l1 < 1e-9) return null
  t0x /= l0
  t0y /= l0
  t1x /= l1
  t1y /= l1
  if (Math.abs(t0x * ux + t0y * uy) > 0.14 || Math.abs(t1x * ux + t1y * uy) > 0.14 || Math.abs(t0x * t1x + t0y * t1y) < 0.94) return null
  const cx = (seg.p0[0] + seg.p3[0]) / 2
  const cy = (seg.p0[1] + seg.p3[1]) / 2
  const chordR = chord / 2
  let perpR = 0
  for (const p of pts) {
    const proj = Math.abs((p[0] - cx) * nx + (p[1] - cy) * ny)
    if (proj > perpR) perpR = proj
  }
  if (perpR < minR) return null
  const e: EllipseFit =
    perpR >= chordR ? { cx, cy, rx: perpR, ry: chordR, rotation: Math.atan2(ny, nx) } : { cx, cy, rx: chordR, ry: perpR, rotation: Math.atan2(uy, ux) }
  let sumSq = 0
  let maxErr = 0
  for (const p of pts) {
    const err = ellipsePointError(e, p)
    sumSq += err * err
    if (err > maxErr) maxErr = err
  }
  e.rms = Math.sqrt(sumSq / pts.length)
  e.maxError = maxErr
  const allowed = Math.max(absTol * 0.5, Math.min(e.rx, e.ry) * 0.02)
  if (e.rms > allowed || e.maxError > allowed * 1.6) return null
  e.span = Math.PI
  e.samples = pts.slice()
  e.confidence = clamp(1 - e.rms / Math.max(allowed, 0.0001), 0, 1)
  e.structuralHalf = true
  return e
}

function pushEllipseDeduped(list: EllipseFit[], e: EllipseFit, absTol: number): void {
  for (let i = 0; i < list.length; i++) {
    const old = list[i]
    const cTol = Math.max(absTol * 2, old.ry * 0.04)
    const rTol = Math.max(absTol * 2, old.ry * 0.05)
    const da = Math.abs(Math.sin(old.rotation - e.rotation))
    if (dist(old.cx, old.cy, e.cx, e.cy) <= cTol && Math.abs(old.rx - e.rx) <= rTol && Math.abs(old.ry - e.ry) <= rTol && da <= 0.08) {
      if ((e.confidence || 0) > (old.confidence || 0)) list[i] = e
      return
    }
  }
  list.push(e)
}

function detectCircles(snap: AnalysisSnapshot, tolBase: number, D: DensitySettings, diag: number): { circles: CircleCandidate[]; ellipses: EllipseFit[] } {
  let circles: CircleCandidate[] = []
  const ellipses: EllipseFit[] = []
  const minR = Math.max(tolBase * 2, diag * 0.015)
  const maxR = diag * 0.75

  // the primary detector: arcs, segment by segment, on the real curves
  detectArcs(snap, tolBase, D, diag, circles)

  // elliptical arcs from consecutive real segments, not from a bounding box:
  // residual, coverage and end tangents keep a generic curved corner from
  // becoming a false construction ellipse
  const paths = snap.curvePaths || []
  const minEllipseSpan = (Math.max(50, D.minArcSpanDeg) * Math.PI) / 180
  for (const cp of paths) {
    for (const chain of ellipseChains(cp)) {
      if (chain.length < 1) continue
      const samples = chainSamples(chain)
      let ef = chain.length === 1 ? fitSingleHalfEllipse(chain[0], samples, minR, tolBase) : null
      if (!ef) ef = fitEllipseConic(samples, minR, tolBase)
      if (!ef || ef.rx > diag * 1.5 || ef.rx / ef.ry < 1.045) continue
      const span = ef.span ?? 0
      if (chain.length === 1 && !ef.structuralHalf) {
        const strictSingle = Math.max(tolBase * 0.3, ef.ry * 0.004)
        if (span < (Math.PI * 4) / 9 || (ef.rms ?? 0) > strictSingle || (ef.maxError ?? 0) > strictSingle * 2.2) continue
      } else if (span < minEllipseSpan) continue
      if (!ellipseTangentCoherent(ef, chain)) continue
      ef.kind = span >= (Math.PI * 5) / 3 ? 'full' : 'arc'
      ef.pathId = cp.pathId
      ef.componentId = cp.componentId
      ef.segIds = chain.map((s) => s.i)
      pushEllipseDeduped(ellipses, ef, tolBase)
    }
  }

  // closed, all-curved shapes: a whole-outline circle as a backstop, and an
  // oriented ellipse where nothing tested the path segment by segment
  for (const shape of snap.shapes) {
    if (!shape.allCurved || shape.fitPts.length < 6) continue
    const fit: CircleCandidate | null = fitCircleLSQ(shape.fitPts)
    if (fit && fit.r >= minR && fit.r <= maxR && circleRMS(shape.fitPts, fit) <= Math.max(tolBase, fit.r * 0.02)) {
      fit.kind = 'full'
      fit.span = Math.PI * 2
      fit.samples = shape.fitPts
      fit.pathId = shape.pathId
      fit.componentId = shape.componentId
      pushCircleDeduped(circles, fit, tolBase)
      continue
    }
    if (ellipses.some((e) => e.pathId === shape.pathId)) continue
    // a real path was already tested segment by segment: when that stricter
    // conic failed, the looser principal-axis fit does not resurrect it
    if (paths.some((p) => p.pathId === shape.pathId)) continue
    const ellipseFit = fitEllipsePCA(shape.fitPts, minR)
    if (ellipseFit) {
      ellipseFit.pathId = shape.pathId
      ellipseFit.componentId = shape.componentId
      ellipseFit.kind = 'full'
      pushEllipseDeduped(ellipses, ellipseFit, tolBase)
    }
  }

  // competing primitives compared on the same source segments: a quarter of
  // an eccentric ellipse can pass for a circle; the ellipse wins where it
  // explains those segments materially better (a full ellipse always does)
  if (ellipses.length && circles.length) {
    const kept: CircleCandidate[] = []
    for (const c of circles) {
      let suppress = false
      for (const e of ellipses) {
        if (e.pathId !== c.pathId) continue
        let overlap = e.kind === 'full'
        if (!overlap && e.segIds && c.segIds) overlap = e.segIds.some((s) => c.segIds!.includes(s))
        if (!overlap) continue
        const eNorm = (e.rms || 0) / Math.max(e.ry, 0.0001)
        const cNorm = (c.rms || 0) / Math.max(c.r, 0.0001)
        if (e.kind === 'full' || eNorm <= cNorm * 0.82 || (eNorm <= 0.004 && cNorm >= 0.006)) {
          suppress = true
          break
        }
      }
      if (!suppress) kept.push(c)
    }
    circles = kept
  }

  // circles that explain more visible curve first
  circles.sort((a, b) => {
    if (b.span !== a.span) return (b.span ?? 0) - (a.span ?? 0)
    return b.r - a.r
  })
  ellipses.sort((a, b) => {
    if ((b.confidence || 0) !== (a.confidence || 0)) return (b.confidence || 0) - (a.confidence || 0)
    return (b.span || 0) - (a.span || 0)
  })
  if (circles.length > D.maxCircles) circles.length = D.maxCircles
  if (ellipses.length > Math.ceil(D.maxCircles / 2)) ellipses.length = Math.ceil(D.maxCircles / 2)
  return { circles, ellipses }
}

/* ------------------------------------------------------------------ */
/* The x unit, and dimensions in it                                   */
/* ------------------------------------------------------------------ */

function medianNumber(values: readonly number[]): number {
  if (!values || !values.length) return 0
  const v = values.slice(0).sort((a, b) => a - b)
  const mid = Math.floor(v.length / 2)
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2
}

function quarterValue(q: number): number {
  return Math.round(q * 4) / 4
}

/** A count of x units as the plugin writes it: `2x`, `1/2x`, `27 1/2x`. */
export function formatQuarterX(value: number): string {
  const q = quarterValue(value)
  const whole = Math.floor(q + 0.0001)
  const part = Math.round((q - whole) * 4)
  if (part === 0) return `${whole}x`
  const frac = part === 1 ? '1/4' : part === 2 ? '1/2' : '3/4'
  return `${whole > 0 ? `${whole} ` : ''}${frac}x`
}

/**
 * The module from real geometry: unit widths and the gaps between units; with
 * fewer than two units, the steps between the primary vertical lines. If no
 * module explains 70 % of them, there is none — never a decorative grid.
 */
function detectModule(snap: AnalysisSnapshot, model: ConstructionModel, tolBase: number, diag: number): ModuleInfo | null {
  const spans: number[] = []
  const boxes = snap.unitBoxes || []
  if (boxes.length >= 2) {
    for (const box of boxes) {
      const w = box.r - box.l
      if (w > tolBase) spans.push(w)
    }
    for (let i = 0; i < boxes.length - 1; i++) {
      const w = boxes[i + 1].l - boxes[i].r
      if (w > tolBase) spans.push(w)
    }
  } else {
    const xs = [model.bounds[0], model.center[0], model.bounds[2]]
    for (const l of model.vLines.primary) xs.push(l.val)
    xs.sort((a, b) => a - b)
    for (let i = 0; i < xs.length - 1; i++) {
      const w = xs[i + 1] - xs[i]
      if (w > tolBase) spans.push(w)
    }
  }

  // the absolute floor is half tolBase: a whole tolBase lets small spans be
  // "explained" by accident and makes arbitrary grids
  const b = model.bounds
  const totalWidth = b[2] - b[0]
  // the half-unit search is gated by the integer estimator: with no coherent
  // integer cadence at all, quarter fitting can make an attractive, arbitrary system
  const legacy = estimateModule(spans, 0.035, Math.max(tolBase * 2, diag * 0.009), 12, tolBase * 0.5)
  if (!legacy) return null
  const est = estimateSemanticModule(spans, totalWidth, 0.035, Math.max(tolBase * 2, diag * 0.009), 32, tolBase * 0.5) ?? {
    size: legacy.size,
    hits: legacy.hits,
    total: legacy.total,
    widthUnits: quarterValue(totalWidth / legacy.size),
    confidence: legacy.hits / Math.max(1, legacy.total),
  }

  const widthUnits = est.widthUnits
  const ticks = Math.floor(widthUnits + 0.0001)
  if (widthUnits < 2 || widthUnits > 64) return null
  const compact = widthUnits > 32 || est.size < Math.max(6, diag * 0.008)

  // ticks on a real edge or axis are emphasised
  const anchorVals = [model.center[0]]
  for (const box of boxes) anchorVals.push(box.l, box.r)
  for (const l of model.vLines.primary) anchorVals.push(l.val)
  const anchored: boolean[] = []
  for (let k = 0; k <= ticks; k++) {
    const x = b[0] + k * est.size
    anchored[k] = isReserved(x, anchorVals, tolBase) || k === 0 || k === ticks
  }

  return {
    size: est.size,
    origin: b[0],
    end: b[2],
    ticks,
    widthUnits,
    widthLabel: formatQuarterX(widthUnits),
    remainder: widthUnits - ticks,
    compact,
    anchored,
    hits: est.hits,
    total: est.total,
    confidence: est.confidence,
  }
}

/** Height brackets in the x unit: the total, and the body, ascender and descender where the units say so. */
function buildVerticalMetrics(snap: AnalysisSnapshot, module: ModuleInfo, bounds: Bounds, tolBase: number, quoteMode: QuoteMode): VerticalMetric[] {
  const boxes = snap.unitBoxes || []
  const heights: number[] = []
  for (const box of boxes) {
    const bh = box.t - box.b
    if (bh > tolBase) heights.push(bh)
  }
  const medH = medianNumber(heights)
  const tops: number[] = []
  const bottoms: number[] = []
  if (medH > 0) {
    for (const box of boxes) {
      const bh = box.t - box.b
      if (Math.abs(bh - medH) <= medH * 0.28) {
        tops.push(box.t)
        bottoms.push(box.b)
      }
    }
  }
  const totalTop = bounds[1]
  const totalBottom = bounds[3]
  const bodyTop = tops.length >= 2 ? medianNumber(tops) : totalTop
  const bodyBottom = bottoms.length >= 2 ? medianNumber(bottoms) : totalBottom
  const out: VerticalMetric[] = []
  const add = (kind: VerticalMetric['kind'], from: number, to: number, priority: number) => {
    const uq = (to - from) / module.size
    if (uq < 0.5) return
    const snapped = quarterValue(uq)
    const approximate = Math.abs(uq - snapped) > 0.12
    if (quoteMode !== 'detailed' && approximate) return
    out.push({ kind, from, to, units: snapped, label: `${approximate ? '~' : ''}${formatQuarterX(snapped)}`, priority, approximate })
  }
  add('total', totalBottom, totalTop, 3)
  if (bodyTop - bodyBottom < totalTop - totalBottom - module.size * 0.5) {
    add('body', bodyBottom, bodyTop, 4)
    add('asc', bodyTop, totalTop, 2)
    add('desc', totalBottom, bodyBottom, 2)
  }
  return out
}

/** Width and gap brackets in the x unit; repeated ones share a family letter. */
function buildSpacing(snap: AnalysisSnapshot, module: ModuleInfo | null, tolBase: number, quoteMode: QuoteMode): SpacingMark[] {
  const candidates: SpacingMark[] = []
  const out: SpacingMark[] = []
  const boxes = snap.unitBoxes || []
  if (boxes.length < 2 || !module) return out

  const medH = medianNumber(boxes.map((box) => box.t - box.b))

  const measure = (span: number) => {
    const q = span / module.size
    const snapped = quarterValue(q)
    if (snapped < 0.5 || snapped > 32 || Math.abs(q - snapped) > Math.max(0.12, q * 0.035)) return null
    return { units: snapped, label: formatQuarterX(snapped), residual: Math.abs(q - snapped) }
  }

  for (let i = 0; i < boxes.length && candidates.length < 24; i++) {
    const bw = boxes[i].r - boxes[i].l
    const bh = boxes[i].t - boxes[i].b
    const wm = measure(bw)
    const bodyAligned = medH <= 0 || Math.abs(bh - medH) <= medH * 0.38
    if (wm)
      candidates.push({
        from: boxes[i].l,
        to: boxes[i].r,
        label: wm.label,
        units: wm.units,
        kind: 'width',
        ambiguous: bh > medH * 1.75 || !bodyAligned,
        confidence: bodyAligned ? 0.9 : 0.55,
      })
    if (i < boxes.length - 1) {
      const g = boxes[i + 1].l - boxes[i].r
      if (g > tolBase && candidates.length < 24) {
        const gm = measure(g)
        if (gm)
          candidates.push({
            from: boxes[i].r,
            to: boxes[i + 1].l,
            label: gm.label,
            units: gm.units,
            kind: 'gap',
            ambiguous: gm.units > 6,
            confidence: gm.units <= 4 ? 0.95 : 0.7,
          })
      }
    }
  }

  const rawCounts = new Map<string, number>()
  for (const c of candidates) {
    const key = `${c.kind}|${c.label}`
    rawCounts.set(key, (rawCounts.get(key) ?? 0) + 1)
  }
  for (const c of candidates) {
    const key = `${c.kind}|${c.label}`
    if (quoteMode !== 'detailed' && (c.ambiguous || (c.kind === 'width' && (rawCounts.get(key) ?? 0) < 2 && c.units > 12))) continue
    out.push(c)
    if (out.length >= (quoteMode === 'detailed' ? 16 : 10)) break
  }

  const counts = new Map<string, number>()
  const codes = new Map<string, string>()
  let widthFamily = 0
  let gapFamily = 0
  for (const s of out) {
    const key = `${s.kind}|${s.label}`
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  for (const s of out) {
    const key = `${s.kind}|${s.label}`
    s.count = counts.get(key)
    if ((s.count ?? 0) > 1) {
      if (!codes.has(key)) {
        if (s.kind === 'gap') {
          codes.set(key, gapFamily === 0 ? 'S' : `S${gapFamily + 1}`)
          gapFamily++
        } else {
          codes.set(key, String.fromCharCode(65 + widthFamily))
          widthFamily++
        }
      }
      s.familyCode = codes.get(key)
      s.displayLabel = codes.get(key)
    } else s.displayLabel = s.label
  }
  return out
}

function detectDiagonals(snap: AnalysisSnapshot, tolBase: number, D: DensitySettings, diag: number): DiagonalLine[] {
  const segs: StraightSeg[] = []
  const minLen = Math.max(tolBase * 2, diag * 0.03)
  // near-horizontal or vertical: the grid's business
  const AXIS_EPS = (3 * Math.PI) / 180
  for (const s of snap.straightSegs) {
    if (dist(s.x1, s.y1, s.x2, s.y2) < minLen) continue
    let ang = Math.atan2(s.y2 - s.y1, s.x2 - s.x1)
    if (ang < 0) ang += Math.PI
    if (ang < AXIS_EPS || Math.abs(ang - Math.PI / 2) < AXIS_EPS || ang > Math.PI - AXIS_EPS) continue
    segs.push(s)
  }
  const lines = clusterSegments(segs, (2.5 * Math.PI) / 180, tolBase * 1.5)
  const keep = lines.filter((l) => l.segCount >= D.diagMinSupport || l.support >= diag * 0.25)
  keep.sort((a, b) => b.support - a.support)
  if (keep.length > D.maxDiagonals) keep.length = D.maxDiagonals
  return keep
}

function detectTangents(circles: readonly CircleCandidate[], vVals: readonly number[], hVals: readonly number[], tolBase: number): Tangent[] {
  const out: Tangent[] = []
  for (const c of circles) {
    for (const v of vVals) if (Math.abs(Math.abs(v - c.cx) - c.r) <= tolBase * 0.8) out.push({ x: v, y: c.cy, axis: 'v' })
    for (const h of hVals) if (Math.abs(Math.abs(h - c.cy) - c.r) <= tolBase * 0.8) out.push({ x: c.cx, y: h, axis: 'h' })
  }
  if (out.length > 40) out.length = 40
  return out
}

function detectKeyPoints(snap: AnalysisSnapshot, vVals: readonly number[], hVals: readonly number[], tolBase: number, cap: number): Pt[] {
  const out: Pt[] = []
  const seen = new Set<string>()
  const pts = snap.anchors.concat(snap.extrema)
  const tol = tolBase * 0.8
  for (let i = 0; i < pts.length && out.length < cap; i++) {
    const p = pts[i]
    const foundV = vVals.find((v) => Math.abs(p[0] - v) <= tol)
    if (foundV === undefined) continue
    const foundH = hVals.find((h) => Math.abs(p[1] - h) <= tol)
    if (foundH === undefined) continue
    const key = `${Math.round(foundV * 10)}_${Math.round(foundH * 10)}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push([foundV, foundH])
  }
  return out
}

/** Neighbouring spans between the sorted primary lines (box edges included) that are a familiar ratio. */
function detectProportions(lineVals: readonly number[], axis: 'x' | 'y', edgePos: number): Proportion[] {
  const spans: { from: number; to: number; w: number }[] = []
  for (let i = 0; i < lineVals.length - 1; i++) {
    const w = lineVals[i + 1] - lineVals[i]
    if (w > 0.5) spans.push({ from: lineVals[i], to: lineVals[i + 1], w })
  }
  const out: Proportion[] = []
  for (let i = 0; i < spans.length - 1 && out.length < 3; i++) {
    const a = spans[i]
    const b = spans[i + 1]
    const r = a.w > b.w ? a.w / b.w : b.w / a.w
    let best: (typeof RATIOS)[number] | null = null
    let bestErr = RATIO_TOL
    for (const ratio of RATIOS) {
      const err = Math.abs(r - ratio.v) / ratio.v
      if (err < bestErr) {
        bestErr = err
        best = ratio
      }
    }
    if (best) out.push({ axis, aFrom: a.from, aTo: a.to, bFrom: b.from, bTo: b.to, label: best.label, edge: edgePos })
  }
  return out
}

/** The base tolerance for a selection's diagonal and the person's multiplier: 0.6 % of it, clamped to 0.5 – 24. */
export function baseTolerance(diag: number, tolerance: number): number {
  return clamp(diag * 0.006 * tolerance, 0.5, 24)
}

/** The construction model of a snapshot, on what the geometrizer recognised when it is at hand, in a module that is known or else looked for. */
export function buildModel(snap: AnalysisSnapshot, cfg: AnalysisSettings, seen: Recognised | null = null, module?: ModuleInfo): ConstructionModel {
  // [L, T, R, B], y up: T above B
  const b: Bounds = snap.bounds ? [snap.bounds[0], snap.bounds[1], snap.bounds[2], snap.bounds[3]] : [0, 0, 0, 0]
  const w = b[2] - b[0]
  const h = b[1] - b[3]
  const diag = Math.sqrt(w * w + h * h)
  const tolBase = baseTolerance(diag, cfg.tolerance)
  const D = DENSITY[cfg.density] || DENSITY.balanced
  const quoteMode: QuoteMode = cfg.quoteMode || 'essential'

  const cx = (b[0] + b[2]) / 2
  const cy = (b[1] + b[3]) / 2
  const model: ConstructionModel = {
    bounds: b,
    diag,
    tolBase,
    ext: clamp(diag * 0.06, 12, 120),
    center: [cx, cy],
    vLines: { primary: [], secondary: [] },
    hLines: { primary: [], secondary: [] },
    diagonals: [],
    circles: [],
    ellipses: [],
    tangents: [],
    keyPoints: [],
    symmetry: { v: false, h: false },
    proportions: [],
    module: null,
    spacing: [],
    verticalMetrics: [],
  }

  // the grid: anchor and extremum coordinates, clustered — extrema count
  // twice, a curve's top or side being a rarer, stronger feature than an anchor
  const gridPts = snap.anchors.concat(snap.extrema).concat(snap.extrema)
  const xClusters = cluster1D(
    gridPts.map((p) => p[0]),
    tolBase,
  )
  const yClusters = cluster1D(
    gridPts.map((p) => p[1]),
    tolBase,
  )

  if (cfg.show.axes) {
    model.vLines = pickAxisLines(xClusters, [b[0], b[2], cx], tolBase, D)
    model.hLines = pickAxisLines(yClusters, [b[1], b[3], cy], tolBase, D)
  }

  if (cfg.show.diagonals) model.diagonals = seen ? seen.diagonals : detectDiagonals(snap, tolBase, D, diag)

  if (cfg.show.circles || cfg.show.ellipses) {
    const cd = seen ?? detectCircles(snap, tolBase, D, diag)
    model.circles = cfg.show.circles ? cd.circles : []
    model.ellipses = cfg.show.ellipses ? cd.ellipses : []
    // centres snapped to the clusters only where the snapped circle still explains the arc
    const snapTol = tolBase * 2
    if (!seen) model.circles = model.circles.map((c) => snapCircleIfCoherent(c, xClusters, yClusters, snapTol, tolBase))
  }

  // the drawn lines' positions, for tangents and key points
  const vVals = [cx, ...model.vLines.primary.map((l) => l.val), ...model.vLines.secondary.map((l) => l.val)]
  const hVals = [cy, ...model.hLines.primary.map((l) => l.val), ...model.hLines.secondary.map((l) => l.val)]

  if (cfg.show.tangents && model.circles.length > 0) model.tangents = detectTangents(model.circles, vVals, hVals, tolBase)
  if (cfg.show.intersections) model.keyPoints = detectKeyPoints(snap, vVals, hVals, tolBase, D.keyPointCap)

  // symmetry about the box's centre
  if (seen) model.symmetry = { ...seen.symmetry }
  else {
    const symPts = snap.anchors.concat(snap.extrema)
    if (symmetryScore(symPts, 'v', cx, tolBase * 1.5) >= 0.86) model.symmetry.v = true
    if (symmetryScore(symPts, 'h', cy, tolBase * 1.5) >= 0.86) model.symmetry.h = true
  }

  // the x unit's square grid and the dimensions in it
  if (cfg.show.modularGrid || cfg.show.spacingRuler) {
    model.module = module ?? detectModule(snap, model, tolBase, diag)
    // still computed when not drawn: the spacing labels use it
    if (!cfg.show.modularGrid) model.moduleHidden = true
    if (cfg.show.spacingRuler) model.spacing = buildSpacing(snap, model.module, tolBase, quoteMode)
    if (model.module) model.verticalMetrics = buildVerticalMetrics(snap, model.module, b, tolBase, quoteMode)
  }

  // proportions between the primary vertical and horizontal lines
  if (cfg.show.proportions) {
    const pv = [b[0], ...model.vLines.primary.map((l) => l.val), cx, b[2]].sort((p, q) => p - q)
    const ph = [b[3], ...model.hLines.primary.map((l) => l.val), cy, b[1]].sort((p, q) => p - q)
    // annotated below the artwork, and left of it
    model.proportions = [...detectProportions(pv, 'x', b[3]), ...detectProportions(ph, 'y', b[0])]
  }

  return model
}

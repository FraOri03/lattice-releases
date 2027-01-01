import { buildModel, DENSITY, EVERYTHING, formatQuarterX, type AnalysisSettings, type AnalysisSnapshot, type ConstructionModel, type DiagonalLine, type EllipseFit, type ModuleInfo, type Recognised } from './analyze.js'
import { dist, segToLine, type CircleCandidate, type Pt } from './geom.js'
import { MOST_SQUARES, type ConstructionGrid } from './grid.js'
import { cloneItem, type VectorItem, type VectorPath } from './items.js'
import { geometrize } from '../geometrizer/geometrize.js'
import type { Fidelity, Figure, GeometrizeOptions, GeometrizeResult, GridUsed, Part } from '../geometrizer/types.js'

/**
 * The geometrizer on a selection (26.21): the outlines of its items handed to
 * the engine together, so that one grid, one family of radii and one symmetry
 * hold across the whole mark, and what comes back put in a copy of the items.
 * `geometrizer/` is the engine; here is only what it needs to know of groups,
 * compounds, hidden parts and boards.
 */

export type Strength = Fidelity

/** `auto`: the mark's own module. A number: that many squares over its larger side. */
export type GridChoice = 'auto' | 16 | 32 | 64

export const GRID_CHOICES: readonly GridChoice[] = ['auto', 16, 32, 64]

export interface GeometrizeSettings {
  strength: Strength
  grid: GridChoice
  radii: GeometrizeOptions['radii']
  symmetry: boolean
  /** One unit of the document, in the items' coordinates. */
  unit?: number
}

export function defaultGeometrize(): GeometrizeSettings {
  return { strength: 'balanced', grid: 'auto', radii: 'module', symmetry: true }
}

/** The paths of a selection that are artwork: what is hidden, a guide or a clipping path is not. */
export function artwork(items: readonly VectorItem[]): VectorPath[] {
  const out: VectorPath[] = []
  const walk = (item: VectorItem) => {
    if (item.hidden) return
    if (item.kind === 'group') item.children.forEach(walk)
    else if (item.kind === 'compound') item.paths.forEach(walk)
    else if (item.kind === 'path' && !item.guides && !item.clipping && item.points.length > 1) out.push(item)
  }
  items.forEach(walk)
  return out
}

/** What is asked of the engine, with what a review decided. */
export function optionsOf(settings: GeometrizeSettings, review?: Pick<GeometrizeOptions, 'decisions' | 'keep' | 'force'>): Partial<GeometrizeOptions> {
  return { fidelity: settings.strength, grid: settings.grid, radii: settings.radii, symmetry: settings.symmetry, ...(settings.unit ? { unit: settings.unit } : {}), ...review }
}

/** A copy of the items with their outlines rebuilt: the same items, each path with its own anchors. */
export function rebuilt(items: readonly VectorItem[], result: GeometrizeResult): VectorItem[] {
  const copies = items.map((item) => cloneItem(item))
  artwork(copies).forEach((path, i) => {
    const o = result.outlines[i]
    if (!o || o.state === 'kept') return
    path.points = o.path.points
    path.closed = o.path.closed
  })
  return copies
}

export function gridOf(g: GridUsed): ConstructionGrid {
  return { step: g.size, cols: g.cols, rows: g.rows, x0: g.x0, y0: g.y0, x1: g.x0 + g.cols * g.size, y1: g.y0 + g.rows * g.size }
}

/* ------------------------------------------------------------------ */
/* What the result is made of, as a board draws it                     */
/* ------------------------------------------------------------------ */

const DEG = Math.PI / 180

const partsOf = (result: GeometrizeResult): Map<string, Part> => new Map(result.outlines.flatMap((o) => o.parts).map((p) => [p.id, p]))

const sameSpot = (a: Pt, b: Pt, tol: number) => dist(a[0], a[1], b[0], b[1]) <= tol

interface Round {
  circle: CircleCandidate
  /** How much of it the outline draws, in lengths and in radians. */
  length: number
  ruled: boolean
}

/** The circles the arcs are of, each once, those that draw most first. */
function circlesOf(figures: readonly Figure[], parts: ReadonlyMap<string, Part>, tol: number, most: number): Round[] {
  const out: Round[] = []
  for (const f of figures) {
    if ((f.kind !== 'arc' && f.kind !== 'circle') || !f.centre || !f.radius || f.radius > most) continue
    const span = f.kind === 'circle' ? Math.PI * 2 : Math.abs(f.sweep ?? 0) * DEG
    const same = out.find((r) => Math.abs(r.circle.r - f.radius!) <= tol && sameSpot([r.circle.cx, r.circle.cy], f.centre!, tol))
    const ruled = !parts.get(f.of)?.free
    if (same) {
      same.circle.span = Math.min(Math.PI * 2, (same.circle.span ?? 0) + span)
      same.length += span * f.radius
      same.ruled ||= ruled
      continue
    }
    out.push({ circle: { cx: f.centre[0], cy: f.centre[1], r: f.radius, span, kind: f.kind === 'circle' ? 'full' : 'arc', confidence: 1 }, length: span * f.radius, ruled })
  }
  return out.sort((a, b) => b.length - a.length)
}

function ellipsesOf(figures: readonly Figure[]): EllipseFit[] {
  return figures.flatMap((f) => (f.kind === 'ellipse' && f.centre && f.radii ? [{ cx: f.centre[0], cy: f.centre[1], rx: f.radii[0], ry: f.radii[1], rotation: (f.angle ?? 0) * DEG }] : []))
}

/** The lines the slanted sides lie on, each once. */
function slantsOf(figures: readonly Figure[], parts: ReadonlyMap<string, Part>, tol: number): (DiagonalLine & { ruled: boolean })[] {
  const out: (DiagonalLine & { ruled: boolean })[] = []
  for (const f of figures) {
    if (f.kind !== 'line' || !f.from || !f.to) continue
    const angle = f.angle ?? 0
    if (Math.abs(angle / 90 - Math.round(angle / 90)) * 90 < 0.05) continue
    const l = segToLine(f.from[0], f.from[1], f.to[0], f.to[1])
    const along = (p: Pt) => p[0] * Math.cos(l.theta) + p[1] * Math.sin(l.theta)
    const [a, b] = [along(f.from), along(f.to)].sort((p, q) => p - q)
    const ruled = !parts.get(f.of)?.free
    const same = out.find((d) => Math.abs(d.theta - l.theta) < 1e-4 && Math.abs(d.offset - l.offset) <= tol)
    if (same) {
      same.support += l.len
      same.segCount++
      same.minT = Math.min(same.minT, a)
      same.maxT = Math.max(same.maxT, b)
      same.ruled ||= ruled
    } else out.push({ theta: l.theta, offset: l.offset, support: l.len, segCount: 1, minT: a, maxT: b, confidence: 1, ruled })
  }
  return out.sort((a, b) => b.support - a.support)
}

/** Where a side passes into an arc, or an arc into another, without a corner. */
function touches(figures: readonly (readonly Figure[])[], tol: number): Pt[] {
  const out: Pt[] = []
  for (const list of figures) {
    list.forEach((f, i) => {
      const next = list[(i + 1) % list.length]
      if (!f.smooth || !f.to || next === f || (f.kind === 'line' && next.kind === 'line')) return
      if (!out.some((p) => sameSpot(p, f.to!, tol))) out.push(f.to)
    })
  }
  return out
}

/** Where the outline turns on a node of the grid: the points that place a copy. */
function nodesOf(figures: readonly Figure[], grid: ConstructionGrid, tol: number): Pt[] {
  const off = (v: number, from: number) => Math.abs((v - from) / grid.step - Math.round((v - from) / grid.step)) * grid.step
  const out: Pt[] = []
  for (const { to, smooth } of figures) {
    if (!to || smooth || off(to[0], grid.x0) > tol || off(to[1], grid.y0) > tol) continue
    if (!out.some((p) => sameSpot(p, to, tol))) out.push(to)
  }
  return out
}

/** What the engine recognises in the artwork as it is drawn, for the analysis; null when it cannot draw most of it. */
export function recognise(items: readonly VectorItem[], cfg: AnalysisSettings, diag: number): Recognised | null {
  const paths = artwork(items)
  const fidelity: Fidelity = cfg.tolerance < 0.7 ? 'conservative' : cfg.tolerance <= 1.5 ? 'balanced' : 'geometric'
  const result = geometrize(paths, { fidelity, rules: false })
  const length = (of: (o: GeometrizeResult['outlines'][number]) => boolean) => result.outlines.filter(of).reduce((s, o) => s + o.anchorsBefore, 0)
  if (length((o) => o.state === 'kept') * 2 > length(() => true)) return null
  const D = DENSITY[cfg.density]
  const figures = result.outlines.flatMap((o) => o.figures)
  const parts = partsOf(result)
  const tol = diag * 0.006
  const circles = circlesOf(figures, parts, tol, diag * 0.75)
    .filter((r) => (r.circle.span ?? 0) >= D.minArcSpanDeg * DEG && r.circle.r >= diag * 0.008)
    .slice(0, D.maxCircles)
  const slants = slantsOf(figures, parts, tol)
    .filter((d) => d.support >= diag * 0.06)
    .slice(0, D.maxDiagonals)
  const axis = (at: number) => result.symmetry.axes.some((a) => Math.abs(a - at) < 1)
  return {
    circles: circles.map((r, i) => ({ ...r.circle, priority: i < 6 ? 'primary' : 'secondary' })),
    ellipses: ellipsesOf(figures),
    diagonals: slants.map(({ ruled: _ruled, ...d }, i) => ({ ...d, role: i < 4 ? 'primary' : 'secondary', drawMode: 'local' })),
    symmetry: { v: axis(90), h: axis(0) || axis(180) },
  }
}

/** The most circles and lines a copy's board draws, and the most radii it writes, at each detail. */
const MOST: Record<AnalysisSettings['density'], { circles: number; lines: number; radii: number }> = {
  minimal: { circles: 12, lines: 8, radii: 6 },
  balanced: { circles: 48, lines: 24, radii: 16 },
  detailed: { circles: 160, lines: 80, radii: 40 },
}

/** A copy's grid as the module its rulers and dimensions count in. */
function moduleOf(grid: ConstructionGrid, width: number): ModuleInfo {
  const units = width / grid.step
  return {
    size: grid.step,
    origin: grid.x0,
    end: grid.x1,
    ticks: grid.cols,
    widthUnits: units,
    widthLabel: formatQuarterX(units),
    remainder: 0,
    compact: grid.cols > 32,
    anchored: [],
    hits: 1,
    total: 1,
    confidence: 1,
  }
}

/** Everything a copy's board can show: its grid, what its outlines are made of on it, and its measures in squares. */
export function boardModel(result: GeometrizeResult, snap: AnalysisSnapshot & Pick<ConstructionModel, 'handles'>, cfg: AnalysisSettings): ConstructionModel {
  const most = MOST[cfg.density]
  const grid = gridOf(result.grid)
  const [left, , right] = snap.bounds ?? [0, 0, 0, 0]
  const base = buildModel(snap, { ...cfg, show: EVERYTHING }, { circles: [], ellipses: [], diagonals: [], symmetry: { v: false, h: false } }, moduleOf(grid, right - left))
  const figures = result.outlines.map((o) => o.figures)
  const all = figures.flat()
  const parts = partsOf(result)
  const tol = base.diag * 1e-5
  const circles = circlesOf(all, parts, tol, base.diag).slice(0, most.circles)
  const slants = slantsOf(all, parts, tol).slice(0, most.lines)
  const [cx, cy] = result.symmetry.centre
  const model: ConstructionModel = {
    ...base,
    // what its sides line up on, under the axes it is symmetric about
    vLines: { primary: [], secondary: [...base.vLines.primary, ...base.vLines.secondary] },
    hLines: { primary: [], secondary: [...base.hLines.primary, ...base.hLines.secondary] },
    circles: circles.map((r): CircleCandidate => ({ ...r.circle, priority: !r.ruled ? 'local' : r.length > base.diag * 0.08 ? 'primary' : 'secondary' })),
    ellipses: ellipsesOf(all),
    diagonals: slants.map(({ ruled, ...d }): DiagonalLine => ({ ...d, role: ruled ? 'primary' : 'secondary', drawMode: ruled && d.support > base.diag * 0.12 ? 'full' : 'local' })),
    tangents: touches(figures, tol).map(([x, y]) => ({ x, y, axis: 'v' as const })),
    keyPoints: nodesOf(all, grid, tol).slice(0, DENSITY[cfg.density].keyPointCap),
    handles: snap.handles,
    diagonalClip: grid,
    symmetry: { v: false, h: false },
    ...(grid.cols * grid.rows > MOST_SQUARES ? { constructionGrid: grid } : { constructionSquares: grid }),
  }
  for (const a of result.symmetry.axes) {
    if (Math.abs(a - 90) < 1e-3) model.vLines.primary.push({ val: cx, count: 1 })
    else if (a < 1e-3 || a > 180 - 1e-3) model.hLines.primary.push({ val: cy, count: 1 })
    else {
      const l = segToLine(cx, cy, cx + Math.cos(a * DEG), cy + Math.sin(a * DEG))
      model.diagonals.push({ theta: l.theta, offset: l.offset, support: 0, segCount: 0, minT: 0, maxT: 0, role: 'secondary', drawMode: 'full' })
    }
  }
  // each radius once, in squares of the grid
  const said = new Set<string>()
  model.radii = circles.flatMap((r) => {
    const size = Math.round((r.circle.r / grid.step) * 100) / 100
    const text = `r ${size}x`
    if (said.has(text) || said.size >= most.radii) return []
    said.add(text)
    return [{ at: [r.circle.cx, r.circle.cy] as Pt, text }]
  })
  return model
}

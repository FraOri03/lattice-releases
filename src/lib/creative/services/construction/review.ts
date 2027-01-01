import { dist, type Pt } from './geom.js'
import type { ConstructionGrid } from './grid.js'
import { artwork, gridOf, optionsOf, type GeometrizeSettings } from './rebuild.js'
import type { VectorItem, VectorPath } from './items.js'
import { geometrize } from '../geometrizer/geometrize.js'
import type { Decision, GeometrizeResult, Kept, Part } from '../geometrizer/types.js'

/**
 * The guided review (26.17, on the geometrizer since 26.21): before a copy is
 * made, every line and arc it would be made of, with the rules each keeps.
 * The person leaves a part free of the grid, gives it a radius or an angle,
 * protects anchors that must not move or forces corners onto the grid; after
 * each decision the whole mark is solved again around it, so what the canvas
 * shows is what applying makes.
 *
 * The review is not in the document: its parts are a list in the panel and an
 * overlay on the canvas (`reviewOverlay`), so preparing, deciding and
 * cancelling leave nothing to undo and nothing a collaborator sees.
 */

export interface ReviewSession {
  settings: GeometrizeSettings
  /** The artwork's outlines as they were when the review was prepared. */
  paths: VectorPath[]
  decisions: Record<string, Decision>
  protectedPoints: Pt[]
  forcedPoints: Pt[]
  result: GeometrizeResult
  /** The parts in the order they are listed, which a decision does not change. */
  order: string[]
}

/** How a part stands: kept by rules, left to follow the source, or decided by hand. */
export type PartState = 'ruled' | 'free' | 'decided'

export interface ReviewPart {
  id: string
  /** Its number among those of its kind. */
  n: number
  kind: Part['kind']
  state: PartState
  /** Somebody took the rules off it. */
  released: boolean
  kept: Kept[]
  /** A radius in squares of the grid; a line's angle in degrees. */
  radius?: number
  angle?: number
  times: number
  off: number
}

const settled = (d: Decision | undefined) => !!d && [d.radius, d.x, d.y, d.angle].some((v) => v !== undefined)

function solve(s: Omit<ReviewSession, 'result' | 'order'>): GeometrizeResult {
  return geometrize(s.paths, optionsOf(s.settings, { decisions: s.decisions, keep: s.protectedPoints, force: s.forcedPoints }))
}

/** A review of the items' artwork, solved once with nothing decided. */
export function openReview(items: readonly VectorItem[], settings: GeometrizeSettings): ReviewSession {
  const start = { settings, paths: artwork(items), decisions: {} as Record<string, Decision>, protectedPoints: [] as Pt[], forcedPoints: [] as Pt[] }
  const result = solve(start)
  const parts = result.outlines.flatMap((o) => o.parts)
  // what no rule could be found for comes first: it is what there is to decide
  const order = [...parts.filter((p) => p.free), ...parts.filter((p) => !p.free)].map((p) => p.id)
  // what it was solved at is what it stays at: the parts keep their names
  return { ...start, settings: { ...settings, strength: result.fidelity }, result, order }
}

/** Are these still the outlines the review is of? */
export function reviewOf(session: ReviewSession, items: readonly VectorItem[]): boolean {
  const now = artwork(items)
  const same = (a: Pt, b: Pt) => dist(a[0], a[1], b[0], b[1]) < 1e-6
  return now.length === session.paths.length && now.every((p, i) => {
    const q = session.paths[i]
    return p.key === q.key && p.closed === q.closed && p.points.length === q.points.length && p.points.every((a, k) => same(a.anchor, q.points[k].anchor) && same(a.left, q.points[k].left) && same(a.right, q.points[k].right))
  })
}

export function reviewParts(session: ReviewSession): ReviewPart[] {
  const parts = new Map(session.result.outlines.flatMap((o) => o.parts).map((p) => [p.id, p]))
  const count = new Map<string, number>()
  const names = new Map<string, number>()
  for (const p of parts.values()) {
    count.set(p.kind, (count.get(p.kind) ?? 0) + 1)
    names.set(p.id, count.get(p.kind)!)
  }
  const size = session.result.grid.size
  return session.order.flatMap((id) => {
    const p = parts.get(id)
    if (!p) return []
    const d = session.decisions[id]
    const state: PartState = settled(d) ? 'decided' : p.free ? 'free' : 'ruled'
    return [{ id, n: names.get(id)!, kind: p.kind, state, released: !!d?.free, kept: p.kept, times: p.times, off: p.off, ...(p.radius ? { radius: p.radius / size } : {}), ...(p.kind === 'line' ? { angle: p.angle } : {}) }]
  })
}

/** Everything decided at once, and solved once. Returns the ids no part has. */
export function decideAll(session: ReviewSession, told: { decisions: Readonly<Record<string, Decision>>; keep: readonly Pt[]; force: readonly Pt[] }): string[] {
  const unknown = Object.keys(told.decisions).filter((id) => !session.order.includes(id))
  session.decisions = { ...told.decisions }
  session.protectedPoints = [...told.keep]
  session.forcedPoints = [...told.force]
  if (!unknown.length && (Object.keys(told.decisions).length || told.keep.length || told.force.length)) session.result = solve(session)
  return unknown
}

/** A part's decision, or none of them, and the mark solved again. */
export function decide(session: ReviewSession, id: string, decision: Decision | null): boolean {
  if (!session.order.includes(id)) return false
  const decisions = { ...session.decisions }
  if (decision) decisions[id] = decision
  else delete decisions[id]
  session.decisions = decisions
  session.result = solve(session)
  return true
}

/**
 * Selected source anchors recorded as protected (they will not move) or
 * forced (they go to the grid from farther away). An anchor is in one list at
 * most: recording it in one takes it out of the other. Returns how many were
 * added.
 */
export function captureAnchors(session: ReviewSession, mode: 'protect' | 'force', selected: readonly Pt[]): number {
  const grid = session.result.grid
  const tol = Math.max(0.05, grid.cols * grid.size * 0.0005)
  const at = (list: readonly Pt[], p: Pt) => list.findIndex((q) => dist(q[0], q[1], p[0], p[1]) <= tol)
  const target = mode === 'protect' ? session.protectedPoints : session.forcedPoints
  const other = mode === 'protect' ? session.forcedPoints : session.protectedPoints
  let added = 0
  for (const p of selected) {
    const idx = at(other, p)
    if (idx >= 0) other.splice(idx, 1)
    if (at(target, p) < 0) {
      target.push([p[0], p[1]])
      added++
    }
  }
  session.result = solve(session)
  return added
}

/* ------------------------------------------------------------------ */
/* What the canvas shows of a review                                   */
/* ------------------------------------------------------------------ */

export type ReviewMark =
  | { kind: 'line'; of: string; a: Pt; b: Pt; state: PartState }
  /** `from` and `sweep` in radians, counter-clockwise, y up. */
  | { kind: 'arc'; of: string; cx: number; cy: number; r: number; from: number; sweep: number; state: PartState }
  | { kind: 'ellipse'; of: string; cx: number; cy: number; rx: number; ry: number; rotation: number; state: PartState }
  | { kind: 'anchor'; at: Pt; r: number; decision: 'protected' | 'forced' }

export interface ReviewOverlay {
  grid: ConstructionGrid
  marks: ReviewMark[]
}

const DEG = Math.PI / 180

/** The review on the canvas: the grid, every line and arc of the copy where it will stand, and a dot on each anchor protected or forced. In engine coordinates, y up. */
export function reviewOverlay(session: ReviewSession): ReviewOverlay {
  const grid = gridOf(session.result.grid)
  const states = new Map(reviewParts(session).map((p) => [p.id, p.state]))
  const marks = session.result.outlines.flatMap((o) => o.figures).flatMap((f): ReviewMark[] => {
    const state = states.get(f.of) ?? 'ruled'
    if (f.kind === 'line') return f.from && f.to ? [{ kind: 'line', of: f.of, a: f.from, b: f.to, state }] : []
    if (!f.centre) return []
    const [cx, cy] = f.centre
    if (f.kind === 'ellipse') return f.radii ? [{ kind: 'ellipse', of: f.of, cx, cy, rx: f.radii[0], ry: f.radii[1], rotation: (f.angle ?? 0) * DEG, state }] : []
    if (!f.radius) return []
    const from = f.kind === 'arc' && f.from ? Math.atan2(f.from[1] - cy, f.from[0] - cx) : 0
    return [{ kind: 'arc', of: f.of, cx, cy, r: f.radius, from, sweep: f.kind === 'arc' ? (f.sweep ?? 0) * DEG : Math.PI * 2, state }]
  })
  const r = Math.max(1.5, (grid.x1 - grid.x0) / 320)
  for (const p of session.protectedPoints) marks.push({ kind: 'anchor', at: p, r, decision: 'protected' })
  for (const p of session.forcedPoints) marks.push({ kind: 'anchor', at: p, r, decision: 'forced' })
  return { grid, marks }
}

import type { ConstructionModel, DiagonalLine } from './analyze'
import { clipLineToRect, dist, lineEndpoints, type CircleCandidate, type Pt, type ReviewStatus } from './geom'
import type { ConstructionGrid, PrimitiveSummary, Strength } from './regularize'

/**
 * The guided review (26.17) — the review half of Logo Construction's
 * `host.jsx`: before a geometrized copy is made, the person sees every
 * candidate reference the engine would build it on — diagonals and circles,
 * the reliable ones and the ones that need a decision — confirms or excludes
 * each, and protects anchors that must not move or forces others onto the
 * grid. Applying makes the copy with exactly those decisions.
 *
 * In Illustrator the candidates were drawn on a layer to select with the
 * pointer, because a panel could not draw on the artboard. Here the review is
 * not in the document at all: the candidates are a list in the panel and an
 * overlay on the canvas (`reviewOverlay`), so preparing, deciding and
 * cancelling a review leaves nothing to undo and nothing a collaborator sees.
 */

export interface ReviewSession {
  strength: Strength
  divisions: 16 | 64
  grid: ConstructionGrid
  tolBase: number
  circles: CircleCandidate[]
  diagonals: DiagonalLine[]
  protectedPoints: Pt[]
  forcedPoints: Pt[]
  summary: PrimitiveSummary
}

export type ReviewDecision = ReviewStatus

/** Does a circle the result found match a reviewed candidate? */
export function reviewCircleMatch(c: CircleCandidate, candidate: CircleCandidate, tolBase: number): boolean {
  const tol = Math.max(tolBase * 2, candidate.r * 0.05)
  return dist(c.cx, c.cy, candidate.cx, candidate.cy) <= tol && Math.abs(c.r - candidate.r) <= tol
}

/**
 * The circles a reviewed geometrization builds on: an excluded one never;
 * once anything is confirmed, only what was confirmed; otherwise every
 * reliable candidate — an ambiguous one only if confirmed, which makes it
 * primary and certain.
 */
export function filterReviewCircles(circles: readonly CircleCandidate[], model: Pick<ConstructionModel, 'tolBase'>, session: Pick<ReviewSession, 'circles'>): CircleCandidate[] {
  const confirmed = session.circles.filter((c) => c.status === 'confirmed').length
  const out: CircleCandidate[] = []
  for (const c of circles) {
    const match = session.circles.find((candidate) => reviewCircleMatch(c, candidate, model.tolBase))
    const status: ReviewStatus = match?.status ?? 'candidate'
    if (status === 'rejected' || (confirmed > 0 && status !== 'confirmed') || (status !== 'confirmed' && c.ambiguous)) continue
    if (status === 'confirmed') {
      c.priority = 'primary'
      c.confidence = 1
      c.ambiguous = false
      c.evidenceClass = 'reviewed'
    }
    out.push(c)
  }
  return out
}

function angleDistance(a: number, b: number): number {
  const d = Math.abs(a - b)
  return d > Math.PI / 2 ? Math.PI - d : d
}

/** The diagonals a reviewed geometrization builds on, decided as the circles are. */
export function filterReviewDiagonals(lines: readonly DiagonalLine[], diag: number, session: Pick<ReviewSession, 'diagonals'>): DiagonalLine[] {
  const confirmed = session.diagonals.filter((d) => d.status === 'confirmed').length
  const out: DiagonalLine[] = []
  for (const line of lines) {
    let best = -1
    let score = Infinity
    session.diagonals.forEach((d, j) => {
      const s = angleDistance(line.theta, d.theta) * diag + Math.abs(line.offset - d.offset)
      if (s < score) {
        score = s
        best = j
      }
    })
    const rec = best >= 0 && score <= diag * 0.05 ? session.diagonals[best] : null
    const status: ReviewStatus = rec?.status ?? 'candidate'
    if (status === 'rejected' || (confirmed > 0 && status !== 'confirmed') || (status !== 'confirmed' && line.ambiguous)) continue
    if (status === 'confirmed') {
      line.role = 'primary'
      line.drawMode = 'full'
      line.confidence = 1
      line.ambiguous = false
      line.evidenceClass = 'reviewed'
    }
    out.push(line)
  }
  return out
}

/** Without a review: the reliable primitives only — ambiguous forms stay as they are. */
export function filterReliablePrimitives<T extends { ambiguous?: boolean; confidence?: number }>(list: readonly T[] | null | undefined): T[] {
  return (list || []).filter((p) => !p.ambiguous && (p.confidence === undefined || p.confidence >= 0.68))
}

function reviewPointIndex(list: readonly Pt[], p: Pt, tol: number): number {
  return list.findIndex((q) => dist(q[0], q[1], p[0], p[1]) <= tol)
}

/**
 * Selected source anchors recorded as protected (they will not move) or
 * forced (they go to the grid even where they are curved). An anchor is in
 * one list at most: recording it in one takes it out of the other. Returns
 * how many were added.
 */
export function captureAnchors(session: ReviewSession, mode: 'protect' | 'force', selected: readonly Pt[]): number {
  const tol = Math.max(0.05, (session.grid.x1 - session.grid.x0) * 0.0005)
  const target = mode === 'protect' ? session.protectedPoints : session.forcedPoints
  const other = mode === 'protect' ? session.forcedPoints : session.protectedPoints
  let added = 0
  for (const p of selected) {
    const idx = reviewPointIndex(other, p, tol)
    if (idx >= 0) other.splice(idx, 1)
    if (reviewPointIndex(target, p, tol) < 0) {
      target.push([p[0], p[1]])
      added++
    }
  }
  return added
}

/** One reference's decision. */
export function decide(session: ReviewSession, kind: 'circle' | 'diagonal', index: number, decision: ReviewDecision): boolean {
  const rec = kind === 'circle' ? session.circles[index] : session.diagonals[index]
  if (!rec) return false
  rec.status = decision
  return true
}

/* ------------------------------------------------------------------ */
/* What the canvas shows of a review                                   */
/* ------------------------------------------------------------------ */

export type ReviewMark =
  | { kind: 'line'; ref: { kind: 'diagonal'; index: number }; a: Pt; b: Pt; status: ReviewStatus; ambiguous: boolean }
  | { kind: 'circle'; ref: { kind: 'circle'; index: number }; cx: number; cy: number; r: number; status: ReviewStatus; ambiguous: boolean }
  | { kind: 'anchor'; at: Pt; r: number; decision: 'protected' | 'forced' }

export interface ReviewOverlay {
  grid: ConstructionGrid
  marks: ReviewMark[]
}

/**
 * The review as the plugin laid it out on its review layer: the locked square
 * grid, each diagonal across the grid (a full one) or just past its evidence,
 * each circle, and a dot on every protected or forced anchor. In engine
 * coordinates, y up.
 */
export function reviewOverlay(session: ReviewSession): ReviewOverlay {
  const marks: ReviewMark[] = []
  const grid = session.grid
  session.diagonals.forEach((d, index) => {
    const ep = d.drawMode === 'full' ? clipLineToRect(d, grid) : lineEndpoints(d, grid.step * 0.35)
    if (ep) marks.push({ kind: 'line', ref: { kind: 'diagonal', index }, a: ep[0], b: ep[1], status: d.status ?? 'candidate', ambiguous: !!d.ambiguous })
  })
  session.circles.forEach((c, index) => {
    marks.push({ kind: 'circle', ref: { kind: 'circle', index }, cx: c.cx, cy: c.cy, r: c.r, status: c.status ?? 'candidate', ambiguous: !!c.ambiguous })
  })
  const r = Math.max(1.5, (grid.x1 - grid.x0) / 320)
  for (const p of session.protectedPoints) marks.push({ kind: 'anchor', at: p, r, decision: 'protected' })
  for (const p of session.forcedPoints) marks.push({ kind: 'anchor', at: p, r, decision: 'forced' })
  return { grid, marks }
}

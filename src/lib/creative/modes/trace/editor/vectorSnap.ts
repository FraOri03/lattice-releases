import { applyToPoint } from '../../../object/transform'
import { nearestIsoPoint } from '../../../services/rulers'
import { snap, type SnapContext } from '../../../services/snapping'
import { transform as transformCubic, type Cubic } from '../geometry/cubic'
import { cubicCubic, tangentPoints } from '../geometry/intersect'
import { anchorCount, anchorPoint, segmentAt, segmentCount } from '../geometry/path'
import type { Vec } from '../geometry/vec'
import type { SceneIndex } from '../model/scene'
import { DEFAULT_SNAP_TARGETS, SNAP_TOLERANCE_PX, lineCandidates, type SnapOptions } from './snap'
import { DEFAULT_GRID } from '../model/types'

/**
 * Snapping while drawing (26.3): the vector-specific candidates the Pen, the
 * Pencil and node editing snap a *point* to, on top of the shared engine's
 * guides and grid (25.5).
 *
 * A moving box snaps by its edges, one axis at a time (`snap.ts`); a point
 * being placed snaps to *places* — another path's anchor, where two paths
 * cross, the point where a line from the previous anchor would just touch a
 * curve. Those are two-dimensional, so they are found here and ranked before
 * the engine's per-axis lines:
 *
 * | Priority | Candidate |
 * |---|---|
 * | 1 | an anchor |
 * | 2 | an intersection of two segments |
 * | 3 | a tangent point, from the previous anchor |
 * | 4 | the shared engine: guides, then grids, per axis |
 * | 5 | the pixel grid, when it is on |
 *
 * The tolerance is in **screen** pixels (the same six as a moving box), so
 * drawing at 10% and at 6400% feel the same. Holding the modifier key turns
 * snapping off for as long as it is held — the explicit temporary-disable
 * #147 asks for, because a snap that fights the person is worse than none.
 */

export type PointSnapKind = 'anchor' | 'intersection' | 'tangent' | 'guide' | 'grid' | 'pixel'

export interface PointSnap {
  point: Vec
  kind: PointSnapKind
  /** i18n key naming what was snapped to, for the label beside the mark. */
  labelKey: string
}

export interface SnapDrawingInput {
  scene: SceneIndex
  /** Screen pixels per document unit. */
  scale: number
  /** The pointer, in document space. */
  p: Vec
  /** The previous anchor, in document space — what tangents are drawn from. */
  from?: Vec | null
  /** An anchor never to snap to: the one being placed or dragged. */
  exclude?: { pathId: string; subpath: number; index: number } | null
  pixelGrid?: boolean
  /** The temporary-disable modifier is held. */
  disabled?: boolean
  /** What snaps, from the person's preferences (26.10): absent, the defaults of 26.3. */
  options?: SnapOptions
}

const MAX_SEGMENTS = 48

/** Where a point being drawn should land, and what it snapped to. */
export function snapDrawingPoint(input: SnapDrawingInput): { point: Vec; snap: PointSnap | null } {
  const { scene, p, scale } = input
  if (input.disabled) return { point: p, snap: null }
  const tolerancePx = input.options?.tolerancePx ?? SNAP_TOLERANCE_PX
  const tol = tolerancePx / Math.max(scale, 1e-9)
  const box = { x: p.x - tol, y: p.y - tol, width: tol * 2, height: tol * 2 }
  const points = input.options?.targets.points ?? true
  const near = points ? scene.queryRendered(box).filter((e) => !e.hidden && e.object.domain.type === 'trace.path') : []

  // 1. anchors
  let best: { point: Vec; d: number } | null = null
  const segments: Cubic[] = []
  for (const entry of near) {
    const d = entry.object.domain
    if (d.type !== 'trace.path') continue
    d.geometry.subpaths.forEach((sp, si) => {
      for (let i = 0; i < anchorCount(sp); i++) {
        const ex = input.exclude
        if (ex && ex.pathId === entry.object.id && ex.subpath === si && ex.index === i) continue
        const w = applyToPoint(entry.world, anchorPoint(sp, i))
        const dist = Math.hypot(w.x - p.x, w.y - p.y)
        if (dist <= tol && (!best || dist < best.d)) best = { point: w, d: dist }
      }
      for (let s = 0; s < segmentCount(sp) && segments.length < MAX_SEGMENTS; s++) {
        const ex = input.exclude
        // the segments touching the anchor being placed move with it
        if (ex && ex.pathId === entry.object.id && ex.subpath === si && (s === ex.index || (s + 1) % anchorCount(sp) === ex.index)) continue
        segments.push(transformCubic(segmentAt(sp, s), entry.world))
      }
    })
  }
  if (best) return { point: (best as { point: Vec }).point, snap: { point: (best as { point: Vec }).point, kind: 'anchor', labelKey: 'trace.snap.anchor' } }

  // 2. intersections of the segments near the pointer
  let crossing: { point: Vec; d: number } | null = null
  for (let i = 0; i < segments.length; i++) {
    for (let j = i + 1; j < segments.length; j++) {
      for (const hit of cubicCubic(segments[i], segments[j], tol / 64)) {
        const dist = Math.hypot(hit.point.x - p.x, hit.point.y - p.y)
        // a shared end point is an anchor, which step 1 already answered
        if (hit.ta < 1e-6 || hit.ta > 1 - 1e-6) continue
        if (dist <= tol && (!crossing || dist < crossing.d)) crossing = { point: hit.point, d: dist }
      }
    }
  }
  if (crossing) {
    const c = crossing as { point: Vec }
    return { point: c.point, snap: { point: c.point, kind: 'intersection', labelKey: 'trace.snap.intersection' } }
  }

  // 3. tangents from the previous anchor
  if (input.from) {
    let touch: { point: Vec; d: number } | null = null
    for (const seg of segments) {
      for (const hit of tangentPoints(seg, input.from)) {
        const dist = Math.hypot(hit.point.x - p.x, hit.point.y - p.y)
        if (dist <= tol && (!touch || dist < touch.d)) touch = { point: hit.point, d: dist }
      }
    }
    if (touch) {
      const tp = touch as { point: Vec }
      return { point: tp.point, snap: { point: tp.point, kind: 'tangent', labelKey: 'trace.snap.tangent' } }
    }
  }

  // 4. an isometric grid's points: its lines are not along the axes (26.10)
  const grid = input.options?.targets.grid ? input.options.grid : null
  if (grid && grid.kind === 'iso') {
    const q = nearestIsoPoint(p, grid.spacing)
    if (Math.hypot(q.x - p.x, q.y - p.y) <= tol) return { point: q, snap: { point: q, kind: 'grid', labelKey: 'trace.snap.grid' } }
  }

  // 5. the shared engine's guides and grid lines, per axis
  const ctx: SnapContext = { scale, tolerancePx, movingIds: [], view: box }
  const options = input.options ?? { targets: DEFAULT_SNAP_TARGETS, tolerancePx, guides: [], grid: DEFAULT_GRID }
  const shared = lineCandidates(box, scale, { ...options, targets: { ...options.targets, pixel: false } })
  if (shared.length) {
    const sx = snap(p.x, 'x', shared, ctx)
    const sy = snap(p.y, 'y', shared, ctx)
    if (sx.candidate || sy.candidate) {
      const point = { x: sx.value, y: sy.value }
      const kind = sx.candidate?.kind === 'guide' || sy.candidate?.kind === 'guide' ? 'guide' : 'grid'
      return { point, snap: { point, kind, labelKey: kind === 'guide' ? 'trace.snap.guide' : 'trace.snap.grid' } }
    }
  }

  // 6. the pixel grid: whole document units
  if (input.pixelGrid || input.options?.targets.pixel) {
    const point = { x: Math.round(p.x), y: Math.round(p.y) }
    return { point, snap: { point, kind: 'pixel', labelKey: 'trace.snap.pixel' } }
  }
  return { point: p, snap: null }
}

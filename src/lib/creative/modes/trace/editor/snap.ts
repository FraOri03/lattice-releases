import { EMPTY_RECT, type Rect } from '../../../object/bounds'
import { gridLines } from '../../../services/rulers'
import {
  snap,
  snapEngine,
  snapPriority,
  type SnapAxis,
  type SnapCandidate,
  type SnapContext,
  type SnapKind,
  type SnapResult,
} from '../../../services/snapping'
import { sortedArtboards } from '../model/document'
import { subtree } from '../model/patch'
import type { SceneIndex } from '../model/scene'
import { instanceOwner } from '../model/symbols'
import { DEFAULT_GRID, TRACE_MODE_ID, type Artboard, type GridSettings, type TraceGuide, type TracePayload } from '../model/types'

/**
 * Snapping, as Trace feeds the shared engine (26.2, 26.10).
 *
 * The engine (25.5) owns priority, tolerance and the tie-break; Trace owns
 * where candidates come from, and says so by **registering providers** with
 * the engine — the other objects' edges and centres, the artboards, the
 * guides, the grid, equal spacing between neighbours, whole pixels — rather
 * than keeping a snapper of its own. A gesture asks the engine once, when it
 * starts, for everything in view; the providers read the document the gesture
 * is over, which `snapCandidates` hands them for the length of the call.
 *
 * Each source can be turned off (the person's snapping preferences), the
 * tolerance is theirs in screen pixels, and holding the modifier the suite
 * registers (`SNAP_SUSPEND_MODIFIER`, 25.3) suspends all of it for as long as
 * it is held.
 *
 * Candidates are gathered from what is visible, through the spatial index:
 * snapping to something off screen is snapping to something the person cannot
 * see, and at the 25.7 target a linear scan of fifty thousand objects is a
 * frame each time.
 */

/** How many objects' edges one gesture considers. */
const MAX_SNAP_OBJECTS = 4000
/** How many neighbours' gaps the equal-spacing guides consider. */
const MAX_SPACING_OBJECTS = 600

export const SNAP_TOLERANCE_PX = 6

/** What snaps to what — the person's snapping preferences (26.10). */
export interface SnapTargets {
  /** Other objects' edges. */
  objects: boolean
  /** Other objects' centres. */
  centres: boolean
  artboards: boolean
  guides: boolean
  /** Equal gaps with neighbours. */
  spacing: boolean
  /** Anchors, intersections and tangents, while drawing. */
  points: boolean
  grid: boolean
  /** Whole document units. */
  pixel: boolean
}

export const DEFAULT_SNAP_TARGETS: SnapTargets = {
  objects: true,
  centres: true,
  artboards: true,
  guides: true,
  spacing: true,
  points: true,
  grid: false,
  pixel: false,
}

export interface SnapOptions {
  targets: SnapTargets
  tolerancePx: number
  /** The guides that snap: visible ones. */
  guides: readonly TraceGuide[]
  grid: GridSettings
}

export function defaultSnapOptions(payload: TracePayload): SnapOptions {
  return { targets: DEFAULT_SNAP_TARGETS, tolerancePx: SNAP_TOLERANCE_PX, guides: payload.guides ?? [], grid: payload.settings.grid ?? DEFAULT_GRID }
}

/* ------------------------------------------------------------------ */
/* The providers                                                       */
/* ------------------------------------------------------------------ */

interface Source {
  artboards: readonly Artboard[]
  scene: SceneIndex | null
  view: Rect
  excluded: ReadonlySet<string>
  options: SnapOptions
}

let current: Source | null = null

type Push = (axis: SnapAxis, at: number, kind: SnapKind, sourceId: string, labelKey: string, measure?: number) => void

function collector(out: SnapCandidate[]): Push {
  return (axis, at, kind, sourceId, labelKey, measure) => out.push({ axis, at, kind, sourceIds: [sourceId], labelKey, ...(measure !== undefined ? { measure } : {}) })
}

function artboardsProvider(): SnapCandidate[] {
  const s = current
  if (!s || !s.options.targets.artboards) return []
  const out: SnapCandidate[] = []
  const push = collector(out)
  for (const a of sortedArtboards(s.artboards)) {
    push('x', a.x, 'bounds', a.id, 'trace.snap.artboardEdge')
    push('x', a.x + a.width, 'bounds', a.id, 'trace.snap.artboardEdge')
    push('y', a.y, 'bounds', a.id, 'trace.snap.artboardEdge')
    push('y', a.y + a.height, 'bounds', a.id, 'trace.snap.artboardEdge')
    push('x', a.x + a.width / 2, 'centre', a.id, 'trace.snap.artboardCentre')
    push('y', a.y + a.height / 2, 'centre', a.id, 'trace.snap.artboardCentre')
  }
  return out
}

/** The objects in view that are not moving, with their boxes, at most `limit`. */
function stillObjects(s: Source, limit: number): { id: string; box: Rect }[] {
  if (!s.scene) return []
  const out: { id: string; box: Rect }[] = []
  for (const entry of s.scene.queryRendered(s.view)) {
    if (out.length >= limit) break
    const id = entry.object.id
    // an instance's content moves with its instance (26.9): it is not something to snap to
    if (s.excluded.has(id) || s.excluded.has(instanceOwner(id)) || entry.hidden) continue
    if (entry.geometric === EMPTY_RECT) continue
    out.push({ id, box: entry.geometric })
  }
  return out
}

function objectsProvider(): SnapCandidate[] {
  const s = current
  if (!s || (!s.options.targets.objects && !s.options.targets.centres)) return []
  const out: SnapCandidate[] = []
  const push = collector(out)
  for (const { id, box: b } of stillObjects(s, MAX_SNAP_OBJECTS)) {
    if (s.options.targets.objects) {
      push('x', b.x, 'bounds', id, 'trace.snap.edge')
      push('x', b.x + b.width, 'bounds', id, 'trace.snap.edge')
      push('y', b.y, 'bounds', id, 'trace.snap.edge')
      push('y', b.y + b.height, 'bounds', id, 'trace.snap.edge')
    }
    if (s.options.targets.centres) {
      push('x', b.x + b.width / 2, 'centre', id, 'trace.snap.centre')
      push('y', b.y + b.height / 2, 'centre', id, 'trace.snap.centre')
    }
  }
  return out
}

function guidesProvider(): SnapCandidate[] {
  const s = current
  if (!s || !s.options.targets.guides) return []
  return s.options.guides.map((g) => ({ axis: g.axis, at: g.at, kind: 'guide' as const, sourceIds: [g.id], labelKey: 'trace.snap.guide' }))
}

function gridProvider(): SnapCandidate[] {
  const s = current
  if (!s || !s.options.targets.grid) return []
  const v = s.view
  const out: SnapCandidate[] = []
  for (const at of gridLines(s.options.grid, v.x, v.x + v.width, 'x')) out.push({ axis: 'x', at, kind: 'grid', labelKey: 'trace.snap.grid' })
  for (const at of gridLines(s.options.grid, v.y, v.y + v.height, 'y')) out.push({ axis: 'y', at, kind: 'grid', labelKey: 'trace.snap.grid' })
  return out
}

function pixelProvider(): SnapCandidate[] {
  const s = current
  if (!s || !s.options.targets.pixel) return []
  const v = s.view
  // whole units are worth offering only where they can be told apart
  if (v.width > 2000 || v.height > 2000) return []
  const out: SnapCandidate[] = []
  for (let x = Math.ceil(v.x); x <= v.x + v.width; x++) out.push({ axis: 'x', at: x, kind: 'grid', labelKey: 'trace.snap.pixel' })
  for (let y = Math.ceil(v.y); y <= v.y + v.height; y++) out.push({ axis: 'y', at: y, kind: 'grid', labelKey: 'trace.snap.pixel' })
  return out
}

/**
 * Equal spacing (26.10's smart guides): for each object and its nearest
 * neighbour along an axis — overlapping it across the other axis — the places
 * a moving box's near edge would sit to make the same gap on the far side of
 * either. The gap travels with the candidate, for the readout.
 */
function spacingProvider(): SnapCandidate[] {
  const s = current
  if (!s || !s.options.targets.spacing) return []
  const items = stillObjects(s, MAX_SPACING_OBJECTS)
  const out: SnapCandidate[] = []
  const push = collector(out)
  for (const axis of ['x', 'y'] as const) {
    const lo = (b: Rect) => (axis === 'x' ? b.x : b.y)
    const hi = (b: Rect) => (axis === 'x' ? b.x + b.width : b.y + b.height)
    const across = (a: Rect, b: Rect) => (axis === 'x' ? a.y < b.y + b.height && b.y < a.y + a.height : a.x < b.x + b.width && b.x < a.x + a.width)
    const sorted = [...items].sort((a, b) => lo(a.box) - lo(b.box))
    for (let i = 0; i < sorted.length; i++) {
      const a = sorted[i]
      for (let j = i + 1; j < sorted.length && j < i + 40; j++) {
        const b = sorted[j]
        if (lo(b.box) < hi(a.box) || !across(a.box, b.box)) continue
        const gap = lo(b.box) - hi(a.box)
        if (gap <= 0) break
        // after b: a moving box's near edge at b's far edge + gap; before a: its far edge at a's near edge - gap
        push(axis, hi(b.box) + gap, 'spacing', `${a.id}|${b.id}|after`, 'trace.snap.spacing', gap)
        push(axis, lo(a.box) - gap, 'spacing', `${a.id}|${b.id}|before`, 'trace.snap.spacing', gap)
        break
      }
    }
  }
  return out
}

const PROVIDERS: Record<string, () => SnapCandidate[]> = {
  'trace.artboards': artboardsProvider,
  'trace.objects': objectsProvider,
  'trace.guides': guidesProvider,
  'trace.grid': gridProvider,
  'trace.pixel': pixelProvider,
  'trace.spacing': spacingProvider,
}

/** Register Trace's providers with the shared engine — once, and again after a suite reset it. */
export function registerTraceSnapProviders(): void {
  for (const [id, provider] of Object.entries(PROVIDERS)) {
    if (!snapEngine.has(id)) snapEngine.register(id, provider, TRACE_MODE_ID)
  }
}

/**
 * Every candidate in view for a gesture moving `movingIds`, from the engine's
 * providers — Trace's, and any the suite shares.
 */
export function snapCandidates(
  payload: TracePayload,
  scene: SceneIndex,
  view: Rect,
  movingIds: readonly string[],
  scale: number,
  options: SnapOptions = defaultSnapOptions(payload),
): SnapCandidate[] {
  registerTraceSnapProviders()
  const excluded = new Set<string>()
  for (const id of movingIds) for (const o of subtree(payload.tree, id)) excluded.add(o.id)
  const ctx: SnapContext = { scale, tolerancePx: options.tolerancePx, movingIds, view }
  current = { artboards: payload.artboards, scene, view, excluded, options }
  try {
    return snapEngine.collect(ctx, TRACE_MODE_ID)
  } finally {
    current = null
  }
}

/** Only the per-axis lines a point being drawn snaps to after its 2-D targets: guides, grid, pixels. */
export function lineCandidates(view: Rect, scale: number, options: SnapOptions): SnapCandidate[] {
  registerTraceSnapProviders()
  const ctx: SnapContext = { scale, tolerancePx: options.tolerancePx, movingIds: [], view }
  current = { artboards: [], scene: null, view, excluded: new Set(), options: { ...options, targets: { ...options.targets, objects: false, centres: false, artboards: false, spacing: false } } }
  try {
    return snapEngine.collect(ctx, TRACE_MODE_ID)
  } finally {
    current = null
  }
}

/* ------------------------------------------------------------------ */
/* Snapping a box, and a point                                         */
/* ------------------------------------------------------------------ */

export interface BoxSnap {
  dx: number
  dy: number
  x: SnapResult | null
  y: SnapResult | null
  /** Which line of the box snapped on each axis: its near edge, centre or far edge. */
  xLine: 0 | 0.5 | 1 | null
  yLine: 0 | 0.5 | 1 | null
}

function best(values: readonly number[], axis: SnapAxis, candidates: readonly SnapCandidate[], ctx: SnapContext) {
  let chosen: { result: SnapResult; offset: number; line: 0 | 0.5 | 1 } | null = null
  const lines = [0, 0.5, 1] as const
  // an equal-spacing place after a pair is for the box's near edge, one before it for its far edge, and neither for its centre
  const side = (c: SnapCandidate) => c.sourceIds?.[0]?.split('|')[2]
  const forLine = [
    candidates.filter((c) => c.kind !== 'spacing' || side(c) === 'after'),
    candidates.filter((c) => c.kind !== 'spacing'),
    candidates.filter((c) => c.kind !== 'spacing' || side(c) === 'before'),
  ]
  values.forEach((v, i) => {
    const r = snap(v, axis, forLine[i], ctx)
    if (!r.candidate) return
    if (
      !chosen ||
      snapPriority(r.candidate.kind) < snapPriority(chosen.result.candidate!.kind) ||
      (snapPriority(r.candidate.kind) === snapPriority(chosen.result.candidate!.kind) && Math.abs(r.delta) < Math.abs(chosen.result.delta) - 1e-9)
    ) {
      chosen = { result: r, offset: r.delta, line: lines[i] }
    }
  })
  return chosen as { result: SnapResult; offset: number; line: 0 | 0.5 | 1 } | null
}

/** Snap a moving box: the offset that lands one of its edges or its centre on a candidate. */
export function snapBox(box: Rect, candidates: readonly SnapCandidate[], ctx: SnapContext): BoxSnap {
  const x = best([box.x, box.x + box.width / 2, box.x + box.width], 'x', candidates, ctx)
  const y = best([box.y, box.y + box.height / 2, box.y + box.height], 'y', candidates, ctx)
  return {
    dx: x?.offset ?? 0,
    dy: y?.offset ?? 0,
    x: x?.result ?? null,
    y: y?.result ?? null,
    xLine: x?.line ?? null,
    yLine: y?.line ?? null,
  }
}

/** Snap one point — a scale handle being dragged. */
export function snapPointTo(
  p: { x: number; y: number },
  candidates: readonly SnapCandidate[],
  ctx: SnapContext,
): { x: number; y: number; hits: SnapResult[] } {
  const lines = candidates.filter((c) => c.kind !== 'spacing')
  const rx = snap(p.x, 'x', lines, ctx)
  const ry = snap(p.y, 'y', lines, ctx)
  return { x: rx.value, y: ry.value, hits: [rx, ry].filter((r) => r.candidate) }
}

/* ------------------------------------------------------------------ */
/* Smart guides                                                        */
/* ------------------------------------------------------------------ */

/** A snap the overlay draws, and the announcement names. */
export interface SnapMark {
  axis: 'x' | 'y'
  at: number
  labelKey?: string
  /**
   * A smart guide (26.10): the moving box and the box it lined up with — a
   * line is drawn between the two instead of across the view.
   */
  from?: Rect
  to?: Rect | null
  /** An equal-spacing snap: the pair whose gap was repeated, and the gap. */
  gaps?: { a: Rect; b: Rect; gap: number }
}

/** The box a candidate came from: an object's, an artboard's — a guide has none. */
function sourceBox(payload: TracePayload, scene: SceneIndex, id: string | undefined): Rect | null {
  if (!id) return null
  const board = payload.artboards.find((a) => a.id === id)
  if (board) return { x: board.x, y: board.y, width: board.width, height: board.height }
  const e = scene.get(id)
  return e && e.geometric !== EMPTY_RECT ? e.geometric : null
}

/**
 * What a smart guide draws for a snap (26.10): an alignment line from the
 * moved box to the box it lined up with, or — for equal spacing — the pair
 * whose gap it repeated, so both gaps can be drawn and measured.
 */
export function smartMark(payload: TracePayload, scene: SceneIndex, c: SnapCandidate, landed: Rect): SnapMark {
  const mark: SnapMark = { axis: c.axis, at: c.at, labelKey: c.labelKey, from: landed }
  if (c.kind === 'spacing') {
    const [a, b] = (c.sourceIds?.[0] ?? '').split('|')
    const boxA = sourceBox(payload, scene, a)
    const boxB = sourceBox(payload, scene, b)
    if (boxA && boxB && c.measure !== undefined) mark.gaps = { a: boxA, b: boxB, gap: c.measure }
    return mark
  }
  mark.to = sourceBox(payload, scene, c.sourceIds?.[0])
  return mark
}

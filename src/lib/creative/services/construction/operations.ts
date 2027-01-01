import { buildModel, type AnalysisSettings, type ConstructionModel, type ConstructionShow, type Density, type QuoteMode } from './analyze'
import type { ConstructionStyle, DrawSettings } from './drawing'
import { cloneItem, handleThreshold, selectionBounds, snapshot, type Skipped, type Snapshot, type VectorItem } from './items'
import {
  allDiagonals,
  applyToItems,
  buildGrid,
  gridSquares,
  primitiveSummary,
  refineCircles,
  targets,
  targetsFromSquares,
  type ConstructionGrid,
  type RegularizeStats,
  type Strength,
} from './regularize'
import { filterReliablePrimitives, filterReviewCircles, filterReviewDiagonals, type ReviewSession } from './review'

/**
 * What the construction panel does (26.17) — the orchestration of Logo
 * Construction's `host.jsx`, without its Illustrator calls: collect, analyse,
 * and either describe a construction board or build a geometrized copy. An
 * environment supplies vector items from its selection and turns what comes
 * back into its own objects, in one step.
 *
 * Analysis and geometrization stay separate operations, as the plugin made
 * them: analysing changes nothing and draws a board; geometrizing builds a
 * copy and leaves the source untouched — and runs its own complete analysis,
 * whatever the analysis checkboxes say, because what the board shows must
 * never switch off the evidence a copy is built on.
 */

export interface ConstructionOutput {
  /** Remove the previous board before drawing a new one. */
  replacePrevious: boolean
  /** Lock the analysed artwork. */
  lockSource: boolean
  /** Lock the board. */
  lockResult: boolean
}

export interface ConstructionConfig extends AnalysisSettings {
  quoteMode: QuoteMode
  style: ConstructionStyle
  output: ConstructionOutput
  /** Points past which the selection is truncated. */
  maxPoints: number
}

/** The plugin's defaults (`LC_defaults`). */
export function defaultConfig(): ConstructionConfig {
  return {
    tolerance: 1.0,
    density: 'balanced',
    quoteMode: 'essential',
    show: {
      axes: true,
      diagonals: true,
      circles: true,
      ellipses: true,
      tangents: true,
      intersections: true,
      bbox: true,
      proportions: false,
      handles: false,
      modularGrid: true,
      spacingRuler: false,
    },
    style: { strokeWidth: 0.5, opacity: 65, dashedSecondary: true, colorPrimary: '#00A0D2', colorSecondary: '#9AA3AB', colorAccent: '#DC1E1E' },
    output: { replacePrevious: true, lockSource: false, lockResult: false },
    maxPoints: 15000,
  }
}

export type PresetId = 'logo' | 'icon' | 'letterform' | 'illustration'

export const PRESET_IDS: readonly PresetId[] = ['logo', 'icon', 'letterform', 'illustration']

export interface Preset {
  density: Density
  quoteMode: QuoteMode
  tolerance: number
  show: ConstructionShow
}

/** The artwork profiles of the plugin's first step. */
export const PRESETS: Record<PresetId, Preset> = {
  logo: {
    density: 'balanced',
    quoteMode: 'essential',
    tolerance: 1.0,
    show: { axes: true, diagonals: true, circles: true, ellipses: true, tangents: false, intersections: false, bbox: false, proportions: false, handles: false, modularGrid: true, spacingRuler: true },
  },
  icon: {
    density: 'minimal',
    quoteMode: 'essential',
    tolerance: 1.4,
    show: { axes: true, diagonals: false, circles: true, ellipses: true, tangents: true, intersections: false, bbox: true, proportions: false, handles: false, modularGrid: false, spacingRuler: false },
  },
  letterform: {
    density: 'detailed',
    quoteMode: 'detailed',
    tolerance: 0.8,
    show: { axes: true, diagonals: true, circles: true, ellipses: true, tangents: true, intersections: true, bbox: true, proportions: true, handles: false, modularGrid: true, spacingRuler: true },
  },
  illustration: {
    density: 'balanced',
    quoteMode: 'essential',
    tolerance: 1.2,
    show: { axes: true, diagonals: false, circles: true, ellipses: true, tangents: false, intersections: false, bbox: true, proportions: false, handles: false, modularGrid: false, spacingRuler: false },
  },
}

/** A configuration with a profile's analysis settings — presentation and output are left as they were. */
export function withPreset(cfg: ConstructionConfig, id: PresetId): ConstructionConfig {
  const p = PRESETS[id]
  return { ...cfg, density: p.density, quoteMode: p.quoteMode, tolerance: p.tolerance, show: { ...p.show } }
}

/** Which profile a configuration's analysis settings are, if any — otherwise it is custom. */
export function presetOf(cfg: ConstructionConfig): PresetId | null {
  for (const id of PRESET_IDS) {
    const p = PRESETS[id]
    if (p.density !== cfg.density || p.quoteMode !== cfg.quoteMode || p.tolerance !== cfg.tolerance) continue
    if ((Object.keys(p.show) as (keyof ConstructionShow)[]).every((k) => p.show[k] === cfg.show[k])) return id
  }
  return null
}

/** Past this many points the panel asks before analysing: the plugin's warning. */
export const HEAVY_POINTS = 20000

export type ConstructionFailureCode = 'NO_SELECTION' | 'NO_GEOMETRY' | 'NO_VECTOR_POINTS'

export interface ConstructionFailure {
  ok: false
  code: ConstructionFailureCode
  skipped?: Skipped
}

function limitsFor(sel: readonly VectorItem[], cfg: ConstructionConfig): { snapshot: Snapshot } | ConstructionFailure {
  if (!sel.length) return { ok: false, code: 'NO_SELECTION' }
  // rough bounds first: the handle threshold is scale-relative and comes before the snapshot
  const rb = selectionBounds(sel)
  if (!rb) return { ok: false, code: 'NO_GEOMETRY' }
  const snap = snapshot(sel, { maxPoints: cfg.maxPoints, handleThr: handleThreshold(rb), maxShapePtsForSampling: 400 })
  if (!snap.anchors.length) return { ok: false, code: 'NO_VECTOR_POINTS', skipped: snap.skipped }
  return { snapshot: snap }
}

export interface AnalysisOutcome {
  ok: true
  model: ConstructionModel
  snapshot: Snapshot
  draw: DrawSettings
}

/** "Analyze construction only": the model of the selection, to draw as a board. */
export function analyzeSelection(sel: readonly VectorItem[], cfg: ConstructionConfig): AnalysisOutcome | ConstructionFailure {
  const got = limitsFor(sel, cfg)
  if (!('snapshot' in got)) return got
  const model = buildModel(got.snapshot, cfg)
  model.handles = got.snapshot.handles
  return { ok: true, model, snapshot: got.snapshot, draw: { show: cfg.show, style: cfg.style, quoteMode: cfg.quoteMode } }
}

/** The analysis geometrization makes for itself: every kind of evidence, whatever the board shows. */
function evidenceSettings(cfg: ConstructionConfig): ConstructionConfig {
  return {
    ...cfg,
    show: { ...cfg.show, axes: true, diagonals: true, circles: true, ellipses: true, tangents: true, intersections: true, bbox: true, modularGrid: true, spacingRuler: false },
  }
}

/** The primitives a copy is built on, and the grid's snap targets. */
function primitivesFor(snap: Snapshot, cfg: ConstructionConfig, divisions: 16 | 64): { model: ConstructionModel; grid: ConstructionGrid; squareTargets: ReturnType<typeof targets> } {
  const model = buildModel(snap, evidenceSettings(cfg))
  model.componentBoxes = snap.componentBoxes
  const grid = buildGrid(model, divisions)
  // snap coordinates read back from the squares' corners, as the plugin did
  const squareTargets = targetsFromSquares(gridSquares(grid), grid)
  // curves take part only through reliable, coherent circles, similar radii made equal first
  model.circles = refineCircles(model.circles, squareTargets, model.tolBase, grid)
  model.diagonals = allDiagonals(snap, model.diag, grid)
  return { model, grid, squareTargets }
}

export interface GeometrizeStats extends RegularizeStats {
  primitiveReliable: number
  primitiveAmbiguous: number
  reviewProtected?: number
  reviewForced?: number
}

export interface GeometrizeOutcome {
  ok: true
  /** The selection's items, copied and regularized — the same shape, item for item. */
  copies: VectorItem[]
  stats: GeometrizeStats
  grid: ConstructionGrid
  strength: Strength
  /** The copy's own board: its square grid and the structure that survived. */
  resultModel: ConstructionModel
  draw: DrawSettings
}

/**
 * "Geometrize selected copy": a regularized copy and the board of the copy —
 * re-analysed, not the source's board, so its diagonals and circles describe
 * the transformed geometry and share its grid's intersections. With a review,
 * its decisions; without, the reliable primitives only.
 */
export function geometrizeSelection(
  sel: readonly VectorItem[],
  cfg: ConstructionConfig,
  strength: Strength,
  divisions: 16 | 64,
  review: ReviewSession | null = null,
): GeometrizeOutcome | ConstructionFailure {
  const got = limitsFor(sel, cfg)
  if (!('snapshot' in got)) return got
  const snap = got.snapshot
  const { model, grid, squareTargets } = primitivesFor(snap, cfg, divisions)
  if (review) {
    model.reviewConstraints = { protectedPoints: review.protectedPoints, forcedPoints: review.forcedPoints }
    model.circles = filterReviewCircles(model.circles, model, review)
    model.diagonals = filterReviewDiagonals(model.diagonals, model.diag, review)
  } else {
    model.circles = filterReliablePrimitives(model.circles)
    model.diagonals = filterReliablePrimitives(model.diagonals)
  }
  const copies = sel.map((item) => cloneItem(item))
  const regularized = applyToItems(copies, model, strength, grid, squareTargets)

  // the copy analysed again, at the source's scale
  const resultSnap = snapshot(copies, snap.limits)
  const evidence = evidenceSettings(cfg)
  const resultModel = buildModel(resultSnap, evidence)
  resultModel.constructionSquares = grid
  resultModel.circles = refineCircles(resultModel.circles, squareTargets, resultModel.tolBase, grid)
  resultModel.diagonals = allDiagonals(resultSnap, resultModel.diag, grid)
  const summary = primitiveSummary(resultModel)
  const stats: GeometrizeStats = { ...regularized, primitiveReliable: summary.reliable, primitiveAmbiguous: summary.ambiguous }
  if (review) {
    resultModel.circles = filterReviewCircles(resultModel.circles, resultModel, review)
    resultModel.diagonals = filterReviewDiagonals(resultModel.diagonals, resultModel.diag, review)
    stats.reviewProtected = review.protectedPoints.length
    stats.reviewForced = review.forcedPoints.length
  } else {
    resultModel.circles = filterReliablePrimitives(resultModel.circles)
    resultModel.diagonals = filterReliablePrimitives(resultModel.diagonals)
  }
  resultModel.diagonalClip = grid
  // the exact grid snapped to, and only the structure that still helps on a clean board
  resultModel.vLines = { primary: [], secondary: [] }
  resultModel.hLines = { primary: [], secondary: [] }
  resultModel.keyPoints = []
  resultModel.tangents = []
  resultModel.proportions = []
  resultModel.spacing = []
  resultModel.moduleHidden = true
  return {
    ok: true,
    copies,
    stats,
    grid,
    strength,
    resultModel,
    draw: { show: { ...cfg.show, bbox: false }, style: cfg.style, quoteMode: cfg.quoteMode },
  }
}

/** "Prepare guided review": every candidate reference, each a decision to make. */
export function startReview(sel: readonly VectorItem[], cfg: ConstructionConfig, strength: Strength, divisions: 16 | 64): { ok: true; session: ReviewSession } | ConstructionFailure {
  const got = limitsFor(sel, cfg)
  if (!('snapshot' in got)) return got
  const { model, grid } = primitivesFor(got.snapshot, cfg, divisions)
  const summary = primitiveSummary({ circles: model.circles, diagonals: model.diagonals })
  for (const c of model.circles) c.status = 'candidate'
  for (const d of model.diagonals) d.status = 'candidate'
  return {
    ok: true,
    session: { strength, divisions, grid, tolBase: model.tolBase, circles: model.circles, diagonals: model.diagonals, protectedPoints: [], forcedPoints: [], summary },
  }
}

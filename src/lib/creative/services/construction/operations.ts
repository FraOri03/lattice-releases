import { buildModel, EVERYTHING, type AnalysisSettings, type ConstructionModel, type ConstructionShow, type Density, type QuoteMode } from './analyze.js'
import type { ConstructionStyle, DrawSettings } from './drawing.js'
import { handleThreshold, selectionBounds, snapshot, type Skipped, type Snapshot, type VectorItem } from './items.js'
import type { ConstructionGrid } from './grid.js'
import { artwork, boardModel, gridOf, optionsOf, rebuilt, recognise, type GeometrizeSettings, type Strength } from './rebuild.js'
import { openReview, type ReviewSession } from './review.js'
import { geometrize } from '../geometrizer/geometrize.js'
import type { GeometrizeResult, OutlineState } from '../geometrizer/types.js'

/**
 * What the construction panel does (26.17) — the orchestration of Logo
 * Construction's `host.jsx`, without its Illustrator calls: collect, analyse,
 * and either describe a construction board or build a geometrized copy. An
 * environment supplies vector items from its selection and turns what comes
 * back into its own objects, in one step.
 *
 * Analysis and geometrization stay separate operations, as the plugin made
 * them: analysing changes nothing and draws a board; geometrizing builds a
 * copy and leaves the source untouched, whatever the analysis checkboxes say:
 * they choose what its board shows, never what it is built on.
 *
 * Everything there is to find is found each time, and the checkboxes choose
 * from it (`boardOf`): a shape that is off still says how many there are, and
 * turning it on draws it without looking at the artwork again.
 */

export interface ConstructionOutput {
  /** Leave the copies made of the same artwork before, instead of replacing them. */
  keepCopies: boolean
  /** Lock the board. */
  lockBoard: boolean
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
    output: { keepCopies: false, lockBoard: false },
    maxPoints: 15000,
  }
}

export type PresetId = 'logo' | 'icon' | 'letterform' | 'illustration'

export const PRESET_IDS: readonly PresetId[] = ['logo', 'icon', 'letterform', 'illustration']

/**
 * How much a board says, as one choice: the plugin asked for a density, how
 * the dimensions are written and a tolerance, which only made sense together —
 * few shapes with every dimension, or many found with a wide tolerance, is not
 * a board anybody reads. These are the three its own profiles were.
 */
export const DETAIL: Record<Density, { quoteMode: QuoteMode; tolerance: number }> = {
  minimal: { quoteMode: 'essential', tolerance: 1.4 },
  balanced: { quoteMode: 'essential', tolerance: 1.0 },
  detailed: { quoteMode: 'detailed', tolerance: 0.8 },
}

export function withDetail(cfg: ConstructionConfig, density: Density): ConstructionConfig {
  return { ...cfg, density, ...DETAIL[density] }
}

export interface Preset {
  density: Density
  show: ConstructionShow
}

/** The artwork profiles of the plugin's first step. */
export const PRESETS: Record<PresetId, Preset> = {
  logo: {
    density: 'balanced',
    show: { axes: true, diagonals: true, circles: true, ellipses: true, tangents: false, intersections: false, bbox: false, proportions: false, handles: false, modularGrid: true, spacingRuler: true },
  },
  icon: {
    density: 'minimal',
    show: { axes: true, diagonals: false, circles: true, ellipses: true, tangents: true, intersections: false, bbox: true, proportions: false, handles: false, modularGrid: false, spacingRuler: false },
  },
  letterform: {
    density: 'detailed',
    show: { axes: true, diagonals: true, circles: true, ellipses: true, tangents: true, intersections: true, bbox: true, proportions: true, handles: false, modularGrid: true, spacingRuler: true },
  },
  illustration: {
    density: 'balanced',
    show: { axes: true, diagonals: false, circles: true, ellipses: true, tangents: false, intersections: false, bbox: true, proportions: false, handles: false, modularGrid: false, spacingRuler: false },
  },
}

/** A configuration with a profile's analysis settings — presentation and output are left as they were. */
export function withPreset(cfg: ConstructionConfig, id: PresetId): ConstructionConfig {
  const p = PRESETS[id]
  return { ...withDetail(cfg, p.density), show: { ...p.show } }
}

/** Which profile a configuration's analysis settings are, if any — otherwise it is custom. */
export function presetOf(cfg: ConstructionConfig): PresetId | null {
  for (const id of PRESET_IDS) {
    const p = PRESETS[id]
    if (p.density !== cfg.density || DETAIL[p.density].quoteMode !== cfg.quoteMode || DETAIL[p.density].tolerance !== cfg.tolerance) continue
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

/** What the checkboxes leave of everything that was found, and how it is drawn. */
export function boardOf(all: ConstructionModel, cfg: ConstructionConfig): { model: ConstructionModel; draw: DrawSettings } {
  const { show } = cfg
  const none = { primary: [], secondary: [] }
  const model: ConstructionModel = {
    ...all,
    vLines: show.axes ? all.vLines : none,
    hLines: show.axes ? all.hLines : none,
    diagonals: show.diagonals ? all.diagonals : [],
    circles: show.circles ? all.circles : [],
    ellipses: show.ellipses ? all.ellipses : [],
    tangents: show.tangents ? all.tangents : [],
    keyPoints: show.intersections ? all.keyPoints : [],
    proportions: show.proportions ? all.proportions : [],
    moduleHidden: !show.modularGrid,
    spacing: show.spacingRuler ? all.spacing : [],
    ...(all.radii ? { radii: show.spacingRuler && show.circles ? all.radii : [] } : {}),
  }
  return { model, draw: { show, style: cfg.style, quoteMode: cfg.quoteMode } }
}

/** What there is of each shape in the artwork, shown or not, as a board writes it; empty where there is nothing to count. */
export type Found = Record<keyof ConstructionShow, string>

export function foundIn(all: ConstructionModel): Found {
  const n = (list: readonly unknown[] | undefined) => String(list?.length ?? 0)
  const { vLines: v, hLines: h } = all
  return {
    axes: String(v.primary.length + v.secondary.length + h.primary.length + h.secondary.length),
    diagonals: n(all.diagonals),
    circles: n(all.circles),
    ellipses: n(all.ellipses),
    tangents: n(all.tangents),
    intersections: n(all.keyPoints),
    bbox: '',
    modularGrid: all.module ? all.module.widthLabel : '0',
    spacingRuler: String(all.spacing.length + (all.radii?.length ?? 0)),
    proportions: n(all.proportions),
    handles: n(all.handles),
  }
}

export interface AnalysisOutcome {
  ok: true
  /** What is drawn. */
  model: ConstructionModel
  /** What was found. */
  all: ConstructionModel
  snapshot: Snapshot
  draw: DrawSettings
}

/** "Analyze construction only": the model of the selection, to draw as a board. */
export function analyzeSelection(sel: readonly VectorItem[], cfg: ConstructionConfig): AnalysisOutcome | ConstructionFailure {
  const got = limitsFor(sel, cfg)
  if (!('snapshot' in got)) return got
  const b = got.snapshot.bounds
  // past the point limit the snapshot has only part of the drawing, and the two would not agree
  const seen = b && !got.snapshot.truncated ? recognise(sel, cfg, Math.hypot(b[2] - b[0], b[1] - b[3])) : null
  const all = buildModel(got.snapshot, { ...cfg, show: EVERYTHING }, seen)
  all.handles = got.snapshot.handles
  return { ok: true, ...boardOf(all, cfg), all, snapshot: got.snapshot }
}

/** What making a copy did, for the sentence that says it. */
export interface GeometrizeStats {
  /** Outlines rebuilt with rules, without any, and left as they were. */
  geometrized: number
  rebuilt: number
  kept: number
  anchorsBefore: number
  anchorsAfter: number
  lines: number
  arcs: number
  /** Whole circles and ellipses. */
  rounds: number
  /** How much of what could vary a rule decides, 0 – 1. */
  ruled: number
  /** The farthest the copy gets from its source, in the document's units. */
  off: number
  /** One square of the grid, and how many cover the mark. */
  module: number
  gridCols: number
  gridRows: number
  /** The grid is the mark's own module, and not one laid over it. */
  moduleFound: boolean
  /** How much of the copy whole modules measure, and how much halves, 0 – 1. */
  moduleWhole: number
  moduleHalf: number
  turns: number
  axes: number
  /** It was made more gently than asked, or its outlines would have crossed. */
  eased: boolean
  reviewProtected?: number
  reviewForced?: number
  reviewDecided?: number
}

export function statsOf(result: GeometrizeResult, asked: Strength): GeometrizeStats {
  const count = (state: OutlineState) => result.outlines.filter((o) => o.state === state).length
  const figures = result.outlines.flatMap((o) => o.figures)
  return {
    geometrized: count('geometrized'),
    rebuilt: count('rebuilt'),
    kept: count('kept'),
    anchorsBefore: result.outlines.reduce((n, o) => n + o.anchorsBefore, 0),
    anchorsAfter: result.outlines.reduce((n, o) => n + o.anchorsAfter, 0),
    lines: figures.filter((f) => f.kind === 'line').length,
    arcs: figures.filter((f) => f.kind === 'arc').length,
    rounds: figures.filter((f) => f.kind === 'circle' || f.kind === 'ellipse').length,
    ruled: result.ruled,
    off: result.off,
    module: result.grid.size,
    gridCols: result.grid.cols,
    gridRows: result.grid.rows,
    moduleFound: result.grid.found,
    moduleWhole: result.grid.whole,
    moduleHalf: result.grid.half,
    turns: result.symmetry.turns,
    axes: result.symmetry.axes.length,
    eased: result.fidelity !== asked,
  }
}

export interface GeometrizeOutcome {
  ok: true
  /** The selection's items with their outlines rebuilt — the same items, other anchors. */
  copies: VectorItem[]
  result: GeometrizeResult
  stats: GeometrizeStats
  grid: ConstructionGrid
  /** The copy's own board: its grid, and the lines and circles it is made of. */
  resultModel: ConstructionModel
  /** Everything there is to draw on it. */
  all: ConstructionModel
  draw: DrawSettings
}

/** Everything a copy's board can show: what the geometrizer made it of, and its measures in squares of its grid. */
export function copyModel(copies: readonly VectorItem[], result: GeometrizeResult, cfg: ConstructionConfig): ConstructionModel {
  const bounds = selectionBounds(copies)
  const snap = snapshot(copies, { maxPoints: cfg.maxPoints, handleThr: bounds ? handleThreshold(bounds) : 0, maxShapePtsForSampling: 0 })
  return boardModel(result, snap, cfg)
}

/**
 * "Geometrize selected copy": the artwork rebuilt by the geometrizer
 * (`geometrizer/`) and the board of the copy — its grid, the circles its arcs
 * are of, its slanted sides, its symmetry's axes. With a review, what the
 * review solved.
 */
export function geometrizeSelection(sel: readonly VectorItem[], cfg: ConstructionConfig, settings: GeometrizeSettings, review: ReviewSession | null = null): GeometrizeOutcome | ConstructionFailure {
  const got = limitsFor(sel, cfg)
  if (!('snapshot' in got)) return got
  const result = review ? review.result : geometrize(artwork(sel), optionsOf(settings))
  const copies = rebuilt(sel, result)
  const all = copyModel(copies, result, cfg)
  const { model: resultModel, draw } = boardOf(all, cfg)
  const stats = statsOf(result, (review?.settings ?? settings).strength)
  if (review) {
    stats.reviewProtected = review.protectedPoints.length
    stats.reviewForced = review.forcedPoints.length
    stats.reviewDecided = Object.keys(review.decisions).length
  }
  return { ok: true, copies, result, stats, grid: gridOf(result.grid), resultModel, all, draw }
}

/** "Prepare guided review": every line and arc the copy would be made of, each open to a decision. */
export function startReview(sel: readonly VectorItem[], cfg: ConstructionConfig, settings: GeometrizeSettings): { ok: true; session: ReviewSession } | ConstructionFailure {
  const got = limitsFor(sel, cfg)
  if (!('snapshot' in got)) return got
  return { ok: true, session: openReview(sel, settings) }
}

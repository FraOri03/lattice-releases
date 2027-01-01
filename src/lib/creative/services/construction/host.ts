import type { ConstructionCatalog } from '../constructionMessages'
import type { DrawStats } from './drawing'
import type { ReviewStatus } from './geom'
import type { Preflight, Skipped } from './items'
import type { ConstructionConfig, ConstructionFailureCode, GeometrizeStats } from './operations'
import type { Strength } from './regularize'

/**
 * What the Construction panel asks of an environment (26.17) — the part of
 * Logo Construction's `host.jsx` that touched the document. The panel is the
 * Core's and knows no document; an environment answers these from its
 * selection and writes what comes back as its own objects, each operation one
 * step to undo.
 */

export type HostFailureCode =
  | ConstructionFailureCode
  /** A review was asked of when none is prepared. */
  | 'NO_REVIEW'
  /** Protect or force with no anchor of the reviewed artwork selected. */
  | 'NO_ANCHOR_SELECTION'
  /** The reviewed artwork was deleted since the review was prepared. */
  | 'REVIEW_GONE'
  /** The drawing refused the edit: something locked was in the way. */
  | 'REFUSED'
  /** The drawing cannot be changed here. */
  | 'READ_ONLY'

export interface HostFailure {
  ok: false
  code: HostFailureCode
  skipped?: Skipped
}

export interface HostAnalysis {
  ok: true
  stats: DrawStats
  points: number
  paths: number
  skipped: Skipped
  truncated: boolean
}

export interface HostGeometrize {
  ok: true
  stats: GeometrizeStats
  /** The new layer's name, for the sentence that says where the copy is. */
  layer: string
}

export interface HostReviewStart {
  ok: true
  diagonals: number
  circles: number
  reliable: number
  ambiguous: number
}

export interface ReviewRef {
  kind: 'circle' | 'diagonal'
  index: number
}

export interface ReviewRow extends ReviewRef {
  status: ReviewStatus
  ambiguous: boolean
}

export interface ReviewState {
  rows: ReviewRow[]
  protectedPoints: number
  forcedPoints: number
  highlight: ReviewRef | null
}

export interface ConstructionHost {
  /** Points and paths in the selection, before a heavy analysis. */
  preflight(): (Preflight & { ok: true }) | HostFailure
  /** Analyse the selection and draw its board. `auto`: an analysis made again by a settings change — it folds into the last one. */
  analyze(cfg: ConstructionConfig, words: ConstructionCatalog, options?: { auto?: boolean }): HostAnalysis | HostFailure
  /** A geometrized copy of the selection, on its own layer, with its board. */
  geometrize(cfg: ConstructionConfig, strength: Strength, divisions: 16 | 64, words: ConstructionCatalog): HostGeometrize | HostFailure
  /** Prepare a guided review of the selection; `words` name its references on the canvas. */
  reviewStart(cfg: ConstructionConfig, strength: Strength, divisions: 16 | 64, words: ConstructionCatalog): HostReviewStart | HostFailure
  /** The review in progress, or null. */
  review(): ReviewState | null
  reviewDecide(ref: ReviewRef, decision: ReviewStatus): void
  /** Show one reference on the canvas — the row in focus — or none. */
  reviewHighlight(ref: ReviewRef | null): void
  /** Record the selected anchors of the reviewed artwork as protected, or forced to the grid. */
  reviewCapture(mode: 'protect' | 'force'): { ok: true; added: number; protectedPoints: number; forcedPoints: number } | HostFailure
  /** Make the reviewed copy. */
  reviewApply(cfg: ConstructionConfig, words: ConstructionCatalog): HostGeometrize | HostFailure
  reviewCancel(): void
  /** Remove every board and geometrized copy this panel made. */
  clear(words: ConstructionCatalog): { ok: true; removed: number } | HostFailure
  /** Unlock what "Lock source artwork" locked. */
  unlock(words: ConstructionCatalog): { ok: true; unlocked: number } | HostFailure
  /** A length in the document's unit, for the average correction. */
  formatLength(value: number): string
  /** The review changed, or the selection did. */
  subscribe(fn: () => void): () => void
  version(): number
}

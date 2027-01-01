import type { ConstructionCatalog } from '../constructionMessages'
import type { DrawStats } from './drawing'
import type { Preflight, Skipped } from './items'
import type { ConstructionConfig, ConstructionFailureCode, Found, GeometrizeStats } from './operations'
import type { GeometrizeSettings } from './rebuild'
import type { ReviewPart } from './review'
import type { Decision } from '../geometrizer/types'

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
  /** The reviewed artwork was deleted or changed since the review was prepared. */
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
  skipped: Skipped | undefined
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
  /** Lines and arcs to review, and those no rule holds. */
  parts: number
  free: number
}

export interface ReviewState {
  parts: ReviewPart[]
  protectedPoints: number
  forcedPoints: number
  /** The part in focus, by its id. */
  highlight: string | null
}

/** The board on the canvas that the settings answer to. */
export interface BoardState {
  /** How many of each shape the artwork has, drawn or not. */
  found: Found
  /** The artwork changed since: the board stays as it was until it is drawn again. */
  stale: boolean
}

export interface ConstructionHost {
  /** Points and paths in the selection, before a heavy analysis. */
  preflight(): (Preflight & { ok: true }) | HostFailure
  /** Analyse the selection and draw its board. */
  analyze(cfg: ConstructionConfig, words: ConstructionCatalog): HostAnalysis | HostFailure
  /** The last board drawn here, a copy's included; null when there is none, or it is no longer in the drawing. */
  board(): BoardState | null
  /** Bring that board to the settings, in the step that drew it. Nothing when there is none, or it is stale. */
  redraw(cfg: ConstructionConfig, words: ConstructionCatalog): void
  /** A geometrized copy of the selection, on its own layer, with its board. Of the last copy made, its source again. */
  geometrize(cfg: ConstructionConfig, settings: GeometrizeSettings, words: ConstructionCatalog): HostGeometrize | HostFailure
  /** Prepare a guided review of the selection; `words` name its parts on the canvas. */
  reviewStart(cfg: ConstructionConfig, settings: GeometrizeSettings, words: ConstructionCatalog): HostReviewStart | HostFailure
  /** The review in progress, or null. */
  review(): ReviewState | null
  /** Decide about a part, or take its decision back; the mark is solved again. */
  reviewDecide(id: string, decision: Decision | null): void
  /** Show one part on the canvas — the row in focus — or none. */
  reviewHighlight(id: string | null): void
  /** Record the selected anchors of the reviewed artwork as protected, or forced to the grid. */
  reviewCapture(mode: 'protect' | 'force'): { ok: true; added: number; protectedPoints: number; forcedPoints: number } | HostFailure
  /** Make the reviewed copy. */
  reviewApply(cfg: ConstructionConfig, words: ConstructionCatalog): HostGeometrize | HostFailure
  reviewCancel(): void
  /** What there is to remove: boards, and geometrized copies. */
  made(): { boards: number; copies: number }
  /** Remove every board; or every copy, each with its board. */
  clear(what: 'boards' | 'copies', words: ConstructionCatalog): { ok: true; removed: number } | HostFailure
  /** A length in the document's unit. */
  formatLength(value: number): string
  /** The review changed, or the selection did. */
  subscribe(fn: () => void): () => void
  version(): number
}

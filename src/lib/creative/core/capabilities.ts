import type { CreativeDocumentSeed, CreativeReference } from './document'
import type { CreativeModeId } from './ids'

/**
 * The shared / mode-specific capability matrix (25.1), expressed in types so
 * an environment that fails to implement a MUST does not compile.
 *
 * The issue asks for "a declared matrix". A markdown table is a declaration
 * nobody runs; this is the same table written where `tsc --noEmit` reads it —
 * which in this repository is the only static gate there is. `CreativeModeMust`
 * is required by {@link CreativeModeRuntime}; `CreativeModeMay` is optional on
 * it. An environment that omits a MUST is a type error at its registration,
 * not a runtime surprise the first time somebody presses Undo in it.
 *
 * The MUST set is the one #137 names — open, close, save, undo, export,
 * comment, select, transform — grouped so the four environments implement
 * behaviour rather than a flat list of thirty methods.
 */

/** A capability an environment needs from the machine to run at all (25.7). */
export type CreativeRuntimeRequirement = 'webgl2' | 'webgpu' | 'offscreen-canvas' | 'wasm'

/**
 * What one undo step is, from the point of view of the Core.
 *
 * A **semantic transaction**, not a raw mutation: one drag is one entry, one
 * "align left" over nine objects is one entry. The Trace prototype states this
 * in its own source and it is the right call — an undo stack of raw mutations
 * is an undo stack whose steps mean nothing to the person pressing the key.
 *
 * The patch and its inverse are the mode's own representation and opaque here.
 * That is what makes the history service (25.5) and the generic undo property
 * harness (25.8) work for any environment: the Core sequences transactions, it
 * never interprets them.
 */
export interface CreativeTransaction {
  id: string
  /** Human-readable label, already localised by the caller. */
  label: string
  /** Ids of the objects the transaction touched, for CRDT origin scoping. */
  objectIds: readonly string[]
  /** The forward change, in the mode's own patch format. */
  patch: unknown
  /** The change that undoes it, computed against the state before `patch`. */
  inverse: unknown
  at: number
}

/** A selection, as the Core sees it: object ids and nothing else. */
export interface CreativeSelection {
  objectIds: readonly string[]
}

/**
 * A format an environment can export to. The *pipeline* is shared (25.5);
 * the encoder behind `run` is the mode's, because a vector PDF and an H.264
 * encode share a dialogue and nothing else.
 */
export interface CreativeExportFormat<P = unknown> {
  id: string
  /** i18n key into the creative catalogue; never an English literal. */
  labelKey: string
  extension: string
  mimeType: string
  /**
   * Encode. `progress` is how a long export says how far it is (26.12): a
   * fraction, or null when it cannot say — never an invented number.
   */
  run(payload: P, options: Record<string, unknown>, signal: AbortSignal, progress?: ExportProgressReport): Promise<Blob>
}

/** How an encoder reports progress: 0..1, or null for "working, cannot say how far". */
export type ExportProgressReport = (fraction: number | null, stepKey?: string) => void

/** The eight behaviours every creative environment MUST implement. */
export interface CreativeModeMust<P = unknown> {
  /** open — build a payload for a brand-new document. */
  create(seed: CreativeDocumentSeed): P
  /**
   * open — parse a stored payload, migrating it forward from `storedSchema`.
   * Throwing here is the honest answer for a payload this build cannot read;
   * the Core turns it into a refusal rather than an empty canvas.
   */
  load(raw: unknown, storedSchema: number): P
  /** save — the serialisable form, plus the assets and links it now holds. */
  save(payload: P): {
    raw: unknown
    assets: readonly string[]
    references: readonly CreativeReference[]
  }
  /** close/dispose — release workers, GPU resources and object URLs. */
  dispose(payload: P): void
  /** undo — apply one patch, and compute the patch that undoes it. */
  applyPatch(payload: P, patch: unknown): P
  invertPatch(payload: P, patch: unknown): unknown
  /**
   * select — normalise a selection to what is actually selectable. Hidden and
   * un-hit-testable objects drop out here, once, rather than in four tools.
   */
  select(payload: P, objectIds: readonly string[]): CreativeSelection
  /**
   * transform — the patch that moves/scales/rotates the selection by a
   * document-space matrix. A patch rather than a new payload, so the shared
   * Transform tool is undoable in every environment by construction.
   */
  transformPatch(payload: P, selection: CreativeSelection, matrix: readonly number[]): unknown
  /** comment — is this object still a legal anchor for a comment? */
  canAnchorComment(payload: P, objectId: string): boolean
  /** export — the formats this environment offers. */
  exportFormats(): readonly CreativeExportFormat<P>[]
}

/** Behaviours an environment MAY implement; the shell asks before offering. */
export interface CreativeModeMay<P = unknown> {
  /** Rulers and guides, where the domain is spatial (Flux's ruler is time). */
  rulers?: {
    unitsKey: string
    guides(payload: P): readonly { axis: 'x' | 'y'; at: number }[]
  }
  /** Artboards / pages / frames — a navigable sequence for Present mode. */
  sequence?: {
    items(payload: P): readonly { id: string; labelKey?: string; label?: string }[]
  }
  /** A time axis. Present only for time-based environments. */
  timeline?: {
    durationMs(payload: P): number
    frameRate(payload: P): number
  }
}

/** The loaded environment: everything it MUST do, plus whatever it MAY. */
export type CreativeModeRuntime<P = unknown> = {
  readonly modeId: CreativeModeId
  /** The payload schema version this build writes. */
  readonly payloadSchema: number
} & CreativeModeMust<P> &
  CreativeModeMay<P>

/**
 * The matrix as data, for the documentation test that asserts the prose in
 * `docs/architecture/creative-core.md` still describes the code.
 *
 * Keeping it here rather than only in the interface is what makes "the matrix
 * is declared" checkable: the interface is erased at runtime, and a table
 * nothing reads drifts from the type it claims to describe within a phase.
 */
export const MUST_CAPABILITIES = [
  'create',
  'load',
  'save',
  'dispose',
  'applyPatch',
  'invertPatch',
  'select',
  'transformPatch',
  'canAnchorComment',
  'exportFormats',
] as const satisfies readonly (keyof CreativeModeMust)[]

export const MAY_CAPABILITIES = ['rulers', 'sequence', 'timeline'] as const satisfies readonly (
  keyof CreativeModeMay
)[]

import { nid } from '@/lib/id'
import { CREATIVE_DOC_PREFIX, type CreativeDocumentKind, type CreativeModeId } from './ids'

/**
 * The creative document abstraction (25.1).
 *
 * A creative document is an **envelope** the Core owns plus a **payload** the
 * Core never inspects. That split is the single most load-bearing decision in
 * this phase: it is what lets a Bézier drawing, an 8000×8000 raster composite,
 * a 500-page book and a multi-track timeline be the same kind of project
 * citizen without any of them being distorted into a shared god-object.
 *
 * The Core owns, and is allowed to read:
 *
 *   id · kind · schema versions · title · created/modified · the environment
 *   that authored it · project membership · asset references · outbound
 *   document references
 *
 * The mode owns, and the Core treats as opaque bytes:
 *
 *   everything else
 *
 * ## Two schema versions, not one
 *
 * `schema` versions the **envelope** — the fields above. `payloadSchema`
 * versions the **mode's own format**. They move independently on purpose: a
 * Core change that adds an envelope field must not force four environments to
 * bump their document format, and Trace shipping a new path representation
 * must not invalidate a Folio book. The existing `VaultExport` learned this
 * the expensive way — it is at v7 and grows a version every time any document
 * kind changes anything.
 *
 * ## Why creative documents are not in `VaultExport`
 *
 * `VaultExport` is one JSON object holding the whole vault, and it is read
 * into memory whole. A creative payload is a multi-megabyte blob; several of
 * them are a browser tab that does not open. Creative documents therefore get
 * their own container (`CreativeDocumentStore`), metadata separated from
 * payload, and the export path references them rather than inlining them.
 */

/** Envelope schema this build writes. Bump when a field below changes meaning. */
export const CREATIVE_ENVELOPE_SCHEMA = 1

/**
 * A reference from one creative document to something outside itself.
 *
 * This is the *primitive* — 25.6 gives each pairing its semantics. What is
 * settled here is that a reference is a link and never a copy: it names a
 * target, it records what the referrer believes about the target's freshness,
 * and it is resolvable, dangling or forbidden, never silently absent.
 */
export interface CreativeReference {
  /** Stable id of the reference itself, so a UI can address one of several. */
  id: string
  /** What is on the other end. */
  target:
    | { type: 'document'; documentId: string }
    | { type: 'asset'; assetId: string }
    | { type: 'object'; documentId: string; objectId: string }
    /**
     * A project symbol (26.9) the document draws, and how many times — its
     * instances and the instances inside other symbols'. What Find Usages and
     * the project graph read without opening the document.
     */
    | { type: 'symbol'; symbolId: string; instances: number }
  /**
   * The target's `modifiedAt` as of the last time this referrer rendered it.
   * Staleness is `target.modifiedAt > seenAt`; a reference that has never been
   * resolved carries 0 and is stale by definition.
   */
  seenAt: number
  /** Whether the placement is a live link or has been flattened into the referrer. */
  mode: 'link' | 'flattened'
}

/**
 * The last word on whether a document is in the trash, and when it was said. A
 * restore is a word too: whichever copy of the document has the later one is
 * right, wherever the two meet — the project's room, or Drive.
 */
export interface DocumentTrash {
  at: number
  in: boolean
  by?: string
}

/** Everything the Core knows about a creative document without loading it. */
export interface CreativeDocumentMeta {
  id: string
  /** The document kind, e.g. `trace.drawing`. Owned by an environment. */
  kind: CreativeDocumentKind
  /** The environment that created it. Kept for provenance, never for dispatch. */
  authoredIn: CreativeModeId
  /** Envelope schema version — see {@link CREATIVE_ENVELOPE_SCHEMA}. */
  schema: number
  /** The mode's own payload schema version. The Core compares, never interprets. */
  payloadSchema: number
  title: string
  projectId: string
  createdAt: number
  modifiedAt: number
  /** Asset ids this document consumes, so the graph and Find Usages can index it. */
  assets: string[]
  /** Outbound references — see {@link CreativeReference}. */
  references: CreativeReference[]
  /**
   * The shared state this envelope's payload was saved from (26.13): its Yjs
   * state vector, base64. Opening the document asks whether the shared state
   * has seen all of it — when it has not, the stored payload holds work that
   * never reached the shared state (saved on a device realtime did not reach)
   * and is written into it rather than overwritten by it. Absent for a
   * document saved without collaboration.
   */
  sync?: { stateVector: string }
  /** Absent for a document nobody ever deleted. Changed by the store's `setTrash` alone: saving a document never moves it in or out. */
  trash?: DocumentTrash
}

/** Envelope + payload, as written to storage and read back. */
export interface CreativeDocumentRecord<P = unknown> {
  meta: CreativeDocumentMeta
  payload: P
}

/** What a caller supplies to create a document; the Core fills in the rest. */
export interface CreativeDocumentSeed {
  kind: CreativeDocumentKind
  modeId: CreativeModeId
  projectId: string
  title: string
  /** The mode's payload schema at creation time. */
  payloadSchema: number
}

/** A fresh creative document id, e.g. `cdoc_m4k2x1a9q`. */
export function newCreativeDocumentId(): string {
  return nid(CREATIVE_DOC_PREFIX)
}

/** A new envelope. `now` is injectable so the round-trip tests are not clocks. */
export function createDocumentMeta(
  seed: CreativeDocumentSeed,
  now: number = Date.now(),
): CreativeDocumentMeta {
  return {
    id: newCreativeDocumentId(),
    kind: seed.kind,
    authoredIn: seed.modeId,
    schema: CREATIVE_ENVELOPE_SCHEMA,
    payloadSchema: seed.payloadSchema,
    title: seed.title,
    projectId: seed.projectId,
    createdAt: now,
    modifiedAt: now,
    assets: [],
    references: [],
  }
}

/**
 * How a stored version compares to what this build can handle.
 *
 * `newer` is the case that matters. A document written by a later build may
 * contain fields this one would drop, and dropping them on the next save is
 * silent data loss — the single failure mode `docs/limitations.md` promises
 * the app does not have. So `newer` is a refusal, not a warning.
 */
export type SchemaRelation = 'older' | 'current' | 'newer'

export function compareSchema(stored: number, supported: number): SchemaRelation {
  if (stored > supported) return 'newer'
  if (stored < supported) return 'older'
  return 'current'
}

/** Why the Core refused to open a document. */
export type CreativeOpenRefusal =
  | { reason: 'newer-envelope'; stored: number; supported: number }
  | { reason: 'newer-payload'; stored: number; supported: number }
  | { reason: 'unknown-mode'; kind: CreativeDocumentKind }
  | { reason: 'unavailable-mode'; modeId: CreativeModeId }
  | { reason: 'not-found'; documentId: string }

/**
 * The envelope half of the open check, kept pure so the refusal path is
 * testable without a store, a mode or a browser.
 */
export function checkEnvelope(
  meta: Pick<CreativeDocumentMeta, 'schema'>,
): CreativeOpenRefusal | null {
  if (compareSchema(meta.schema, CREATIVE_ENVELOPE_SCHEMA) === 'newer') {
    return {
      reason: 'newer-envelope',
      stored: meta.schema,
      supported: CREATIVE_ENVELOPE_SCHEMA,
    }
  }
  return null
}

/**
 * Add or replace a reference by id, returning a new array. References are
 * replaced rather than appended so that re-resolving a link updates `seenAt`
 * instead of growing a second entry for the same target.
 */
export function upsertReference(
  refs: readonly CreativeReference[],
  ref: CreativeReference,
): CreativeReference[] {
  const i = refs.findIndex((r) => r.id === ref.id)
  if (i === -1) return [...refs, ref]
  const next = refs.slice()
  next[i] = ref
  return next
}

/** Is this reference out of date with respect to its target's modification time? */
export function isStale(ref: CreativeReference, targetModifiedAt: number): boolean {
  return ref.mode === 'link' && targetModifiedAt > ref.seenAt
}

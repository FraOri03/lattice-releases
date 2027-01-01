import type { ObjectKey, Sha256Hex } from './objectStore.js'

/**
 * The model registry's read API (27.1.5, #556; the tables, the writes and the
 * review rule are 27.3.6, #568; ingestion is 27.3.7, #569).
 *
 * **Types only.** What placement (27.2.2) and the workflow manifests (27.2.3)
 * read: a revision by reference, whether it may be used, and the approved set.
 * Writes are not here, on purpose — they go through admin operations under
 * `requireAdmin`, `auditedAction` and the step-up list, and a read interface
 * with a write method on it is how a placement function ends up able to approve
 * a model.
 *
 * ## What exists today, and why this is not it
 *
 * `comfy/pins.json` pins three files with a digest, a size, a source and a
 * licence each, plus a `rejected` list with reasons — exemplary for three files
 * baked into one image. It has no revision lifecycle, no LoRA, no revocation
 * and no reviewer: "a pin change is its own PR, reviewed by someone who did not
 * make it" is a convention (`docs/ai-security-review.md` § How a pin is
 * updated). The registry makes the same rule data — `reviewedBy <> addedBy` is a
 * database constraint in 27.3.6, not a sentence.
 */

/** What a revision is a revision of. A workflow manifest is one too. */
export type ModelKind =
  | 'checkpoint'
  | 'lora'
  | 'vae'
  | 'upscaler'
  | 'workflow'
  /* 41.3 — the parts newer models arrive as, one file each. */
  | 'diffusion-model'
  | 'text-encoder'
  | 'controlnet'
  | 'clip-vision'

/**
 * A revision's lifecycle. Forward only, like a job's: a revoked revision is
 * never re-approved — a fixed one is a new revision.
 */
export type ModelRevisionStatus = 'candidate' | 'approved' | 'deprecated' | 'revoked'

/**
 * How a manifest, a placement decision or a provenance record names a model:
 * `registryId@revision`, never a filename. One filename can mean two files
 * once the registry holds more than one revision of anything.
 */
export interface ModelRevisionRef {
  readonly registryId: string
  readonly revision: string
}

/** The licence verdict, in the terms `licensing.ts` already answers in. */
export interface ModelLicence {
  /** An SPDX id where one exists (`MIT`, `BSD-3-Clause`), the licence name otherwise. */
  readonly id: string
  readonly url: string
  readonly commercialUse: 'allowed' | 'allowed-with-restrictions' | 'forbidden'
  readonly attributionRequired: boolean
  /** The licence's use restrictions travel with outputs (RAIL's do). */
  readonly restrictionsTravel: boolean
}

/** One immutable revision. A change is a new revision; nothing here is edited. */
export interface ModelRevision extends ModelRevisionRef {
  readonly kind: ModelKind
  readonly displayName: string
  readonly sha256: Sha256Hex
  readonly sizeBytes: number
  /** Where the bytes live in the bucket, once mirrored (27.3.7). */
  readonly objectKey?: ObjectKey
  /** Where they came from, on an allowlisted host. */
  readonly sourceUrl: string
  /**
   * The file a worker image installs it as, for a revision baked into one
   * (`comfy/pins.json`'s `id`). A property of the revision, never how anything
   * refers to it — that is `registryId@revision`, always.
   */
  readonly fileName?: string
  /** For a workflow manifest: the revisions its graph loads (27.2.3). */
  readonly loads?: readonly ModelRevisionRef[]
  readonly licence: ModelLicence
  readonly status: ModelRevisionStatus
  /** A project-private revision runs locally and is never approved for the hosted worker. */
  readonly projectId?: string
  readonly addedBy: string
  /** Never equal to `addedBy` — enforced in data by 27.3.6. */
  readonly reviewedBy?: string
  readonly createdAt: number
  readonly reviewedAt?: number
  /** When it was revoked (27.4.3): the grace before its bytes may leave the bucket runs from here. */
  readonly revokedAt?: number
}

/**
 * Why a revision cannot be used, by name. Placement refuses with one of these;
 * provenance that already names the revision is never deleted because of it.
 */
export type ModelUnusableReason = 'unknown' | 'candidate' | 'deprecated' | 'revoked' | 'private'

export type ModelUsability =
  | { readonly usable: true; readonly revision: ModelRevision }
  | { readonly usable: false; readonly reason: ModelUnusableReason }

export interface ModelRegistryReader {
  /** One revision, whatever its status — provenance must stay readable. */
  revision(ref: ModelRevisionRef): Promise<ModelRevision | null>
  /** Whether the hosted worker may run it, with the reason when not. */
  usability(ref: ModelRevisionRef): Promise<ModelUsability>
  /** The deployment-wide approved set, optionally of one kind. */
  approved(kind?: ModelKind): Promise<readonly ModelRevision[]>
}

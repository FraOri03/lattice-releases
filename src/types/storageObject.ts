/**
 * One object the deployment's bucket holds, as the server's ledger records it
 * (27.3.3, #565) — the `storage_objects` table, and its memory twin.
 *
 * The bucket is the bytes; this row is what the server knows about them:
 * whose project they belong to, who put them there, what they were promised
 * to be, and whether that promise was checked. An object counts only once it
 * is `complete` — that is, once the server has verified its size and its
 * SHA-256 against what was declared when the upload was signed.
 */

export type StoredObjectKind = 'input' | 'output' | 'asset' | 'model' | 'tmp'

export type StoredObjectState =
  /**
   * Signed for upload; not yet verified. Handed out, reused or released as
   * nothing — but it holds space, so the quotas count it (27.4.4): a quota
   * that waited for completion would let a burst of signed uploads all fit.
   */
  | 'pending'
  /** Verified: the size and the SHA-256 are the declared ones. */
  | 'complete'
  /**
   * Being removed (27.3.8): nothing referenced it a moment ago, and whoever
   * moved it here is checking once more before the bytes go. Only that
   * request moves it on, back to `complete` or on to `deleted`, so two
   * releases cannot both decide, and a reference taken meanwhile is seen.
   */
  | 'deleting'
  /** Removed from the bucket, or abandoned before it was verified. */
  | 'deleted'

export interface StoredObjectRecord {
  /** The object key — built by `objectKeys.ts`, never a client's path. */
  key: string
  projectId: string
  kind: StoredObjectKind
  /** The SHA-256 declared when the upload was signed, and verified at completion. */
  sha256: string
  size: number
  contentType: string
  /** The verified identity's subject that signed the upload — the first one is the project's claim (27.3.2). */
  createdBy: string
  /**
   * For an input or an asset, `complete` means the server verified the size
   * and the SHA-256 when the upload finished. For a result (`output`, 27.3.5)
   * it means the endpoint verified its size and type by `HEAD` when the job
   * closed; its SHA-256 is the worker's report, which the collector checks
   * before keeping a byte — reading it back here would prove only that the
   * worker hashed what it uploaded.
   */
  state: StoredObjectState
  /** A multipart upload's id while it is in progress. */
  uploadId: string | null
  createdAt: number
  completedAt: number | null
  deletedAt: number | null
  /** Until when retention keeps it (27.4.3). Null while no policy has set one. */
  retainedUntil: number | null
  /**
   * The trace of the job or upload that first stored it (27.6.1): what joins
   * an object to the click that made it. Absent on rows written before that.
   */
  traceId?: string
}

/** Why a reference was let go: each trigger of the deletion map names itself (27.3.8). */
export type StoredObjectReleaseReason =
  /** The asset was purged from the trash, by hand or after thirty days. */
  | 'asset-purged'
  /** The project was deleted by its owner, from a device. */
  | 'project-purged'
  /** The project was deleted by an operator, and tombstoned (32.9). */
  | 'project-deleted'
  /** A member removed the file, having been shown what used it (41.12). */
  | 'file-removed'

/**
 * One thing that needs an object kept (27.3.8): the `storage_refs` table, and
 * its memory twin.
 *
 * The server cannot read anybody's vault, so it cannot find out what still
 * uses an object. It is told instead. A reference is written when an asset's
 * copy is stored, and released when the asset or its project is deleted.
 * An object is deleted only once nothing holds it: never inferred from an
 * absence, always from a release somebody stated. A released reference is
 * kept, with who released it and why, for 27.4.3's reports.
 */
export interface StoredObjectRef {
  readonly key: string
  readonly projectId: string
  /** `asset:<assetId>`: the asset, the same entity on every device of its project. */
  readonly referrer: string
  readonly createdBy: string
  readonly createdAt: number
  readonly releasedAt: number | null
  readonly releasedBy: string | null
  readonly releaseReason: StoredObjectReleaseReason | null
}

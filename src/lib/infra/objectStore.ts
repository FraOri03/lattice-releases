/**
 * `ObjectStore` — the contract for remote object storage (27.1.5, #556; the
 * S3-compatible adapter is 27.3.1, #563).
 *
 * **Types only**, and deliberately **not** called `StorageProvider`: that name
 * is the vault's own interface (`src/lib/storage/StorageProvider.ts`, IndexedDB
 * and Google Drive, about forty importers), and a remote store that shadowed it
 * would make "the local copy" and "the deployment's bucket" the same word.
 * `docs/architecture/infrastructure-audit.md` § 2.5 records the alternatives.
 *
 * ## What it is for, and what it is not
 *
 * Transit and retention for job inputs and outputs, and the canonical home of
 * registry model revisions — never the canonical copy of a user's asset. The
 * vault stays the user's copy, which is what keeps a project openable with no
 * deployment behind it (§ 2.5, decision 3).
 *
 * The implementation is server-side only. A browser never holds a bucket
 * credential; it gets {@link PresignedRequest}s minted by an endpoint that has
 * read the project's ACL first.
 *
 * ## Object storage is not a disk
 *
 * There is no rename, no append, no directory and no partial write: an object
 * is put whole, under a key, with a checksum, and replaced only by another put.
 * Anything that wants a POSIX volume — a worker loading weights — stages from
 * here first (27.4.2, #572).
 */

/**
 * A full SHA-256, as 64 lower-case hex characters — the one content identity
 * across the vault, the Creative Core and the bucket (§ 2.5, decision 2).
 *
 * Branded so a 24-character Core digest, a uuid or an asset id cannot be passed
 * where a verified digest is required. Nothing constructs one in this file: the
 * function that checks the grammar and returns the brand belongs to 27.3.8.
 */
export type Sha256Hex = string & { readonly __brand: 'Sha256Hex' }

/**
 * An object key that a server function generated and validated.
 *
 * Branded for the same reason: **an object key is never a trusted path**. Its
 * grammar and the functions that build one from server-generated parts are
 * 27.3.2's (#564); a user's filename never reaches it, and lives in metadata.
 */
export type ObjectKey = string & { readonly __brand: 'ObjectKey' }

/**
 * What a job input carries when it travels by reference rather than inline.
 *
 * The server checks every field against the object before a job is reserved —
 * existence, the job's project, digest and size — so a reference names a
 * claim, and the claim is verified.
 */
export interface ObjectRef {
  readonly key: ObjectKey
  readonly sha256: Sha256Hex
  readonly size: number
  readonly contentType: string
}

/** What a `HEAD` says about an object. */
export interface ObjectHead {
  readonly key: ObjectKey
  readonly size: number
  readonly contentType: string
  /** Present when the provider stored a SHA-256 checksum with the object. */
  readonly sha256?: Sha256Hex
  readonly etag?: string
  readonly lastModified?: number
}

/** A whole-object write from the server. Never larger than one request carries. */
export interface PutObjectInput {
  readonly key: ObjectKey
  readonly body: Uint8Array
  readonly sha256: Sha256Hex
  readonly contentType: string
}

/** A byte range, inclusive at both ends as HTTP's `Range` header is. */
export interface ByteRange {
  readonly start: number
  readonly end?: number
}

export interface ObjectListPage {
  readonly objects: readonly ObjectHead[]
  /** Absent on the last page. Opaque: only the store that issued it reads it. */
  readonly cursor?: string
}

/**
 * A signed request a browser or a worker sends straight to the bucket.
 *
 * A bearer credential until `expiresAt`, with its signature in the query
 * string — so it is never logged, never persisted and never put in an app URL
 * (27.2.5's redaction covers the parameters it carries).
 */
export interface PresignedRequest {
  readonly method: 'PUT' | 'GET'
  readonly url: string
  /** Headers the request must carry for the signature to hold. */
  readonly headers: Readonly<Record<string, string>>
  readonly expiresAt: number
}

export interface PresignPutInput {
  readonly key: ObjectKey
  readonly size: number
  readonly sha256: Sha256Hex
  readonly contentType: string
  /** Minutes for a browser upload; never more than the store allows. */
  readonly expiresInSeconds: number
}

/**
 * A PUT for bytes nobody has seen yet — a job's result (27.3.5). Signed for its
 * key and type and nothing else, because the digest exists only once the
 * worker holds the bytes.
 */
export interface PresignResultPutInput {
  readonly key: ObjectKey
  /** The one type the bytes may arrive as. It is signed, so another is refused by the bucket. */
  readonly contentType: string
  /** At most the job's deadline. */
  readonly expiresInSeconds: number
}

export interface PresignGetInput {
  readonly key: ObjectKey
  /** At most the job's deadline for a worker; minutes for a browser. */
  readonly expiresInSeconds: number
}

/** An upload in parts, for objects larger than one request should carry. */
export interface MultipartUpload {
  readonly key: ObjectKey
  readonly uploadId: string
}

export interface CompletedPart {
  readonly partNumber: number
  readonly etag: string
}

export interface IncompleteUpload extends MultipartUpload {
  readonly initiatedAt: number
}

/**
 * Every way a storage operation can fail, named once — the storage
 * counterpart of `AI_FAILURES`, so a caller can branch on a code rather than
 * parse a provider's error body.
 */
export type ObjectStoreFailure =
  /** No store on this deployment. */
  | 'not-configured'
  /** `STORAGE_DISABLED` is set: the runtime kill switch (27.3.1). */
  | 'disabled'
  | 'not-found'
  /** The bytes that arrived are not the bytes that were promised. */
  | 'checksum-mismatch'
  | 'too-large'
  /** The provider asked us to slow down (503 SlowDown, 429). */
  | 'throttled'
  /** The server's clock is outside the signature's tolerance. */
  | 'clock-skew'
  /** The credential the server holds may not do this. */
  | 'denied'
  /** The provider did not answer, or answered with an error it did not explain. */
  | 'unavailable'

export interface ObjectStoreHealth {
  readonly ok: boolean
  readonly failure?: ObjectStoreFailure
  readonly checkedAt: number
}

export interface ObjectStore {
  /** Which adapter this is — `s3` for the S3-compatible one. Not a vendor name. */
  readonly id: string
  put(input: PutObjectInput): Promise<ObjectHead>
  /** `null` for an object that does not exist. Every other failure throws. */
  head(key: ObjectKey): Promise<ObjectHead | null>
  get(key: ObjectKey, range?: ByteRange): Promise<{ readonly head: ObjectHead; readonly body: Uint8Array }>
  /** Idempotent: deleting what is not there succeeds. */
  delete(key: ObjectKey): Promise<void>
  list(prefix: string, cursor?: string, limit?: number): Promise<ObjectListPage>
  presignPut(input: PresignPutInput): Promise<PresignedRequest>
  /**
   * A worker's upload of a result (27.3.5): its key and its type are signed,
   * and what arrives is checked afterwards — its size and type by {@link head}
   * when the job closes, its SHA-256 by whoever collects it.
   */
  presignResultPut(input: PresignResultPutInput): Promise<PresignedRequest>
  presignGet(input: PresignGetInput): Promise<PresignedRequest>
  createMultipart(key: ObjectKey, contentType: string): Promise<MultipartUpload>
  presignPart(
    upload: MultipartUpload,
    partNumber: number,
    size: number,
    expiresInSeconds: number,
  ): Promise<PresignedRequest>
  /**
   * A part copied from an object already in the bucket, so its bytes never
   * leave it (41.4). `ifMatch` is the ETag it must still have.
   */
  copyPart(upload: MultipartUpload, partNumber: number, from: ObjectKey, range: Required<ByteRange>, ifMatch: string): Promise<CompletedPart>
  completeMultipart(upload: MultipartUpload, parts: readonly CompletedPart[]): Promise<ObjectHead>
  abortMultipart(upload: MultipartUpload): Promise<void>
  /** Uploads begun and never completed — paid storage until somebody aborts them. */
  listIncompleteMultipart(prefix: string): Promise<readonly IncompleteUpload[]>
  health(): Promise<ObjectStoreHealth>
}

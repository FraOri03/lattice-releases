import type { PresignedRequest } from './objectStore.js'
import type { UploadKind } from './storagePolicy.js'
import type { BucketCensus } from './bucketCensus.js'
import type { StorageQuotaCounter, StorageQuotas, StorageUsage } from './storageQuotas.js'

/**
 * The browser ↔ endpoint protocol for moving bytes to and from the bucket
 * (27.3.3, #565).
 *
 * Served by the AI dispatcher (`api/ai/[op].ts`) under a `storage-` prefix —
 * not by a new function: the deployment runs twelve of twelve, and a
 * thirteenth has broken a deploy with a green build twice
 * (`.vercelignore`). The endpoints never carry the bytes; they sign short-lived
 * URLs the browser sends the bytes to directly, and verify what arrived.
 */

export const STORAGE_PRESIGN_PUT_URL = '/api/ai/storage-presign-put'
export const STORAGE_PRESIGN_PART_URL = '/api/ai/storage-presign-part'
export const STORAGE_COMPLETE_URL = '/api/ai/storage-complete'
export const STORAGE_PRESIGN_GET_URL = '/api/ai/storage-presign-get'
export const STORAGE_ABORT_URL = '/api/ai/storage-abort'
export const STORAGE_RELEASE_URL = '/api/ai/storage-release'
export const STORAGE_RELEASE_PROJECT_URL = '/api/ai/storage-release-project'
export const STORAGE_USAGE_URL = '/api/ai/storage-usage'
export const STORAGE_LIST_URL = '/api/ai/storage-list'
export const STORAGE_DESCRIBE_URL = '/api/ai/storage-describe'
export const STORAGE_USES_URL = '/api/ai/storage-uses'
export const STORAGE_REMOVE_URL = '/api/ai/storage-remove'

/** Why a transfer was refused, by name — each owes the user a different sentence. */
export type StorageRefusalReason =
  | 'not-configured'
  | 'disabled'
  | 'unauthenticated'
  | 'not-a-member'
  | 'role'
  /** The key named belongs to another project than the request's. */
  | 'wrong-project'
  | 'invalid'
  | 'empty'
  | 'too-large'
  | 'mime'
  /** What arrived is not the SHA-256 the upload was signed for. */
  | 'checksum-mismatch'
  | 'size-mismatch'
  | 'not-found'
  /** The object is already complete: a second `complete` changes nothing, and says so. */
  | 'replayed'
  /** The object is being removed this moment (27.3.8). Asking again shortly gets a settled answer. */
  | 'busy'
  /** Something uses it that the request did not name, or a job may still read it (41.12). */
  | 'in-use'
  /** The project was deleted (32.9): nothing more is stored for it, ever (27.3.8). */
  | 'project-deleted'
  /** A storage quota has no room for it (27.4.4); `refusal` names which. */
  | 'quota'
  /** The deployment's downloads for the window are spent (27.4.4). */
  | 'egress'
  /** The project's AI policy keeps its files out of the bucket (27.4.4). */
  | 'project-policy'
  | 'unavailable'

export interface StorageErrorResponse {
  readonly error: string
  readonly reason: StorageRefusalReason
  /**
   * For `quota` and `egress`, the counter that refused; for `project-policy`,
   * the rule (`policy-storage`); for `not-a-member` on a project with no room,
   * `storage-claimed`: another account stored its first file (F13, #634). What
   * the sentence on screen names.
   */
  readonly refusal?: StorageQuotaCounter | 'policy-storage' | 'storage-claimed'
}

export interface PresignPutBody {
  readonly projectId: string
  readonly kind: UploadKind
  readonly sha256: string
  readonly size: number
  readonly contentType: string
  /**
   * For an asset's copy (27.3.8): the asset it is the copy of. Required for
   * that kind. The server records the asset's reference to the object, so the
   * object stays while the asset does, and goes only when the asset's purge
   * releases it.
   */
  readonly assetId?: string
  /** What the file is called, for the library to show (41.2). Never part of a key. */
  readonly name?: string
  readonly googleToken?: string
}

export type PresignPutResponse =
  /** The same bytes are already there: nothing to upload. */
  | { readonly state: 'exists'; readonly key: string; readonly sha256: string; readonly size: number }
  | { readonly state: 'upload'; readonly key: string; readonly put: PresignedRequest }
  | {
      readonly state: 'multipart'
      readonly key: string
      readonly uploadId: string
      readonly partBytes: number
      readonly parts: number
    }

export interface PresignPartBody {
  readonly projectId: string
  readonly key: string
  readonly uploadId: string
  readonly partNumber: number
  readonly googleToken?: string
}

export interface PresignPartResponse {
  readonly part: PresignedRequest
}

export interface CompleteBody {
  readonly projectId: string
  readonly key: string
  /** For a multipart upload: each part's number and the ETag the bucket answered with. */
  readonly parts?: readonly { readonly partNumber: number; readonly etag: string }[]
  readonly googleToken?: string
}

export interface CompleteResponse {
  readonly state: 'complete'
  readonly key: string
  readonly sha256: string
  readonly size: number
}

export interface PresignGetBody {
  readonly projectId: string
  readonly key: string
  readonly googleToken?: string
}

export interface PresignGetResponse {
  readonly get: PresignedRequest
  readonly sha256: string
  readonly size: number
  readonly contentType: string
}

export interface AbortBody {
  readonly projectId: string
  readonly key: string
  readonly googleToken?: string
}

export interface ReleaseBody {
  readonly projectId: string
  /** An asset copy's key: `p/<projectId>/assets/<sha256>`. */
  readonly key: string
  readonly assetId: string
  readonly googleToken?: string
}

/** What became of an object once a reference to it was released (27.3.8). */
export type ReleasedObjectState =
  /** Nothing held it, and its bytes are gone. */
  | 'deleted'
  /** Another reference still holds it: another asset of the project with the same bytes. */
  | 'referenced'
  /** A retention floor still keeps it; the sweeper deletes it once that passes (27.4.3). */
  | 'retained'
  /** Another request is removing it this moment. */
  | 'removing'
  /** Its upload never finished. */
  | 'pending'
  /** It was already gone. */
  | 'gone'

export interface ReleaseResponse {
  readonly key: string
  /**
   * Whether this request released the asset's reference. False for a release
   * already made, from this device or another, which is not a failure: the
   * object is settled either way, as `object` says.
   */
  readonly released: boolean
  readonly object: ReleasedObjectState
}

export interface StorageUsageBody {
  readonly projectId: string
  readonly googleToken?: string
}

/**
 * Everything an upload to this project is checked against (27.4.4): what the
 * quotas count now, the quotas, the window's egress, and whether the project
 * keeps its files out of the bucket. The browser predicts with these and the
 * same functions the endpoint refuses with.
 */
export interface StorageUsageResponse {
  readonly usage: StorageUsage
  readonly quotas: StorageQuotas
  /** Bytes the deployment has signed for download in the current window. */
  readonly egressUsed: number
  /** The asker's own share of those bytes, against `quotas.accountEgressBytes`. */
  readonly accountEgressUsed: number
  readonly storageAllowed: boolean
  /**
   * The whole bucket as the provider lists it, by area — what the ledger above
   * cannot see (the AI models, the library, staging). Null when the provider
   * could not be asked, and absent from an older server: the project's own
   * figures stand either way, and a screen says the bucket's size is not known
   * rather than drawing the ledger as if it were the bucket.
   */
  readonly bucket?: BucketCensus | null
}

export interface ReleaseProjectBody {
  readonly projectId: string
  readonly googleToken?: string
}

export interface ReleaseProjectResponse {
  /** References released by this request. */
  readonly released: number
  /** Objects removed from the bucket. */
  readonly deleted: number
  /**
   * Objects a retention floor still keeps, such as a job's input while the job
   * may read it. Each is deleted once its floor passes, by 27.4.3's sweeper.
   */
  readonly retained: number
  /** Objects a reference taken during the deletion still holds. */
  readonly kept: number
  /** Objects that could not be removed this time; asking again finishes them. */
  readonly failed: number
}

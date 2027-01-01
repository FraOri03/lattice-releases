import { claimOf } from '@/lib/collab/claimStore'
import { authService } from '@/lib/auth/AuthService'
import { sessionClient } from '@/lib/auth/sessionClient'
import { bytesOf, sha256Hex } from '@/lib/assets/contentHash'
import type { FileUse } from '@/lib/infra/libraryFiles'
import type { LibraryListing, LibraryRecord } from '@/lib/infra/resourceLibrary'
import type { PresignedRequest } from '@/lib/infra/objectStore'
import { uploadRefusal, type UploadKind } from '@/lib/infra/storagePolicy'
import {
  STORAGE_ABORT_URL,
  STORAGE_COMPLETE_URL,
  STORAGE_DESCRIBE_URL,
  STORAGE_LIST_URL,
  STORAGE_PRESIGN_GET_URL,
  STORAGE_PRESIGN_PART_URL,
  STORAGE_PRESIGN_PUT_URL,
  STORAGE_RELEASE_PROJECT_URL,
  STORAGE_RELEASE_URL,
  STORAGE_REMOVE_URL,
  STORAGE_USAGE_URL,
  STORAGE_USES_URL,
  type CompleteResponse,
  type PresignGetResponse,
  type PresignPartResponse,
  type PresignPutResponse,
  type ReleaseProjectResponse,
  type ReleaseResponse,
  type StorageErrorResponse,
  type StorageRefusalReason,
  type StorageUsageResponse,
} from '@/lib/infra/storageProtocol'

/**
 * Moving bytes to and from the deployment's bucket, from the browser
 * (27.3.3, #565).
 *
 * **Lazy by construction**: nothing on the first load imports this module;
 * the features that store something (27.3.4's inputs, 27.3.5's results,
 * 27.3.8's assets) load it when they need it, so `check:bundle` does not move.
 *
 * The bytes go straight to the bucket through URLs the endpoints sign, never
 * through a function. The digest is computed here first, so the server signs
 * for exactly these bytes and checks that exactly these bytes arrived; an
 * object the bucket already holds is not uploaded again. Large uploads go in
 * parts, each retried on its own — only those steps are retried, because only
 * they are idempotent: re-sending a part replaces it, re-completing an upload
 * is refused by name.
 *
 * It is also the client of the two releases (27.3.8): an asset letting go of
 * its copy, and a project's owner letting go of everything.
 */

export class TransferError extends Error {
  constructor(
    readonly reason: StorageRefusalReason | 'aborted' | 'network',
    message: string,
    /** The quota or the policy rule that refused, when the endpoint named one (27.4.4). */
    readonly refusal?: StorageErrorResponse['refusal'],
  ) {
    super(message)
    this.name = 'TransferError'
  }
}

export interface StoredRef {
  readonly key: string
  readonly sha256: string
  readonly size: number
  readonly contentType: string
}

export interface UploadOptions {
  readonly projectId: string
  readonly kind: UploadKind
  readonly blob: Blob
  readonly signal?: AbortSignal
  /** Bytes the bucket has acknowledged, of the total. */
  readonly onProgress?: (sent: number, total: number) => void
  /** For an asset's copy: the asset it is a copy of, whose reference keeps it (27.3.8). */
  readonly assetId?: string
  /** What the file is called, for the library to show (41.2). */
  readonly name?: string
  /** The trace of the job this upload is for, so every step of it joins the job's story (27.6.1). */
  readonly traceId?: string
}

const requireGoogleToken = () => authService.getAccessToken()

/** WebCrypto's digest, or the same one computed in JavaScript where there is none (27.3.8). */
const sha256Of = sha256Hex

async function ask<T>(url: string, body: Record<string, unknown>): Promise<T> {
  let res: Response
  try {
    // #654: what makes this account the first in a project nobody has shared yet
    const claim = typeof body.projectId === 'string' ? claimOf(body.projectId) : undefined
    res = await sessionClient.post(url, claim ? { ...body, claim } : body, requireGoogleToken)
  } catch (err) {
    throw new TransferError('network', err instanceof Error ? err.message : 'The server did not answer.')
  }
  const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (!res.ok) {
    const reason = (payload?.reason as StorageRefusalReason | undefined) ?? 'unavailable'
    const refusal = typeof payload?.refusal === 'string' ? (payload.refusal as StorageErrorResponse['refusal']) : undefined
    throw new TransferError(reason, String(payload?.error ?? `The server answered ${res.status}.`), refusal)
  }
  return payload as T
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * One PUT to the bucket, retried on a network failure or a 5xx — never on a
 * refusal, which another try would only repeat.
 */
async function sendTo(signed: PresignedRequest, body: Uint8Array, signal?: AbortSignal): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) throw new TransferError('aborted', 'The upload was cancelled.')
    let res: Response | null = null
    try {
      res = await fetch(signed.url, { method: signed.method, headers: signed.headers, body: body as BodyInit, signal })
    } catch (err) {
      if (signal?.aborted) throw new TransferError('aborted', 'The upload was cancelled.')
      if (attempt >= 2) throw new TransferError('network', err instanceof Error ? err.message : 'The bucket did not answer.')
    }
    if (res?.ok) return res
    if (res && res.status < 500) {
      throw new TransferError('unavailable', `The bucket refused the upload (${res.status}).`)
    }
    if (attempt >= 2) throw new TransferError('unavailable', `The bucket did not accept the upload (${res?.status ?? 'no answer'}).`)
    await sleep(200 * 4 ** attempt)
  }
}

/** Put a blob in the project's part of the bucket, or find it is already there. */
export async function uploadObject(opts: UploadOptions): Promise<StoredRef> {
  const { projectId, kind, blob, signal, onProgress } = opts
  const contentType = (blob.type || 'application/octet-stream').toLowerCase()
  // The same policy the endpoint applies, before a byte is hashed.
  const refused = uploadRefusal(kind, blob.size, contentType)
  if (refused) throw new TransferError(refused, `That ${kind} cannot be stored (${refused}).`)

  const bytes = await bytesOf(blob)
  const sha256 = await sha256Of(bytes)
  // The job's trace on every request this upload makes, so its [storage] lines and its row share it.
  const trace = opts.traceId ? { traceId: opts.traceId } : {}
  const signed = await signUpload({
    projectId,
    kind,
    sha256,
    size: bytes.byteLength,
    contentType,
    ...(opts.assetId ? { assetId: opts.assetId } : {}),
    ...(opts.name ? { name: opts.name } : {}),
    ...trace,
  })
  if (signed.state === 'exists') {
    onProgress?.(bytes.byteLength, bytes.byteLength)
    return { key: signed.key, sha256, size: signed.size, contentType }
  }

  try {
    if (signed.state === 'upload') {
      await sendTo(signed.put, bytes, signal)
      onProgress?.(bytes.byteLength, bytes.byteLength)
      const done = await ask<CompleteResponse>(STORAGE_COMPLETE_URL, { projectId, key: signed.key, ...trace })
      return { key: done.key, sha256: done.sha256, size: done.size, contentType }
    }

    const parts: { partNumber: number; etag: string }[] = []
    let sent = 0
    for (let n = 1; n <= signed.parts; n++) {
      const slice = bytes.subarray((n - 1) * signed.partBytes, Math.min(n * signed.partBytes, bytes.byteLength))
      const part = await ask<PresignPartResponse>(STORAGE_PRESIGN_PART_URL, {
        projectId,
        key: signed.key,
        uploadId: signed.uploadId,
        partNumber: n,
        ...trace,
      })
      const res = await sendTo(part.part, slice, signal)
      // The bucket's CORS must expose ETag (docs/storage/object-store.md).
      const etag = res.headers.get('etag')
      if (!etag) throw new TransferError('unavailable', 'The bucket answered a part without an ETag.')
      parts.push({ partNumber: n, etag })
      sent += slice.byteLength
      onProgress?.(sent, bytes.byteLength)
    }
    const done = await ask<CompleteResponse>(STORAGE_COMPLETE_URL, { projectId, key: signed.key, parts, ...trace })
    return { key: done.key, sha256: done.sha256, size: done.size, contentType }
  } catch (err) {
    // An upload that will not finish is abandoned, so it does not sit in the bucket half-made.
    if (!(err instanceof TransferError && err.reason === 'checksum-mismatch')) {
      await ask(STORAGE_ABORT_URL, { projectId, key: signed.key, ...trace }).catch(() => null)
    }
    throw err
  }
}

/**
 * Ask for an upload, waiting out an object that is being removed this moment
 * (27.3.8): the answer after it is settled, `exists` or a fresh upload.
 */
async function signUpload(body: Record<string, unknown>): Promise<PresignPutResponse> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await ask<PresignPutResponse>(STORAGE_PRESIGN_PUT_URL, body)
    } catch (err) {
      if (!(err instanceof TransferError && err.reason === 'busy') || attempt >= 2) throw err
      await sleep(250 * 2 ** attempt)
    }
  }
}

/**
 * Fetch an object the project holds, and check it is the bytes the server
 * recorded and, when the caller names them, the bytes it expects (27.3.8).
 */
export async function downloadObject(opts: {
  readonly projectId: string
  readonly key: string
  readonly signal?: AbortSignal
  /** The digest the caller's own record names: an asset's, which the copy must be. */
  readonly sha256?: string
  /** The trace of the job whose result this is, for its [storage] line (27.6.1). */
  readonly traceId?: string
}): Promise<Blob> {
  const signed = await ask<PresignGetResponse>(STORAGE_PRESIGN_GET_URL, {
    projectId: opts.projectId,
    key: opts.key,
    ...(opts.traceId ? { traceId: opts.traceId } : {}),
  })
  let res: Response
  try {
    res = await fetch(signed.get.url, { headers: signed.get.headers, signal: opts.signal })
  } catch (err) {
    throw new TransferError(opts.signal?.aborted ? 'aborted' : 'network', err instanceof Error ? err.message : 'The bucket did not answer.')
  }
  if (!res.ok) throw new TransferError('unavailable', `The bucket answered ${res.status}.`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  const digest = await sha256Of(bytes)
  if (bytes.byteLength !== signed.size || digest !== signed.sha256) {
    throw new TransferError('checksum-mismatch', 'What came back is not what the server recorded.')
  }
  if (opts.sha256 && digest !== opts.sha256) {
    throw new TransferError('checksum-mismatch', 'What came back is not the file this asset records.')
  }
  return new Blob([bytes as BlobPart], { type: signed.contentType })
}

/** An asset lets go of its copy (27.3.8). The answer says whether the object went. */
export function releaseStored(opts: {
  readonly projectId: string
  readonly key: string
  readonly assetId: string
}): Promise<ReleaseResponse> {
  return ask<ReleaseResponse>(STORAGE_RELEASE_URL, { ...opts })
}

/**
 * What an upload to this project is checked against (27.4.4): the quotas, what
 * they count now, the window's egress and whether the project keeps its files
 * out of the bucket — for a surface to show and to predict with.
 */
export function storageUsage(projectId: string): Promise<StorageUsageResponse> {
  return ask<StorageUsageResponse>(STORAGE_USAGE_URL, { projectId })
}

/** What the bucket holds for this project, each with its state and its name (41.2). */
export function listStored(projectId: string): Promise<LibraryListing> {
  return ask<LibraryListing>(STORAGE_LIST_URL, { projectId })
}

/** Say what one of the project's files is (41.2). */
export function describeStored(projectId: string, record: LibraryRecord): Promise<{ record: LibraryRecord }> {
  return ask<{ record: LibraryRecord }>(STORAGE_DESCRIBE_URL, { projectId, ...record })
}

/** What uses one of the project's files (41.12). */
export function usesOfStored(projectId: string, key: string): Promise<{ uses: FileUse[]; keptUntil: number | null }> {
  return ask(STORAGE_USES_URL, { projectId, key })
}

/** Remove one of the project's files, given what uses it as it was shown (41.12). */
export function removeStored(projectId: string, key: string, seen: readonly string[]): Promise<{ removed: true }> {
  return ask(STORAGE_REMOVE_URL, { projectId, key, seen })
}

/** A project's owner lets go of everything the project holds in the bucket (27.3.8). */
export function releaseProjectStored(projectId: string): Promise<ReleaseProjectResponse> {
  return ask<ReleaseProjectResponse>(STORAGE_RELEASE_PROJECT_URL, { projectId })
}

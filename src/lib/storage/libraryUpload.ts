import { askAdmin } from '@/lib/admin/adminClient'
import { LIBRARY_PART_BYTES, libraryPartRange, libraryParts } from '@/lib/infra/libraryFiles'
import type { CompletedPart, PresignedRequest } from '@/lib/infra/objectStore'

/**
 * Putting a large file on the library's shelf, from the browser straight to the
 * bucket (41.12, #866).
 *
 * In parts, a few at a time, each read from the disk as it is sent: the file is
 * never in memory whole. What has arrived is written down after each part, so an
 * upload stopped by a dropped line, a closed tab or a restart goes on from there.
 * A browser forgets which file it was reading, so going on means choosing the
 * same file again.
 */

const STORE = 'lattice-library-uploads'
const PARALLEL = 3
const TRIES = 4

/** An upload begun and not finished. */
export interface PendingUpload {
  readonly key: string
  readonly uploadId: string
  readonly size: number
  /** The file's own name and time, which is how the same one is recognised. */
  readonly name: string
  readonly modified: number
  readonly parts: readonly CompletedPart[]
}

export function pendingUploads(): PendingUpload[] {
  try {
    const kept = JSON.parse(localStorage.getItem(STORE) ?? '[]') as unknown
    if (!Array.isArray(kept)) return []
    return kept.filter((u): u is PendingUpload => !!u && typeof u.key === 'string' && typeof u.uploadId === 'string' && typeof u.size === 'number' && Array.isArray(u.parts))
  } catch {
    return []
  }
}

function keep(upload: PendingUpload | null, key: string): void {
  const others = pendingUploads().filter((u) => u.key !== key)
  try {
    localStorage.setItem(STORE, JSON.stringify(upload ? [...others, upload] : others))
  } catch {
    // A full disk costs the resuming, not the upload.
  }
}

export const sentOf = (upload: PendingUpload) =>
  upload.parts.reduce((n, p) => {
    const { start, end } = libraryPartRange(upload.size, p.partNumber)
    return n + end - start
  }, 0)

/** Whether this is the file an upload was begun with. */
export function isFileOf(upload: PendingUpload, file: File): boolean {
  return upload.name === file.name && upload.size === file.size && upload.modified === file.lastModified
}

async function ask<T>(body: Record<string, unknown>): Promise<T> {
  const reply = await askAdmin<T>(body)
  if (reply.ok) return reply.data
  throw Object.assign(new Error(reply.refused ? 'The server did not answer.' : reply.error), { status: reply.refused ? 0 : reply.status })
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** The bucket has no such upload: it was stopped, or swept. */
class UploadGone extends Error {}

async function sendPart(upload: PendingUpload, file: File, n: number, signal?: AbortSignal): Promise<CompletedPart> {
  const { start, end } = libraryPartRange(upload.size, n)
  for (let attempt = 1; ; attempt++) {
    let why = 'The bucket did not answer.'
    try {
      // Signed each time: a try after a long wait would find its link expired.
      const { part } = await ask<{ part: PresignedRequest }>({ action: 'library-upload-part', key: upload.key, uploadId: upload.uploadId, size: upload.size, partNumber: n })
      const res = await fetch(part.url, { method: part.method, headers: part.headers, body: file.slice(start, end), signal })
      if (res.ok) {
        // The bucket's CORS must expose ETag (docs/storage/object-store.md).
        const etag = res.headers.get('etag')
        if (!etag) throw new UploadGone('The bucket answered a part without an ETag.')
        return { partNumber: n, etag }
      }
      if (res.status === 404) throw new UploadGone('The bucket no longer has this upload: start it again.')
      why = `The bucket refused a part (${res.status}).`
    } catch (err) {
      signal?.throwIfAborted()
      if (err instanceof UploadGone) throw err
      why = err instanceof Error ? err.message : why
    }
    if (attempt >= TRIES) throw new Error(why)
    await sleep(500 * 4 ** (attempt - 1))
    signal?.throwIfAborted()
  }
}

/** Upload, or go on with an upload of the same file to the same key. */
export async function uploadToLibrary(
  file: File,
  key: string,
  opts: { readonly signal?: AbortSignal; readonly onProgress?: (sent: number, total: number) => void } = {},
): Promise<void> {
  const { signal, onProgress } = opts
  const before = pendingUploads().find((u) => u.key === key && isFileOf(u, file))
  let upload: PendingUpload
  if (before) upload = before
  else {
    const begun = await ask<{ uploadId: string; partBytes: number }>({ action: 'library-upload-begin', key, size: file.size })
    // A page from before a deploy that changed it would cut the file where the server does not.
    if (begun.partBytes !== LIBRARY_PART_BYTES) throw new Error('Reload the page: Lattice has been updated.')
    upload = { key, uploadId: begun.uploadId, size: file.size, name: file.name, modified: file.lastModified, parts: [] }
    keep(upload, key)
  }
  signal?.throwIfAborted()
  onProgress?.(sentOf(upload), file.size)

  const have = new Set(upload.parts.map((p) => p.partNumber))
  const todo = Array.from({ length: libraryParts(file.size) }, (_, i) => i + 1).filter((n) => !have.has(n))
  // One line failing stops the others: the parts still on their way are lost, the ones that arrived are not.
  const stop = new AbortController()
  const either = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal
  const line = async () => {
    for (let n = todo.shift(); n !== undefined; n = todo.shift()) {
      either.throwIfAborted()
      const part = await sendPart(upload, file, n, either)
      upload = { ...upload, parts: [...upload.parts, part] }
      keep(upload, key)
      onProgress?.(sentOf(upload), file.size)
    }
  }
  try {
    await Promise.all(Array.from({ length: PARALLEL }, line))
    signal?.throwIfAborted()
    const parts = [...upload.parts].sort((a, b) => a.partNumber - b.partNumber)
    await ask({ action: 'library-upload-complete', key, uploadId: upload.uploadId, size: upload.size, parts })
    keep(null, key)
  } catch (err) {
    stop.abort()
    // Nothing to go on with: the next try begins again.
    if (err instanceof UploadGone || (err as { status?: number }).status === 410) keep(null, key)
    throw err
  }
}

/** Give up an unfinished upload, so its parts are not kept and billed. */
export async function dropUpload(upload: PendingUpload): Promise<void> {
  await ask({ action: 'library-upload-abort', key: upload.key, uploadId: upload.uploadId })
  keep(null, upload.key)
}

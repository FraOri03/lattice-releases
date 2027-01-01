/**
 * Content identity (27.3.8, #570): the full SHA-256 of a file's bytes.
 *
 * One identity across the vault, the Creative Core and the bucket. The bucket
 * keys a project's objects by it (27.3.2), a download is verified against it,
 * and two assets with the same bytes are the same content whatever their ids.
 * A digest that is only good for deduplication, like a truncated hash or an
 * FNV fallback, cannot verify a download, so nothing here truncates.
 *
 * ## Without WebCrypto, still SHA-256
 *
 * `crypto.subtle` exists only in a secure context. A deployment opened over
 * plain HTTP on a LAN has none, and the Core used to fall back to FNV there:
 * a 32-bit hash under which two different images of the same length can share
 * an id, and one silently replaces the other. The fallback here is a real
 * SHA-256 (FIPS 180-4), so the same bytes have the same identity in every
 * browser, and the tests hold it to the published vectors.
 *
 * ## Large files in slices
 *
 * WebCrypto digests a whole buffer and cannot stream. Up to
 * {@link WHOLE_READ_MAX} the file is read whole and digested natively. Above
 * that it is read in slices into the incremental implementation, yielding
 * between slices, so hashing a long video costs time in the background
 * rather than the whole file in memory.
 */

import { Sha256 } from './sha256.js'

export { Sha256 }

/** Above this, a blob is hashed in slices rather than read whole. */
export const WHOLE_READ_MAX = 64 * 1024 * 1024
const SLICE_BYTES = 4 * 1024 * 1024

/** SHA-256 in plain JavaScript, for a context with no WebCrypto. */
export function sha256HexSync(bytes: Uint8Array): string {
  return new Sha256().update(bytes).hex()
}

/** The browser's digest, where this context has one. */
function subtle(): SubtleCrypto | undefined {
  const s = (globalThis as { crypto?: Crypto }).crypto?.subtle
  return s && typeof s.digest === 'function' ? s : undefined
}

function hex(digest: ArrayBuffer): string {
  let out = ''
  for (const byte of new Uint8Array(digest)) out += byte.toString(16).padStart(2, '0')
  return out
}

/** The full SHA-256 of these bytes: WebCrypto's where there is one, the same digest computed here where not. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const s = subtle()
  if (s) {
    try {
      return hex(await s.digest('SHA-256', bytes as BufferSource))
    } catch {
      // a context that has the API but refuses this buffer: the same digest, computed here
    }
  }
  return sha256HexSync(bytes)
}

/** A blob's bytes, in a browser and in a test environment that has only `FileReader`. */
export async function bytesOf(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') return new Uint8Array(await blob.arrayBuffer())
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(blob)
  })
}

const yieldToPage = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** The full SHA-256 of a file: read whole up to {@link WHOLE_READ_MAX}, in slices above it. */
export async function sha256OfBlob(
  blob: Blob,
  { wholeReadMax = WHOLE_READ_MAX, sliceBytes = SLICE_BYTES } = {},
): Promise<string> {
  if (blob.size <= wholeReadMax) return sha256Hex(await bytesOf(blob))
  const digest = new Sha256()
  for (let at = 0; at < blob.size; at += sliceBytes) {
    digest.update(await bytesOf(blob.slice(at, at + sliceBytes)))
    await yieldToPage()
  }
  return digest.hex()
}

/** How much of a file is in memory at once while it is read. */
const PART_BYTES = 8 * 1024 * 1024

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')

/**
 * What a file is called by its content: SHA-256 of the SHA-256 of each 8 MB of
 * it. A browser hashes nothing it does not hold whole, and a film does not fit;
 * the parts do. Two files of one name here are the same bytes.
 */
export async function hashFile(file: Blob, onPart?: (part: number) => void, signal?: AbortSignal): Promise<string> {
  const parts = Math.max(1, Math.ceil(file.size / PART_BYTES))
  const all = new Uint8Array(parts * 32)
  for (let i = 0; i < parts; i++) {
    signal?.throwIfAborted()
    all.set(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.slice(i * PART_BYTES, (i + 1) * PART_BYTES).arrayBuffer())), i * 32)
    onPart?.((i + 1) / parts)
  }
  return hex(await crypto.subtle.digest('SHA-256', all))
}

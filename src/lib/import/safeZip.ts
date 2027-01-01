import type JSZipType from 'jszip'
import type { ImportWords } from '@/lib/i18n/importMessages'
import { ImportError } from './importError'

/**
 * Opening a zip container without letting it decide how much memory to use
 * (22.21).
 *
 * DOCX, PPTX, XLSX, ODT and ODP are all zip containers, and every importer
 * in the app handed one straight to `JSZip.loadAsync`. The only size limit
 * anywhere was on the **compressed** input — 200 MB — which is the number
 * that says nothing: a few kilobytes of deflate can expand to gigabytes.
 * The tab exhausts memory and dies, taking any unsaved state with it, and
 * the user's only clue is that they opened a file somebody sent them.
 *
 * This is client-side only — no server is at risk — but "the app crashes on
 * a file you were given" is a real failure for a product whose whole pitch
 * is that it opens the documents you already have.
 *
 * ## What is actually checked
 *
 * A zip's central directory declares each entry's uncompressed size before
 * any of it is expanded, and JSZip parses that directory during
 * `loadAsync`. So the budget is enforced on the declared sizes, which costs
 * one pass over metadata rather than a decompression. It is not a
 * guarantee — a lying header is possible — so the per-entry ceiling is
 * applied again as each entry is actually read, which is the point where a
 * lie becomes measurable.
 */

/** Total uncompressed bytes an archive may declare. */
export const MAX_UNCOMPRESSED_BYTES = 512 * 1024 * 1024

/** One entry may not exceed this on its own. */
export const MAX_ENTRY_BYTES = 128 * 1024 * 1024

/**
 * How many times larger the expansion may be than the archive.
 *
 * A real document compresses well — XML and text routinely reach 10:1, and
 * a deck full of already-compressed images barely compresses at all — so
 * the ceiling has to sit far above the honest cases. 200:1 does: the
 * archives that reach it are the ones built to.
 */
export const MAX_COMPRESSION_RATIO = 200

/** More entries than any real document has. */
export const MAX_ENTRIES = 10_000

/** Thrown when an archive asks for more than it may have. */
export class UnsafeArchiveError extends ImportError {
  override name = 'UnsafeArchiveError'
}

/** A refusal in the reader's language. The words come with it: the app's first load carries this module, and nobody needs them until then. */
async function refusal(say: (w: ImportWords, size: (bytes: number) => string, count: (n: number) => string) => string): Promise<UnsafeArchiveError> {
  const [{ importWords }, { useStore }] = await Promise.all([import('./importWords'), import('@/store/useStore')])
  const { locale } = useStore.getState()
  return new UnsafeArchiveError(say(importWords(), (bytes) => formatSize(bytes, locale), (n) => n.toLocaleString(locale)))
}

interface EntryMeta {
  dir: boolean
  _data?: { uncompressedSize?: number }
}

/**
 * The uncompressed size JSZip parsed out of the archive's directory.
 *
 * Reached through an internal field because JSZip's public entry type does
 * not expose it. Missing is treated as zero rather than as a failure: an
 * archive that declares nothing has nothing to check against here, and the
 * per-entry limit in {@link readEntry} is what catches it on the way out.
 */
function declaredSize(entry: unknown): number {
  const size = (entry as EntryMeta)?._data?.uncompressedSize
  return typeof size === 'number' && size > 0 ? size : 0
}

/**
 * Open a zip and refuse it if expanding it would be unreasonable.
 *
 * Every importer goes through here rather than calling `loadAsync`
 * directly, so a future one inherits the limits instead of re-deciding
 * them — which is how five call sites ended up with none.
 *
 * @throws {UnsafeArchiveError} with a sentence written for the person who
 * opened the file, not for a log.
 */
export async function openZipSafely(
  data: ArrayBuffer | Blob,
  fileName?: string,
): Promise<JSZipType> {
  const JSZip = (await import('jszip')).default
  const compressedBytes = data instanceof Blob ? data.size : data.byteLength
  const zip = await JSZip.loadAsync(data as ArrayBuffer)

  const entries = Object.values(zip.files)
  if (entries.length > MAX_ENTRIES) {
    throw await refusal((w, _size, count) => w.tooManyEntries(fileName ?? w.thisFile, count(entries.length)))
  }

  let total = 0
  for (const entry of entries) {
    if (entry.dir) continue
    const size = declaredSize(entry)
    if (size > MAX_ENTRY_BYTES) {
      throw await refusal((w, fmt) => w.entryTooLarge(fileName ?? w.thisFile, fmt(size), fmt(MAX_ENTRY_BYTES)))
    }
    total += size
  }

  if (total > MAX_UNCOMPRESSED_BYTES) {
    throw await refusal((w, size) => w.expandsTooFar(fileName ?? w.thisFile, size(total), size(MAX_UNCOMPRESSED_BYTES)))
  }
  // The ratio is the part that catches a small hostile archive, which the
  // absolute limits above never would: 42 kB expanding to 400 MB is under
  // every ceiling and is still a bomb.
  if (compressedBytes > 0 && total / compressedBytes > MAX_COMPRESSION_RATIO) {
    throw await refusal((w, size, count) => w.ratioTooHigh(fileName ?? w.thisFile, count(Math.round(total / compressedBytes)), size(compressedBytes), size(total)))
  }
  return zip
}

/**
 * Read one entry, with the per-entry ceiling applied to what actually came
 * out rather than to what the header claimed.
 */
export async function readEntry(
  entry: { async(type: 'blob'): Promise<Blob>; name: string },
  fileName?: string,
): Promise<Blob> {
  const blob = await entry.async('blob')
  if (blob.size > MAX_ENTRY_BYTES) {
    throw await refusal((w, size) => w.entryTooLarge(fileName ?? w.thisFile, size(blob.size), size(MAX_ENTRY_BYTES)))
  }
  return blob
}

function formatSize(bytes: number, locale: string): string {
  const n = (value: number, digits = 0) => value.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })
  if (bytes >= 1024 ** 3) return `${n(bytes / 1024 ** 3, 1)} GB`
  if (bytes >= 1024 ** 2) return `${n(bytes / 1024 ** 2)} MB`
  return `${n(bytes / 1024)} kB`
}

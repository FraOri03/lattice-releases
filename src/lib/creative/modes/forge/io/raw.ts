import { hasAt, indexOf } from './bytes'
import { ImportError, type FormatRef } from './formats'
import { jpegEnd, jpegInfo, jpegMetadata } from './jpeg'
import { TiffFile, type Ifd } from './tiffIfd'
import type { ExifSource } from './metadata'

/**
 * Camera raw files, as Forge opens them (28.12, "The RAW decision" in
 * `docs/architecture/forge.md`): not developed — the camera's own embedded
 * JPEG preview, the largest one in the file, found where the format's
 * structure says it is and, for what the structure does not say (a maker's
 * private notes, a box of a CR3), by scanning the file for JPEG streams.
 * Sensor data stored as lossless JPEG is recognised and passed over.
 */

export interface RawPreview {
  /** The preview, a baseline or progressive 8-bit JPEG. */
  jpeg: Uint8Array
  width: number
  height: number
  /** How the picture is turned (EXIF orientation, 1..8), from the raw file or the preview. */
  orientation: number
  /** Where the raw file's EXIF is, when Forge can read it. */
  exif: ExifSource | null
}

interface Candidate {
  start: number
  end: number
}

const MAX_SCAN_CANDIDATES = 64

/** Directories worth looking in: the chain, and each one's sub-directories, two levels down. */
function allIfds(file: TiffFile): Ifd[] {
  const out: Ifd[] = []
  const visit = (ifd: Ifd, depth: number) => {
    out.push(ifd)
    if (depth < 2) for (const sub of file.subIfds(ifd)) visit(sub, depth + 1)
  }
  for (const ifd of file.chain(16)) visit(ifd, 0)
  return out
}

/** JPEGs a TIFF-shaped raw file's directories point at. */
function structuredCandidates(file: TiffFile): Candidate[] {
  const out: Candidate[] = []
  for (const ifd of allIfds(file)) {
    const at = file.get(ifd, 513)
    const n = file.get(ifd, 514)
    if (at && n) out.push({ start: file.base + at, end: file.base + at + n })
    const compression = file.get(ifd, 259)
    const photometric = file.get(ifd, 262)
    const strips = file.getAll(ifd, 273)
    const counts = file.getAll(ifd, 279)
    if ((compression === 6 || compression === 7) && photometric !== 32803 && photometric !== 34892 && strips?.length === 1 && counts?.length === 1) {
      out.push({ start: file.base + strips[0], end: file.base + strips[0] + counts[0] })
    }
    // Panasonic's JpgFromRaw
    const jpg = ifd.entries.get(0x2e)
    if (jpg && jpg.count > 4) out.push({ start: jpg.at, end: jpg.at + jpg.count })
  }
  return out
}

/** Every JPEG stream in the file, by its start-of-image marker and where it really ends. */
function scannedCandidates(bytes: Uint8Array): Candidate[] {
  const out: Candidate[] = []
  let from = 0
  while (out.length < MAX_SCAN_CANDIDATES) {
    const at = indexOf(bytes, [0xff, 0xd8, 0xff], from)
    if (at < 0) break
    const marker = bytes[at + 3]
    // a plausible first marker: an APPn, a table, a frame, a comment
    if ((marker >= 0xe0 && marker <= 0xef) || marker === 0xdb || marker === 0xc4 || marker === 0xfe || (marker >= 0xc0 && marker <= 0xc3)) {
      const end = jpegEnd(bytes, at)
      if (end > at) {
        out.push({ start: at, end })
        // what is inside this one (its own thumbnail) is smaller than it
        from = end
        continue
      }
    }
    from = at + 1
  }
  return out
}

/** A TIFF structure in a box of an ISOBMFF raw file (CR3's CMT1..CMT4), found by its type. */
function boxTiff(bytes: Uint8Array, type: string): TiffFile | null {
  let from = 0
  for (let tries = 0; tries < 8; tries++) {
    const at = indexOf(bytes, [...type].map((c) => c.charCodeAt(0)), from)
    if (at < 4) return null
    if (hasAt(bytes, at + 4, 'II*\0') || hasAt(bytes, at + 4, [0x4d, 0x4d, 0x00, 0x2a])) {
      try {
        return new TiffFile(bytes, at + 4)
      } catch {
        return null
      }
    }
    from = at + 4
  }
  return null
}

function exifOfTiff(file: TiffFile): ExifSource | null {
  const ifd0 = file.chain(1)[0]
  if (!ifd0) return null
  const exif = file.child(ifd0, 34665)
  const gps = file.child(ifd0, 34853)
  return { ifd0: { file, ifd: ifd0 }, exif: exif ? { file, ifd: exif } : null, gps: gps ? { file, ifd: gps } : null }
}

/** The raw file's preview and what Forge can read of its metadata; refused, by name, when it has none. */
export function rawPreview(bytes: Uint8Array, format: FormatRef): RawPreview {
  let tiff: TiffFile | null = null
  const tiffShaped = hasAt(bytes, 0, 'II') || hasAt(bytes, 0, 'MM')
  if (tiffShaped && !hasAt(bytes, 6, 'HEAPCCDR')) {
    try {
      tiff = new TiffFile(bytes)
      if (!tiff.chain(1).length) tiff = null
    } catch {
      tiff = null
    }
  }
  const seen = new Set<string>()
  const candidates = [...(tiff ? structuredCandidates(tiff) : []), ...scannedCandidates(bytes)].filter((c) => {
    const key = `${c.start}:${c.end}`
    if (seen.has(key) || c.start < 0 || c.end > bytes.length || c.end - c.start < 128) return false
    seen.add(key)
    return true
  })
  let best: { c: Candidate; width: number; height: number } | null = null
  for (const c of candidates) {
    const info = jpegInfo(bytes.subarray(c.start, c.end))
    if (!info || info.lossless || info.precision !== 8 || (info.components !== 3 && info.components !== 1) || !info.width || !info.height) continue
    if (!best || info.width * info.height > best.width * best.height) best = { c, width: info.width, height: info.height }
  }
  if (!best) throw new ImportError(format, 'rawNoPreview')
  const jpeg = bytes.subarray(best.c.start, best.c.end)

  // whose orientation: the raw file's, which describes the preview too; else the preview's own
  let exif: ExifSource | null = tiff ? exifOfTiff(tiff) : null
  if (!exif && format.raw === 'cr3') {
    const ifd0File = boxTiff(bytes, 'CMT1')
    const exifFile = boxTiff(bytes, 'CMT2')
    const gpsFile = boxTiff(bytes, 'CMT4')
    const first = (f: TiffFile | null) => (f ? (f.chain(1)[0] ?? null) : null)
    const i0 = first(ifd0File)
    const ie = first(exifFile)
    const ig = first(gpsFile)
    if (i0 || ie) exif = { ifd0: i0 && ifd0File ? { file: ifd0File, ifd: i0 } : null, exif: ie && exifFile ? { file: exifFile, ifd: ie } : null, gps: ig && gpsFile ? { file: gpsFile, ifd: ig } : null }
  }
  if (!exif) {
    const own = jpegMetadata(jpeg).exif
    if (own) {
      try {
        exif = exifOfTiff(new TiffFile(own))
      } catch {
        exif = null
      }
    }
  }
  const orientation = exif?.ifd0 ? (exif.ifd0.file.get(exif.ifd0.ifd, 274) ?? 1) : 1
  return { jpeg, width: best.width, height: best.height, orientation: orientation >= 1 && orientation <= 8 ? orientation : 1, exif }
}

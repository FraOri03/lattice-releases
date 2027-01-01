import { ByteReader, concat, hasAt, latin1 } from './bytes'

/**
 * JPEG's container (28.12) — never its pixels, which the browser decodes:
 * the markers, so Forge can read a JPEG's size, profile and metadata, find
 * where one ends (a camera raw file's previews are JPEGs inside it), take
 * its orientation away before a browser applies it, and write metadata into
 * an exported one.
 */

export interface JpegSegment {
  marker: number
  /** Where its `FF` is. */
  at: number
  /** The payload after the two length bytes. */
  data: Uint8Array
}

const STANDALONE = (m: number) => m === 0x01 || (m >= 0xd0 && m <= 0xd8)

/** The segments from SOI to the first scan (exclusive), and where that scan's marker is (−1 if none). */
export function jpegSegments(bytes: Uint8Array, start = 0): { segments: JpegSegment[]; sos: number } {
  const r = new ByteReader(bytes)
  const segments: JpegSegment[] = []
  if (!hasAt(bytes, start, [0xff, 0xd8])) return { segments, sos: -1 }
  let at = start + 2
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return { segments, sos: -1 }
    const marker = bytes[at + 1]
    if (marker === 0xff) {
      at++
      continue
    }
    if (STANDALONE(marker)) {
      at += 2
      continue
    }
    if (marker === 0xd9) return { segments, sos: -1 }
    const length = r.u16(at + 2)
    if (length < 2 || at + 2 + length > bytes.length) return { segments, sos: -1 }
    if (marker === 0xda) return { segments, sos: at }
    segments.push({ marker, at, data: bytes.subarray(at + 4, at + 2 + length) })
    at += 2 + length
  }
  return { segments, sos: -1 }
}

export interface JpegInfo {
  width: number
  height: number
  components: number
  precision: number
  /** SOF3 / SOF7 / SOF11 / SOF15: lossless — what DNG and CR2 store sensor data as, not a picture. */
  lossless: boolean
}

const isSof = (m: number) => m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc

export function jpegInfo(bytes: Uint8Array, start = 0): JpegInfo | null {
  const { segments } = jpegSegments(bytes, start)
  const sof = segments.find((s) => isSof(s.marker))
  if (!sof || sof.data.length < 6) return null
  const d = sof.data
  return {
    precision: d[0],
    height: (d[1] << 8) | d[2],
    width: (d[3] << 8) | d[4],
    components: d[5],
    lossless: sof.marker === 0xc3 || sof.marker === 0xc7 || sof.marker === 0xcb || sof.marker === 0xcf,
  }
}

/**
 * Where a JPEG that starts at `start` ends (just after its EOI), or −1 —
 * walking its segments, and its entropy-coded scans byte by byte, where a
 * marker is an `FF` not followed by `00` or a restart.
 */
export function jpegEnd(bytes: Uint8Array, start: number): number {
  if (!hasAt(bytes, start, [0xff, 0xd8])) return -1
  let at = start + 2
  const n = bytes.length
  while (at + 1 < n) {
    if (bytes[at] !== 0xff) return -1
    const marker = bytes[at + 1]
    if (marker === 0xff) {
      at++
      continue
    }
    if (marker === 0xd9) return at + 2
    if (STANDALONE(marker)) {
      at += 2
      continue
    }
    if (at + 3 >= n) return -1
    const length = (bytes[at + 2] << 8) | bytes[at + 3]
    if (length < 2) return -1
    at += 2 + length
    if (marker !== 0xda) continue
    // entropy-coded data: on to the next real marker
    for (;;) {
      const ff = bytes.indexOf(0xff, at)
      if (ff < 0 || ff + 1 >= n) return -1
      const next = bytes[ff + 1]
      if (next === 0x00 || (next >= 0xd0 && next <= 0xd7) || next === 0xff) {
        at = next === 0xff ? ff + 1 : ff + 2
        continue
      }
      at = ff
      break
    }
  }
  return -1
}

export interface JpegMetadata {
  /** The EXIF block: a TIFF structure. */
  exif?: Uint8Array
  xmp?: string
  /** IPTC IIM records (from Photoshop's APP13). */
  iptc?: Uint8Array
  icc?: Uint8Array
  ppi?: number
  /** Four components: CMYK (or YCCK) — the browser converts it, Forge says so. */
  cmyk: boolean
  info: JpegInfo | null
}

const EXIF_ID = 'Exif\0\0'
const XMP_ID = 'http://ns.adobe.com/xap/1.0/\0'
const ICC_ID = 'ICC_PROFILE\0'
const PS_ID = 'Photoshop 3.0\0'

export function jpegMetadata(bytes: Uint8Array): JpegMetadata {
  const { segments } = jpegSegments(bytes)
  const out: JpegMetadata = { cmyk: false, info: jpegInfo(bytes) }
  const icc: { seq: number; data: Uint8Array }[] = []
  for (const s of segments) {
    const d = s.data
    if (s.marker === 0xe0 && hasAt(d, 0, 'JFIF\0') && d.length >= 14) {
      const units = d[7]
      const x = (d[8] << 8) | d[9]
      if (x > 0 && units === 1) out.ppi = x
      else if (x > 0 && units === 2) out.ppi = Math.round(x * 2.54)
    } else if (s.marker === 0xe1 && hasAt(d, 0, EXIF_ID) && !out.exif) out.exif = d.subarray(6)
    else if (s.marker === 0xe1 && hasAt(d, 0, XMP_ID) && out.xmp === undefined) out.xmp = new TextDecoder('utf-8').decode(d.subarray(XMP_ID.length))
    else if (s.marker === 0xe2 && hasAt(d, 0, ICC_ID) && d.length > 14) icc.push({ seq: d[12], data: d.subarray(14) })
    else if (s.marker === 0xed && hasAt(d, 0, PS_ID)) {
      const res = read8bim(d.subarray(PS_ID.length))
      const iptc = res.get(0x0404)
      if (iptc && !out.iptc) out.iptc = iptc
    }
  }
  if (icc.length) out.icc = concat(icc.sort((a, b) => a.seq - b.seq).map((c) => c.data))
  out.cmyk = out.info?.components === 4
  return out
}

/** Photoshop image resources (`8BIM` blocks) by id: a PSD's, and the ones a JPEG's APP13 carries. */
export function read8bim(bytes: Uint8Array): Map<number, Uint8Array> {
  const out = new Map<number, Uint8Array>()
  const r = new ByteReader(bytes)
  let at = 0
  while (at + 12 <= bytes.length) {
    const sig = latin1(bytes.subarray(at, at + 4))
    if (sig !== '8BIM' && sig !== 'MeSa' && sig !== 'AgHg' && sig !== 'PHUT' && sig !== 'DCSR') break
    const id = r.u16(at + 4)
    const nameLen = bytes[at + 6]
    let p = at + 6 + 1 + nameLen
    p += (p - at) & 1
    if (p + 4 > bytes.length) break
    const size = r.u32(p)
    p += 4
    if (p + size > bytes.length) break
    if (!out.has(id)) out.set(id, bytes.subarray(p, p + size))
    at = p + size + (size & 1)
  }
  return out
}

/** A marker segment: `FF`, the marker, the length, the payload. */
export function segment(marker: number, data: Uint8Array): Uint8Array {
  const length = data.length + 2
  if (length > 0xffff) throw new RangeError('a JPEG segment holds at most 65,533 bytes')
  const out = new Uint8Array(2 + length)
  out.set([0xff, marker, length >> 8, length & 0xff])
  out.set(data, 4)
  return out
}

/** The same JPEG without its EXIF segments: what the browser decodes, so it cannot rotate the picture. */
export function jpegWithoutExif(bytes: Uint8Array): Uint8Array {
  const { segments } = jpegSegments(bytes)
  const drop = segments.filter((s) => s.marker === 0xe1 && hasAt(s.data, 0, EXIF_ID))
  if (!drop.length) return bytes
  const parts: Uint8Array[] = []
  let from = 0
  for (const s of drop) {
    parts.push(bytes.subarray(from, s.at))
    from = s.at + 4 + s.data.length
  }
  parts.push(bytes.subarray(from))
  return concat(parts)
}

/** Insert segments after SOI and any JFIF header, as EXIF and XMP are placed. */
export function jpegInsert(bytes: Uint8Array, segments: readonly Uint8Array[]): Uint8Array {
  if (!segments.length || !hasAt(bytes, 0, [0xff, 0xd8])) return bytes
  let at = 2
  if (bytes[at] === 0xff && bytes[at + 1] === 0xe0) at += 2 + ((bytes[at + 2] << 8) | bytes[at + 3])
  return concat([bytes.subarray(0, at), ...segments, bytes.subarray(at)])
}

export function exifSegment(tiff: Uint8Array): Uint8Array {
  return segment(0xe1, concat([new TextEncoder().encode(EXIF_ID), tiff]))
}

export function xmpSegment(packet: string): Uint8Array {
  return segment(0xe1, concat([new TextEncoder().encode(XMP_ID), new TextEncoder().encode(packet)]))
}

/** The longest XMP packet one APP1 segment holds (extended XMP is not written). */
export const MAX_JPEG_XMP = 0xffff - 2 - XMP_ID.length

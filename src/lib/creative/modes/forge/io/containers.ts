import { ByteReader, concat, hasAt, latin1, text } from './bytes'

/**
 * The containers of the formats the browser decodes (28.12) — WebP's RIFF
 * and the ISO base media file format of AVIF and HEIF — read for their
 * profile, metadata, animation and bit depth, and WebP's written for an
 * export's metadata. The pixels are the browser's business.
 */

/* ------------------------------------------------------------------ */
/* WebP                                                                */
/* ------------------------------------------------------------------ */

interface RiffChunk {
  type: string
  at: number
  data: Uint8Array
}

function riffChunks(bytes: Uint8Array): RiffChunk[] {
  const r = new ByteReader(bytes, true)
  const out: RiffChunk[] = []
  if (!hasAt(bytes, 0, 'RIFF') || !hasAt(bytes, 8, 'WEBP')) return out
  let at = 12
  while (at + 8 <= bytes.length) {
    const type = latin1(bytes.subarray(at, at + 4))
    const size = r.u32(at + 4)
    if (at + 8 + size > bytes.length) break
    out.push({ type, at, data: bytes.subarray(at + 8, at + 8 + size) })
    at += 8 + size + (size & 1)
  }
  return out
}

export interface WebpInfo {
  icc?: Uint8Array
  exif?: Uint8Array
  xmp?: string
  animated: boolean
}

export function webpInfo(bytes: Uint8Array): WebpInfo {
  const out: WebpInfo = { animated: false }
  for (const c of riffChunks(bytes)) {
    if (c.type === 'ICCP') out.icc = c.data
    else if (c.type === 'EXIF') out.exif = hasAt(c.data, 0, 'Exif\0\0') ? c.data.subarray(6) : c.data
    else if (c.type === 'XMP ') out.xmp = text(c.data)
    else if (c.type === 'ANIM') out.animated = true
  }
  return out
}

function riff(chunks: readonly Uint8Array[]): Uint8Array {
  const body = concat(chunks)
  const out = new Uint8Array(12 + body.length)
  const view = new DataView(out.buffer)
  out.set([0x52, 0x49, 0x46, 0x46])
  view.setUint32(4, 4 + body.length, true)
  out.set([0x57, 0x45, 0x42, 0x50], 8)
  out.set(body, 12)
  return out
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + data.length + (data.length & 1))
  for (let i = 0; i < 4; i++) out[i] = type.charCodeAt(i)
  new DataView(out.buffer).setUint32(4, data.length, true)
  out.set(data, 8)
  return out
}

const EXIF_FLAG = 0x08
const XMP_FLAG = 0x04

/** The same WebP without its EXIF chunk (and the flag that announces it): what the browser decodes. */
export function webpWithoutExif(bytes: Uint8Array): Uint8Array {
  const chunks = riffChunks(bytes)
  if (!chunks.some((c) => c.type === 'EXIF')) return bytes
  return riff(
    chunks
      .filter((c) => c.type !== 'EXIF')
      .map((c) => {
        if (c.type !== 'VP8X') return chunk(c.type, c.data)
        const d = c.data.slice()
        d[0] &= ~EXIF_FLAG
        return chunk('VP8X', d)
      }),
  )
}

/**
 * An exported WebP with EXIF and XMP: the extended format's VP8X header
 * (made when the encoder wrote the simple format) with its flags, and the
 * chunks at the end, where the specification puts them.
 */
export function webpWithMetadata(bytes: Uint8Array, meta: { exif: Uint8Array | null; xmp: string | null }, width: number, height: number, alpha: boolean): Uint8Array {
  if (!meta.exif && !meta.xmp) return bytes
  const chunks = riffChunks(bytes)
  if (!chunks.length) return bytes
  const flags = (meta.exif ? EXIF_FLAG : 0) | (meta.xmp ? XMP_FLAG : 0)
  const parts: Uint8Array[] = []
  const vp8x = chunks.find((c) => c.type === 'VP8X')
  if (vp8x) {
    const d = vp8x.data.slice()
    d[0] |= flags
    parts.push(chunk('VP8X', d))
  } else {
    const d = new Uint8Array(10)
    d[0] = flags | (alpha ? 0x10 : 0)
    const w = width - 1
    const h = height - 1
    d.set([w & 0xff, (w >> 8) & 0xff, (w >> 16) & 0xff, h & 0xff, (h >> 8) & 0xff, (h >> 16) & 0xff], 4)
    parts.push(chunk('VP8X', d))
  }
  for (const c of chunks) if (c.type !== 'VP8X' && c.type !== 'EXIF' && c.type !== 'XMP ') parts.push(chunk(c.type, c.data))
  if (meta.exif) parts.push(chunk('EXIF', meta.exif))
  if (meta.xmp) parts.push(chunk('XMP ', new TextEncoder().encode(meta.xmp)))
  return riff(parts)
}

/* ------------------------------------------------------------------ */
/* AVIF and HEIF                                                       */
/* ------------------------------------------------------------------ */

interface Box {
  type: string
  /** Where its contents start, after the header. */
  start: number
  end: number
}

function boxes(r: ByteReader, start: number, end: number): Box[] {
  const out: Box[] = []
  let at = start
  while (at + 8 <= end) {
    let size = r.u32(at)
    const type = r.ascii(at + 4, 4)
    let header = 8
    if (size === 1) {
      size = r.u64(at + 8)
      header = 16
    } else if (size === 0) size = end - at
    if (size < header || at + size > end) break
    out.push({ type, start: at + header, end: at + size })
    at += size
  }
  return out
}

export interface HeifInfo {
  width?: number
  height?: number
  /** Bits per channel the file stores (pixi). */
  bits?: number
  icc?: Uint8Array
  /** Colour by code points (ISO/IEC 23091-2) instead of a profile: primaries and transfer. */
  nclx?: { primaries: number; transfer: number }
  exif?: Uint8Array
  xmp?: string
}

/**
 * What an AVIF or HEIF file's `meta` box says: the primary item's size and
 * bit depth, its ICC profile, and the Exif and XMP items. Rotations
 * (`irot`, `imir`) are the browser's to apply: they are part of the picture.
 */
export function heifInfo(bytes: Uint8Array): HeifInfo {
  const r = new ByteReader(bytes)
  const out: HeifInfo = {}
  try {
    const meta = boxes(r, 0, bytes.length).find((b) => b.type === 'meta')
    if (!meta) return out
    // a full box: version and flags first
    const kids = boxes(r, meta.start + 4, meta.end)
    let primary = -1
    const pitm = kids.find((b) => b.type === 'pitm')
    if (pitm) primary = r.u8(pitm.start) === 0 ? r.u16(pitm.start + 4) : r.u32(pitm.start + 4)
    // items: id → type (and content type for 'mime' items)
    const items = new Map<number, { type: string; contentType?: string }>()
    const iinf = kids.find((b) => b.type === 'iinf')
    if (iinf) {
      const v = r.u8(iinf.start)
      const first = iinf.start + 4 + (v === 0 ? 2 : 4)
      for (const infe of boxes(r, first, iinf.end).filter((b) => b.type === 'infe')) {
        const iv = r.u8(infe.start)
        if (iv < 2) continue
        const id = iv === 2 ? r.u16(infe.start + 4) : r.u32(infe.start + 4)
        const p = infe.start + 4 + (iv === 2 ? 2 : 4) + 2
        const type = r.ascii(p, 4)
        let contentType: string | undefined
        if (type === 'mime') {
          const nameEnd = bytes.indexOf(0, p + 4)
          const ctEnd = nameEnd >= 0 ? bytes.indexOf(0, nameEnd + 1) : -1
          if (ctEnd > nameEnd) contentType = latin1(bytes.subarray(nameEnd + 1, ctEnd))
        }
        items.set(id, { type, contentType })
      }
    }
    // where each item's bytes are
    const locations = new Map<number, { offset: number; length: number }>()
    const iloc = kids.find((b) => b.type === 'iloc')
    if (iloc) {
      const v = r.u8(iloc.start)
      let p = iloc.start + 4
      const sizes = r.u8(p)
      const more = r.u8(p + 1)
      const offsetSize = sizes >> 4
      const lengthSize = sizes & 15
      const baseSize = more >> 4
      const indexSize = v === 1 || v === 2 ? more & 15 : 0
      p += 2
      const count = v < 2 ? r.u16(p) : r.u32(p)
      p += v < 2 ? 2 : 4
      const read = (n: number) => {
        const value = n === 0 ? 0 : n === 4 ? r.u32(p) : n === 8 ? r.u64(p) : n === 2 ? r.u16(p) : 0
        p += n
        return value
      }
      for (let i = 0; i < count; i++) {
        const id = v < 2 ? r.u16(p) : r.u32(p)
        p += v < 2 ? 2 : 4
        if (v === 1 || v === 2) p += 2 // construction method
        p += 2 // data reference index
        const base = read(baseSize)
        const extents = r.u16(p)
        p += 2
        let first: { offset: number; length: number } | null = null
        for (let e = 0; e < extents; e++) {
          if (indexSize) read(indexSize)
          const offset = read(offsetSize)
          const length = read(lengthSize)
          first ??= { offset: base + offset, length }
        }
        if (first) locations.set(id, first)
      }
    }
    for (const [id, item] of items) {
      const loc = locations.get(id)
      if (!loc || loc.offset + loc.length > bytes.length) continue
      const data = bytes.subarray(loc.offset, loc.offset + loc.length)
      if (item.type === 'Exif' && data.length > 4 && !out.exif) {
        const skip = new ByteReader(data).u32(0)
        if (4 + skip < data.length) out.exif = data.subarray(4 + skip)
      } else if (item.type === 'mime' && item.contentType === 'application/rdf+xml' && !out.xmp) out.xmp = text(data)
    }
    // properties: the primary item's, by association
    const iprp = kids.find((b) => b.type === 'iprp')
    if (iprp) {
      const parts = boxes(r, iprp.start, iprp.end)
      const ipco = parts.find((b) => b.type === 'ipco')
      const props = ipco ? boxes(r, ipco.start, ipco.end) : []
      let mine: number[] | null = null
      const ipma = parts.find((b) => b.type === 'ipma')
      if (ipma && primary >= 0) {
        const v = r.u8(ipma.start)
        const flags = r.u8(ipma.start + 3)
        let p = ipma.start + 4
        const entries = r.u32(p)
        p += 4
        for (let i = 0; i < entries; i++) {
          const id = v < 1 ? r.u16(p) : r.u32(p)
          p += v < 1 ? 2 : 4
          const n = r.u8(p)
          p += 1
          const list: number[] = []
          for (let k = 0; k < n; k++) {
            const raw = flags & 1 ? r.u16(p) : r.u8(p)
            p += flags & 1 ? 2 : 1
            list.push(flags & 1 ? raw & 0x7fff : raw & 0x7f)
          }
          if (id === primary) mine = list
        }
      }
      const chosen = mine ? mine.map((i) => props[i - 1]).filter(Boolean) : props
      for (const b of chosen) {
        if (b.type === 'ispe' && out.width === undefined) {
          out.width = r.u32(b.start + 4)
          out.height = r.u32(b.start + 8)
        } else if (b.type === 'pixi' && out.bits === undefined) {
          const channels = r.u8(b.start + 4)
          if (channels > 0) out.bits = r.u8(b.start + 5)
        } else if (b.type === 'colr' && !out.icc) {
          const kind = r.ascii(b.start, 4)
          if (kind === 'prof' || kind === 'rICC') out.icc = bytes.subarray(b.start + 4, b.end)
          else if (kind === 'nclx' && !out.nclx) out.nclx = { primaries: r.u16(b.start + 4), transfer: r.u16(b.start + 6) }
        }
      }
    }
  } catch {
    // what could be read is returned; the browser decides whether the picture can
  }
  return out
}

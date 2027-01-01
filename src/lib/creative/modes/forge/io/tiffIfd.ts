import { ByteReader, concat, text, Truncated } from './bytes'

/**
 * TIFF's structure (28.12): image file directories, read and written. One
 * reader serves a TIFF image, the EXIF block inside a JPEG, PNG or WebP, and
 * the TIFF-shaped camera raw files whose previews Forge opens; one writer
 * makes the EXIF block an export carries.
 */

/** Bytes per value of each TIFF field type (1..13; 16..18 are BigTIFF's). */
const TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4]

export const T = {
  ASCII: 2,
  SHORT: 3,
  LONG: 4,
  RATIONAL: 5,
  UNDEFINED: 7,
  SRATIONAL: 10,
} as const

export interface IfdEntry {
  tag: number
  type: number
  count: number
  /** Where the value's bytes are, from the start of the file's bytes. */
  at: number
}

export interface Ifd {
  /** Where it was read from (relative to the TIFF header). */
  offset: number
  entries: Map<number, IfdEntry>
  /** The next directory's offset, 0 for none. */
  next: number
}

export function typeSize(type: number): number {
  return TYPE_SIZE[type] ?? 0
}

export class TiffFile {
  readonly r: ByteReader
  /** The first directory's offset. */
  readonly first: number

  /**
   * `base` is where the TIFF header starts in `bytes` — 0 for a TIFF file,
   * the byte after `Exif\0\0` for an EXIF block. Offsets inside are from it.
   */
  constructor(
    readonly bytes: Uint8Array,
    readonly base = 0,
  ) {
    const b0 = bytes[base]
    const b1 = bytes[base + 1]
    const little = b0 === 0x49 && b1 === 0x49
    if (!little && !(b0 === 0x4d && b1 === 0x4d)) throw new Truncated(base)
    this.r = new ByteReader(bytes, little)
    this.first = this.r.u32(base + 4)
  }

  get little(): boolean {
    return this.r.little
  }

  /** The 16-bit number after the byte order: 42 for TIFF, others for raw variants. */
  get magic(): number {
    return this.r.u16(this.base + 2)
  }

  readIfd(offset: number): Ifd {
    const at = this.base + offset
    const n = this.r.u16(at)
    if (n > 4096) throw new Truncated(at)
    const entries = new Map<number, IfdEntry>()
    for (let i = 0; i < n; i++) {
      const e = at + 2 + i * 12
      const tag = this.r.u16(e)
      const type = this.r.u16(e + 2)
      const count = this.r.u32(e + 4)
      const size = typeSize(type) * count
      if (!typeSize(type)) continue
      const valueAt = size <= 4 ? e + 8 : this.base + this.r.u32(e + 8)
      if (valueAt + size > this.bytes.length) continue
      entries.set(tag, { tag, type, count, at: valueAt })
    }
    const nextAt = at + 2 + n * 12
    const next = nextAt + 4 <= this.bytes.length ? this.r.u32(nextAt) : 0
    return { offset, entries, next }
  }

  /** The chain of directories from the first, at most `limit`, a loop broken. */
  chain(limit = 64): Ifd[] {
    const out: Ifd[] = []
    const seen = new Set<number>()
    let off = this.first
    while (off && !seen.has(off) && out.length < limit) {
      seen.add(off)
      try {
        const ifd = this.readIfd(off)
        out.push(ifd)
        off = ifd.next
      } catch {
        break
      }
    }
    return out
  }

  /** A directory a pointer tag names (EXIF 34665, GPS 34853, interoperability 40965), or null. */
  child(ifd: Ifd, tag: number): Ifd | null {
    const e = ifd.entries.get(tag)
    if (!e) return null
    try {
      return this.readIfd(this.num(e))
    } catch {
      return null
    }
  }

  /** The directories SubIFDs (330) names. */
  subIfds(ifd: Ifd): Ifd[] {
    const e = ifd.entries.get(330)
    if (!e) return []
    const out: Ifd[] = []
    for (const off of this.nums(e).slice(0, 16)) {
      try {
        out.push(this.readIfd(off))
      } catch {
        // a damaged sub-directory is skipped, not fatal
      }
    }
    return out
  }

  /** One value as a number (the first, for a list). */
  num(e: IfdEntry, i = 0): number {
    const s = typeSize(e.type)
    const at = e.at + i * s
    switch (e.type) {
      case 1:
      case 7:
        return this.r.u8(at)
      case 6:
        return (this.r.u8(at) << 24) >> 24
      case 3:
        return this.r.u16(at)
      case 8:
        return this.r.i16(at)
      case 4:
      case 13:
        return this.r.u32(at)
      case 9:
        return this.r.i32(at)
      case 5: {
        const d = this.r.u32(at + 4)
        return d ? this.r.u32(at) / d : 0
      }
      case 10: {
        const d = this.r.i32(at + 4)
        return d ? this.r.i32(at) / d : 0
      }
      case 11:
        return this.r.f32(at)
      case 12:
        return this.r.f64(at)
      default:
        return 0
    }
  }

  nums(e: IfdEntry, limit = 1 << 20): number[] {
    const n = Math.min(e.count, limit)
    const out = new Array<number>(n)
    for (let i = 0; i < n; i++) out[i] = this.num(e, i)
    return out
  }

  /** The value's raw bytes, in the file's byte order. */
  raw(e: IfdEntry): Uint8Array {
    return this.bytes.subarray(e.at, e.at + typeSize(e.type) * e.count)
  }

  str(e: IfdEntry): string {
    return text(this.raw(e))
  }

  get(ifd: Ifd, tag: number): number | undefined {
    const e = ifd.entries.get(tag)
    return e ? this.num(e) : undefined
  }

  getAll(ifd: Ifd, tag: number): number[] | undefined {
    const e = ifd.entries.get(tag)
    return e ? this.nums(e) : undefined
  }

  getStr(ifd: Ifd, tag: number): string | undefined {
    const e = ifd.entries.get(tag)
    return e ? this.str(e) || undefined : undefined
  }
}

/* ------------------------------------------------------------------ */
/* Writing                                                             */
/* ------------------------------------------------------------------ */

/** An entry to write: its value already as bytes in the block's byte order. */
export interface WriteEntry {
  tag: number
  type: number
  count: number
  data: Uint8Array
}

export interface WriteTree {
  little: boolean
  ifd0: WriteEntry[]
  exif: WriteEntry[]
  gps: WriteEntry[]
  interop: WriteEntry[]
}

export const POINTER_TAGS = new Set([34665, 34853, 40965])

/** An entry's bytes copied from a read file, in its byte order. */
export function entryFrom(file: TiffFile, e: IfdEntry): WriteEntry {
  return { tag: e.tag, type: e.type, count: e.count, data: file.raw(e).slice() }
}

export function asciiEntry(tag: number, value: string): WriteEntry {
  const bytes = new TextEncoder().encode(value)
  const data = new Uint8Array(bytes.length + 1)
  data.set(bytes)
  return { tag, type: T.ASCII, count: data.length, data }
}

export function shortEntry(tag: number, value: number, little: boolean): WriteEntry {
  const data = new Uint8Array(2)
  new DataView(data.buffer).setUint16(0, value, little)
  return { tag, type: T.SHORT, count: 1, data }
}

export function longEntry(tag: number, value: number, little: boolean): WriteEntry {
  const data = new Uint8Array(4)
  new DataView(data.buffer).setUint32(0, value, little)
  return { tag, type: T.LONG, count: 1, data }
}

/**
 * A TIFF structure of up to four directories — IFD0 with pointers to the
 * EXIF and GPS directories, EXIF with one to interoperability — each sorted
 * by tag as TIFF requires, values word-aligned. No IFD1: an export carries no
 * thumbnail (it would show the picture as it was before editing).
 */
export function writeTiffStructure(tree: WriteTree): Uint8Array {
  const little = tree.little
  const strip = (list: WriteEntry[]) => list.filter((e) => !POINTER_TAGS.has(e.tag)).sort((a, b) => a.tag - b.tag)
  const interop = strip(tree.interop)
  const gps = strip(tree.gps)
  const exifBase = strip(tree.exif)
  const ifd0Base = strip(tree.ifd0)
  // pointers are placeholders until the layout is known
  const exif = interop.length ? [...exifBase, longEntry(40965, 0, little)].sort((a, b) => a.tag - b.tag) : exifBase
  const ifd0 = [...ifd0Base, ...(exif.length ? [longEntry(34665, 0, little)] : []), ...(gps.length ? [longEntry(34853, 0, little)] : [])].sort((a, b) => a.tag - b.tag)
  const dirs: { name: 'ifd0' | 'exif' | 'gps' | 'interop'; entries: WriteEntry[] }[] = [
    { name: 'ifd0', entries: ifd0 },
    ...(exif.length ? [{ name: 'exif' as const, entries: exif }] : []),
    ...(gps.length ? [{ name: 'gps' as const, entries: gps }] : []),
    ...(interop.length ? [{ name: 'interop' as const, entries: interop }] : []),
  ]
  // layout: header, then each directory followed by its out-of-line values
  const offsets: Record<string, number> = {}
  let at = 8
  for (const d of dirs) {
    offsets[d.name] = at
    at += 2 + d.entries.length * 12 + 4
    for (const e of d.entries) {
      if (e.data.length > 4) {
        at += e.data.length
        at += at & 1
      }
    }
  }
  const out = new Uint8Array(at)
  const view = new DataView(out.buffer)
  out.set(little ? [0x49, 0x49, 0x2a, 0x00] : [0x4d, 0x4d, 0x00, 0x2a])
  view.setUint32(4, 8, little)
  const pointer: Record<number, string> = { 34665: 'exif', 34853: 'gps', 40965: 'interop' }
  for (const d of dirs) {
    let p = offsets[d.name]
    view.setUint16(p, d.entries.length, little)
    let data = p + 2 + d.entries.length * 12 + 4
    p += 2
    for (const e of d.entries) {
      view.setUint16(p, e.tag, little)
      view.setUint16(p + 2, e.type, little)
      view.setUint32(p + 4, e.count, little)
      if (pointer[e.tag]) view.setUint32(p + 8, offsets[pointer[e.tag]], little)
      else if (e.data.length <= 4) out.set(e.data, p + 8)
      else {
        view.setUint32(p + 8, data, little)
        out.set(e.data, data)
        data += e.data.length
        data += data & 1
      }
      p += 12
    }
    view.setUint32(p, 0, little)
  }
  return out
}

/** Join EXIF's APP1 prefix to a TIFF structure. */
export function exifApp1Body(tiff: Uint8Array): Uint8Array {
  return concat([new Uint8Array([0x45, 0x78, 0x69, 0x66, 0, 0]), tiff])
}

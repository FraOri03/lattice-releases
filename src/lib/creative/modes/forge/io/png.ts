import { inflate } from '../../../services/pdf/pdfWriter'
import { ByteReader, concat, hasAt, latin1 } from './bytes'
import { ImportError } from './formats'

/**
 * PNG, read by Forge (28.12): every bit depth (1, 2, 4, 8, 16) and colour
 * type, interlaced or not, so a 16-bit PNG opens at 16 bits — a browser's
 * canvas would hand over 8 — and transparency is exact rather than passed
 * through a premultiplied canvas. Its profile and metadata chunks are read
 * here too, and an export's metadata is written with `pngInsert`.
 */

export interface DecodedPng {
  width: number
  height: number
  depth: 8 | 16
  /** Straight RGBA at `depth`. */
  pixels: Uint8ClampedArray | Uint16Array
  /** The bit depth the file stores (1..16). */
  fileBits: number
  icc?: Uint8Array
  iccName?: string
  srgb: boolean
  /** A gAMA or cHRM chunk without a profile. */
  gamma: boolean
  ppi?: number
  exif?: Uint8Array
  xmp?: string
  /** tEXt / zTXt / iTXt keywords other than XMP: Title, Author, Copyright, Description… */
  text: Record<string, string>
  animated: boolean
}

const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const

const damaged = (part: string) => new ImportError({ id: 'png' }, 'damaged', { part })

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

/** Undo the row filters of one (sub)image in place; returns the unfiltered rows, without filter bytes. */
function unfilter(raw: Uint8Array, at: number, w: number, h: number, bpp: number, bitsPerPixel: number): Uint8Array {
  const stride = Math.ceil((w * bitsPerPixel) / 8)
  const out = new Uint8Array(stride * h)
  for (let y = 0; y < h; y++) {
    const src = at + y * (stride + 1)
    if (src + stride + 1 > raw.length) throw damaged('image data')
    const type = raw[src]
    const row = y * stride
    const prev = row - stride
    for (let x = 0; x < stride; x++) {
      const v = raw[src + 1 + x]
      const a = x >= bpp ? out[row + x - bpp] : 0
      const b = y > 0 ? out[prev + x] : 0
      let p: number
      switch (type) {
        case 0:
          p = v
          break
        case 1:
          p = v + a
          break
        case 2:
          p = v + b
          break
        case 3:
          p = v + ((a + b) >> 1)
          break
        case 4:
          p = v + paeth(a, b, y > 0 && x >= bpp ? out[prev + x - bpp] : 0)
          break
        default:
          throw damaged('row filter')
      }
      out[row + x] = p & 0xff
    }
  }
  return out
}

export function isPng(bytes: Uint8Array): boolean {
  return hasAt(bytes, 0, SIG)
}

/** The header alone: size and bit depth, without decoding. */
export function pngHeader(bytes: Uint8Array): { width: number; height: number; bits: number; colorType: number } | null {
  if (!isPng(bytes) || !hasAt(bytes, 12, 'IHDR')) return null
  const r = new ByteReader(bytes)
  return { width: r.u32(16), height: r.u32(20), bits: bytes[24], colorType: bytes[25] }
}

export async function decodePngFile(bytes: Uint8Array): Promise<DecodedPng> {
  if (!isPng(bytes)) throw damaged('signature')
  const r = new ByteReader(bytes)
  let at = 8
  let width = 0
  let height = 0
  let bits = 0
  let colorType = 0
  let interlace = 0
  let palette: Uint8Array | null = null
  let trns: Uint8Array | null = null
  const idat: Uint8Array[] = []
  const out: Omit<DecodedPng, 'width' | 'height' | 'depth' | 'pixels' | 'fileBits'> = { srgb: false, gamma: false, text: {}, animated: false }
  while (at + 12 <= bytes.length) {
    const length = r.u32(at)
    const type = latin1(bytes.subarray(at + 4, at + 8))
    if (at + 12 + length > bytes.length) {
      if (type === 'IDAT' || !idat.length) throw damaged(type)
      break
    }
    const data = bytes.subarray(at + 8, at + 8 + length)
    at += 12 + length
    if (type === 'IHDR') {
      const h = new ByteReader(data)
      width = h.u32(0)
      height = h.u32(4)
      bits = data[8]
      colorType = data[9]
      interlace = data[12]
    } else if (type === 'PLTE') palette = data
    else if (type === 'tRNS') trns = data
    else if (type === 'IDAT') idat.push(data)
    else if (type === 'sRGB') out.srgb = true
    else if (type === 'gAMA' || type === 'cHRM') out.gamma = true
    else if (type === 'acTL') out.animated = true
    else if (type === 'iCCP') {
      const zero = data.indexOf(0)
      if (zero > 0) {
        try {
          out.icc = await inflate(data.subarray(zero + 2))
          out.iccName = latin1(data.subarray(0, zero))
        } catch {
          // an unreadable profile is reported as one, below
        }
      }
    } else if (type === 'pHYs' && data.length >= 9 && data[8] === 1) out.ppi = Math.round(new ByteReader(data).u32(0) * 0.0254)
    else if (type === 'eXIf') out.exif = hasAt(data, 0, 'Exif\0\0') ? data.subarray(6) : data
    else if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') {
      const zero = data.indexOf(0)
      if (zero <= 0) continue
      const key = latin1(data.subarray(0, zero))
      let value: string | null = null
      try {
        if (type === 'tEXt') value = latin1(data.subarray(zero + 1))
        else if (type === 'zTXt') value = latin1(await inflate(data.subarray(zero + 2)))
        else {
          const compressed = data[zero + 1] === 1
          // after the keyword, the flags: then a language tag and a translated keyword, each ended by a zero
          const lang = data.indexOf(0, zero + 3)
          const translated = lang < 0 ? -1 : data.indexOf(0, lang + 1)
          if (translated < 0) continue
          const p = translated + 1
          const body = compressed ? await inflate(data.subarray(p)) : data.subarray(p)
          value = new TextDecoder('utf-8').decode(body)
        }
      } catch {
        value = null
      }
      if (value === null) continue
      if (key === 'XML:com.adobe.xmp') out.xmp = value
      else if (!(key in out.text)) out.text[key] = value
    } else if (type === 'IEND') break
  }
  if (!width || !height) throw damaged('header')
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[colorType]
  const okBits = colorType === 0 ? [1, 2, 4, 8, 16] : colorType === 3 ? [1, 2, 4, 8] : [8, 16]
  if (!channels || !okBits.includes(bits)) throw damaged('header')
  if (colorType === 3 && !palette) throw damaged('palette')
  let raw: Uint8Array
  try {
    raw = await inflate(concat(idat))
  } catch {
    throw damaged('image data')
  }
  const bitsPerPixel = bits * channels
  const bpp = Math.max(1, bitsPerPixel >> 3)
  const depth: 8 | 16 = bits === 16 ? 16 : 8
  const pixels = depth === 16 ? new Uint16Array(width * height * 4) : new Uint8ClampedArray(width * height * 4)
  const max = depth === 16 ? 65535 : 255
  // the transparent colour of a grey or RGB image without alpha, in file units
  const key = trns && colorType === 0 && trns.length >= 2 ? [(trns[0] << 8) | trns[1]] : trns && colorType === 2 && trns.length >= 6 ? [(trns[0] << 8) | trns[1], (trns[2] << 8) | trns[3], (trns[4] << 8) | trns[5]] : null
  const scale = bits < 8 ? 255 / ((1 << bits) - 1) : 1
  const place = (rows: Uint8Array, w: number, h: number, x0: number, y0: number, dx: number, dy: number) => {
    const stride = Math.ceil((w * bitsPerPixel) / 8)
    for (let y = 0; y < h; y++) {
      const row = y * stride
      const oy = y0 + y * dy
      for (let x = 0; x < w; x++) {
        const o = ((oy * width) + x0 + x * dx) * 4
        if (bits === 16) {
          const s = row + x * channels * 2
          const v = (k: number) => (rows[s + k * 2] << 8) | rows[s + k * 2 + 1]
          if (channels === 1 || channels === 2) {
            const g = v(0)
            pixels[o] = pixels[o + 1] = pixels[o + 2] = g
            pixels[o + 3] = channels === 2 ? v(1) : key && key[0] === g ? 0 : max
          } else {
            const rr = v(0)
            const gg = v(1)
            const bb = v(2)
            pixels[o] = rr
            pixels[o + 1] = gg
            pixels[o + 2] = bb
            pixels[o + 3] = channels === 4 ? v(3) : key && key[0] === rr && key[1] === gg && key[2] === bb ? 0 : max
          }
          continue
        }
        if (bits < 8) {
          const bit = x * bits
          const sample = (rows[row + (bit >> 3)] >> (8 - bits - (bit & 7))) & ((1 << bits) - 1)
          if (colorType === 3) {
            pixels[o] = palette![sample * 3] ?? 0
            pixels[o + 1] = palette![sample * 3 + 1] ?? 0
            pixels[o + 2] = palette![sample * 3 + 2] ?? 0
            pixels[o + 3] = trns && sample < trns.length ? trns[sample] : 255
          } else {
            const g = Math.round(sample * scale)
            pixels[o] = pixels[o + 1] = pixels[o + 2] = g
            pixels[o + 3] = key && key[0] === sample ? 0 : 255
          }
          continue
        }
        const s = row + x * channels
        if (colorType === 3) {
          const i = rows[s]
          pixels[o] = palette![i * 3] ?? 0
          pixels[o + 1] = palette![i * 3 + 1] ?? 0
          pixels[o + 2] = palette![i * 3 + 2] ?? 0
          pixels[o + 3] = trns && i < trns.length ? trns[i] : 255
        } else if (channels <= 2) {
          const g = rows[s]
          pixels[o] = pixels[o + 1] = pixels[o + 2] = g
          pixels[o + 3] = channels === 2 ? rows[s + 1] : key && key[0] === g ? 0 : 255
        } else {
          pixels[o] = rows[s]
          pixels[o + 1] = rows[s + 1]
          pixels[o + 2] = rows[s + 2]
          pixels[o + 3] = channels === 4 ? rows[s + 3] : key && key[0] === rows[s] && key[1] === rows[s + 1] && key[2] === rows[s + 2] ? 0 : 255
        }
      }
    }
  }
  if (interlace === 0) {
    place(unfilter(raw, 0, width, height, bpp, bitsPerPixel), width, height, 0, 0, 1, 1)
  } else {
    let p = 0
    for (const [x0, y0, dx, dy] of ADAM7) {
      const w = Math.ceil((width - x0) / dx)
      const h = Math.ceil((height - y0) / dy)
      if (w <= 0 || h <= 0) continue
      const rows = unfilter(raw, p, w, h, bpp, bitsPerPixel)
      place(rows, w, h, x0, y0, dx, dy)
      p += h * (Math.ceil((w * bitsPerPixel) / 8) + 1)
    }
  }
  return { width, height, depth, pixels, fileBits: bits, ...out }
}

/* ------------------------------------------------------------------ */
/* Writing chunks into an exported PNG                                 */
/* ------------------------------------------------------------------ */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

export function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
  return out
}

/** An `iTXt` chunk holding an XMP packet, uncompressed, as the XMP specification places it. */
export function xmpChunk(packet: string): Uint8Array {
  const key = new TextEncoder().encode('XML:com.adobe.xmp')
  return pngChunk('iTXt', concat([key, new Uint8Array([0, 0, 0, 0, 0]), new TextEncoder().encode(packet)]))
}

/** Insert chunks before the first IDAT (metadata belongs before the image data). */
export function pngInsert(png: Uint8Array, chunks: readonly Uint8Array[]): Uint8Array {
  if (!chunks.length || !isPng(png)) return png
  const r = new ByteReader(png)
  let at = 8
  while (at + 12 <= png.length) {
    const length = r.u32(at)
    if (hasAt(png, at + 4, 'IDAT')) break
    at += 12 + length
  }
  return concat([png.subarray(0, at), ...chunks, png.subarray(at)])
}

import { deflate, inflate } from './pdf/pdfWriter'

/**
 * PNG, written and read by the Core (26.12) — so a raster export says what
 * its pixels are (an embedded ICC profile, or the sRGB chunk) and how large
 * they are meant to be (its resolution), which a canvas's own encoder does
 * not; and so an export can be checked in a test, where there is no canvas.
 *
 * Eight bits a channel, RGBA, each row filtered by whichever of PNG's filters
 * makes it smallest by the usual estimate, compressed with the platform's
 * Deflate. The reader takes the common cases: 8-bit grey, grey and alpha, RGB,
 * RGBA and palette images, not interlaced.
 */

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(bytes: Uint8Array, crc = 0xffffffff): number {
  let c = crc
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return c
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  view.setUint32(8 + data.length, (crc32(out.subarray(4, 8 + data.length)) ^ 0xffffffff) >>> 0)
  return out
}

export interface PngOptions {
  /** Bits a channel: 8, or 16 (28.13), for which `rgba` is a `Uint16Array` of the same layout. */
  depth?: 8 | 16
  /** An ICC profile the pixels are in, embedded as `iCCP`. */
  icc?: { name: string; bytes: Uint8Array }
  /** Otherwise: the pixels are sRGB, said with the `sRGB` chunk. */
  srgb?: boolean
  /** Pixels per inch, written as `pHYs`. */
  ppi?: number
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

/** Encode straight-alpha RGBA, 8 bits a channel, or 16 with `depth` (samples written big-endian, as PNG has them). */
export async function encodePng(pixels: Uint8Array | Uint8ClampedArray | Uint16Array, width: number, height: number, options: PngOptions = {}): Promise<Uint8Array> {
  const sixteen = options.depth === 16
  // the bytes a row is made of, and how many a pixel takes: the filters look one pixel to the left
  const bpp = sixteen ? 8 : 4
  let rgba: Uint8Array | Uint8ClampedArray
  if (sixteen) {
    const src = pixels as Uint16Array
    rgba = new Uint8Array(src.length * 2)
    for (let i = 0; i < src.length; i++) {
      rgba[i * 2] = src[i] >> 8
      rgba[i * 2 + 1] = src[i] & 255
    }
  } else rgba = pixels as Uint8Array | Uint8ClampedArray
  const stride = width * bpp
  const raw = new Uint8Array((stride + 1) * height)
  const candidate = new Uint8Array(stride)
  for (let y = 0; y < height; y++) {
    const row = y * stride
    const prev = y > 0 ? row - stride : -1
    let bestType = 0
    let best = Infinity
    let bestRow: Uint8Array | null = null
    for (let type = 0; type < 5; type++) {
      let sum = 0
      for (let x = 0; x < stride; x++) {
        const v = rgba[row + x]
        const a = x >= bpp ? rgba[row + x - bpp] : 0
        const b = prev >= 0 ? rgba[prev + x] : 0
        const c = x >= bpp && prev >= 0 ? rgba[prev + x - bpp] : 0
        const f = type === 0 ? v : type === 1 ? v - a : type === 2 ? v - b : type === 3 ? v - ((a + b) >> 1) : v - paeth(a, b, c)
        const byte = f & 0xff
        candidate[x] = byte
        sum += byte < 128 ? byte : 256 - byte
        if (sum >= best) break
      }
      if (sum < best) {
        best = sum
        bestType = type
        bestRow = candidate.slice()
      }
    }
    raw[y * (stride + 1)] = bestType
    raw.set(bestRow!, y * (stride + 1) + 1)
  }
  const ihdr = new Uint8Array(13)
  const hv = new DataView(ihdr.buffer)
  hv.setUint32(0, width)
  hv.setUint32(4, height)
  ihdr.set([sixteen ? 16 : 8, 6, 0, 0, 0], 8)
  const parts: Uint8Array[] = [new Uint8Array(SIGNATURE), chunk('IHDR', ihdr)]
  if (options.icc) {
    const name = new TextEncoder().encode(options.icc.name.replace(/[^\x20-\x7e]/g, '').slice(0, 79) || 'ICC profile')
    const profile = await deflate(options.icc.bytes)
    const data = new Uint8Array(name.length + 2 + profile.length)
    data.set(name)
    data.set(profile, name.length + 2)
    parts.push(chunk('iCCP', data))
  } else if (options.srgb) parts.push(chunk('sRGB', new Uint8Array([0])))
  if (options.ppi) {
    const ppm = Math.round(options.ppi / 0.0254)
    const phys = new Uint8Array(9)
    const pv = new DataView(phys.buffer)
    pv.setUint32(0, ppm)
    pv.setUint32(4, ppm)
    phys[8] = 1
    parts.push(chunk('pHYs', phys))
  }
  parts.push(chunk('IDAT', await deflate(raw)), chunk('IEND', new Uint8Array(0)))
  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

export interface DecodedPng {
  width: number
  height: number
  /** Straight RGBA, 8 bits a channel. */
  rgba: Uint8Array
  icc?: { name: string; bytes: Uint8Array }
  srgb: boolean
  ppi?: number
}

export class PngError extends Error {}

/** Decode a PNG (8-bit, not interlaced). */
export async function decodePng(bytes: Uint8Array): Promise<DecodedPng> {
  for (let i = 0; i < 8; i++) if (bytes[i] !== SIGNATURE[i]) throw new PngError('not a PNG')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let at = 8
  let width = 0
  let height = 0
  let depth = 0
  let colorType = 0
  let interlace = 0
  let palette: Uint8Array | null = null
  let trns: Uint8Array | null = null
  const idat: Uint8Array[] = []
  const out: Partial<DecodedPng> = { srgb: false }
  while (at + 8 <= bytes.length) {
    const length = view.getUint32(at)
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8))
    const data = bytes.subarray(at + 8, at + 8 + length)
    at += 12 + length
    if (type === 'IHDR') {
      const h = new DataView(data.buffer, data.byteOffset, data.byteLength)
      width = h.getUint32(0)
      height = h.getUint32(4)
      depth = data[8]
      colorType = data[9]
      interlace = data[12]
    } else if (type === 'PLTE') palette = data
    else if (type === 'tRNS') trns = data
    else if (type === 'IDAT') idat.push(data)
    else if (type === 'sRGB') out.srgb = true
    else if (type === 'iCCP') {
      const zero = data.indexOf(0)
      out.icc = { name: new TextDecoder('latin1').decode(data.subarray(0, zero)), bytes: await inflate(data.subarray(zero + 2)) }
    } else if (type === 'pHYs' && data[8] === 1) out.ppi = Math.round(new DataView(data.buffer, data.byteOffset).getUint32(0) * 0.0254)
    else if (type === 'IEND') break
  }
  if (depth !== 8 || interlace !== 0) throw new PngError('only 8-bit, non-interlaced PNG is read here')
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType as 0 | 2 | 3 | 4 | 6]
  if (!channels) throw new PngError('unknown colour type')
  const joined = new Uint8Array(idat.reduce((n, d) => n + d.length, 0))
  let o = 0
  for (const d of idat) {
    joined.set(d, o)
    o += d.length
  }
  const raw = await inflate(joined)
  const stride = width * channels
  const pixels = new Uint8Array(stride * height)
  for (let y = 0; y < height; y++) {
    const type = raw[y * (stride + 1)]
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x]
      const a = x >= channels ? pixels[y * stride + x - channels] : 0
      const b = y > 0 ? pixels[(y - 1) * stride + x] : 0
      const c = x >= channels && y > 0 ? pixels[(y - 1) * stride + x - channels] : 0
      pixels[y * stride + x] = (type === 0 ? v : type === 1 ? v + a : type === 2 ? v + b : type === 3 ? v + ((a + b) >> 1) : v + paeth(a, b, c)) & 0xff
    }
  }
  const rgba = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    let r: number, g: number, b: number, alpha: number
    if (colorType === 0) {
      r = g = b = pixels[i]
      alpha = 255
    } else if (colorType === 4) {
      r = g = b = pixels[i * 2]
      alpha = pixels[i * 2 + 1]
    } else if (colorType === 2) {
      r = pixels[i * 3]
      g = pixels[i * 3 + 1]
      b = pixels[i * 3 + 2]
      alpha = 255
    } else if (colorType === 3) {
      const k = pixels[i]
      r = palette?.[k * 3] ?? 0
      g = palette?.[k * 3 + 1] ?? 0
      b = palette?.[k * 3 + 2] ?? 0
      alpha = trns && k < trns.length ? trns[k] : 255
    } else {
      r = pixels[i * 4]
      g = pixels[i * 4 + 1]
      b = pixels[i * 4 + 2]
      alpha = pixels[i * 4 + 3]
    }
    rgba.set([r, g, b, alpha], i * 4)
  }
  return { width, height, rgba, srgb: !!out.srgb, ...(out.icc ? { icc: out.icc } : {}), ...(out.ppi ? { ppi: out.ppi } : {}) }
}

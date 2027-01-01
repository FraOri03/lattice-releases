import { parseIcc } from './icc'

/**
 * What a placed file says about itself (36.25), for the Links panel's
 * prepress facts: its format, its pixel size, its color mode and the profile
 * it carries — read from its own header, and *unknown* when it does not say.
 * Nothing here decodes pixels: a header is a few hundred bytes at most, and a
 * file of fifty megapixels answers as fast as an icon.
 *
 * - **PNG**: `IHDR`'s color type (greyscale, RGB, indexed, each with or
 *   without alpha) and bit depth; `iCCP`'s profile name, or `sRGB`.
 * - **JPEG**: the frame's component count — one is greyscale, three RGB,
 *   four CMYK (Adobe's `APP14` says whether it is stored as YCCK; it is CMYK
 *   either way) — and the `APP2` ICC profile, read through the Core's parser.
 * - **WebP**: `VP8X`'s alpha flag and canvas, or the simple formats' sizes.
 * - **GIF** is indexed; **BMP** by its bits per pixel.
 */

export type ImageColorMode = 'rgb' | 'rgba' | 'grey' | 'grey-alpha' | 'indexed' | 'cmyk' | 'unknown'
export type ImageFormat = 'png' | 'jpeg' | 'webp' | 'gif' | 'bmp' | 'avif' | 'unknown'

export interface ImageFileInfo {
  format: ImageFormat
  width: number | null
  height: number | null
  colorMode: ImageColorMode
  bitDepth: number | null
  /** The embedded profile's name, as it names itself; null when there is none. */
  profile: string | null
  /** The resolution the file says it is to be printed at, in pixels an inch; absent when it does not say. */
  ppi?: number
}

const UNKNOWN: ImageFileInfo = { format: 'unknown', width: null, height: null, colorMode: 'unknown', bitDepth: null, profile: null }

const latin1 = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, Math.min(to, b.length)))
const at = (b: Uint8Array, i: number, ...sig: number[]) => sig.every((v, k) => b[i + k] === v)

/** A resolution a file could mean: the one or two an inch some programs write says nothing. */
const density = (ppi: number): number | undefined => (ppi >= 10 && ppi <= 20000 ? Math.round(ppi * 100) / 100 : undefined)

function readPng(b: Uint8Array): ImageFileInfo {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  if (b.length < 33 || latin1(b, 12, 16) !== 'IHDR') return { ...UNKNOWN, format: 'png' }
  const width = v.getUint32(16)
  const height = v.getUint32(20)
  const bitDepth = b[24]
  const type = b[25]
  const colorMode: ImageColorMode = type === 0 ? 'grey' : type === 2 ? 'rgb' : type === 3 ? 'indexed' : type === 4 ? 'grey-alpha' : type === 6 ? 'rgba' : 'unknown'
  let profile: string | null = null
  let ppi: number | undefined
  // the chunks before the pixels: a profile's name or the sRGB chunk, and the pixels to a metre
  for (let i = 8; i + 8 <= b.length; ) {
    const length = v.getUint32(i)
    const kind = latin1(b, i + 4, i + 8)
    if (kind === 'iCCP') {
      const start = i + 8
      let end = start
      while (end < b.length && end < start + 80 && b[end] !== 0) end++
      profile = latin1(b, start, end) || null
    }
    if (kind === 'sRGB') profile ??= 'sRGB IEC61966-2.1'
    if (kind === 'pHYs' && i + 17 <= b.length && b[i + 16] === 1) ppi = density(v.getUint32(i + 8) * 0.0254)
    if (kind === 'IDAT' || kind === 'IEND') break
    i += 12 + length
  }
  return { format: 'png', width, height, colorMode, bitDepth, profile, ...(ppi ? { ppi } : {}) }
}

/** The SOF markers: every frame type but the Huffman table, JPG and arithmetic-conditioning markers. */
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])

function readJpeg(b: Uint8Array): ImageFileInfo {
  let width: number | null = null
  let height: number | null = null
  let components = 0
  let bitDepth: number | null = null
  const icc: { seq: number; data: Uint8Array }[] = []
  let ppi: number | undefined
  for (let i = 2; i + 4 <= b.length; ) {
    if (b[i] !== 0xff) {
      i++
      continue
    }
    const marker = b[i + 1]
    // fill bytes and the markers without a length
    if (marker === 0xff) {
      i++
      continue
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2
      continue
    }
    if (marker === 0xd9 || marker === 0xda) break
    const length = (b[i + 2] << 8) | b[i + 3]
    const data = i + 4
    if (SOF.has(marker) && data + 6 <= b.length) {
      bitDepth = b[data]
      height = (b[data + 1] << 8) | b[data + 2]
      width = (b[data + 3] << 8) | b[data + 4]
      components = b[data + 5]
    } else if (marker === 0xe0 && latin1(b, data, data + 4) === 'JFIF') {
      const unit = b[data + 7]
      if (unit === 1 || unit === 2) ppi = density(((b[data + 8] << 8) | b[data + 9]) * (unit === 2 ? 2.54 : 1))
    } else if (marker === 0xe2 && latin1(b, data, data + 11) === 'ICC_PROFILE' && b[data + 11] === 0) {
      icc.push({ seq: b[data + 12], data: b.subarray(data + 14, i + 2 + length) })
    }
    i += 2 + length
  }
  const colorMode: ImageColorMode = components === 1 ? 'grey' : components === 3 ? 'rgb' : components === 4 ? 'cmyk' : 'unknown'
  let profile: string | null = null
  if (icc.length) {
    const parts = icc.sort((a, c) => a.seq - c.seq).map((p) => p.data)
    const whole = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
    let o = 0
    for (const p of parts) {
      whole.set(p, o)
      o += p.length
    }
    const parsed = parseIcc(whole)
    profile = parsed.ok ? parsed.profile.name || null : null
  }
  return { format: 'jpeg', width, height, colorMode, bitDepth, profile, ...(ppi ? { ppi } : {}) }
}

function readWebp(b: Uint8Array): ImageFileInfo {
  const kind = latin1(b, 12, 16)
  const u24 = (i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16)
  if (kind === 'VP8X' && b.length >= 30) {
    const flags = b[20]
    return { format: 'webp', width: u24(24) + 1, height: u24(27) + 1, colorMode: flags & 0x10 ? 'rgba' : 'rgb', bitDepth: 8, profile: null }
  }
  if (kind === 'VP8L' && b.length >= 25) {
    const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)
    const width = (bits & 0x3fff) + 1
    const height = ((bits >>> 14) & 0x3fff) + 1
    const alpha = (bits >>> 28) & 1
    return { format: 'webp', width, height, colorMode: alpha ? 'rgba' : 'rgb', bitDepth: 8, profile: null }
  }
  if (kind === 'VP8 ' && b.length >= 30) {
    return { format: 'webp', width: (b[26] | (b[27] << 8)) & 0x3fff, height: (b[28] | (b[29] << 8)) & 0x3fff, colorMode: 'rgb', bitDepth: 8, profile: null }
  }
  return { ...UNKNOWN, format: 'webp' }
}

/** Read a placed file's header: format, size, color mode, profile. */
export function readImageInfo(bytes: Uint8Array): ImageFileInfo {
  const b = bytes
  if (at(b, 0, 0x89, 0x50, 0x4e, 0x47)) return readPng(b)
  if (at(b, 0, 0xff, 0xd8, 0xff)) return readJpeg(b)
  if (at(b, 0, 0x52, 0x49, 0x46, 0x46) && at(b, 8, 0x57, 0x45, 0x42, 0x50)) return readWebp(b)
  if (at(b, 0, 0x47, 0x49, 0x46, 0x38) && b.length >= 10) {
    return { format: 'gif', width: b[6] | (b[7] << 8), height: b[8] | (b[9] << 8), colorMode: 'indexed', bitDepth: 8, profile: null }
  }
  if (at(b, 0, 0x42, 0x4d) && b.length >= 30) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
    const bits = v.getUint16(28, true)
    const colorMode: ImageColorMode = bits <= 8 ? 'indexed' : bits === 32 ? 'rgba' : 'rgb'
    return { format: 'bmp', width: Math.abs(v.getInt32(18, true)), height: Math.abs(v.getInt32(22, true)), colorMode, bitDepth: bits, profile: null }
  }
  if (at(b, 4, 0x66, 0x74, 0x79, 0x70) && (at(b, 8, 0x61, 0x76, 0x69, 0x66) || at(b, 8, 0x61, 0x76, 0x69, 0x73))) return { ...UNKNOWN, format: 'avif' }
  return UNKNOWN
}

/** A placement at 72 document units an inch: its pixels over the inches it covers, each axis on its own. */
export function effectivePpi(p: { pixelWidth: number; pixelHeight: number; width: number; height: number }): { x: number; y: number } {
  const inches = (units: number) => Math.abs(units) / 72
  return {
    x: inches(p.width) > 0 ? p.pixelWidth / inches(p.width) : 0,
    y: inches(p.height) > 0 ? p.pixelHeight / inches(p.height) : 0,
  }
}

/** Below this, an image placed for print is said to be too coarse for it. */
export const PRINT_PPI = 300

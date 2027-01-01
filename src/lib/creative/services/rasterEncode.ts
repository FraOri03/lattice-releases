import { rgbDisplayProfile } from './iccWrite'
import { encodePng } from './png'

/**
 * Raster files from pixels (26.12), for every environment: PNG by the Core's
 * own encoder; JPEG and WebP by the browser's, through a canvas — and then
 * tagged by the Core, so a Display P3 file carries its profile whichever
 * browser wrote it. sRGB files are the convention's default and carry the
 * sRGB chunk (PNG) or nothing.
 */

export type RasterFormat = 'png' | 'jpeg' | 'webp' | 'avif'
/** The Core's four RGB working spaces (28.13 added Adobe RGB and ProPhoto): each a profile a file can carry. */
export type RasterColorSpace = 'srgb' | 'display-p3' | 'adobe-rgb' | 'prophoto'

export interface RasterEncodeOptions {
  format: RasterFormat
  colorSpace: RasterColorSpace
  /** 8 (default) or 16 bits a channel; 16 is PNG's alone here, and then the pixels are a `Uint16Array`. */
  depth?: 8 | 16
  /** 0..1, for JPEG and WebP. */
  quality?: number
  /** Pixels per inch, recorded where the format can (PNG). */
  ppi?: number
}

export class RasterEncodeError extends Error {
  constructor(readonly reason: 'no-encoder' | 'too-large') {
    super(reason)
    this.name = 'RasterEncodeError'
  }
}

const P3_NAME = 'Display P3'
let p3Profile: Uint8Array | null = null
/** The Display P3 profile raster exports embed, made once. */
export function displayP3Profile(): Uint8Array {
  p3Profile ??= rgbDisplayProfile('display-p3', P3_NAME)
  return p3Profile
}

const PROFILE_NAMES: Record<Exclude<RasterColorSpace, 'srgb'>, string> = { 'display-p3': P3_NAME, 'adobe-rgb': 'Adobe RGB (1998)', prophoto: 'ProPhoto RGB' }
const PROFILES = new Map<RasterColorSpace, Uint8Array>()

/**
 * The profile a raster file of this space carries, with its name, made once; null
 * for sRGB, which is the convention's default and says so another way (the sRGB
 * chunk of a PNG, nothing in a JPEG).
 */
export function rasterProfile(space: RasterColorSpace): { name: string; bytes: Uint8Array } | null {
  if (space === 'srgb') return null
  let bytes = PROFILES.get(space)
  if (!bytes) PROFILES.set(space, (bytes = space === 'display-p3' ? displayP3Profile() : rgbDisplayProfile(space, PROFILE_NAMES[space])))
  return { name: PROFILE_NAMES[space], bytes }
}

/** JPEG with an ICC profile: an APP2 `ICC_PROFILE` segment right after the start marker. */
export function tagJpeg(jpeg: Uint8Array, icc: Uint8Array): Uint8Array {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return jpeg
  const id = new TextEncoder().encode('ICC_PROFILE\0')
  const length = 2 + id.length + 2 + icc.length
  if (length > 0xffff) return jpeg
  const segment = new Uint8Array(2 + length)
  segment.set([0xff, 0xe2, length >> 8, length & 0xff])
  segment.set(id, 4)
  segment.set([1, 1], 4 + id.length)
  segment.set(icc, 6 + id.length)
  // after the JFIF or Exif header when there is one, as readers expect
  let at = 2
  while (jpeg[at] === 0xff && (jpeg[at + 1] === 0xe0 || jpeg[at + 1] === 0xe1)) at += 2 + ((jpeg[at + 2] << 8) | jpeg[at + 3])
  const out = new Uint8Array(jpeg.length + segment.length)
  out.set(jpeg.subarray(0, at))
  out.set(segment, at)
  out.set(jpeg.subarray(at), at + segment.length)
  return out
}

/** WebP with an ICC profile: the extended format's `VP8X` header with its ICC flag, and an `ICCP` chunk after it. */
export function tagWebp(webp: Uint8Array, icc: Uint8Array, width: number, height: number, alpha: boolean): Uint8Array {
  const tag = (s: string, at: number) => String.fromCharCode(...webp.subarray(at, at + 4)) === s
  if (!tag('RIFF', 0) || !tag('WEBP', 8)) return webp
  const le32 = (v: number) => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff]
  const le24 = (v: number) => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff]
  const iccp = new Uint8Array(8 + icc.length + (icc.length & 1))
  iccp.set([0x49, 0x43, 0x43, 0x50, ...le32(icc.length)])
  iccp.set(icc, 8)
  const body = webp.subarray(12)
  let chunks: Uint8Array
  if (tag('VP8X', 12)) {
    const vp8x = body.slice(0, 18)
    vp8x[8] |= 0x20
    chunks = new Uint8Array(vp8x.length + iccp.length + body.length - 18)
    chunks.set(vp8x)
    chunks.set(iccp, vp8x.length)
    chunks.set(body.subarray(18), vp8x.length + iccp.length)
  } else {
    const vp8x = new Uint8Array([0x56, 0x50, 0x38, 0x58, ...le32(10), 0x20 | (alpha ? 0x10 : 0), 0, 0, 0, ...le24(width - 1), ...le24(height - 1)])
    chunks = new Uint8Array(vp8x.length + iccp.length + body.length)
    chunks.set(vp8x)
    chunks.set(iccp, vp8x.length)
    chunks.set(body, vp8x.length + iccp.length)
  }
  const out = new Uint8Array(12 + chunks.length)
  out.set([0x52, 0x49, 0x46, 0x46, ...le32(4 + chunks.length), 0x57, 0x45, 0x42, 0x50])
  out.set(chunks, 12)
  return out
}

interface Canvasish {
  getContext(id: '2d', options?: { colorSpace?: RasterColorSpace }): { putImageData(data: ImageData, x: number, y: number): void } | null
}

function canvasOf(width: number, height: number): Canvasish | null {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height) as unknown as Canvasish
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas')
    c.width = width
    c.height = height
    return c as unknown as Canvasish
  }
  return null
}

async function canvasBlob(canvas: Canvasish, type: string, quality?: number): Promise<Blob | null> {
  const c = canvas as unknown as { convertToBlob?: (o: { type: string; quality?: number }) => Promise<Blob>; toBlob?: (cb: (b: Blob | null) => void, t: string, q?: number) => void }
  if (c.convertToBlob) return c.convertToBlob({ type, quality })
  if (c.toBlob) return new Promise((resolve) => c.toBlob!((b) => resolve(b), type, quality))
  return null
}

const ENCODES = new Map<RasterFormat, boolean>([['png', true]])

/** Whether this browser writes a format, where that is known: undefined until asked of it, and where there is no browser. */
export const knownEncoder = (format: RasterFormat): boolean | undefined => ENCODES.get(format)

/** Ask the browser whether it writes a format: one that does not answers with another. */
export async function probeEncoder(format: RasterFormat): Promise<void> {
  if (ENCODES.has(format)) return
  const canvas = canvasOf(1, 1)
  if (!canvas?.getContext('2d')) return
  const blob = await canvasBlob(canvas, `image/${format}`).catch(() => null)
  if (blob) ENCODES.set(format, blob.type === `image/${format}`)
}

/** Encode straight-alpha RGBA. JPEG has no transparency: the caller composes it over a background first. */
export async function encodeRaster(rgba: Uint8Array | Uint8ClampedArray | Uint16Array, width: number, height: number, options: RasterEncodeOptions): Promise<Uint8Array> {
  const profile = rasterProfile(options.colorSpace)
  if (options.format === 'png') return encodePng(rgba, width, height, { ...(profile ? { icc: profile } : { srgb: true }), ppi: options.ppi, depth: options.depth })
  if (rgba instanceof Uint16Array) throw new RasterEncodeError('no-encoder')
  // a browser's canvas is sRGB or Display P3; Adobe RGB and ProPhoto are written as the numbers they are, in a canvas that
  // does not convert them (sRGB's), and the file is then tagged with the profile they are in, which is what makes them mean it
  const canvasSpace = options.colorSpace === 'display-p3' ? 'display-p3' : 'srgb'
  const canvas = canvasOf(width, height)
  const ctx = canvas?.getContext('2d', { colorSpace: canvasSpace })
  if (!canvas || !ctx || typeof ImageData === 'undefined') throw new RasterEncodeError('no-encoder')
  const data = new ImageData(new Uint8ClampedArray(rgba.buffer as ArrayBuffer, rgba.byteOffset, rgba.byteLength), width, height, { colorSpace: canvasSpace })
  ctx.putImageData(data, 0, 0)
  const type = options.format === 'jpeg' ? 'image/jpeg' : options.format === 'avif' ? 'image/avif' : 'image/webp'
  const blob = await canvasBlob(canvas, type, options.quality)
  // a browser without a WebP encoder hands back a PNG: that is not the file asked for
  if (!blob || blob.type !== type) throw new RasterEncodeError('no-encoder')
  const bytes = new Uint8Array(await blob.arrayBuffer())
  // AVIF carries its colour in a box of its own, not an ICC chunk: it is written in sRGB, and the caller converts first
  if (!profile || options.format === 'avif') return bytes
  let alpha = false
  for (let i = 3; i < rgba.length && !alpha; i += 4) alpha = rgba[i] < 255
  return options.format === 'jpeg' ? tagJpeg(bytes, profile.bytes) : tagWebp(bytes, profile.bytes, width, height, alpha)
}

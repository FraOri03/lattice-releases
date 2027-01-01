import type { WorkingSpace } from './color'

/**
 * The browser's own decoders (28.12), for JPEG, WebP, AVIF, HEIF, GIF and
 * BMP: `createImageBitmap` and a 2D canvas, in a worker where the browser has
 * `OffscreenCanvas`, on the page otherwise.
 *
 * Without `convertTo` the browser is asked for the file's own values —
 * `colorSpaceConversion: 'none'` — and Forge does the colour (a profile it
 * recognises is kept, another is converted by the Core's engine); with it,
 * the browser converts into that space, for what Forge cannot convert itself
 * (a CMYK JPEG, a profile it cannot read). Null when the browser cannot
 * decode the file at all — which is how AVIF and HEIF support is detected.
 */

export interface BrowserDecoded {
  width: number
  height: number
  /** Straight RGBA, 8 bits. */
  rgba: Uint8ClampedArray
}

export type BrowserDecode = (bytes: Uint8Array, mime: string, convertTo: WorkingSpace | null) => Promise<BrowserDecoded | null>

type Ctx2d = {
  drawImage(image: ImageBitmap, x: number, y: number): void
  getImageData(x: number, y: number, w: number, h: number, settings?: { colorSpace?: WorkingSpace }): ImageData
}

function context(width: number, height: number, space: WorkingSpace): Ctx2d | null {
  const options = { colorSpace: space, willReadFrequently: true }
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height).getContext('2d', options) as unknown as Ctx2d | null
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas')
    c.width = width
    c.height = height
    return c.getContext('2d', options) as unknown as Ctx2d | null
  }
  return null
}

export const browserDecode: BrowserDecode = async (bytes, mime, convertTo) => {
  if (typeof createImageBitmap === 'undefined') return null
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }), { colorSpaceConversion: convertTo ? 'default' : 'none', premultiplyAlpha: 'none' })
  } catch {
    return null
  }
  const { width, height } = bitmap
  try {
    const space = convertTo ?? 'srgb'
    const ctx = context(width, height, space)
    if (!ctx || !width || !height) return null
    ctx.drawImage(bitmap, 0, 0)
    const data = ctx.getImageData(0, 0, width, height, { colorSpace: space })
    return { width, height, rgba: data.data }
  } catch {
    return null
  } finally {
    bitmap.close()
  }
}

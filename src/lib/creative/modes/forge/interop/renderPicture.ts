import type { Rect } from '../../../object/bounds'
import type { RgbWorkingSpace } from '../../../services/colorManagement'
import { convertExact } from '../io/color'
import { exportBytes, fileSize, MAX_EXPORT_BYTES, resamplingFor } from '../io/exportChoices'
import { readPicture, type PictureSource } from '../io/pictureBlocks'
import { to8, type PixelRect, type TilePixels } from '../raster/tiles'

/**
 * A picture as another environment asks to see it (28.14): a region of it at a
 * resolution, as 8-bit straight-alpha sRGB pixels — what the render contract's raster
 * is (25.6) — made by the reference compositor a block at a time, so a picture larger
 * than memory is read without holding it and a render can be stopped.
 *
 * Three things are decided here, and none is silent:
 *
 * - **Never more pixels than the source has.** A placement shown at 800 % asks for
 *   eight pixels to every one of the picture's; a raster has no detail beyond its own,
 *   so what is served is the picture's own size at most, and the placement scales it as
 *   it does any image. The result says what the source is in itself (`native`).
 * - **Reduced by the resampler Image size uses**, Lanczos when it makes fewer pixels,
 *   from the picture's own values and not from an 8-bit copy of them.
 * - **Converted to sRGB, and said so.** The contract's raster is sRGB; a picture in
 *   Display P3, Adobe RGB or ProPhoto is converted, exactly, between the spaces, and
 *   the result names the space it came from and how many pixels it converted.
 */

export interface PictureRequest {
  /** The part wanted, in the picture's own pixels. Absent: all of it. */
  region?: Rect
  /** Device pixels per picture pixel. */
  resolution: number
  signal?: AbortSignal
  progress?: (fraction: number) => void
}

export interface RenderedPicture {
  /** 8-bit straight RGBA, in sRGB. */
  pixels: Uint8ClampedArray
  width: number
  height: number
  /** The pixels of the picture's own that this is: the region, rounded out to whole pixels and held inside the canvas. */
  region: PixelRect
  /** The space the picture is in when it is not sRGB, and how many pixels were converted from it. */
  converted: { from: RgbWorkingSpace; pixels: number } | null
  /** The source in itself: its pixels, and the resolution its author meant for it. */
  native: { width: number; height: number; ppi: number }
}

export async function renderPicture(source: PictureSource, request: PictureRequest): Promise<RenderedPicture> {
  const { payload } = source
  const { canvas } = payload
  const r = request.region
  const x0 = r ? Math.max(0, Math.floor(r.x)) : 0
  const y0 = r ? Math.max(0, Math.floor(r.y)) : 0
  const x1 = r ? Math.min(canvas.width, Math.ceil(r.x + r.width)) : canvas.width
  const y1 = r ? Math.min(canvas.height, Math.ceil(r.y + r.height)) : canvas.height
  if (!(x1 > x0 && y1 > y0)) throw new RangeError('the region asked for is not in the picture')
  const region: PixelRect = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
  const scale = Math.min(1, request.resolution > 0 ? request.resolution : 1)
  const size = fileSize(region.width, region.height, scale)
  if (exportBytes(size.width, size.height, 8) > MAX_EXPORT_BYTES) throw new RangeError('the picture would be too large to make')
  const pixels = new Uint8ClampedArray(size.width * size.height * 4)
  const space = payload.color.rgb
  const converts = space !== 'srgb'
  const emit = (at: PixelRect, block: TilePixels) => {
    let px: TilePixels = block
    if (px instanceof Uint16Array) px = to8(px)
    if (converts) {
      px = Uint8ClampedArray.from(px)
      convertExact(px, space, 'srgb')
    }
    for (let row = 0; row < at.height; row++) pixels.set(px.subarray(row * at.width * 4, (row + 1) * at.width * 4), ((at.y + row) * size.width + at.x) * 4)
  }
  await readPicture(source, region, size, resamplingFor('auto', scale), emit, { signal: request.signal, progress: request.progress })
  return {
    pixels,
    width: size.width,
    height: size.height,
    region,
    converted: converts ? { from: space, pixels: size.width * size.height } : null,
    native: { width: canvas.width, height: canvas.height, ppi: canvas.ppi },
  }
}

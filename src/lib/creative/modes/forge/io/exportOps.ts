import { encodeRaster, type RasterEncodeOptions } from '../../../services/rasterEncode'
import { resampleRegion, unpremultiply, type Resampling } from '../raster/resample'
import type { Depth, PixelRect, TilePixels } from '../raster/tiles'
import { encodeTiff, type TiffOptions } from './tiffWrite'

/**
 * The heavy parts of an export (28.13) as plain requests, so they run in a worker
 * where there is one and on the page where there is not, by the same code: a block
 * resampled, a PNG encoded, a TIFF encoded. (JPEG, WebP and AVIF are the
 * browser's encoders, which work off the page already.)
 */

export type ExportOp =
  | { op: 'resample'; pixels: TilePixels; depth: Depth; from: { width: number; height: number }; to: { width: number; height: number }; at: PixelRect; method: Resampling }
  | { op: 'png'; pixels: TilePixels; width: number; height: number; options: RasterEncodeOptions }
  | { op: 'tiff'; options: TiffOptions }

export async function runExportOp(r: ExportOp): Promise<TilePixels | Uint8Array> {
  switch (r.op) {
    case 'resample': {
      const f = resampleRegion(() => r.pixels, r.depth, r.from.width, r.from.height, r.to.width, r.to.height, r.at, r.method)
      if (!f) throw new Error('the block could not be resampled')
      return unpremultiply(f, r.depth)
    }
    case 'png':
      return encodeRaster(r.pixels, r.width, r.height, r.options)
    case 'tiff':
      return encodeTiff(r.options)
  }
}

/** The pixels of a request: handed to the worker, not copied. */
export const opPixels = (r: ExportOp): TilePixels => (r.op === 'tiff' ? r.options.pixels : r.pixels)

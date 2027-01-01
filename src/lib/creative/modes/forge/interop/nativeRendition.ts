import { exportBytes, MAX_EXPORT_BYTES } from '../io/exportChoices'
import { readPicture } from '../io/pictureBlocks'
import type { RenditionResult } from '../editor/linkedObjects'
import type { PixelRect, TilePixels } from '../raster/tiles'
import { openStoredPicture, type StoredPictureOptions } from './storedPicture'

/**
 * Another Forge picture, read for a link **as it is** (28.14): at the depth and in the
 * working space it was made in, with nothing converted on the way.
 *
 * The render contract's raster is 8-bit sRGB (25.6), which is right for an environment
 * that works in sRGB and is a lossy intermediate between two Forge pictures: a 16-bit
 * Adobe RGB picture would reach another 16-bit Adobe RGB one clipped to sRGB and
 * rounded to 8 bits, and neither document would have been asked. So a Forge source is
 * not drawn through the contract: its pixels are handed to the placing picture whole,
 * and the placing picture does the one conversion there is — from the source's space to
 * its own, exactly — and says so (`SmartSource.converted`).
 *
 * It reads what was saved, a block at a time from the tiles the source names; at the
 * picture's own size, so the link is exactly what the source is and the placement's
 * matrix does the scaling.
 */
export async function nativeRendition(documentId: string, options: StoredPictureOptions = {}, signal?: AbortSignal): Promise<RenditionResult> {
  let stored
  try {
    stored = await openStoredPicture(documentId, options)
  } catch {
    return { status: 'failed' }
  }
  if (!stored) return { status: 'missing' }
  try {
    const { payload } = stored
    const { width, height } = payload.canvas
    if (exportBytes(width, height, payload.depth) > MAX_EXPORT_BYTES) return { status: 'failed' }
    const pixels: TilePixels = payload.depth === 16 ? new Uint16Array(width * height * 4) : new Uint8ClampedArray(width * height * 4)
    const emit = (at: PixelRect, block: TilePixels) => {
      for (let row = 0; row < at.height; row++) pixels.set(block.subarray(row * at.width * 4, (row + 1) * at.width * 4), ((at.y + row) * width + at.x) * 4)
    }
    await readPicture({ payload, store: stored.tiles }, { x: 0, y: 0, width, height }, { width, height }, 'bicubic', emit, { signal })
    return {
      status: 'ok',
      rendition: { pixels, width, height, modifiedAt: stored.meta?.modifiedAt ?? 0, resolution: 1, title: stored.meta?.title ?? '', depth: payload.depth, space: payload.color.rgb },
    }
  } catch {
    return { status: 'failed' }
  } finally {
    stored.tiles.dispose()
  }
}

import type { ForgePayload } from '../model/types'
import { compositeLoaded, compositeLoadedRect } from '../raster/compositeLoaded'
import { resampleRegion, unpremultiply, type Resampling } from '../raster/resample'
import type { ExportOp } from './exportOps'
import { TILE, type PixelRect, type TilePixels } from '../raster/tiles'
import type { TileStore } from '../raster/tileStore'

/**
 * Reading the finished picture, a block at a time (28.13, 28.14): what an export
 * and what a render for another environment (the render contract, 25.6) are both
 * made of. The compositing is one tile or one window of the picture at a time — it
 * loads what that needs from storage, composes it, hands it over, and goes on — so a
 * picture larger than the tile budget is read without holding it, and a long read can
 * say how far it is and be stopped.
 *
 * At the picture's own size the blocks are its tiles. At another size they are blocks
 * of the result, each made from the window of the picture it reads by the resampler
 * Image size uses (a reduction's blocks are smaller, so its window stays a couple of
 * tiles). What is handed over is in the **document's own values** — its depth and its
 * working space: converting them is the caller's, because what they are converted to
 * (an 8-bit file, an sRGB placement) is the caller's to say.
 */

export interface PictureSource {
  payload: ForgePayload
  store: TileStore
}

/** The part of the picture that could not be read: the storage did not have these tiles. */
export class PictureUnreadable extends Error {
  constructor(readonly missing: number) {
    super(`${missing} tiles could not be read`)
    this.name = 'PictureUnreadable'
  }
}

const abort = () => new DOMException('aborted', 'AbortError')
const yieldToPage = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

const intersect = (a: PixelRect, b: PixelRect): PixelRect => {
  const x0 = Math.max(a.x, b.x)
  const y0 = Math.max(a.y, b.y)
  return { x: x0, y: y0, width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x0), height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y0) }
}

/** A rectangle of a block of pixels, as a block of its own. */
function cut(px: TilePixels, stride: number, rect: PixelRect): TilePixels {
  const out = px instanceof Uint16Array ? new Uint16Array(rect.width * rect.height * 4) : new Uint8ClampedArray(rect.width * rect.height * 4)
  for (let row = 0; row < rect.height; row++) {
    const from = ((rect.y + row) * stride + rect.x) * 4
    out.set(px.subarray(from, from + rect.width * 4), row * rect.width * 4)
  }
  return out
}

/**
 * One block of a resampled picture, in the document's stored values. The resampler
 * says what window of the picture a block is made from; that window is composited
 * (loading what it needs) and the block is made from it, so no more of the picture is
 * held at once than a block's window.
 */
async function resampledBlock(source: PictureSource, crop: PixelRect, size: { width: number; height: number }, at: PixelRect, method: Resampling, run: (op: ResampleOp) => Promise<TilePixels>): Promise<TilePixels> {
  const { payload, store } = source
  const probe: { window: PixelRect | null } = { window: null }
  resampleRegion(
    (rect) => {
      probe.window = rect
      return null
    },
    payload.depth,
    crop.width,
    crop.height,
    size.width,
    size.height,
    at,
    method,
  )
  const w = probe.window
  if (!w) throw new Error('nothing to read for the block')
  const made = await compositeLoadedRect(payload, store, { x: crop.x + w.x, y: crop.y + w.y, width: w.width, height: w.height })
  if (made.missing) throw new PictureUnreadable(made.missing)
  return run({ op: 'resample', pixels: made.pixels, depth: payload.depth, from: { width: crop.width, height: crop.height }, to: size, at, method })
}

type ResampleOp = Extract<ExportOp, { op: 'resample' }>

const resampleHere = async (r: ResampleOp): Promise<TilePixels> => {
  const f = resampleRegion(() => r.pixels, r.depth, r.from.width, r.from.height, r.to.width, r.to.height, r.at, r.method)
  if (!f) throw new Error('the block could not be resampled')
  return unpremultiply(f, r.depth)
}

export interface ReadOptions {
  /** Resamples a block: in a worker, for an export (28.13). Absent: here. */
  resample?: (op: ResampleOp) => Promise<TilePixels>
  signal?: AbortSignal
  /** 0..1, as far as the blocks have got. */
  progress?: (fraction: number) => void
}

/**
 * Hand over the picture's `crop` as blocks, written at `size`. `emit` gets each block
 * with where it goes in the result (`at`, in the result's pixels) and its pixels, at
 * the document's depth, in the document's space, straight alpha — rows of `at.width`.
 */
export async function readPicture(
  source: PictureSource,
  crop: PixelRect,
  size: { width: number; height: number },
  method: Resampling,
  emit: (at: PixelRect, block: TilePixels) => void,
  options: ReadOptions = {},
): Promise<void> {
  const { payload, store } = source
  let done = 0
  let last = performance.now()
  // a block through two dozen layers is tens of milliseconds at the raster target: the page's turn every few frames
  const pace = async (total: number) => {
    done++
    if (performance.now() - last > 48) {
      options.progress?.(done / total)
      await yieldToPage()
      if (options.signal?.aborted) throw abort()
      last = performance.now()
    }
  }
  if (options.signal?.aborted) throw abort()
  if (size.width === crop.width && size.height === crop.height) {
    const tx0 = Math.floor(crop.x / TILE)
    const tx1 = Math.floor((crop.x + crop.width - 1) / TILE)
    const ty0 = Math.floor(crop.y / TILE)
    const ty1 = Math.floor((crop.y + crop.height - 1) / TILE)
    const total = (tx1 - tx0 + 1) * (ty1 - ty0 + 1)
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const tile: PixelRect = { x: tx * TILE, y: ty * TILE, width: Math.min(TILE, payload.canvas.width - tx * TILE), height: Math.min(TILE, payload.canvas.height - ty * TILE) }
        // a tile at a time: the image can hold more than the tile budget does
        const made = await compositeLoaded(payload, store, tile)
        if (made.missing) throw new PictureUnreadable(made.missing)
        const part = intersect(tile, crop)
        const whole = part.width === tile.width && part.height === tile.height
        emit({ x: part.x - crop.x, y: part.y - crop.y, width: part.width, height: part.height }, whole ? made.pixels : cut(made.pixels, tile.width, { x: part.x - tile.x, y: part.y - tile.y, width: part.width, height: part.height }))
        await pace(total)
      }
    }
    return
  }
  // a reduction reads many pixels for each of its own: its blocks are smaller, so the window one reads stays a couple of tiles
  const scale = size.width / crop.width
  const step = scale >= 1 ? TILE : Math.max(32, Math.floor(TILE * scale))
  const across = Math.ceil(size.width / step)
  const down = Math.ceil(size.height / step)
  for (let by = 0; by < down; by++) {
    for (let bx = 0; bx < across; bx++) {
      const at: PixelRect = { x: bx * step, y: by * step, width: Math.min(step, size.width - bx * step), height: Math.min(step, size.height - by * step) }
      emit(at, await resampledBlock(source, crop, size, at, method, options.resample ?? resampleHere))
      await pace(across * down)
    }
  }
}

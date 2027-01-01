import { wholeOf, type FileBytes } from '@/lib/storage/fileBytes'
import type { MediaFile } from '../model/types'
import { reading } from './probe'
import { isStills, StillsFile } from './stills'

/** What is shown of a file where it is not played: a picture of it, and the shape of its sound (30.3). */

/** The longest side of a poster: three times the size it is shown at, for a dense screen. */
const POSTER = 270

export async function posterOf(blob: FileBytes, file: MediaFile): Promise<Blob | null> {
  const v = file.video
  if (!v?.width || !v.height) return null
  const k = Math.min(1, POSTER / Math.max(v.width, v.height))
  const [width, height] = [Math.max(1, Math.round(v.width * k)), Math.max(1, Math.round(v.height * k))]
  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d')!
  if (!file.durationUs) {
    const bitmap = await createImageBitmap(await wholeOf(blob))
    ctx.drawImage(bitmap, 0, 0, width, height)
    bitmap.close()
  } else if (isStills(file)) {
    const stills = await StillsFile.open(blob)
    const frame = await stills?.draw(Math.floor(stills.count / 10), { width, height })
    if (!frame) return null
    ctx.drawImage(frame, 0, 0)
  } else {
    const { CanvasSink, openMedia } = await reading()
    const input = openMedia(blob)
    try {
      const track = await input.getPrimaryVideoTrack()
      if (!track) return null
      // a tenth of the way in: the first frame of a shot is often black
      const at = (await track.getFirstTimestamp()) + Math.min(5, file.durationUs / 1e7)
      const frame = await new CanvasSink(track, { width, height, fit: 'fill' }).getCanvas(at)
      if (!frame) return null
      ctx.drawImage(frame.canvas, 0, 0)
    } finally {
      input.dispose()
    }
  }
  return canvas.convertToBlob({ type: 'image/webp', quality: 0.8 })
}

/** The most pictures a strip has: a second apart, or further in a long film. */
export const FRAME_TILES = 120

export async function stripOf(blob: FileBytes, file: MediaFile, shape: { count: number; width: number; height: number; every: number }, c: { turn(): Promise<void>; onProgress(part: number): void }): Promise<Blob | null> {
  const { count, width, height, every } = shape
  const canvas = new OffscreenCanvas(width * count, height)
  const ctx = canvas.getContext('2d')!
  if (!file.durationUs) {
    const bitmap = await createImageBitmap(await wholeOf(blob))
    ctx.drawImage(bitmap, 0, 0, width, height)
    bitmap.close()
  } else if (isStills(file)) {
    const stills = await StillsFile.open(blob)
    if (!stills) return null
    for (let i = 0; i < count; i++) {
      const frame = await stills.draw(stills.indexAt((i + 0.5) * every), { width, height })
      if (frame) ctx.drawImage(frame, i * width, 0)
      c.onProgress((i + 1) / count)
      await c.turn()
    }
  } else {
    const { CanvasSink, openMedia } = await reading()
    const input = openMedia(blob)
    try {
      const track = await input.getPrimaryVideoTrack()
      if (!track) return null
      const first = await track.getFirstTimestamp()
      const at = Array.from({ length: count }, (_, i) => first + (i + 0.5) * every)
      let i = 0
      for await (const frame of new CanvasSink(track, { width, height, fit: 'fill', poolSize: 1 }).canvasesAtTimestamps(at)) {
        if (frame) ctx.drawImage(frame.canvas, i * width, 0)
        c.onProgress(++i / count)
        await c.turn()
      }
    } finally {
      input.dispose()
    }
  }
  return canvas.convertToBlob({ type: 'image/webp', quality: 0.7 })
}

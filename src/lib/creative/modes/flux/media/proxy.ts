import type { FileBytes } from '@/lib/storage/fileBytes'
import type { MediaFile } from '../model/types'
import { BufferTarget, canEncodeVideo, CanvasSource, Mp4OutputFormat, Output } from '../output/writing'
import { proxyBytes, proxySize } from './proxySize'
import { CanvasSink, openMedia } from './reading'
import type { WorkContext } from './work'

/**
 * Makes a proxy (30.14). By itself, and fetching nothing more on its way: it goes
 * whole into the worker that converts uploads, and a worker is one file. The page
 * fetches it where there is no worker.
 */

/** A whole picture this often: going anywhere costs no more than decoding this much. */
const WHOLE_EVERY = 0.5

/** Why there is no proxy of a film: its see-through parts would be lost, or this browser cannot write one. */
export class NoProxy extends Error {
  constructor(readonly reason: 'alpha' | 'codec' | 'unreadable') {
    super(reason)
    this.name = 'NoProxy'
  }
}

export async function makeProxy(blob: FileBytes, file: MediaFile, c: Pick<WorkContext, 'turn' | 'onProgress'>): Promise<Blob> {
  const v = file.video
  const input = openMedia(blob)
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!v || !track || !(await track.canDecode())) throw new NoProxy('unreadable')
    if (await track.canBeTransparent()) throw new NoProxy('alpha')
    const size = proxySize(v.width, v.height)
    const bitrate = Math.max(400_000, Math.round((proxyBytes(file) * 8e6) / Math.max(1, file.durationUs)))
    if (!(await canEncodeVideo('avc', { ...size, bitrate }).catch(() => false))) throw new NoProxy('codec')
    const canvas = new OffscreenCanvas(size.width, size.height)
    const ctx = canvas.getContext('2d', { alpha: false })!
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() })
    const source = new CanvasSource(canvas, { codec: 'avc', bitrate, keyFrameInterval: WHOLE_EVERY })
    output.addVideoTrack(source)
    await output.start()
    try {
      for await (const frame of new CanvasSink(track, { ...size, fit: 'fill', poolSize: 2 }).canvases()) {
        await c.turn()
        ctx.drawImage(frame.canvas, 0, 0)
        await source.add(Math.max(0, frame.timestamp), frame.duration)
        c.onProgress(Math.min(0.99, (frame.timestamp * 1e6) / file.durationUs))
      }
      await output.finalize()
    } catch (e) {
      await output.cancel().catch(() => undefined)
      throw e
    }
    return new Blob([(output.target as InstanceType<typeof BufferTarget>).buffer!], { type: 'video/mp4' })
  } finally {
    input.dispose()
  }
}

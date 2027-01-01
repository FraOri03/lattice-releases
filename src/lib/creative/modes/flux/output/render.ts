import { breathe } from '../../../services/breathe'
import { LOUDNESS_RATE, LoudnessMeter, TARGETS } from '../audio/loudness'
import type { MediaFiles } from '../media/library'
import { captionTrack } from '../model/captions'
import { sequenceLength } from '../model/document'
import { evaluate, scaleTo, type FrameGraph, type ReadLayer } from '../model/evaluate'
import { fontsIn } from '../model/fontsIn'
import { mixOf, sounds, type Mix } from '../model/sounds'
import { convertFrames, fpsOf as fps, framesToSeconds, sameRate, type Rate } from '../model/time'
import type { FluxTree, SequenceDomain, SequenceObject } from '../model/types'
import { FrameStore } from '../playback/frames'
import { FileReaders } from '../playback/readers'
import { mixdown } from '../playback/sound'
import { paintFrame, picturesOf, type Context, type Picture } from '../render/compose'
import { missedEffects } from '../render/effects'
import { wantFont } from '../render/fonts'
import { readySound } from './encoders'
import { codecsFor, containerFor, FORMATS, hasPicture, hasSound, settled, soundOf, type OutputSettings } from './formats'
import type { Missed } from './check'
import { GifWriter } from './gif'

/**
 * A film, written (30.13). Every frame goes the way it goes to the monitor —
 * `evaluate`, `paintFrame` — at full size and none skipped, and every sound the way
 * it is heard. What is written is the project as it was when it was asked for: a
 * tree does not change, so work goes on meanwhile.
 */

export interface FilmJob {
  tree: FluxTree
  sequenceId: string
  settings: OutputSettings
}

export interface FilmHooks {
  /** 0 to 1. */
  onProgress(part: number): void
  signal: AbortSignal
  /** Resolves when it may go on: how it is paused. */
  gate(): Promise<void>
  /** Something of the project is not in it, and it is written all the same. */
  onMissed?(what: Missed): void
  /** Written straight into this and not held in memory. */
  file?: FileSystemWritableFileStream
}

export class CannotEncode extends Error {
  constructor() {
    super('unsupported')
    this.name = 'CannotEncode'
  }
}

/** The frames of the sequence that are written: all of it, or from In to Out. */
export function rangeOf(tree: FluxTree, s: SequenceObject, marked: boolean): { from: number; to: number } {
  const length = sequenceLength(tree, s.id)
  const { in: a, out: b } = s.domain.range
  const [from, to] = marked ? [a ?? 0, Math.min(length, b ?? length)] : [0, length]
  return to > from ? { from, to } : { from: 0, to: length }
}

/** The frame of the sequence shown at a frame of the film. */
export const frameAt = (i: number, from: number, out: Rate, own: Rate): number => from + (sameRate(out, own) ? i : Math.floor(convertFrames(i, out, own, (n) => n) + 1e-6))
export const framesOut = (range: { from: number; to: number }, own: Rate, out: Rate): number => Math.max(1, Math.round(framesToSeconds(range.to - range.from, own) * fps(out)))

/** Frames being decoded while one is drawn. */
const AHEAD = 6

async function* pictured(frames: (i: number) => FrameGraph, count: number, readers: FileReaders, missed: (what: Missed) => void): AsyncGenerator<{ graph: FrameGraph; pictures: Map<ReadLayer, Picture> }> {
  const read = async (i: number) => {
    const graph = frames(i)
    const pictures = new Map<ReadLayer, Picture>()
    await Promise.all(
      picturesOf(graph).map(async (l) => {
        const p = await readers.read(l, 1)
        if (p) pictures.set(l, p)
        else if (l.kind === 'picture') missed('pictures')
      }),
    )
    return { graph, pictures, clips: picturesOf(graph).map((l) => l.clipId) }
  }
  const coming: ReturnType<typeof read>[] = []
  for (let i = 0; i < count; i++) {
    while (coming.length < AHEAD && i + coming.length < count) {
      const next = read(i + coming.length)
      // asked for by the one that takes it: until then, nobody's
      next.catch(() => undefined)
      coming.push(next)
    }
    const now = await coming.shift()!
    // the films whose clips have ended are let go of
    if (i % 60 === 59) readers.keepOnly(new Set([...now.clips, ...(await Promise.all(coming)).flatMap((c) => c.clips)]))
    yield now
  }
}

export async function writeFilm(job: FilmJob, media: MediaFiles, hooks: FilmHooks): Promise<Blob | null> {
  const o = settled(job.settings)
  const s = job.tree.objects[job.sequenceId] as SequenceObject
  const own = s.domain
  const codecs = await codecsFor(o)
  if (!codecs) throw new CannotEncode()
  if (codecs.audio) await readySound(codecs.audio, soundOf(o))
  const tree = o.burn ? job.tree : withoutCaptions(job.tree, s.id)
  await Promise.race([Promise.all([...fontsIn(tree)].map((f) => wantFont(f))), new Promise((r) => setTimeout(r, 8000))])
  const range = rangeOf(tree, s, o.marked)
  const [start, end] = [framesToSeconds(range.from, own.rate), framesToSeconds(range.to, own.rate)]
  const count = framesOut(range, own.rate, o.rate)
  const { signal } = hooks
  const heard = (a: number, b: number) => sounds(tree, s.id, a, b)
  const loud = !!o.loudness && hasSound(o.format) && (o.sound || !hasPicture(o.format))
  // measuring is quick beside drawing, and all there is beside sound alone
  const share = loud ? (hasPicture(o.format) ? 0.05 : 0.45) : 0
  const mix = loud ? await levelled(media, heard, mixOf(tree, s.id), start, end, o, (p) => hooks.onProgress(p * share), signal) : mixOf(tree, s.id)
  const progress = (part: number) => hooks.onProgress(share + part * (1 - share))

  const readers = new FileReaders(media, new FrameStore(64 * 1024 * 1024))
  const drawer = new Drawer(own, o)
  const frames = pictured((i) => evaluate(tree, s.id, Math.min(range.to - 1, frameAt(i, range.from, o.rate, own.rate))), count, readers, (what) => hooks.onMissed?.(what))
  const effects = missedEffects()
  const turn = async () => {
    signal.throwIfAborted()
    await hooks.gate()
    signal.throwIfAborted()
    await breathe()
  }
  try {
    if (o.format === 'png' || o.format === 'gif') return await writePictures(o, frames, drawer, count, turn, progress)
    const { AudioBufferSource, BufferTarget, CanvasSource, Output, StreamTarget } = await import('./writing')
    const target = hooks.file ? new StreamTarget(hooks.file as unknown as ConstructorParameters<typeof StreamTarget>[0], { chunked: true }) : new BufferTarget()
    const output = new Output({ format: await containerFor(o.format, !!hooks.file), target })
    const video = codecs.video && new CanvasSource(drawer.canvas, { codec: codecs.video, bitrate: o.videoRate * 1000, keyFrameInterval: o.keyEvery, alpha: FORMATS[o.format].alpha ? 'keep' : 'discard', hardwareAcceleration: o.hardware ? 'no-preference' : 'prefer-software', latencyMode: 'quality' })
    const audio = codecs.audio && new AudioBufferSource({ codec: codecs.audio, ...(codecs.audio.startsWith('pcm') || codecs.audio === 'flac' ? {} : { bitrate: o.audioRate * 1000 }) })
    if (video) output.addVideoTrack(video, { frameRate: fps(o.rate) })
    if (audio) output.addAudioTrack(audio)
    await output.start()
    try {
      const pieces = audio ? mixdown(media, heard, mix, start, end, { sampleRate: 48000, signal }) : null
      let sounded = start
      /** Sound goes in beside the pictures it is heard with, so that neither waits in memory for the other. */
      const sound = async (until: number) => {
        while (pieces && sounded < until) {
          const { value, done } = await pieces.next()
          if (done || !value) break
          await audio!.add(value)
          sounded += value.duration
          if (!video) progress((sounded - start) / (end - start || 1))
          await turn()
        }
      }
      if (video) {
        const each = 1 / fps(o.rate)
        let i = 0
        for await (const { graph, pictures } of frames) {
          await sound(Math.min(end, start + i * each + 0.5))
          drawer.draw(graph, pictures)
          await video.add(i * each, each)
          progress(++i / count)
          await turn()
        }
      }
      await sound(end)
      await output.finalize()
    } catch (e) {
      await output.cancel().catch(() => undefined)
      throw e
    }
    return target instanceof BufferTarget && target.buffer ? new Blob([target.buffer], { type: (await output.getMimeType().catch(() => '')).split(';')[0] || 'application/octet-stream' }) : null
  } finally {
    if (missedEffects() > effects) hooks.onMissed?.('effects')
    await frames.return(undefined).catch(() => undefined)
    readers.dispose()
  }
}

/** Frames drawn at the size and the shape of the film. */
export class Drawer {
  readonly canvas: HTMLCanvasElement | OffscreenCanvas
  private readonly inner: HTMLCanvasElement | OffscreenCanvas
  private readonly part: number
  readonly ctx: Context
  private readonly ground: string | null

  constructor(own: SequenceDomain, o: OutputSettings) {
    const surface = (width: number, height: number) => (typeof OffscreenCanvas === 'undefined' ? Object.assign(document.createElement('canvas'), { width, height }) : new OffscreenCanvas(width, height))
    this.canvas = surface(o.width, o.height)
    this.ctx = this.canvas.getContext('2d', { alpha: !!FORMATS[o.format].alpha }) as Context
    this.ground = FORMATS[o.format].alpha ? null : '#000'
    this.part = scaleTo(o.fit, { width: own.width, height: own.height, pixelAspect: 1 }, { ...own, width: o.width, height: o.height, pixelAspect: 1 })
    const [w, h] = [Math.round(own.width * this.part), Math.round(own.height * this.part)]
    // the same shape, give or take the pixel that makes a side even, is drawn where it goes
    this.inner = Math.abs(w - o.width) <= 2 && Math.abs(h - o.height) <= 2 ? this.canvas : surface(w, h)
  }

  draw(graph: FrameGraph, pictures: ReadonlyMap<ReadLayer, Picture>): void {
    const { canvas, inner, ctx } = this
    paintFrame(inner === canvas ? ctx : (inner.getContext('2d') as Context), graph, pictures, this.part, this.ground)
    if (inner === canvas) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    if (this.ground) (ctx.fillStyle = this.ground), ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(inner as CanvasImageSource, Math.round((canvas.width - inner.width) / 2), Math.round((canvas.height - inner.height) / 2))
  }
}

async function writePictures(o: OutputSettings, frames: AsyncGenerator<{ graph: FrameGraph; pictures: Map<ReadLayer, Picture> }>, drawer: Drawer, count: number, turn: () => Promise<void>, progress: (part: number) => void): Promise<Blob> {
  let i = 0
  if (o.format === 'gif') {
    const gif = new GifWriter(o.width, o.height)
    for await (const { graph, pictures } of frames) {
      drawer.draw(graph, pictures)
      gif.add(drawer.ctx.getImageData(0, 0, o.width, o.height).data, 1 / fps(o.rate))
      progress(++i / count)
      await turn()
    }
    return gif.finish()
  }
  const { default: JSZip } = await import('jszip')
  const zip = new JSZip()
  for await (const { graph, pictures } of frames) {
    drawer.draw(graph, pictures)
    const { canvas } = drawer
    const png = canvas instanceof HTMLCanvasElement ? await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png')) : await canvas.convertToBlob({ type: 'image/png' })
    if (!png) throw new Error('png')
    // a picture is packed already
    zip.file(`${String(++i).padStart(6, '0')}.png`, png, { compression: 'STORE' })
    progress((i / count) * 0.98)
    await turn()
  }
  return zip.generateAsync({ type: 'blob', compression: 'STORE', streamFiles: true })
}

/** The mix that comes out at the loudness asked for. */
async function levelled(media: MediaFiles, heard: Parameters<typeof mixdown>[1], mix: Mix, from: number, to: number, o: OutputSettings, onProgress: (part: number) => void, signal: AbortSignal): Promise<Mix> {
  const meter = new LoudnessMeter()
  let at = from
  for await (const b of mixdown(media, heard, mix, from, to, { sampleRate: LOUDNESS_RATE, signal })) {
    meter.push(b.getChannelData(0), b.getChannelData(1))
    at += b.duration
    onProgress((at - from) / (to - from || 1))
    await breathe()
  }
  const { integrated, peak } = meter.result()
  if (!Number.isFinite(integrated)) return mix
  const wanted = TARGETS[o.loudness!]
  const by = Math.min(30, wanted.loudness - integrated)
  return { ...mix, gain: mix.gain * 10 ** (by / 20), limiter: mix.limiter || peak + by > wanted.peak }
}

function withoutCaptions(tree: FluxTree, sequenceId: string): FluxTree {
  const track = captionTrack(tree, sequenceId)
  return track ? { ...tree, objects: { ...tree.objects, [track.id]: { ...track, flags: { ...track.flags, hidden: true } } } } : tree
}

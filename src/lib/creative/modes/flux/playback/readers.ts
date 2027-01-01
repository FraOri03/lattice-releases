import { wholeOf } from '@/lib/storage/fileBytes'
import type { CanvasSink, Input, WrappedCanvas } from 'mediabunny'
import { proxySize } from '../media/proxySize'
import type { MonitorFiles } from '../media/library'
import { reading } from '../media/probe'
import { isStills, StillsFile } from '../media/stills'
import { readerKey, type PictureLayer, type ReadLayer } from '../model/evaluate'
import type { Picture } from '../render/compose'
import { fluxTwins, type TwinPictures } from '../twins/pictures'
import { fluxFrames, type FrameStore } from './frames'

/**
 * Pictures out of files, at the moment they are asked for (30.2).
 *
 * A film is read forwards: going on from where it was costs one frame, going
 * anywhere else starts again from the last whole picture before it. So each clip
 * on screen has a reader of its own that stays where it is; two clips of one film
 * do not pull it back and forth.
 */
export interface PictureReader {
  /** The picture of a layer, `part` of its size. Null when there is none: the file is not here, or does not decode. */
  read(layer: ReadLayer, part: number): Promise<Picture | null>
  /** The same, when it is at hand: nothing is waited for. */
  peek(layer: ReadLayer, part: number): Picture | null
  /** One close to it in time, to show until it is read. */
  near(layer: ReadLayer, part: number): Picture | null
  /** Let go of the readers that are not among these (`readerKey`). */
  keepOnly(keys: ReadonlySet<string>): void
  dispose(): void
}

/** Further on than this, it is quicker to start again than to decode the way there. */
const READ_ON_SECONDS = 1.5

class FilmReader {
  private frames: AsyncGenerator<WrappedCanvas, void, unknown> | null = null
  private current: WrappedCanvas | null = null
  private next: WrappedCanvas | null = null
  private ended = false
  private queue: Promise<unknown> = Promise.resolve()

  private constructor(
    private readonly sink: CanvasSink,
    private readonly first: number,
  ) {}

  static async open(input: Input, size: { width: number; height: number }): Promise<FilmReader | null> {
    const track = await input.getPrimaryVideoTrack()
    if (!track || !(await track.canDecode())) return null
    const alpha = await track.canBeTransparent()
    // no pool: every frame is a canvas of its own, which is what lets it be kept (`frames.ts`)
    const { CanvasSink } = await reading()
    return new FilmReader(new CanvasSink(track, { ...size, fit: 'fill', alpha }), await track.getFirstTimestamp())
  }

  at(seconds: number): Promise<Picture | null> {
    const run = this.queue.then(() => this.go(Math.max(this.first, seconds)))
    this.queue = run.catch(() => undefined)
    return run
  }

  private async go(t: number): Promise<Picture | null> {
    const { current, next } = this
    const back = !current || t < current.timestamp
    const far = !!next && t > next.timestamp + READ_ON_SECONDS
    if (!this.frames || back || far) {
      await this.frames?.return()
      this.frames = this.sink.canvases(t)
      this.ended = false
      this.current = await this.pull()
      this.next = await this.pull()
    }
    while (this.next && this.next.timestamp <= t) {
      this.current = this.next
      this.next = await this.pull()
    }
    // past the last one, the last one: a container is often a little longer than its pictures
    return this.current?.canvas ?? null
  }

  private async pull(): Promise<WrappedCanvas | null> {
    if (this.ended || !this.frames) return null
    const { value, done } = await this.frames.next()
    if (done) this.ended = true
    return value ?? null
  }

  close(): void {
    void this.queue.then(() => this.frames?.return())
  }
}

/**
 * Which frame of its film a layer shows. A film that does not say its rate is cut
 * finer than any film is shot, so that two of its frames are never taken for one.
 */
export function frameIndex(layer: PictureLayer): number {
  const rate = layer.media.domain.file.video?.rate
  return Math.floor(layer.at * (rate ? rate.num / rate.den : 240) + 1e-6)
}

const sizeAt = (width: number, height: number, part: number) => ({ width: Math.max(2, Math.round(width * part)), height: Math.max(2, Math.round(height * part)) })

/** Images kept open, whatever they weigh: more than one frame shows. */
const STILLS_KEPT = 12
const STILLS_BYTES = 384 * 1024 * 1024

export class FileReaders implements PictureReader {
  private readonly inputs = new Map<string, Input>()
  private readonly numbered = new Map<string, Promise<StillsFile | null>>()
  private readonly films = new Map<string, { key: string; reader: Promise<FilmReader | null> }>()
  /** Images, the ones asked for last at the end. */
  private readonly stills = new Map<string, { reading: Promise<ImageBitmap | null>; picture: ImageBitmap | null }>()
  private over = false

  constructor(
    private readonly media: MonitorFiles,
    private readonly frames: FrameStore = fluxFrames,
    private readonly twins: TwinPictures = fluxTwins,
  ) {}

  peek(layer: ReadLayer, part: number): Picture | null {
    if (layer.kind === 'twin') return this.twins.peek(layer, part)
    const { file, kind } = layer.media.domain
    return kind === 'image' ? this.still(file.hash) : this.frames.get(this.nameOf(layer, part), part, frameIndex(layer))
  }

  near(layer: ReadLayer, part: number): Picture | null {
    if (layer.kind === 'twin') return this.twins.near(layer)
    const { file, kind } = layer.media.domain
    return kind === 'image' ? this.still(file.hash) : this.frames.near(this.nameOf(layer, part), part, frameIndex(layer))
  }

  /** What a film's pictures are kept under: the ones of its proxy are not its own. */
  private nameOf({ media }: PictureLayer, part: number): string {
    const { file } = media.domain
    return this.media.light?.(file, part) ? `${file.hash}~` : file.hash
  }

  private still(hash: string): ImageBitmap | null {
    const there = this.stills.get(hash)
    if (!there?.picture) return null
    this.stills.delete(hash)
    this.stills.set(hash, there)
    return there.picture
  }

  /** A film of a thousand photographs does not keep them all open: the ones asked for longest ago are let go, and read again. */
  private makeRoom(): void {
    let bytes = 0
    const all = [...this.stills].reverse()
    all.forEach(([hash, { picture }], i) => {
      if (!picture) return
      bytes += picture.width * picture.height * 4
      if (i < STILLS_KEPT || bytes <= STILLS_BYTES) return
      this.stills.delete(hash)
      picture.close()
    })
  }

  async read(layer: ReadLayer, part: number): Promise<Picture | null> {
    if (layer.kind === 'twin') return this.twins.read(layer, part)
    const { file, kind } = layer.media.domain
    const blob = this.media.file(file.hash)
    if (!blob || !file.video) return null
    if (kind === 'image') {
      const there = this.stills.get(file.hash)
      if (there) return this.still(file.hash) ?? there.reading
      const still = { reading: wholeOf(blob).then((all) => createImageBitmap(all)).catch(() => null), picture: null as ImageBitmap | null }
      this.stills.set(file.hash, still)
      still.picture = await still.reading
      this.makeRoom()
      return still.picture
    }
    const kept = this.peek(layer, part)
    if (kept) return kept
    if (isStills(file)) {
      const size = sizeAt(file.video.width, file.video.height, part)
      let stills = this.numbered.get(file.hash)
      if (!stills) this.numbered.set(file.hash, (stills = StillsFile.open(blob).catch(() => null)))
      const found = await stills
      const picture = (await found?.draw(found.indexAt(layer.at), size)) ?? null
      if (picture) this.frames.put(file.hash, part, frameIndex(layer), picture, size.width * size.height * 4)
      return picture
    }
    const { openMedia } = await reading()
    if (this.over) return null
    const light = this.media.light?.(file, part) ?? null
    const name = this.nameOf(layer, part)
    const key = `${name}@${part}`
    const whole = sizeAt(file.video.width, file.video.height, part)
    // drawn larger than it is, a proxy only takes more room
    const own = proxySize(file.video.width, file.video.height)
    const size = light && own.width < whole.width ? own : whole
    let film = this.films.get(readerKey(layer))
    if (film?.key !== key) {
      void film?.reader.then((r) => r?.close())
      let input = this.inputs.get(name)
      if (!input) this.inputs.set(name, (input = openMedia(light ?? blob)))
      this.films.set(readerKey(layer), (film = { key, reader: FilmReader.open(input, size).catch(() => null) }))
    }
    const picture = (await (await film.reader)?.at(layer.at)) ?? null
    if (picture) {
      this.frames.put(name, part, frameIndex(layer), picture, size.width * size.height * 4)
    }
    return picture
  }

  keepOnly(keys: ReadonlySet<string>): void {
    for (const [id, film] of this.films) {
      if (keys.has(id)) continue
      this.films.delete(id)
      void film.reader.then((r) => r?.close())
    }
  }

  dispose(): void {
    this.over = true
    this.keepOnly(new Set())
    for (const input of this.inputs.values()) input.dispose()
    for (const still of this.stills.values()) void still.reading.then((b) => b?.close())
    this.inputs.clear()
    this.numbered.clear()
    this.stills.clear()
  }
}

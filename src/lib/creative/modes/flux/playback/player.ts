import { framesToSeconds, fpsOf, sameRate } from '../model/time'
import { readerKey, type FrameGraph, type ReadLayer } from '../model/evaluate'
import type { Playable, Sound } from '../model/sounds'
import { paintFrame, picturesOf, type Picture } from '../render/compose'
import { onCardLost } from '../render/effects'
import type { PictureReader } from './readers'
import type { RenderedFrames } from './rendered'
import type { Meters, Speaker } from './sound'

/**
 * Plays a sequence or a source on one monitor (30.2).
 *
 * The sound is the clock. At every refresh of the screen the frame that is due is
 * the one the clock says, and it is drawn when its pictures are read; when they
 * are not ready in time the next one due is drawn instead, and the one skipped is
 * counted and said. Nothing slows down to be shown whole.
 */

export interface PlayerState {
  playing: boolean
  /** Frames a second, over the sequence's own: 2 is twice as fast, −1 backwards. */
  speed: number
  /** Frames skipped since it was started. */
  dropped: number
  /** The part of the picture's sides it is drawn at, now. */
  part: number
  /** Drawn smaller than asked for, to keep up. */
  reduced: boolean
}

export interface PlayerOptions {
  /** The frame now due: the playhead. */
  onFrame(frame: number): void
  onChange(): void
  raf?: (fn: () => void) => number
  cancelRaf?: (id: number) => void
  /** Frames drawn beforehand: shown as they are where there is one. */
  rendered?: RenderedFrames
}

/** Shuttle speeds: pressing the same way again goes faster. */
const SPEEDS = [1, 2, 4, 8]
/** Time between pressing play and the first frame due, for the first sounds to be ready. */
const LEAD = 0.08
/** Pictures of clips this many seconds ahead are read before they are due. */
const PREPARE = 0.6
const SMALLEST = 0.125
/** Frames read before they are due while it plays, so that one hard to decode is not one skipped. */
const AHEAD = 8
/** Frames read around the one shown while nothing plays: stepping and scrubbing there show them at once. */
const AROUND = { before: 6, after: 18 }
/** How long the playhead rests before they are. */
const REST = 180

/** How much is heard of each place a hand goes over, in seconds. */
const MOMENT = 0.09

/** How long after an edit what is heard is begun again. */
const HEARD_AGAIN = 120

const NO_METERS: Meters = new Map()

/** Whether two lists are heard as the same: the names of the clips do not matter, nor whether they were made again. */
function sameSounds(a: readonly Sound[], b: readonly Sound[]): boolean {
  return (
    a.length === b.length &&
    a.every((x, i) => {
      const y = b[i]
      return x.from === y.from && x.to === y.to && x.at === y.at && x.speed === y.speed && x.trackId === y.trackId && x.channels === y.channels && x.media.domain.file.hash === y.media.domain.file.hash && same(x.effects, y.effects) && same(x.levels, y.levels)
    })
  )
}
const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b)

export class FluxPlayer {
  state: PlayerState = { playing: false, speed: 1, dropped: 0, part: 1, reduced: false }
  /** The frame on the canvas. */
  shown = -1
  private playable: Playable | null = null
  private canvas: HTMLCanvasElement | null = null
  private wantedPart = 1
  /** `whole`: all of what is played, however long it becomes. */
  private range: { from: number; to: number; loop: boolean; whole: boolean; back?: number } = { from: 0, to: 0, loop: false, whole: false }
  /** Goes up with everything that starts it or stops it: a start still waiting for the loudspeaker is then not one any more. */
  private starts = 0
  private starting = false
  private heard: { from: number; sounds: readonly Sound[]; mix: string } | null = null
  private hearing: ReturnType<typeof setTimeout> | null = null
  private startedAt = 0
  private startedFrom = 0
  private stopSounds: (() => void) | null = null
  private tick = 0
  private asked: { frame: number; token: number } | null = null
  private drawing = false
  private token = 0
  private recent: boolean[] = []
  private disposed = false
  /** Goes up with every frame asked for: what was being read ahead for another one stops. */
  private work = 0
  /** The frame last drawn as it is, and not with one near it. */
  private onCanvas = -1
  private leading = false
  private resting: ReturnType<typeof setTimeout> | null = null
  private readonly offCard: () => void
  private readonly raf: (fn: () => void) => number
  private readonly cancelRaf: (id: number) => void

  constructor(
    private readonly readers: PictureReader,
    private readonly speaker: Speaker,
    private readonly options: PlayerOptions,
  ) {
    this.raf = options.raf ?? ((fn) => requestAnimationFrame(fn))
    this.cancelRaf = options.cancelRaf ?? ((id) => cancelAnimationFrame(id))
    speaker.onBack = () => this.hearAnew()
    // the graphics card was taken away and is there again: what it did to the picture on screen is done again
    this.offCard = onCardLost(() => {
      if (this.state.playing || this.shown < 0) return
      this.onCanvas = -1
      this.show(this.shown)
    })
  }

  /** What to play. While it plays, a change of it is heard and seen from where it is. */
  setPlayable(next: Playable | null): void {
    if (next === this.playable) return
    const was = this.playable
    this.playable = next
    if (!next) {
      this.stop()
      this.clear()
      return
    }
    if (this.state.playing && was) {
      const at = this.due(was)
      const { whole, from, to } = this.range
      const end = whole ? next.length : Math.min(to, next.length)
      this.range = { ...this.range, to: end > from ? end : next.length, from: end > from ? from : 0 }
      if (!sameRate(next.rate, was.rate) || at >= this.range.to || at < this.range.from) return this.run(Math.max(this.range.from, Math.min(at, this.range.to - 1)))
      // the picture goes on from where it is, as it is now; the sound is begun again only when it is another
      this.token++
      this.shown = -1
      this.hear(HEARD_AGAIN)
    } else if (this.shown >= 0) this.show(this.shown)
  }

  private readonly watching = new Set<() => void>()
  /** Told each time a frame is drawn: what measures the picture reads it then. */
  onDrawn(fn: () => void): () => void {
    this.watching.add(fn)
    return () => void this.watching.delete(fn)
  }
  /** What the last frame was drawn on. */
  get surface(): HTMLCanvasElement | null {
    return this.canvas
  }

  attach(canvas: HTMLCanvasElement | null): void {
    this.canvas = canvas
    if (canvas && this.shown >= 0) this.show(this.shown)
  }

  /** The part of the picture's sides that is drawn; the picture on screen is drawn again. */
  setPart(part: number): void {
    if (part === this.wantedPart) return
    this.wantedPart = part
    this.set({ part, reduced: false })
    if (!this.state.playing && this.shown >= 0) this.show(this.shown)
  }

  /** Show a frame. Asked for faster than they can be read, the last one asked for is the one shown. */
  show(frame: number): void {
    this.shown = frame
    this.work++
    if (this.drawNow(frame, false)) {
      this.asked = null
      this.rest()
      return
    }
    // until it is read, one close to it: a hand on the ruler is followed at once
    if (!this.state.playing) this.drawNow(frame, true)
    this.asked = { frame, token: this.token }
    void this.drawAsked()
  }

  /** Draw it from what is at hand, or say it cannot be. `near`: with frames close to the right ones where those are not here. */
  private drawNow(frame: number, near: boolean): boolean {
    const { playable, canvas } = this
    const ctx = canvas?.getContext('2d')
    if (!playable || !canvas || !ctx) return false
    const { part } = this.state
    const made = this.options.rendered?.get(playable, frame, part)
    if (made) {
      const { width, height } = made as { width: number; height: number }
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = 'copy'
      ctx.drawImage(made, 0, 0)
      ctx.globalCompositeOperation = 'source-over'
      this.onCanvas = frame
      for (const fn of this.watching) fn()
      return true
    }
    const graph = playable.frame(frame)
    const layers = picturesOf(graph)
    const pictures = new Map<ReadLayer, Picture>()
    for (const l of layers) {
      const picture = this.readers.peek(l, part) ?? (near ? this.readers.near(l, part) : null)
      if (!picture) return false
      pictures.set(l, picture)
    }
    if (!near) this.onCanvas = frame
    this.put(ctx, canvas, graph, pictures, part)
    return true
  }

  /** The picture of a layer, or one near it, as far as it is read already: for something small beside the monitor. */
  pictureOf(layer: ReadLayer): Picture | null {
    return this.readers.peek(layer, this.state.part) ?? this.readers.near(layer, this.state.part)
  }

  private put(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, graph: FrameGraph, pictures: ReadonlyMap<ReadLayer, Picture>, part: number): void {
    const [width, height] = [Math.max(1, Math.round(graph.width * part)), Math.max(1, Math.round(graph.height * part))]
    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height
    paintFrame(ctx, graph, pictures, part)
    for (const fn of this.watching) fn()
  }

  /** With the playhead at rest, the frames around it are read, one at a time, and no more once it moves. */
  private rest(): void {
    if (this.state.playing || this.resting) return
    this.resting = setTimeout(() => {
      this.resting = null
      const { work, shown } = this
      if (this.state.playing || this.disposed || shown < 0) return
      void this.readRun(shown - AROUND.before, shown + AROUND.after, () => work === this.work)
    }, REST)
  }

  /** Read frames in order: forwards is how a film is quick to read. */
  private async readRun(from: number, to: number, wanted: () => boolean): Promise<void> {
    for (let f = Math.max(0, from); f < to; f++) {
      const { playable } = this
      if (!playable || f >= playable.length || this.disposed || !wanted()) return
      const { part } = this.state
      if (this.options.rendered?.get(playable, f, part)) continue
      const todo = picturesOf(playable.frame(f)).filter((l) => !this.readers.peek(l, part))
      if (todo.length) await Promise.all(todo.map((l) => this.readers.read(l, part).catch(() => null)))
    }
  }

  /** Keep a few frames ahead of the one due. */
  private readAhead(frame: number): void {
    if (this.leading || this.state.speed !== 1) return
    this.leading = true
    const { work, range } = this
    void this.readRun(frame + 1, Math.min(range.to, frame + 1 + AHEAD), () => this.state.playing && Math.abs(work - this.work) < AHEAD).finally(() => (this.leading = false))
  }

  private async drawAsked(): Promise<void> {
    if (this.drawing) return
    this.drawing = true
    try {
      while (this.asked && !this.disposed) {
        const { frame, token } = this.asked
        this.asked = null
        await this.paint(frame, token)
      }
    } finally {
      this.drawing = false
    }
  }

  private async paint(frame: number, token: number): Promise<void> {
    const { playable, canvas } = this
    const ctx = canvas?.getContext('2d')
    if (!playable || !canvas || !ctx) return
    const graph = playable.frame(frame)
    const layers = picturesOf(graph)
    const { part } = this.state
    const pictures = new Map<ReadLayer, Picture>()
    await Promise.all(
      layers.map(async (l) => {
        const picture = await this.readers.read(l, part).catch(() => null)
        if (picture) pictures.set(l, picture)
      }),
    )
    // what plays now is something else
    if (this.disposed || token !== this.token || playable !== this.playable) return
    // a later one was at hand and is drawn already
    if (!this.state.playing && frame !== this.shown && this.onCanvas === this.shown) return
    this.onCanvas = frame
    this.put(ctx, canvas, graph, pictures, part)
    if (this.state.playing) return
    this.readers.keepOnly(new Set(layers.map(readerKey)))
    this.rest()
  }

  private clear(): void {
    this.token++
    const ctx = this.canvas?.getContext('2d')
    if (ctx) ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
  }

  /* --------------------------------- playing --------------------------------- */

  async play(from: number, options: { speed?: number; range?: { from: number; to: number }; loop?: boolean; back?: number } = {}): Promise<void> {
    const { playable } = this
    if (!playable || !(playable.length > 1)) return
    const speed = options.speed ?? 1
    this.quiet()
    const mine = ++this.starts
    this.starting = true
    await this.speaker.wake()
    // stopped, or started another way, while it waited
    if (mine !== this.starts) return
    this.starting = false
    if (this.disposed || !this.playable) return
    const range = options.range ?? { from: 0, to: this.playable.length }
    this.range = { ...range, loop: options.loop ?? false, whole: !options.range, back: options.back }
    this.set({ playing: true, speed, dropped: 0, part: this.wantedPart, reduced: false })
    this.recent = []
    // from the end, it starts again
    const last = range.to - 1
    this.run(speed > 0 && (from >= last || from < range.from) ? range.from : speed < 0 && from <= range.from ? last : from)
  }

  private listening: { next: number | null; timer: ReturnType<typeof setTimeout> | null } | null = null
  /** Hear a moment of the sound at a frame: gone over faster than that, the last one asked for is the one heard next. */
  listen(frame: number): void {
    if (this.going || this.disposed || !this.playable) return
    if (this.listening) return void (this.listening.next = frame)
    const mine = (this.listening = { next: null as number | null, timer: null as ReturnType<typeof setTimeout> | null })
    void this.speaker.wake().then(() => {
      const { playable } = this
      if (this.listening !== mine || this.going || this.disposed || !playable) return
      const from = framesToSeconds(mine.next ?? frame, playable.rate)
      mine.next = null
      const sounds = playable.sounds(from, from + MOMENT)
      const stop = sounds.length ? this.speaker.play(sounds, playable.mix(), from, this.speaker.now() + 0.02, 1) : null
      this.stopSounds = stop
      mine.timer = setTimeout(() => {
        this.quiet()
        if (mine.next !== null) this.listen(mine.next)
      }, (MOMENT + 0.02) * 1000)
    })
  }
  private quiet(): void {
    if (!this.listening) return
    if (this.listening.timer) clearTimeout(this.listening.timer)
    this.listening = null
    this.stopSounds?.()
    this.stopSounds = null
  }

  /** J, K and L: the same way again is faster, the other way turns round. */
  shuttle(direction: 1 | -1, from: number, options: { range?: { from: number; to: number }; loop?: boolean } = {}): void {
    const { playing, speed } = this.state
    const same = playing && Math.sign(speed) === direction
    const faster = SPEEDS[Math.min(SPEEDS.length - 1, SPEEDS.indexOf(Math.abs(speed)) + 1)]
    void this.play(playing ? this.due() : from, { ...options, speed: direction * (same ? faster : 1) })
  }

  /** Playing, or about to: what pressing the key again stops. */
  get going(): boolean {
    return this.state.playing || this.starting
  }

  stop(over = false): void {
    this.starts++
    this.starting = false
    if (!this.state.playing) return
    // played round a cut, to its end: back where it was looked at from
    const at = (over ? this.range.back : undefined) ?? this.due()
    this.halt()
    this.set({ playing: false, speed: 1, part: this.wantedPart, reduced: false })
    this.options.onFrame(at)
    this.show(at)
  }

  private halt(): void {
    this.stopSounds?.()
    this.stopSounds = null
    this.heard = null
    if (this.hearing) clearTimeout(this.hearing)
    this.hearing = null
    if (this.tick) this.cancelRaf(this.tick)
    this.tick = 0
  }

  private run(from: number): void {
    const { playable } = this
    if (!playable) return
    this.halt()
    this.startedFrom = from
    this.startedAt = this.speaker.now() + LEAD
    this.shown = -1
    this.hear(0)
    this.step()
  }

  /** Play what is heard, unless it is what is heard already: at once, or when a hand that is moving something rests. */
  private hear(after: number): void {
    const { speed } = this.state
    if (speed <= 0) return
    if (this.hearing) clearTimeout(this.hearing)
    this.hearing = null
    const again = () => {
      this.hearing = null
      const { playable } = this
      if (!playable || !this.state.playing || this.disposed) return
      const start = framesToSeconds(this.startedFrom, playable.rate)
      const end = framesToSeconds(this.range.to, playable.rate)
      const mix = playable.mix()
      const said = JSON.stringify(mix)
      if (this.heard && this.heard.mix === said && sameSounds(this.heard.sounds, playable.sounds(this.heard.from, end))) return
      this.stopSounds?.()
      const at = this.heard ? Math.max(this.startedAt, this.speaker.now() + LEAD / 2) : this.startedAt
      const from = start + (at - this.startedAt) * speed
      const sounds = playable.sounds(from, end)
      this.heard = { from, sounds, mix: said }
      this.stopSounds = this.speaker.play(sounds, mix, from, at, speed)
    }
    if (after) this.hearing = setTimeout(again, after)
    else again()
  }

  /** The sounds sent are not the ones heard: the same again, from where it is now. */
  private hearAnew(): void {
    if (!this.state.playing || !this.heard) return
    this.heard = { ...this.heard, mix: '' }
    this.hear(0)
  }

  /** Seconds since it was started, as they are heard. */
  private gone(): number {
    return this.speaker.now() - this.startedAt - (this.state.speed > 0 ? (this.speaker.latency?.() ?? 0) : 0)
  }

  /** The frame due now. */
  private due(playable = this.playable): number {
    const { startedFrom } = this
    if (!playable) return 0
    const gone = Math.max(0, this.gone()) * fpsOf(playable.rate) * this.state.speed
    const frame = startedFrom + (gone >= 0 ? Math.floor(gone + 1e-6) : Math.ceil(gone - 1e-6))
    return Math.max(this.range.from, Math.min(Math.max(this.range.from, this.range.to - 1), frame))
  }

  private readonly step = (): void => {
    this.tick = 0
    const { playable } = this
    if (!playable || !this.state.playing || this.disposed) return
    const frame = this.due()
    if (frame !== this.shown) {
      const { speed } = this.state
      const skipped = this.shown < 0 ? 0 : Math.max(0, Math.round(Math.abs(frame - this.shown) / Math.max(1, Math.abs(speed))) - 1)
      this.options.onFrame(frame)
      if (this.drawing) {
        // the last one is still being read: this one takes the place of the one waiting
        const waiting = this.asked !== null
        this.shown = frame
        this.asked = { frame, token: this.token }
        this.count(skipped + (waiting ? 1 : 0))
      } else {
        this.count(skipped)
        this.show(frame)
      }
      this.readAhead(frame)
      this.prepare(playable, frame)
    }
    const { from, to, loop } = this.range
    if (this.state.speed > 0 ? frame >= to - 1 : frame <= from) {
      // the last frame has its time too
      const over = Math.max(0, this.gone()) * fpsOf(playable.rate) * Math.abs(this.state.speed) >= Math.abs(frame - this.startedFrom) + 1
      if (over) {
        if (loop) return this.run(this.state.speed > 0 ? from : to - 1)
        return this.stop(true)
      }
    }
    this.tick = this.raf(this.step)
  }

  /** Clips about to begin are opened before they do, and the ones gone by let go of. */
  private prepare(playable: Playable, frame: number): void {
    const { speed, part } = this.state
    const ahead = Math.round(PREPARE * fpsOf(playable.rate)) * speed
    const at = frame + ahead
    const now = picturesOf(playable.frame(frame))
    const soon = at >= this.range.from && at < this.range.to ? picturesOf(playable.frame(at)) : []
    const here = new Set(now.map(readerKey))
    for (const l of soon) if (!here.has(readerKey(l)) && !this.prepared.has(readerKey(l))) void this.readers.read(l, part).catch(() => null)
    this.prepared = new Set([...here, ...soon.map(readerKey)])
    this.readers.keepOnly(this.prepared)
  }
  private prepared: ReadonlySet<string> = new Set()

  /** Skipping a third of a second's frames, the picture is made smaller, until it keeps up or is as small as it gets. */
  private count(skipped: number): void {
    for (let i = 0; i < Math.min(skipped, 25); i++) this.recent.push(false)
    this.recent.push(true)
    const { playable } = this
    const window = Math.round(playable ? fpsOf(playable.rate) : 25)
    if (this.recent.length > window) this.recent.splice(0, this.recent.length - window)
    const lost = this.recent.filter((ok) => !ok).length
    if (skipped) this.set({ dropped: this.state.dropped + skipped })
    if (this.recent.length >= window && lost > window / 3 && this.state.part > SMALLEST) {
      this.recent = []
      this.set({ part: Math.max(SMALLEST, this.state.part / 2), reduced: true })
    }
  }

  private set(to: Partial<PlayerState>): void {
    const next = { ...this.state, ...to }
    if (Object.keys(next).every((k) => next[k as keyof PlayerState] === this.state[k as keyof PlayerState])) return
    this.state = next
    this.options.onChange()
  }

  /** How loud each track is now, while it plays. */
  meters(): Meters {
    return this.state.playing ? (this.speaker.meters?.() ?? NO_METERS) : NO_METERS
  }

  dispose(): void {
    this.quiet()
    this.halt()
    if (this.resting) clearTimeout(this.resting)
    this.disposed = true
    this.starts++
    this.offCard()
    this.speaker.onBack = null
    this.readers.dispose()
    this.speaker.dispose?.()
  }
}

/** Whether this browser can decode films at all: said, when it cannot, instead of showing black. */
export const canPlayFilms = (): boolean => typeof VideoDecoder !== 'undefined'

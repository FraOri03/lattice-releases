import type { Input } from 'mediabunny'
import type { MediaFiles } from '../media/library'
import { reading } from '../media/probe'
import type { Mix, Sound } from '../model/sounds'
import { mixer, strip, tailOf } from './circuit'

/**
 * Sound, and the clock (30.2): what is heard is on time because everything else
 * is timed by it. A picture a little late is a picture skipped; a sound a little
 * late is a click.
 */
export interface Speaker {
  /** Seconds, going on whether or not anything plays. */
  now(): number
  /** Ready to be heard: a browser lets a page make a sound only once somebody pressed something. */
  wake(): Promise<void>
  /** Play these from a moment of the sequence, heard at `at` on the clock. Returns how to stop. */
  play(sounds: readonly Sound[], mix: Mix, from: number, at: number, speed: number): () => void
  /** Seconds between a sound being sent and its being heard: a pair of wireless headphones has a fifth of one. */
  latency?(): number
  /** Called when the machine gives its sound back, after a call or a change of loudspeakers: what was sent before is late by then. */
  onBack?: (() => void) | null
  meters?(): Meters
  dispose?(): void
}

/** How loud something is now, on each side, of the samples last heard: the loudest of them, and what they come to together (the root of their mean square). 0 to 1. */
export interface Loud {
  peak: readonly [number, number]
  rms: readonly [number, number]
}
export type Meters = ReadonlyMap<string, Loud>
export function loudOf(samples: Float32Array): { peak: number; rms: number } {
  let [peak, power] = [0, 0]
  for (const x of samples) {
    if (Math.abs(x) > peak) peak = Math.abs(x)
    power += x * x
  }
  return { peak, rms: Math.sqrt(power / (samples.length || 1)) }
}
/** The meter of all of it. */
export const MASTER = '@master'

/** How far ahead of being heard a sound is decoded, in seconds. */
const AHEAD = 1.2

/** One stretch of a file, decoded piece by piece and put where it is heard. */
async function feed(input: Input, s: Sound, start: number, put: (buffer: AudioBuffer, at: number, skip: number, length: number) => Promise<boolean>): Promise<void> {
  const track = await input.getPrimaryAudioTrack()
  if (!track || !(await track.canDecode())) return
  const from = s.at + (start - s.from) * s.speed
  const to = s.at + (s.to - s.from) * s.speed
  const { AudioBufferSink } = await reading()
  for await (const { buffer, timestamp, duration } of new AudioBufferSink(track).buffers(from, to)) {
    // the first and the last are cut to where the clip is
    const a = Math.max(timestamp, from)
    const b = Math.min(timestamp + duration, to)
    if (b > a && !(await put(buffer, s.from + (a - s.at) / s.speed, a - timestamp, b - a))) return
  }
}

export class WebSpeaker implements Speaker {
  private context: AudioContext | null = null
  private analysers = new Map<string, readonly [AnalyserNode, AnalyserNode]>()
  private readonly samples = new Float32Array(2048)
  /** Files opened once, and not again at every press of play. */
  private readonly inputs = new Map<string, Input>()
  private readonly stops = new Set<() => void>()
  /** Which clock is gone by, and what is added to it for the time to go on when it is the other's turn. */
  private clock = { audio: false, shift: 0, last: 0 }
  private delay = 0
  private away = false
  onBack: (() => void) | null = null

  constructor(private readonly media: MediaFiles) {}

  now(): number {
    const audio = this.context?.state === 'running'
    const own = audio ? this.context!.currentTime : performance.now() / 1000
    // the machine's sound comes and goes, with a call or a pair of headphones: the time does not jump with it
    if (audio !== this.clock.audio) this.clock = { ...this.clock, audio, shift: (this.clock.last || own) - own }
    return (this.clock.last = own + this.clock.shift)
  }

  async wake(): Promise<void> {
    if (typeof AudioContext === 'undefined') return
    if (!this.context) {
      const made = (this.context = new AudioContext({ latencyHint: 'interactive' }))
      made.onstatechange = () => {
        if (made !== this.context) return
        if (made.state === 'running') {
          if (this.away) this.onBack?.()
          this.away = false
          return
        }
        this.away = true
        // taken away and not asked for by anybody here: wanted back as soon as there is somewhere to be heard
        if (this.stops.size) void made.resume().catch(() => undefined)
      }
    }
    // the first sound is not kept waiting for what reads it
    void reading()
    if (this.context.state !== 'running') await Promise.race([this.context.resume().catch(() => undefined), new Promise((r) => setTimeout(r, 300))])
  }

  latency(): number {
    const now = this.context?.state === 'running' ? this.context.outputLatency || 0 : 0
    // it is measured, and never twice the same: a picture does not step back and forth with it
    if (Math.abs(now - this.delay) > 0.025) this.delay = Math.min(0.5, now)
    return this.delay
  }

  meters(): Meters {
    const out = new Map<string, Loud>()
    const loud = (a: AnalyserNode) => {
      a.getFloatTimeDomainData(this.samples)
      return loudOf(this.samples)
    }
    for (const [id, pair] of this.analysers) {
      const [l, r] = pair.map(loud)
      out.set(id, { peak: [l.peak, r.peak], rms: [l.rms, r.rms] })
    }
    return out
  }

  play(sounds: readonly Sound[], mix: Mix, from: number, at: number, speed: number): () => void {
    const { context } = this
    if (!context || context.state !== 'running') return () => undefined
    this.now()
    const playing = new Set<AudioBufferSourceNode>()
    const waits = new Map<ReturnType<typeof setTimeout>, () => void>()
    const out = context.createGain()
    out.connect(context.destination)
    // the moment of the sequence as one of the machine's sound
    const heardAt = (t: number) => at + (t - from) / speed - this.clock.shift
    const desk = mixer(context, mix, out, from, heardAt)
    const measured = new Map<string, readonly [AnalyserNode, AnalyserNode]>()
    for (const [id, tap] of [...desk.taps, [MASTER, desk.out] as const]) {
      const sides = new ChannelSplitterNode(context, { numberOfOutputs: 2 })
      const pair = [new AnalyserNode(context, { fftSize: 2048 }), new AnalyserNode(context, { fftSize: 2048 })] as const
      // a splitter hears as many channels as it is given: made two first
      tap.connect(new GainNode(context, { channelCount: 2, channelCountMode: 'explicit' })).connect(sides)
      pair.forEach((a, i) => sides.connect(a, i))
      measured.set(id, pair)
    }
    this.analysers = measured
    let stopped = false
    /** Until `ahead` of a moment, or until it is stopped. */
    const until = (moment: number, ahead = AHEAD) =>
      new Promise<void>((done) => {
        const ms = (moment - context.currentTime - ahead) * 1000
        if (stopped || ms <= 0) return done()
        const timer = setTimeout(() => (waits.delete(timer), done()), ms)
        waits.set(timer, done)
      })

    const run = async (s: Sound) => {
      const { hash } = s.media.domain.file
      const blob = this.media.file(hash)
      if (!blob) return
      const { openMedia } = await reading()
      if (stopped) return
      let input = this.inputs.get(hash)
      if (!input) this.inputs.set(hash, (input = openMedia(blob)))
      const part = strip(context, s, from, heardAt, desk.track(s.trackId))
      const rate = s.speed * speed
      try {
        await feed(input, s, Math.max(s.from, from), async (buffer, moment, skip, length) => {
          if (stopped) return false
          let when = heardAt(moment)
          const late = context.currentTime - when
          if (late > 0) {
            when += late
            skip += late * rate
            length -= late * rate
          }
          if (length > 0) {
            const node = context.createBufferSource()
            node.buffer = buffer
            node.playbackRate.value = rate
            node.connect(part.input)
            node.onended = () => playing.delete(node)
            playing.add(node)
            node.start(when, skip, length)
          }
          await until(when)
          return !stopped
        })
      } finally {
        // its part of the circuit goes when what it leaves behind has died away: a room is work even in silence
        await until(heardAt(s.to), -tailOf(s.effects) - 0.1)
        part.output.disconnect()
      }
    }
    // one after another in time, and nothing decoded long before it is heard
    const pump = async () => {
      for (const s of sounds.filter((x) => x.to > from).sort((a, b) => a.from - b.from)) {
        if (s.from > from) await until(heardAt(s.from))
        if (stopped) return
        void run(s).catch(() => undefined)
      }
    }
    void pump()
    const stop = () => {
      if (stopped) return
      stopped = true
      this.stops.delete(stop)
      for (const [timer, done] of waits) clearTimeout(timer), done()
      waits.clear()
      if (this.analysers === measured) this.analysers = new Map()
      // a sound cut off mid-wave clicks
      out.gain.setTargetAtTime(0, context.currentTime, 0.005)
      setTimeout(() => {
        for (const node of playing) node.stop()
        out.disconnect()
      }, 40)
    }
    this.stops.add(stop)
    return stop
  }

  dispose(): void {
    for (const stop of [...this.stops]) stop()
    for (const input of this.inputs.values()) input.dispose()
    this.inputs.clear()
    // a browser gives a page only so many of these
    void this.context?.close().catch(() => undefined)
    this.context = null
  }
}

/** Seconds of sound made at a time for a file: what is held in memory at once. */
const PIECE = 20
/** Seconds before a piece that are made and thrown away, for a room or a compressor to be as it would be by then. */
const RUN_UP = 1

/**
 * What a sequence sounds like, for a file (30.9, 30.13): the same circuit, not in
 * real time, a piece after another.
 */
export async function* mixdown(
  media: MediaFiles,
  sounds: (from: number, to: number) => readonly Sound[],
  mix: Mix,
  from: number,
  to: number,
  options: { sampleRate: number; signal?: AbortSignal },
): AsyncGenerator<AudioBuffer, void, unknown> {
  const { sampleRate, signal } = options
  const inputs = new Map<string, Input>()
  const { openMedia } = await reading()
  try {
    for (let at = from; at < to - 1e-6; at += PIECE) {
      signal?.throwIfAborted()
      const end = Math.min(to, at + PIECE)
      const heard = sounds(Math.max(0, at - 12), end)
      const tail = Math.max(0, ...mix.buses.map((b) => tailOf(b.effects)), ...heard.map((s) => tailOf(s.effects)))
      const begin = Math.max(0, at - Math.min(12, RUN_UP + tail))
      const lead = Math.round((at - begin) * sampleRate)
      const frames = Math.round((end - at) * sampleRate)
      const context = new OfflineAudioContext(2, Math.max(1, lead + frames), sampleRate)
      const desk = mixer(context, mix, context.destination, begin, (t) => t - begin)
      for (const s of heard) {
        const start = Math.max(s.from, begin)
        const cut = { ...s, to: Math.min(s.to, end) }
        if (cut.to <= start) continue
        const { hash } = s.media.domain.file
        const blob = media.file(hash)
        if (!blob) continue
        let input = inputs.get(hash)
        if (!input) inputs.set(hash, (input = openMedia(blob)))
        const into = strip(context, s, begin, (t) => t - begin, desk.track(s.trackId))
        await feed(input, cut, start, async (buffer, moment, skip, length) => {
          signal?.throwIfAborted()
          const node = context.createBufferSource()
          node.buffer = buffer
          node.playbackRate.value = s.speed
          node.connect(into.input)
          node.start(Math.max(0, moment - begin), skip, length)
          return true
        })
      }
      const whole = await context.startRendering()
      const out = new AudioBuffer({ numberOfChannels: 2, length: Math.max(1, frames), sampleRate })
      for (let c = 0; c < 2; c++) out.copyToChannel(whole.getChannelData(c).subarray(lead, lead + frames), c)
      yield out
    }
  } finally {
    for (const input of inputs.values()) input.dispose()
  }
}

import { downmix, pickOf, type ChannelMap } from '../model/channels'
import { momentsOf, levelAt, type Level, type Mix, type Sound } from '../model/sounds'
import { valueOf, type Effect } from '../model/look'

/**
 * The circuit sound goes through (30.9), built of the browser's own parts:
 *
 * ```
 *   a clip ─ effects ─ loudness ─ side ─┐
 *   a clip ─ effects ─ loudness ─ side ─┴─ track: effects ─ loudness ─ side ─┐
 *                                          track …                         ─┴─ all of it ─ limiter ─ out
 * ```
 *
 * The one that plays and the one that writes a file are built by this, so what is
 * exported is what was heard.
 */

interface Stage {
  input: AudioNode
  output: AudioNode
}

const linear = (dB: number) => 10 ** (dB / 20)

/** The browser's compressor makes up for what it took, by a rule of the standard's; this takes that back. */
const unmade = (threshold: number, ratio: number) => linear(0.6 * threshold * (1 - 1 / ratio))

function curve(length: number, fn: (x: number) => number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(length)
  for (let i = 0; i < length; i++) out[i] = fn((i / (length - 1)) * 2 - 1)
  return out
}

/** How loud a signal is as it goes, turned into something that moves another part: from its loudness, 0 to 1, by `fn`. */
function follower(ctx: BaseAudioContext, from: AudioNode, release: number, fn: (level: number) => number): AudioNode {
  const rectified = new WaveShaperNode(ctx, { curve: curve(4097, Math.abs) })
  const smooth = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: Math.min(200, Math.max(1.5, 350 / release)), Q: 0.5 })
  // what is quiet is where it matters: the loudness is stretched before it is looked up
  const lift = new GainNode(ctx, { gain: 1 })
  const shape = new WaveShaperNode(ctx, { curve: curve(8193, (x) => fn(Math.max(0, x))) })
  from.connect(rectified).connect(smooth).connect(lift).connect(shape)
  return shape
}

/** A room, from nothing but its length: noise that dies away. The same every time it is made. */
export function roomOf(length: number, rate: number): [Float32Array, Float32Array] {
  let seed = 0x2f6e2b1
  const noise = () => {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return (seed >>> 0) / 0x80000000 - 1
  }
  const n = Math.max(1, Math.ceil(length * rate))
  const sides: [Float32Array, Float32Array] = [new Float32Array(n), new Float32Array(n)]
  for (const side of sides) {
    let dull = 0
    let energy = 0
    for (let i = 0; i < n; i++) {
      const t = i / n
      // what is high dies first
      dull += (noise() - dull) * (0.85 - 0.7 * t)
      side[i] = dull * 10 ** (-3 * t) * Math.min(1, i / (0.004 * rate))
      energy += side[i] ** 2
    }
    const k = 1 / Math.sqrt(energy || 1)
    for (let i = 0; i < n; i++) side[i] *= k
  }
  return sides
}

const driveOf = (amount: number) => 0.05 + (amount / 100) * 25
/** A loudness as speech and music are, −12 dB, comes out as loud as it went in however hard it is driven: what is louder is what is bent. */
export const driven = (x: number, k: number): number => (Math.tanh(x * k) * 0.25) / Math.tanh(0.25 * k)

function effect(ctx: BaseAudioContext, e: Effect): Stage | null {
  const v = (id: string) => valueOf(e, id)
  const filter = (type: BiquadFilterType, frequency: number, o: Partial<BiquadFilterOptions> = {}) => new BiquadFilterNode(ctx, { type, frequency: Math.min(frequency, ctx.sampleRate / 2 - 1), ...o })
  const row = (...nodes: AudioNode[]): Stage => {
    nodes.reduce((a, b) => (a.connect(b), b))
    return { input: nodes[0], output: nodes[nodes.length - 1] }
  }
  /** As it was, and what was done to it, by how much of each. */
  const beside = (mix: number, wet: (from: AudioNode) => AudioNode): Stage => {
    const [input, output] = [new GainNode(ctx), new GainNode(ctx)]
    input.connect(new GainNode(ctx, { gain: 1 - mix / 2 })).connect(output)
    wet(input).connect(new GainNode(ctx, { gain: mix })).connect(output)
    return { input, output }
  }
  switch (e.kind) {
    case 'eq':
      return row(filter('lowshelf', v('lowFreq'), { gain: v('low') }), filter('peaking', v('midFreq'), { gain: v('mid'), Q: v('midWidth') }), filter('highshelf', v('highFreq'), { gain: v('high') }))
    // two in a row: 24 dB an octave
    case 'lowCut':
      return row(filter('highpass', v('freq'), { Q: -3 }), filter('highpass', v('freq'), { Q: 2 }))
    case 'highCut':
      return row(filter('lowpass', v('freq'), { Q: -3 }), filter('lowpass', v('freq'), { Q: 2 }))
    case 'deEsser': {
      const [input, shelf] = [new GainNode(ctx), filter('highshelf', v('freq'), { gain: 0 })]
      input.connect(shelf)
      const sharp = filter('highpass', v('freq'))
      input.connect(sharp)
      follower(ctx, sharp, 60, (l) => -v('amount') * Math.min(1, l / 0.08)).connect(shelf.gain)
      return { input, output: shelf }
    }
    case 'compressor': {
      const [threshold, ratio] = [v('threshold'), v('ratio')]
      return row(new DynamicsCompressorNode(ctx, { threshold, ratio, knee: 6, attack: v('attack') / 1000, release: v('release') / 1000 }), new GainNode(ctx, { gain: unmade(threshold, ratio) * linear(v('makeup')) }))
    }
    case 'gate': {
      const [open, shut] = [linear(v('threshold')), linear(-v('reduction'))]
      const [input, door] = [new GainNode(ctx), new GainNode(ctx, { gain: 0 })]
      input.connect(door)
      follower(ctx, input, v('release'), (l) => shut + (1 - shut) * Math.min(1, Math.max(0, (l * 1.57 - open * 0.7) / (open * 0.6)))).connect(door.gain)
      return { input, output: door }
    }
    case 'reverb':
      return beside(v('mix') / 100, (from) => {
        const sides = roomOf(v('length'), ctx.sampleRate)
        const buffer = ctx.createBuffer(2, sides[0].length, ctx.sampleRate)
        sides.forEach((s, i) => buffer.getChannelData(i).set(s))
        return from.connect(new DelayNode(ctx, { delayTime: v('predelay') / 1000, maxDelayTime: 1 })).connect(new ConvolverNode(ctx, { buffer, disableNormalization: true }))
      })
    case 'delay':
      return beside(v('mix') / 100, (from) => {
        const later = new DelayNode(ctx, { delayTime: v('time') / 1000, maxDelayTime: 3 })
        const again = new GainNode(ctx, { gain: v('feedback') / 100 })
        from.connect(later).connect(again).connect(later)
        return later
      })
    case 'drive': {
      const k = driveOf(v('amount'))
      return row(new WaveShaperNode(ctx, { curve: curve(4097, (x) => driven(x, k)), oversample: '2x' }))
    }
    default:
      return null
  }
}

/** Effects one after another; what comes out of the last. */
function through(ctx: BaseAudioContext, from: AudioNode, effects: readonly Effect[]): AudioNode {
  return effects.reduce<AudioNode>((at, e) => {
    const stage = effect(ctx, e)
    if (!stage) return at
    at.connect(stage.input)
    return stage.output
  }, from)
}

/** A sound with two sides, or one: of a source with more channels one is picked, or they are all brought together. */
function gathered(ctx: BaseAudioContext, from: AudioNode, count: number, pick: number): AudioNode {
  const parts = pick < 0 ? downmix(count) : null
  if (pick < 0 && !parts) return from
  const channels = Math.max(2, count)
  const each = new ChannelSplitterNode(ctx, { numberOfOutputs: channels })
  from.connect(new GainNode(ctx, { channelCount: channels, channelCountMode: 'explicit', channelInterpretation: count > 2 ? 'discrete' : 'speakers' })).connect(each)
  if (!parts) {
    const one = new GainNode(ctx)
    each.connect(one, pick)
    return one
  }
  const both = new ChannelMergerNode(ctx, { numberOfInputs: 2 })
  parts.forEach((sides, i) => {
    sides.forEach((much, side) => {
      if (!much) return
      const part = new GainNode(ctx, { gain: much })
      each.connect(part, i)
      part.connect(both, 0, side)
    })
  })
  return both
}

/** A sound heard from other sides than its own. One with one side has it on both, before it is asked for either. */
function mapped(ctx: BaseAudioContext, from: AudioNode, map: ChannelMap): AudioNode {
  // made one, the two sides are added up and halved
  if (map === 'mono') return from.connect(new GainNode(ctx, { channelCount: 1, channelCountMode: 'explicit' }))
  const sides = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 })
  from.connect(new GainNode(ctx, { channelCount: 2, channelCountMode: 'explicit' })).connect(sides)
  const both = new ChannelMergerNode(ctx, { numberOfInputs: 2 })
  sides.connect(both, map === 'left' ? 0 : 1, 0)
  sides.connect(both, map === 'right' ? 1 : 0, 1)
  return both
}

/** A fader and a side that go as the levels say, from `from` on. */
function follow(ctx: BaseAudioContext, s: Pick<Sound, 'levels'>, moments: readonly number[], from: number, when: (at: number) => number, gain: AudioParam, pan?: AudioParam): void {
  const first = levelAt(s, from)
  const now = Math.max(ctx.currentTime, when(from))
  gain.setValueAtTime(first.gain, now)
  pan?.setValueAtTime(first.pan, now)
  for (const at of moments) {
    if (at <= from || when(at) <= now) continue
    const l = levelAt(s, at)
    gain.linearRampToValueAtTime(l.gain, when(at))
    pan?.linearRampToValueAtTime(l.pan, when(at))
  }
}
const turns = (levels: readonly Level[]) => levels.some((l) => l.pan)

const sided = (ctx: BaseAudioContext, pan: number) =>
  // one channel is made two before it is put to a side: in the middle it is as loud as it was
  new StereoPannerNode(ctx, { pan, channelCount: 2, channelCountMode: 'explicit' })

export interface Mixer {
  /** Where the clips of a track go in. */
  track(id: string): AudioNode
  out: AudioNode
  /** What comes out of each track, and of all of them, to be measured. */
  taps: ReadonlyMap<string, AudioNode>
}

/** The desk. `when` is a moment of the sequence as one of the context's, and it is heard from `from` on. */
export function mixer(ctx: BaseAudioContext, mix: Mix, destination: AudioNode, from: number, when: (at: number) => number): Mixer {
  const all = new GainNode(ctx, { gain: mix.gain })
  let out: AudioNode = all
  if (mix.limiter) {
    const [threshold, ratio] = [-1.5, 20]
    const least = new DynamicsCompressorNode(ctx, { threshold, ratio, knee: 0, attack: 0.001, release: 0.08 })
    out = all.connect(least).connect(new GainNode(ctx, { gain: unmade(threshold, ratio) }))
  }
  out.connect(destination)
  const ins = new Map<string, AudioNode>()
  const taps = new Map<string, AudioNode>()
  for (const b of mix.buses) {
    const input = new GainNode(ctx)
    const loud = new GainNode(ctx, { gain: b.gain })
    through(ctx, input, b.effects).connect(loud)
    const side = (b.levels ? turns(b.levels) : b.pan) ? sided(ctx, b.pan) : null
    if (b.levels) follow(ctx, { levels: [b.levels] }, b.levels.map((l) => l.at), from, when, loud.gain, side?.pan)
    const end = side ? loud.connect(side) : loud
    end.connect(all)
    ins.set(b.trackId, input)
    taps.set(b.trackId, end)
  }
  return { track: (id) => ins.get(id) ?? all, out, taps }
}

/** A clip's own part of the circuit: what plays it goes in, and it comes out loud as it is at every moment. `when` is a moment of the sequence as one of the context's. */
export function strip(ctx: BaseAudioContext, s: Sound, from: number, when: (at: number) => number, into: AudioNode): Stage {
  const input = new GainNode(ctx)
  const loud = new GainNode(ctx)
  const count = s.media.domain.file.audio?.channels ?? 2
  const maps = s.channels ?? []
  const pick = pickOf(maps[0], count)
  const sides = maps.slice(pick < 0 ? 0 : 1).reduce<AudioNode>((at, map) => mapped(ctx, at, map), gathered(ctx, input, count, pick))
  through(ctx, sides, s.effects).connect(loud)
  const panned = s.levels.some(turns)
  const side = panned ? sided(ctx, 0) : null
  if (side) loud.connect(side).connect(into)
  else loud.connect(into)
  follow(ctx, s, momentsOf(s), Math.max(from, s.from), when, loud.gain, side?.pan)
  return { input, output: side ?? loud }
}

/** How long a sound goes on after its clip ends: the room it was put in. */
export function tailOf(effects: readonly Effect[]): number {
  return effects.reduce((t, e) => t + (e.kind === 'reverb' ? valueOf(e, 'length') : e.kind === 'delay' ? (valueOf(e, 'time') / 1000) * (1 + Math.min(20, -3 / Math.log10(Math.max(0.01, valueOf(e, 'feedback') / 100)))) : 0), 0)
}

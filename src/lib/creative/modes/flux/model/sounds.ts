import { IDENTITY } from '../../../object/transform.js'
import { clipsOf, endOf, sequenceAt, sourceLength, sourceOf, tracksOf } from './document.js'
import { evaluate, passesFrom, passesTo, sourceFrameAt, sourceSeconds, type FrameGraph } from './evaluate.js'
import type { Effect } from './look.js'
import { bent, eased } from './animate.js'
import type { Keys } from './animate.js'
import type { ChannelMap } from './channels.js'
import { isRemapped, keysOf, plainTime, propertyAt, trackAt, trackKeys } from './properties.js'
import { framesToSeconds, type Rate } from './time.js'
import { isMedia, isSequence, isTwin, type ClipDomain, type ClipObject, type ClipSource, type FluxTree, type MediaObject, type SequenceDomain, type TrackDomain, type TrackObject } from './types.js'

/**
 * What a sequence sounds like (30.9), as data: every stretch of a file that is
 * heard, how loud it is all along, and the tracks they come together on. What
 * plays it (`playback/sound.ts`) and what writes it to a file build the same
 * circuit from the same answer.
 */

/** How loud and from which side, at a moment; in a straight line to the next. */
export interface Level {
  /** Seconds of the sequence. */
  at: number
  /** 1 is as it was recorded. */
  gain: number
  /** −1 left to 1 right. */
  pan: number
}

export interface Sound {
  clipId: string
  trackId: string
  media: MediaObject
  /** When it is heard, in seconds of the sequence. */
  from: number
  to: number
  /** The moment of the source heard at `from`, and how fast it goes by. */
  at: number
  speed: number
  /** The louds of the clip, and of the ones it is inside of: each multiplies the others. */
  levels: readonly (readonly Level[])[]
  effects: readonly Effect[]
  /** The sides it is heard from, when they are not its own: its clip's, and then those of the ones it is inside of. */
  channels?: readonly ChannelMap[]
}

export interface Bus {
  trackId: string
  gain: number
  pan: number
  /** Instead of those two, when they move. */
  levels?: readonly Level[]
  effects: readonly Effect[]
}

/** How the tracks come together. */
export interface Mix {
  buses: readonly Bus[]
  gain: number
  limiter: boolean
}

export const SILENT_MIX: Mix = { buses: [], gain: 1, limiter: false }

/** The sound tracks heard: the ones on their own when there are any, and else the ones not muted. */
export function heardTracks(tree: FluxTree, sequenceId: string): TrackObject[] {
  const audio = tracksOf(tree, sequenceId).filter((t) => t.domain.kind === 'audio')
  const solo = audio.filter((t) => t.domain.solo)
  return (solo.length ? solo : audio).filter((t) => !t.domain.muted)
}

export const gainOf = (decibels: number): number => (decibels <= -96 ? 0 : 10 ** (decibels / 20))

const on = (effects: readonly Effect[] | undefined): readonly Effect[] => effects?.filter((e) => e.on) ?? []

export function mixOf(tree: FluxTree, sequenceId: string): Mix {
  const s = sequenceAt(tree, sequenceId)
  if (!s) return SILENT_MIX
  return {
    buses: heardTracks(tree, sequenceId).map(({ id, domain: d }) => {
      const levels = trackLevels(d, s.domain.rate)
      return { trackId: id, gain: gainOf(d.gain ?? 0), pan: d.pan ?? 0, ...(levels && { levels }), effects: on(d.effects) }
    }),
    gain: gainOf(s.domain.gain ?? 0),
    limiter: s.domain.limiter ?? false,
  }
}

/** How a fade gets there: with another sound going the other way, the two together stay as loud. */
const POWER = (p: number) => Math.sin((Math.min(1, Math.max(0, p)) * Math.PI) / 2)

/** The moments a value has to be written down at, for straight lines between them to be heard as its curve. */
function stopsOf(keys: Keys, most: number, stops: Set<number>): void {
  const put = (k: number) => stops.add(Math.max(0, Math.min(most, k)))
  keys.forEach((k, i) => {
    const next = keys[i + 1]
    if (!next) return
    if (k.ease === 'hold') return void (put(next.at - 0.01), put(next.at))
    // a curve, as straight pieces short enough not to be heard as such
    for (let j = 0; j <= 12; j++) put(k.at + ((next.at - k.at) * j) / 12)
  })
}

/** How loud a track is all along, when that changes. */
function trackLevels(d: TrackDomain, rate: Rate): Level[] | null {
  const all = [...trackKeys(d, 'gain'), ...trackKeys(d, 'pan')]
  if (!all.length) return null
  const stops = new Set(all.map((k) => k.at))
  for (const name of ['gain', 'pan'] as const) stopsOf(trackKeys(d, name), Infinity, stops)
  return [...stops].sort((a, b) => a - b).map((k) => ({ at: (k * rate.den) / rate.num, gain: gainOf(trackAt(d, 'gain', k)), pan: trackAt(d, 'pan', k) }))
}

/** How loud a clip is all along, `past` frames after its end as well. */
function levelsOf(clip: ClipObject, past: number, rate: Rate): Level[] {
  const d = clip.domain
  const last = d.duration + past
  const fadeIn = d.enter ? Math.min(d.enter.duration, d.duration) : 0
  const fadeOut = past ? past : d.leave ? Math.min(d.leave.duration, d.duration) : 0
  const outFrom = past ? d.duration : d.duration - fadeOut
  const stops = new Set([0, last])
  const between = (a: number, b: number) => {
    // a curve, as straight pieces short enough not to be heard as such
    for (let i = 0; i <= 12; i++) stops.add(Math.max(0, Math.min(last, a + ((b - a) * i) / 12)))
  }
  if (fadeIn) between(0, fadeIn)
  if (fadeOut) between(outFrom, last)
  for (const name of ['gain', 'pan']) stopsOf(keysOf(d, name), last, stops)
  return [...stops]
    .sort((a, b) => a - b)
    .map((k) => {
      let gain = gainOf(propertyAt(d, 'gain', k))
      if (fadeIn && k < fadeIn) gain *= POWER(k / fadeIn)
      if (fadeOut && k > outFrom) gain *= POWER(1 - (k - outFrom) / fadeOut)
      return { at: framesToSeconds(d.start, rate) + (k * rate.den) / rate.num, gain, pan: propertyAt(d, 'pan', k) }
    })
}

/** The part of a clip that is heard at one speed, in its frames, and where in its source that begins. */
interface Stretch {
  from: number
  to: number
  at: number
  speed: number
}
/** Pieces a stretch that gets faster or slower is heard in, each at one speed. */
const PIECES = 12
/** Slower than this nothing is heard but a rumble, and faster nothing but a squeak. */
const [SLOWEST, FASTEST] = [0.05, 16]

/** What is heard of a clip's source: all of it at its speed, or as its keys take it. Backwards, or standing still, it is silent. */
export function stretchesOf(d: ClipDomain, past = 0): Stretch[] {
  const last = d.duration + past
  if (!isRemapped(d)) return d.reversed ? [] : [{ from: 0, to: last, at: plainTime(d, 0), speed: d.speed.num / d.speed.den }]
  const out: Stretch[] = []
  const keys = keysOf(d, 'time')
  keys.forEach((a, i) => {
    const b = keys[i + 1]
    if (!b || a.ease === 'hold') return
    const n = a.ease === 'linear' ? 1 : Math.min(PIECES, b.at - a.at)
    for (let j = 0; j < n; j++) {
      const [from, to] = [a.at + ((b.at - a.at) * j) / n, a.at + ((b.at - a.at) * (j + 1)) / n]
      const [x, y] = [bent(a, b, eased(a.ease, j / n)), bent(a, b, eased(a.ease, (j + 1) / n))]
      const speed = (y - x) / (to - from)
      const [first, end] = [Math.max(0, from), Math.min(last, to)]
      if (end > first && speed >= SLOWEST && speed <= FASTEST) out.push({ from: first, to: end, at: x + (first - from) * speed, speed })
    }
  })
  return out
}

const DEEPEST = 16

/** What is heard of a sequence, from one moment to another. A clip that goes backwards is silent, and so is a sequence inside itself. */
export function sounds(tree: FluxTree, sequenceId: string, from = 0, to = Infinity, within: readonly string[] = []): Sound[] {
  const sequence = sequenceAt(tree, sequenceId)
  if (!sequence) return []
  const { rate } = sequence.domain
  const inside = [...within, sequenceId]
  const out: Sound[] = []
  for (const track of heardTracks(tree, sequenceId)) {
    for (const clip of clipsOf(tree, track.id)) {
      const d = clip.domain
      if (!d.enabled || d.source.kind === 'graphic' || d.source.kind === 'twin') continue
      const speed = d.speed.num / d.speed.den
      const remapped = isRemapped(d)
      // while the next one comes in over it, it goes on, as far as its source does
      const next = passesTo(tree, clip)
      const left = remapped ? Infinity : next ? Math.floor((sourceLength(tree, d.source, rate) - (d.in + d.duration * d.speed.num) / d.speed.den) / speed) : 0
      const past = next ? Math.max(0, Math.min(next.domain.enter!.duration, next.domain.duration, left)) : 0
      if (framesToSeconds(endOf(clip) + past, rate) <= from || framesToSeconds(d.start, rate) >= to) continue
      const source = sourceOf(tree, d.source)
      const levels = levelsOf(clip, past, rate)
      if (levels.every((l) => !l.gain)) continue
      const effects = on(d.effects).filter((e) => e.kind in AUDIO)
      const sides = d.channels ? { channels: [d.channels] } : {}
      for (const { speed, ...part } of stretchesOf(d, past)) {
      const [start, end] = [framesToSeconds(d.start, rate) + (part.from * rate.den) / rate.num, framesToSeconds(d.start, rate) + (part.to * rate.den) / rate.num]
      if (end <= from || start >= to) continue
      const at = (part.at * rate.den) / rate.num
      if (isMedia(source)) {
        if (source.domain.file.audio) out.push({ clipId: clip.id, trackId: track.id, media: source, from: start, to: end, at, speed, levels: [levels], effects, ...sides })
      } else if (isSequence(source) && inside.length < DEEPEST && !inside.includes(source.id)) {
        const inner = mixOf(tree, source.id)
        for (const s of sounds(tree, source.id, at, at + (end - start) * speed, inside)) {
          const a = Math.max(s.from, at)
          const b = Math.min(s.to, at + (end - start) * speed)
          if (b <= a) continue
          const outside = (t: number) => start + (t - at) / speed
          const bus = inner.buses.find((x) => x.trackId === s.trackId)
          out.push({
            ...s,
            clipId: clip.id,
            trackId: track.id,
            from: outside(a),
            to: outside(b),
            at: s.at + (a - s.from) * s.speed,
            speed: s.speed * speed,
            // the one inside is as loud as its track and its sequence make it, and then as this clip does
            levels: [...s.levels.map((l) => l.map((x) => ({ ...x, at: outside(x.at) }))), (bus?.levels ?? [{ at, gain: bus?.gain ?? 1, pan: bus?.pan ?? 0 }]).map((x) => ({ at: outside(x.at), gain: x.gain * inner.gain, pan: x.pan })), levels],
            effects: [...s.effects, ...(bus?.effects ?? []), ...effects],
            ...((s.channels || d.channels) && { channels: [...(s.channels ?? []), ...(sides.channels ?? [])] }),
          })
        }
      }
      }
    }
  }
  return out
}

const AUDIO = { eq: 1, lowCut: 1, highCut: 1, deEsser: 1, compressor: 1, gate: 1, reverb: 1, delay: 1, drive: 1 } as Record<string, 1>

/** How loud it is at a moment, all told. */
export function levelAt(s: Pick<Sound, 'levels'>, at: number): { gain: number; pan: number } {
  let [gain, pan] = [1, 0]
  for (const list of s.levels) {
    const i = list.findIndex((l) => l.at > at)
    const [a, b] = i < 0 ? [list[list.length - 1], null] : i === 0 ? [list[0], null] : [list[i - 1], list[i]]
    const p = b && b.at > a.at ? (at - a.at) / (b.at - a.at) : 0
    gain *= b ? a.gain + (b.gain - a.gain) * p : a.gain
    pan += b ? a.pan + (b.pan - a.pan) * p : a.pan
  }
  return { gain, pan: Math.max(-1, Math.min(1, pan)) }
}

/** The moments its loudness is written down at, between two. */
export function momentsOf(s: Pick<Sound, 'levels' | 'from' | 'to'>): number[] {
  return [...new Set([s.from, s.to, ...s.levels.flatMap((l) => l.map((x) => x.at))])].filter((t) => t >= s.from && t <= s.to).sort((a, b) => a - b)
}

/* --------------------------------- playing --------------------------------- */

/** What a monitor plays: a sequence, or a source by itself. */
export interface Playable {
  rate: Rate
  /** In frames. */
  length: number
  width: number
  height: number
  frame(at: number): FrameGraph
  sounds(from: number, to: number): Sound[]
  mix(): Mix
}

export function playSequence(tree: FluxTree, sequenceId: string, length: number): Playable | null {
  const s = sequenceAt(tree, sequenceId)
  if (!s) return null
  const { rate, width, height } = s.domain
  return { rate, length, width, height, frame: (at) => evaluate(tree, sequenceId, at), sounds: (from, to) => sounds(tree, sequenceId, from, to), mix: () => mixOf(tree, sequenceId) }
}

/** A source as it is, counted at the rate of the sequence it is going to. */
export function playSource(tree: FluxTree, source: ClipSource, rate: Rate, length: number): Playable | null {
  const o = sourceOf(tree, source)
  if (!o) return null
  if (isSequence(o)) {
    const own = o.domain.rate
    return { rate, length, width: o.domain.width, height: o.domain.height, frame: (at) => evaluate(tree, o.id, sourceFrameAt(at, rate, own)), sounds: (from, to) => sounds(tree, o.id, from, to), mix: () => mixOf(tree, o.id) }
  }
  if (isTwin(o)) {
    const { width, height } = o.domain
    return { rate, length: 1, width, height, frame: () => ({ width, height, layers: [{ kind: 'twin', clipId: o.id, twin: o, layers: null, matrix: IDENTITY, opacity: 1, blend: 'normal' }] }), sounds: () => [], mix: () => SILENT_MIX }
  }
  const { file, kind } = o.domain
  const [width, height] = file.video ? [file.video.width, file.video.height] : [1920, 1080]
  const seconds = framesToSeconds(length, rate)
  return {
    rate,
    length: kind === 'image' ? 1 : length,
    width,
    height,
    frame: (at) => ({ width, height, layers: file.video ? [{ kind: 'picture', clipId: o.id, media: o, at: kind === 'image' ? 0 : sourceSeconds(at, rate, o), matrix: IDENTITY, opacity: 1, blend: 'normal' }] : [] }),
    sounds: () => (file.audio ? [{ clipId: o.id, trackId: '', media: o, from: 0, to: seconds, at: 0, speed: 1, levels: [], effects: [] }] : []),
    mix: () => SILENT_MIX,
  }
}

export type { SequenceDomain }
export { passesFrom }

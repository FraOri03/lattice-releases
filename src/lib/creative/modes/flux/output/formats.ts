import type { AudioCodec, OutputFormat, Target, Output, VideoCodec } from 'mediabunny'
import type { TargetName } from '../audio/loudness'
import { fpsOf as fps, rate, sameRate, type Rate } from '../model/time'
import type { SequenceDomain } from '../model/types'
import { canWriteSound } from './encoders'

/** What a film can be written as (30.13), and what a person chooses about it. */

export type FormatName = 'mp4' | 'hevc' | 'av1' | 'webm' | 'mov' | 'alpha' | 'wav' | 'flac' | 'm4a' | 'png' | 'gif'

interface FormatSpec {
  extension: string
  /** What its pictures are coded with; none for a sound. */
  video?: VideoCodec
  alpha?: boolean
  /** What its sound can be coded with, the one most players know first. */
  audio?: readonly AudioCodec[]
  /** Bits a pixel takes to look as it did, for the size it is estimated at. */
  weight?: number
  container?: 'mp4' | 'mov' | 'webm' | 'wav' | 'flac' | 'adts'
}

export const FORMATS: Readonly<Record<FormatName, FormatSpec>> = {
  mp4: { extension: 'mp4', video: 'avc', audio: ['aac', 'opus'], weight: 0.12, container: 'mp4' },
  hevc: { extension: 'mp4', video: 'hevc', audio: ['aac', 'opus'], weight: 0.075, container: 'mp4' },
  av1: { extension: 'mp4', video: 'av1', audio: ['aac', 'opus'], weight: 0.06, container: 'mp4' },
  webm: { extension: 'webm', video: 'vp9', audio: ['opus'], weight: 0.08, container: 'webm' },
  mov: { extension: 'mov', video: 'avc', audio: ['aac', 'pcm-s16'], weight: 0.12, container: 'mov' },
  alpha: { extension: 'webm', video: 'vp9', alpha: true, audio: ['opus'], weight: 0.1, container: 'webm' },
  wav: { extension: 'wav', audio: ['pcm-s24'], container: 'wav' },
  flac: { extension: 'flac', audio: ['flac'], container: 'flac' },
  m4a: { extension: 'm4a', audio: ['aac'], container: 'mp4' },
  png: { extension: 'zip', alpha: true },
  gif: { extension: 'gif' },
}
export const FORMAT_NAMES = Object.keys(FORMATS) as readonly FormatName[]
export const hasPicture = (f: FormatName): boolean => !!FORMATS[f].video || f === 'png' || f === 'gif'
export const hasSound = (f: FormatName): boolean => !!FORMATS[f].audio

export interface OutputSettings {
  format: FormatName
  width: number
  height: number
  rate: Rate
  /** kbit/s. */
  videoRate: number
  audioRate: number
  hardware: boolean
  /** Seconds between two pictures that stand by themselves: fewer make it quicker to go through and larger. */
  keyEvery: number
  picture: boolean
  sound: boolean
  /** The part of the sequence between its marks, and not all of it. */
  marked: boolean
  fit: 'contain' | 'cover'
  /** A file of the captions beside the film. */
  srt: boolean
  /** The captions drawn in it. */
  burn: boolean
  /** Brought to a loudness on the way out; the sequence stays as it is. */
  loudness: TargetName | null
}

export const KEY_EVERY = [0.5, 1, 2, 5, 10] as const

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)

/** How many kbit/s a film of this size and rate asks for. */
export function videoRateFor(format: FormatName, width: number, height: number, r: Rate): number {
  const weight = FORMATS[format].weight ?? 0.1
  // twice the frames are not twice the news
  return Math.max(200, Math.round((width * height * Math.min(30, fps(r)) * weight * Math.max(1, fps(r) / 30) ** 0.6) / 1000 / 50) * 50)
}

export type PresetName = 'sequence' | 'uhd' | 'hd' | 'web' | 'vertical' | 'square' | 'sound'
export const PRESET_NAMES: readonly PresetName[] = ['sequence', 'uhd', 'hd', 'web', 'vertical', 'square', 'sound']
const BOX: Partial<Record<PresetName, readonly [number, number]>> = { uhd: [3840, 2160], hd: [1920, 1080], web: [1280, 720], vertical: [1080, 1920], square: [1080, 1080] }

export function settingsFor(preset: PresetName, s: Pick<SequenceDomain, 'width' | 'height' | 'rate'>, was?: OutputSettings): OutputSettings {
  const [width, height] = BOX[preset] ?? [even(s.width), even(s.height)]
  const format: FormatName = preset === 'sound' ? 'wav' : was && hasPicture(was.format) ? was.format : 'mp4'
  const base: OutputSettings = was ?? { format, width, height, rate: s.rate, videoRate: 0, audioRate: 256, hardware: true, keyEvery: 2, picture: true, sound: true, marked: false, fit: 'contain', srt: false, burn: true, loudness: null }
  return { ...base, format, width, height, rate: s.rate, videoRate: videoRateFor(format, width, height, s.rate), fit: preset === 'vertical' || preset === 'square' ? 'cover' : 'contain' }
}

/** Which preset these are, or none of them. */
export const presetOf = (o: OutputSettings, s: Pick<SequenceDomain, 'width' | 'height' | 'rate'>): PresetName | null =>
  PRESET_NAMES.find((name) => {
    const p = settingsFor(name, s, o)
    return (name === 'sound') === !hasPicture(o.format) && (name === 'sound' || (p.width === o.width && p.height === o.height && p.fit === o.fit)) && sameRate(p.rate, o.rate)
  }) ?? null

/** Bytes it will come to, near enough to choose by. */
export function estimate(o: OutputSettings, seconds: number, channels = 2): number {
  const sound = hasSound(o.format) && o.sound ? (o.format === 'wav' ? 48000 * 24 * channels : o.format === 'flac' ? 48000 * 24 * channels * 0.6 : o.audioRate * 1000) : 0
  const picture = !hasPicture(o.format) || !o.picture ? 0 : o.format === 'png' ? o.width * o.height * fps(o.rate) * 12 : o.format === 'gif' ? o.width * o.height * fps(o.rate) * 4 : o.videoRate * 1000
  return Math.round(((sound + picture) * seconds) / 8)
}

export const GIF_LIMIT = 960
/** What a format cannot take is put right: even sides for a film, a small one for a GIF. */
export function settled(o: OutputSettings): OutputSettings {
  const k = o.format === 'gif' ? Math.min(1, GIF_LIMIT / Math.max(o.width, o.height)) : 1
  return { ...o, width: even(o.width * k), height: even(o.height * k), rate: o.format === 'gif' && fps(o.rate) > 25 ? rate(25) : o.rate }
}

export interface Codecs {
  video: VideoCodec | null
  audio: AudioCodec | null
}

export const soundOf = (o: OutputSettings) => ({ numberOfChannels: 2, sampleRate: 48000, bitrate: o.audioRate * 1000 })

/** What it is coded with here, or null when it cannot. */
export async function codecsFor(raw: OutputSettings): Promise<Codecs | null> {
  const o = settled(raw)
  const spec = FORMATS[o.format]
  if (o.format === 'png' || o.format === 'gif') return typeof OffscreenCanvas === 'undefined' && typeof document === 'undefined' ? null : { video: null, audio: null }
  let audio: AudioCodec | null = null
  if (spec.audio && (o.sound || !spec.video)) {
    for (const codec of spec.audio) if (!audio && (await canWriteSound(codec, soundOf(o)))) audio = codec
    if (!audio) return null
  }
  if (!spec.video || !o.picture) return audio ? { video: null, audio } : null
  const { canEncodeVideo } = await import('./writing')
  const ok = await canEncodeVideo(spec.video, { width: o.width, height: o.height, bitrate: o.videoRate * 1000, frameRate: fps(o.rate), alpha: spec.alpha ? 'keep' : 'discard' }).catch(() => false)
  return ok ? { video: spec.video, audio } : null
}

export async function containerFor(format: FormatName, streamed: boolean): Promise<OutputFormat> {
  const m = await import('./writing')
  // written straight to a disk, its index goes at the end; in memory, at the start, where a page finds it
  const fastStart = streamed ? false : 'in-memory'
  switch (FORMATS[format].container) {
    case 'mov':
      return new m.MovOutputFormat({ fastStart })
    case 'webm':
      return new m.WebMOutputFormat()
    case 'wav':
      return new m.WavOutputFormat()
    case 'flac':
      return new m.FlacOutputFormat()
    default:
      return new m.Mp4OutputFormat({ fastStart })
  }
}

export type FilmOutput = Output<OutputFormat, Target>

import { fpsOf, framesToSeconds } from '../model/time'
import type { SequenceObject } from '../model/types'
import { hasPicture, hasSound, settled } from './formats'
import { framesOut, rangeOf, type FilmJob } from './render'

/** What a film went without while it was written. */
export type Missed = 'pictures' | 'effects'

/**
 * A film that was written, read back (30.15): that a file came out is not that a
 * film did. It is opened the way any film brought in is, and what it says of
 * itself — its size, how many pictures, how long, whether it is heard — is held
 * against what was asked for; its first, middle and last pictures are decoded.
 */

export type Fault = 'unreadable' | 'size' | 'frames' | 'length' | 'silent' | 'undecodable'

export interface Asked {
  width: number
  height: number
  frames: number
  seconds: number
  picture: boolean
  sound: boolean
}

export function askedOf(job: FilmJob): Asked {
  const o = settled(job.settings)
  const s = job.tree.objects[job.sequenceId] as SequenceObject
  const range = rangeOf(job.tree, s, o.marked)
  return {
    width: o.width,
    height: o.height,
    frames: framesOut(range, s.domain.rate, o.rate),
    seconds: framesToSeconds(range.to - range.from, s.domain.rate),
    picture: hasPicture(o.format) && o.picture,
    sound: hasSound(o.format) && (o.sound || !hasPicture(o.format)),
  }
}

export interface Found {
  picture: { width: number; height: number; frames: number; decodes: boolean } | null
  sound: boolean
  seconds: number
}

/** What is wrong with it, the worst first; nothing, when it is what was asked for. */
export function faultsOf(asked: Asked, found: Found | null, rate: number): Fault[] {
  if (!found) return ['unreadable']
  const out: Fault[] = []
  const { picture } = found
  if (asked.picture) {
    if (!picture) return ['unreadable']
    if (!picture.decodes) out.push('undecodable')
    if (picture.width !== asked.width || picture.height !== asked.height) out.push('size')
    if (picture.frames !== asked.frames) out.push('frames')
  }
  if (asked.sound && !found.sound) out.push('silent')
  // a coder of sound works in blocks, and ends on one: a little longer is not wrong, and shorter by a picture is
  if (found.seconds < asked.seconds - 1.5 / rate || found.seconds > asked.seconds + Math.max(0.15, 1.5 / rate)) out.push('length')
  return out
}

async function lookAt(blob: Blob): Promise<Found | null> {
  const { CanvasSink, openMedia } = await import('../media/reading')
  const input = openMedia(blob)
  try {
    if (!(await input.canRead())) return null
    const [video, audio] = await Promise.all([input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack()])
    const seconds = await input.computeDuration([video, audio].filter((t) => !!t))
    if (!video) return { picture: null, sound: !!audio, seconds }
    const [width, height, stats, first, end] = await Promise.all([video.getDisplayWidth(), video.getDisplayHeight(), video.computePacketStats(), video.getFirstTimestamp(), video.computeDuration()])
    let decodes = await video.canDecode()
    if (decodes) {
      const sink = new CanvasSink(video, { width: 16, height: 16, fit: 'fill' })
      for (const at of [first, (first + end) / 2, end - 0.001]) decodes &&= !!(await sink.getCanvas(at).catch(() => null))
    }
    return { picture: { width, height, frames: stats.packetCount, decodes }, sound: !!audio, seconds }
  } finally {
    input.dispose()
  }
}

/** Read a film back. Pictures in an archive, and a GIF, are written picture by picture by this very page: there is nothing in them to be found out. */
export async function checkFilm(job: FilmJob, blob: Blob, look: (blob: Blob) => Promise<Found | null> = lookAt): Promise<Fault[] | null> {
  const { format, rate } = settled(job.settings)
  if (format === 'png' || format === 'gif') return null
  return faultsOf(askedOf(job), await look(blob).catch(() => null), fpsOf(rate))
}

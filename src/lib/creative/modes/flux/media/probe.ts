import type { InputAudioTrack, InputVideoTrack } from 'mediabunny'
import { sniffImageType } from '../../../services/images'
import { rateFrom } from '../model/time'
import type { MediaFile, MediaKind } from '../model/types'

/**
 * What is in a file (30.1), read from the file: its container, the pictures and
 * the sound in it, how long it is and how many frames a second. Nothing is taken
 * from its name, and what the file does not say is said to be unknown.
 */

export type Unreadable = 'format' | 'empty' | 'codec'

export class ProbeError extends Error {
  constructor(
    readonly reason: Unreadable,
    readonly detail = '',
  ) {
    super(`${reason}${detail ? `: ${detail}` : ''}`)
    this.name = 'ProbeError'
  }
}

export type Probed = { kind: MediaKind; file: Omit<MediaFile, 'hash'> }

/** What reads a film is as large as the rest of Flux: it is fetched when there is one. */
export const reading = () => import('./reading')

/** Few packets say a rate; many files say it wrong in their first. */
const RATE_PACKETS = 120

async function videoOf(track: InputVideoTrack): Promise<MediaFile['video']> {
  const [codec, width, height, rotation, color, hdr, metrics] = await Promise.all([
    track.getCodec(),
    track.getDisplayWidth(),
    track.getDisplayHeight(),
    track.getRotation(),
    track.getColorSpace(),
    track.hasHighDynamicRange(),
    track.computeFrameRateMetrics({ targetPacketCount: RATE_PACKETS }).catch(() => null),
  ])
  const fps = metrics && (metrics.frameRateIsConstant || metrics.underlyingFrameRate) ? (metrics.underlyingFrameRate ?? metrics.bestGuessFrameRate) : null
  // the width is the one it is shown at, its own pixels' shape and its turns already in it
  return { codec, width, height, pixelAspect: 1, rate: fps ? rateFrom(fps) : null, rotation, primaries: color.primaries ?? null, hdr }
}

async function audioOf(track: InputAudioTrack): Promise<MediaFile['audio']> {
  const [codec, channels, sampleRate] = await Promise.all([track.getCodec(), track.getNumberOfChannels(), track.getSampleRate()])
  return { codec, channels, sampleRate }
}

async function probeImage(file: Blob, mimeType: string): Promise<Probed> {
  const bitmap = await createImageBitmap(file).catch(() => null)
  if (!bitmap) throw new ProbeError('codec', mimeType)
  const { width, height } = bitmap
  bitmap.close()
  return { kind: 'image', file: { mimeType, bytes: file.size, format: mimeType.replace('image/', '').toUpperCase(), durationUs: 0, video: { codec: null, width, height, pixelAspect: 1, rate: null, rotation: 0, primaries: null, hdr: false }, audio: null } }
}

/** Read a file. Throws a `ProbeError` that says what about it cannot be used here. */
export async function probe(file: Blob): Promise<Probed> {
  if (!file.size) throw new ProbeError('empty')
  const image = sniffImageType(new Uint8Array(await file.slice(0, 32).arrayBuffer()))
  if (image) return probeImage(file, image)
  const stills = await import('./stills').then((m) => m.StillsFile.open(file).then((s) => s && m.describeStills(s, file.size)))
  if (stills) return { kind: 'video', file: stills }
  const input = (await reading()).openMedia(file)
  try {
    if (!(await input.canRead())) throw new ProbeError('format')
    const [format, video, audio] = await Promise.all([input.getFormat(), input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack()])
    if (!video && !audio) throw new ProbeError('empty')
    if (video && !(await video.canDecode())) throw new ProbeError('codec', (await video.getCodec()) ?? '')
    // a sound that does not decode does not stop its picture
    const heard = audio && (await audio.canDecode()) ? audio : null
    if (!video && !heard) throw new ProbeError('codec', (await audio!.getCodec()) ?? '')
    // from the first moment to the last: a container may start its tracks a little apart
    const seconds = await input.computeDuration([video, heard].filter((t) => !!t))
    return {
      kind: video ? 'video' : 'audio',
      file: { mimeType: format.mimeType, bytes: file.size, format: format.name, durationUs: Math.round(seconds * 1e6), video: video && (await videoOf(video)), audio: heard && (await audioOf(heard)) },
    }
  } catch (e) {
    if (e instanceof ProbeError) throw e
    throw new ProbeError('format', (e as Error)?.message)
  } finally {
    input.dispose()
  }
}

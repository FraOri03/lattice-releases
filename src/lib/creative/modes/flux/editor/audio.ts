import { nid } from '@/lib/id'
import { applyFluxPatch, batch, patchBetween, updateIn } from '../model/patch'
import { denoised } from '../audio/denoise'
import { breathe } from '../../../services/breathe'
import { beatsOf, silencesOf } from '../audio/listen'
import { LOUDNESS_RATE, LoudnessMeter, type Loudness } from '../audio/loudness'
import { clipsOf, endOf, makeMedia, sequenceLength, sourceOf } from '../model/document'
import { orderBetween } from '../../../object/node'
import { extractRange } from '../model/edits'
import { isRemapped } from '../model/properties'
import { mixOf, sounds, stretchesOf, SILENT_MIX, type Mix, type Sound } from '../model/sounds'
import { framesToSeconds, secondsToFrame } from '../model/time'
import { isMedia, type ClipObject, type FluxTree, type MediaObject, type SequenceDomain, type SequenceMarker } from '../model/types'
import { mixdown } from '../playback/sound'
import type { FluxEditor } from './editor'
import { setMaster } from './motion'

/** What Flux does to sound that has to be listened to first (30.9). Each comes back as one step, or as nothing. */

/** The clip the repairs are done to: the first one selected with a sound of its own. */
export function soundChosen(e: FluxEditor): { clip: ClipObject; media: MediaObject } | null {
  const tree = e.payload?.tree
  if (!tree) return null
  for (const clip of e.selection()) {
    const media = sourceOf(tree, clip.domain.source)
    const track = tree.objects[clip.parentId!]
    if (isMedia(media) && media.domain.file.audio && track?.domain.type === 'track' && track.domain.kind === 'audio') return { clip, media }
  }
  return null
}

/** The seconds of its file a clip plays. */
export function spanOf(clip: ClipObject, s: Pick<SequenceDomain, 'rate'>): { from: number; to: number } {
  const { in: at, duration, speed } = clip.domain
  // one that goes as its keys say: from the earliest moment it is at to the latest
  const parts = isRemapped(clip.domain) ? stretchesOf(clip.domain) : []
  if (parts.length) return { from: framesToSeconds(Math.min(...parts.map((p) => p.at)), s.rate), to: framesToSeconds(Math.max(...parts.map((p) => p.at + (p.to - p.from) * p.speed)), s.rate) }
  return { from: framesToSeconds(at / speed.den, s.rate), to: framesToSeconds((at + duration * speed.num) / speed.den, s.rate) }
}

async function measure(e: FluxEditor, heard: (from: number, to: number) => readonly Sound[], mix: Mix, from: number, to: number, onProgress: (part: number) => void, signal?: AbortSignal): Promise<Loudness> {
  const meter = new LoudnessMeter()
  let at = from
  for await (const buffer of mixdown(e.media, heard, mix, from, to, { sampleRate: LOUDNESS_RATE, signal })) {
    const [l, r] = [buffer.getChannelData(0), buffer.getChannelData(1)]
    // a second at a time
    for (let i = 0; i < l.length; i += LOUDNESS_RATE) {
      meter.push(l.subarray(i, i + LOUDNESS_RATE), r.subarray(i, i + LOUDNESS_RATE))
      await breathe()
    }
    at += buffer.duration
    onProgress(Math.min(1, (at - from) / (to - from || 1)))
    signal?.throwIfAborted()
  }
  return meter.result()
}

/** How loud a sequence is, as it is heard. */
export async function measureSequence(e: FluxEditor, onProgress: (part: number) => void, signal?: AbortSignal, tree = e.payload!.tree, sequenceId = e.sequenceId!): Promise<Loudness> {
  const s = tree.objects[sequenceId].domain as SequenceDomain
  return measure(e, (a, b) => sounds(tree, sequenceId, a, b), mixOf(tree, sequenceId), 0, framesToSeconds(sequenceLength(tree, sequenceId), s.rate), onProgress, signal)
}

/** Bring all of it to a loudness: by its master, and with its limiter on when that would clip. */
export function reach(e: FluxEditor, was: Loudness, target: { loudness: number; peak: number }): boolean {
  if (!Number.isFinite(was.integrated) || !e.sequence) return false
  const by = target.loudness - was.integrated
  return setMaster(e, { gain: Math.max(-60, Math.min(24, (e.sequence.domain.gain ?? 0) + by)), ...(was.peak + by > target.peak ? { limiter: true } : {}) })
}

/** Bring a clip to a loudness, whatever track it is on. */
export async function normalizeClip(e: FluxEditor, clip: ClipObject, loudness: number, onProgress: (part: number) => void, signal?: AbortSignal): Promise<boolean> {
  const tree = e.payload!.tree
  const mix = { ...SILENT_MIX, buses: [] }
  const of = (a: number, b: number) => sounds(tree, e.sequenceId!, a, b).filter((s) => s.clipId === clip.id)
  const { rate } = e.sequence!.domain
  const was = await measure(e, of, mix, framesToSeconds(clip.domain.start, rate), framesToSeconds(endOf(clip), rate), onProgress, signal)
  const now = e.payload?.tree.objects[clip.id]
  if (!Number.isFinite(was.integrated) || now?.domain.type !== 'clip') return false
  const to = (gain: number) => Math.max(-96, Math.min(24, gain + loudness - was.integrated))
  const { keys } = now.domain
  // one that is turned up and down as it goes still is: all of it is louder, and not where the playhead is
  const domain = keys?.gain?.length ? { ...now.domain, keys: { ...keys, gain: keys.gain.map((k) => ({ ...k, v: to(k.v) })) } } : { ...now.domain, gain: to(now.domain.gain) }
  return !e.isLocked(now.parentId!) && e.apply(updateIn(e.payload!.tree, [{ ...now, domain }]), 'gain')
}

/** Take the silences of a clip out of the sequence, on every track that is not locked. How many there were. */
export function removeSilences(e: FluxEditor, clip: ClipObject, media: MediaObject, below: number, atLeast: number): number {
  const peaks = e.media.loudness(media.domain.file)
  const s = e.sequence
  // played backwards it is not heard: there is nothing to take out
  if (!peaks || !s || !e.payload || clip.domain.reversed || isRemapped(clip.domain)) return 0
  const span = spanOf(clip, s.domain)
  const speed = clip.domain.speed.num / clip.domain.speed.den
  // what the clip is turned up by is part of how loud it is
  const quiet = silencesOf(peaks, span, below - clip.domain.gain, atLeast)
    .map((q) => ({ from: clip.domain.start + secondsToFrame((q.from - span.from) / speed, s.domain.rate), to: clip.domain.start + secondsToFrame((q.to - span.from) / speed, s.domain.rate) }))
    .filter((q) => q.to - q.from > 1)
  let p = e.payload
  let done = 0
  for (const q of quiet.reverse()) {
    const out = extractRange(p.tree, s.id, q.from, Math.min(q.to, endOf(clip)))
    if (!out.ok) continue
    p = applyFluxPatch(p, out.patch)
    done++
  }
  const patch = done ? patchBetween(e.payload.tree, p.tree) : null
  return patch && e.apply(patch, 'audio') ? done : 0
}

/** A marker on every beat of a clip; its beats a minute, or null. */
export function markBeats(e: FluxEditor, clip: ClipObject, media: MediaObject): { count: number; bpm: number } | null {
  const peaks = e.media.loudness(media.domain.file)
  const s = e.sequence
  if (!peaks || !s || !e.payload || clip.domain.reversed || isRemapped(clip.domain)) return null
  const span = spanOf(clip, s.domain)
  const found = beatsOf(peaks, span)
  if (!found) return null
  const speed = clip.domain.speed.num / clip.domain.speed.den
  const taken = new Set(s.domain.markers.map((m) => m.at))
  const markers: SequenceMarker[] = found.at
    .map((t) => clip.domain.start + secondsToFrame((t - span.from) / speed, s.domain.rate))
    .filter((at) => at >= clip.domain.start && at < endOf(clip) && !taken.has(at) && !!taken.add(at))
    .map((at) => ({ id: nid('mark'), at, name: '', color: 'green' }))
  const domain = { ...s.domain, markers: [...s.domain.markers, ...markers].sort((a, b) => a.at - b.at) }
  return markers.length && e.apply(updateIn(e.payload.tree, [{ ...s, domain }]), 'marker') ? { count: markers.length, bpm: Math.round(found.bpm * speed) } : null
}

/** A clip without its noise: a new file beside the one it came from, which stays, and every part of it this clip plays. */
export async function denoiseClip(e: FluxEditor, clip: ClipObject, media: MediaObject, amount: number, name: string, register: (name: string, m: { hash: string; mimeType: string; bytes: number }) => string, onProgress: (part: number) => void, signal?: AbortSignal): Promise<boolean> {
  const { file } = media.domain
  const blob = e.media.file(file.hash)
  if (!blob || !e.sequence) return false
  const clean = await denoised(blob, file.durationUs / 1e6, spanOf(clip, e.sequence.domain), amount, onProgress, signal)
  if (!clean || e.isDisposed) return false
  const taken = await e.media.take(new File([clean], `${name}.wav`, { type: 'audio/wav' }), undefined, signal)
  const tree = e.payload?.tree
  const now = tree?.objects[clip.id]
  if (!tree || now?.domain.type !== 'clip' || e.isDisposed) return false
  const made = makeMedia(name, 'audio', taken.file, register(`${name}.wav`, { hash: taken.file.hash, mimeType: taken.file.mimeType, bytes: taken.file.bytes }), after(tree, media), media.parentId)
  const next = updateIn(tree, [{ ...(now as ClipObject), domain: { ...now.domain, source: { kind: 'media', mediaId: made.id } } }])
  return e.apply(batch([{ op: 'insert', objects: [made] }, next]), 'audio')
}

function after(tree: FluxTree, o: { order: string; parentId: string | null }): string {
  const later = Object.values(tree.objects).filter((x) => x.parentId === o.parentId && x.order > o.order).map((x) => x.order).sort()
  return orderBetween(o.order, later[0] ?? null)
}

/** The sound tracks a sound could be put on without covering another. */
export const freeAudioTrack = (e: FluxEditor, start: number, end: number): string | null => {
  const tree = e.payload?.tree
  if (!tree) return null
  const free = (id: string) => !e.isLocked(id) && !clipsOf(tree, id).some((c) => c.domain.start < end && endOf(c) > start)
  const tracks = e.tracks().filter((t) => t.domain.kind === 'audio').map((t) => t.id)
  const wanted = e.targets.audio
  return wanted && free(wanted) ? wanted : (tracks.find(free) ?? null)
}

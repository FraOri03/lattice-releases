import { nid } from '../../../../id.js'
import { createObject, firstOrder, orderBetween } from '../../../object/node.js'
import { ancestorsOf, childrenOf, nextOrderIn, treeFromObjects } from '../../../object/tree.js'
import { isRemapped, propertyAt, withShift } from './properties.js'
import { canDrop, convertFrames, framesInMicros, rate, type Rate } from './time.js'
import {
  isClip,
  isMedia,
  isSequence,
  isTrack,
  isTwin,
  type BinObject,
  type ClipDomain,
  type ClipObject,
  type ClipSource,
  type FluxObject,
  type FluxPayload,
  type FluxTree,
  type MediaFile,
  type MediaKind,
  type MediaObject,
  type Placement,
  type SequenceDomain,
  type SequenceObject,
  type Speed,
  type TrackKind,
  type TrackObject,
  type TwinDomain,
  type TwinObject,
} from './types.js'

/** Making what a project holds, and reading it: which sequences, their tracks, the clips on one in order of time. */

export const NORMAL: Speed = { num: 1, den: 1 }
export const NO_PLACEMENT: Placement = { x: 0, y: 0, scale: 1, stretch: 1, rotation: 0, anchorX: 0, anchorY: 0 }
/** An image put on a track lasts this long, in seconds. */
export const STILL_SECONDS = 5
/** The most frames a sequence has: a day at 60 a second. */
export const MAX_FRAMES = 24 * 3600 * 60
/** The fastest and slowest a clip goes. */
export const MAX_SPEED = 100

/* --------------------------------- making --------------------------------- */

export interface SequenceSettings {
  width: number
  height: number
  rate: Rate
  dropFrame?: boolean
  sampleRate?: number
  pixelAspect?: number
  startAt?: number
}

export const DEFAULT_SETTINGS: SequenceSettings = { width: 1920, height: 1080, rate: rate(25) }

export function makeSequence(name: string, settings: SequenceSettings, order: string, parentId: string | null = null): SequenceObject {
  const domain: SequenceDomain = {
    type: 'sequence',
    width: settings.width,
    height: settings.height,
    pixelAspect: settings.pixelAspect ?? 1,
    rate: settings.rate,
    dropFrame: (settings.dropFrame ?? false) && canDrop(settings.rate),
    sampleRate: settings.sampleRate ?? 48000,
    colorSpace: 'rec709',
    startAt: settings.startAt ?? 0,
    range: { in: null, out: null },
    markers: [],
  }
  return createObject({ domain, name, order, parentId })
}

export function makeTrack(sequenceId: string, kind: TrackKind, order: string, name = ''): TrackObject {
  return createObject({ domain: { type: 'track', kind, muted: false, solo: false }, name, order, parentId: sequenceId })
}

/** A sequence with the tracks it starts with: two for pictures and two for sound. */
export function sequenceWithTracks(name: string, settings: SequenceSettings, order: string, parentId: string | null = null, tracks: { video: number; audio: number } = { video: 2, audio: 2 }): FluxObject[] {
  const sequence = makeSequence(name, settings, order, parentId)
  const out: FluxObject[] = [sequence]
  let key: string | null = null
  for (const [kind, n] of [['video', tracks.video], ['audio', tracks.audio]] as const) for (let i = 0; i < n; i++) out.push(makeTrack(sequence.id, kind, (key = orderBetween(key, null))))
  return out
}

export function makeMedia(name: string, kind: MediaKind, file: MediaFile, assetId: string, order: string, parentId: string | null = null): MediaObject {
  return createObject({ domain: { type: 'media', kind, file, assetId, marks: { inUs: null, outUs: null } }, name, order, parentId })
}

export function makeTwin(name: string, domain: Omit<TwinDomain, 'type'>, order: string, parentId: string | null = null): TwinObject {
  return createObject({ domain: { type: 'twin', ...domain }, name, order, parentId })
}

export function makeBin(name: string, order: string, parentId: string | null = null): BinObject {
  return createObject({ domain: { type: 'bin' }, name, order, parentId })
}

/** A clip's place among a track's others is its time, so its order key says nothing: every one has the same. */
export function makeClip(trackId: string, name: string, source: ClipSource, at: { start: number; duration: number; in?: number }, more: Partial<Omit<ClipDomain, 'type' | 'source' | 'start' | 'duration' | 'in'>> = {}): ClipObject {
  return createObject({
    domain: { type: 'clip', source, start: at.start, duration: at.duration, in: at.in ?? 0, speed: NORMAL, reversed: false, enabled: true, link: null, placement: NO_PLACEMENT, opacity: 1, blend: 'normal', gain: 0, ...more },
    name,
    order: firstOrder(),
    parentId: trackId,
  })
}

export const newLink = (): string => nid('link')

export function createFluxDocument(options: { sequence?: string; settings?: SequenceSettings } = {}): FluxPayload {
  return { tree: treeFromObjects(sequenceWithTracks(options.sequence ?? 'Sequence 1', options.settings ?? DEFAULT_SETTINGS, firstOrder())), extra: {} }
}

/* --------------------------------- reading --------------------------------- */

/** What is read of a tree many times a frame, worked out once and gone with the tree. */
interface Reading {
  sequences?: readonly SequenceObject[]
  media?: readonly MediaObject[]
  twins?: readonly TwinObject[]
  tracks: Map<string, readonly TrackObject[]>
  clips: Map<string, readonly ClipObject[]>
  lengths: Map<string, number>
  links: Map<string, ReadonlyMap<string, readonly ClipObject[]>>
  uses?: ReadonlyMap<string, readonly ClipObject[]>
}
const READINGS = new WeakMap<FluxTree, Reading>()
function reading(tree: FluxTree): Reading {
  let r = READINGS.get(tree)
  if (!r) READINGS.set(tree, (r = { tracks: new Map(), clips: new Map(), lengths: new Map(), links: new Map() }))
  return r
}

/** In the order of the project's panel: bins opened in place. */
function inOrder<T extends FluxObject>(tree: FluxTree, is: (o: FluxObject) => o is T): T[] {
  const out: T[] = []
  const visit = (parentId: string | null) => {
    for (const o of childrenOf(tree, parentId)) {
      if (is(o)) out.push(o)
      if (o.domain.type === 'bin') visit(o.id)
    }
  }
  visit(null)
  return out
}

export const sequencesOf = (tree: FluxTree): readonly SequenceObject[] => (reading(tree).sequences ??= inOrder(tree, isSequence))
export const mediaOf = (tree: FluxTree): readonly MediaObject[] => (reading(tree).media ??= inOrder(tree, isMedia))

export const twinsOf = (tree: FluxTree): readonly TwinObject[] => (reading(tree).twins ??= inOrder(tree, isTwin))

export const sequenceAt = (tree: FluxTree, id: string | null | undefined): SequenceObject | null => {
  const o = id ? tree.objects[id] : null
  return isSequence(o) ? o : null
}

/** A sequence's tracks from the bottom up: V1 first among the pictures, A1 first among the sounds. */
export function tracksOf(tree: FluxTree, sequenceId: string): readonly TrackObject[] {
  const { tracks } = reading(tree)
  let list = tracks.get(sequenceId)
  if (!list) tracks.set(sequenceId, (list = childrenOf(tree, sequenceId).filter(isTrack)))
  return list
}

export const tracksOfKind = (tree: FluxTree, sequenceId: string, kind: TrackKind): TrackObject[] => tracksOf(tree, sequenceId).filter((t) => t.domain.kind === kind)

/** `V2`, `A1`: where a track is among its kind. */
export function trackLabel(tree: FluxTree, track: TrackObject): string {
  const { kind } = track.domain
  return `${kind === 'video' ? 'V' : 'A'}${tracksOfKind(tree, track.parentId!, kind).findIndex((t) => t.id === track.id) + 1}`
}

/** A track's clips in order of time. */
export function clipsOf(tree: FluxTree, trackId: string): readonly ClipObject[] {
  const { clips } = reading(tree)
  let list = clips.get(trackId)
  if (!list) clips.set(trackId, (list = childrenOf(tree, trackId).filter(isClip).sort((a, b) => a.domain.start - b.domain.start || (a.id < b.id ? -1 : 1))))
  return list
}

export const endOf = (c: ClipObject): number => c.domain.start + c.domain.duration

/** Where in a track's clips the first is that ends after a frame. */
export function firstEnding(list: readonly ClipObject[], frame: number): number {
  let lo = 0
  let hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (endOf(list[mid]) <= frame) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** The clip on a track at a frame. */
export function clipAt(tree: FluxTree, trackId: string, frame: number): ClipObject | null {
  const list = clipsOf(tree, trackId)
  const c = list[firstEnding(list, frame)]
  return c && c.domain.start <= frame ? c : null
}

export function allClips(tree: FluxTree, sequenceId: string): ClipObject[] {
  return tracksOf(tree, sequenceId).flatMap((t) => clipsOf(tree, t.id))
}

export const trackOf = (tree: FluxTree, clip: ClipObject): TrackObject => tree.objects[clip.parentId!] as TrackObject
export function sequenceOf(tree: FluxTree, o: FluxObject): SequenceObject | null {
  return isSequence(o) ? o : (ancestorsOf(tree, o.id).find(isSequence) ?? null)
}

/** A sequence is as long as its last clip. */
export function sequenceLength(tree: FluxTree, sequenceId: string): number {
  const { lengths } = reading(tree)
  let length = lengths.get(sequenceId)
  if (length === undefined) {
    length = 0
    for (const t of tracksOf(tree, sequenceId)) {
      const list = clipsOf(tree, t.id)
      if (list.length) length = Math.max(length, endOf(list[list.length - 1]))
    }
    lengths.set(sequenceId, length)
  }
  return length
}

/** Things by what they say, in the order they come in. */
function gathered<T>(list: Iterable<T>, by: (t: T) => string | null): Map<string, T[]> {
  const out = new Map<string, T[]>()
  for (const t of list) {
    const key = by(t)
    const there = key === null ? undefined : out.get(key)
    if (there) there.push(t)
    else if (key !== null) out.set(key, [t])
  }
  return out
}

/** Every clip that goes with this one, itself among them: only itself when it is linked to none. */
export function linkedWith(tree: FluxTree, clip: ClipObject): readonly ClipObject[] {
  const { link } = clip.domain
  const track = link ? tree.objects[clip.parentId!] : null
  if (!link || !track?.parentId) return [clip]
  const { links } = reading(tree)
  let there = links.get(track.parentId)
  if (!there) links.set(track.parentId, (there = gathered(allClips(tree, track.parentId), (c) => c.domain.link)))
  return there.get(link) ?? [clip]
}

/* ------------------------------ source time ------------------------------- */

/** How many frames of a sequence a source fills. An image fills any number, and so does what is drawn. */
export function sourceLength(tree: FluxTree, source: ClipSource, at: Rate): number {
  if (source.kind === 'sequence') {
    const s = sequenceAt(tree, source.sequenceId)
    return s ? convertFrames(sequenceLength(tree, s.id), s.domain.rate, at, Math.floor) : 0
  }
  if (source.kind === 'graphic') return Infinity
  if (source.kind === 'twin') return isTwin(tree.objects[source.twinId]) ? Infinity : 0
  const m = tree.objects[source.mediaId]
  if (!isMedia(m)) return 0
  return m.domain.kind === 'image' ? Infinity : Math.max(1, framesInMicros(m.domain.file.durationUs, at))
}

/** Where in the source a clip's k-th frame is, in frames of its sequence. */
export function sourceFrame(d: ClipDomain, k: number): number {
  return Math.max(0, propertyAt(d, 'time', k))
}

/** How many more frames of its source a clip could show: before its first and after its last. For an image, as many as one likes. */
export function handles(tree: FluxTree, clip: ClipObject): { head: number; tail: number } {
  const d = clip.domain
  const s = sequenceOf(tree, clip)
  const length = s ? sourceLength(tree, d.source, s.domain.rate) : 0
  // one that goes as its keys say stands still before the first and after the last
  if (length === Infinity || isRemapped(d)) return { head: Infinity, tail: Infinity }
  const before = Math.floor(d.in / d.speed.num)
  const after = Math.max(0, Math.floor((length * d.speed.den - d.in) / d.speed.num) - d.duration)
  return d.reversed ? { head: after, tail: before } : { head: before, tail: after }
}

/** A clip with its first or last frame moved, showing the same source at every frame it keeps. Not checked against anything. */
export function withEdge(clip: ClipObject, edge: 'head' | 'tail', by: number): ClipObject {
  const d = clip.domain
  const duration = d.duration + (edge === 'head' ? -by : by)
  const start = edge === 'head' ? d.start + by : d.start
  // the end of the clip that the source's earlier frames are at is the one that moves `in`
  const moved = edge === 'head' ? !d.reversed : d.reversed
  const at = moved ? d.in + (edge === 'head' ? by : -by) * d.speed.num : d.in
  // its movement stays where it was in the sequence: the keys are counted from the first frame, and that moved
  return { ...clip, domain: { ...withShift(d, edge === 'head' ? -by : 0), start, duration, in: Math.max(0, at) } }
}

/** Whether putting a sequence in another would put it inside itself. */
export function wouldNest(tree: FluxTree, child: string, into: string): boolean {
  const seen = new Set<string>()
  const holds = (id: string): boolean => {
    if (id === into) return true
    if (seen.has(id)) return false
    seen.add(id)
    return allClips(tree, id).some((c) => c.domain.source.kind === 'sequence' && holds(c.domain.source.sequenceId))
  }
  return holds(child)
}

/** The thing of the project a source is, by id; null for a graphic, which is its own. */
export const sourceId = (s: ClipSource): string | null => (s.kind === 'media' ? s.mediaId : s.kind === 'sequence' ? s.sequenceId : s.kind === 'twin' ? s.twinId : null)
/** Whether there is something to show or play: a graphic always has it. */
export const hasSource = (tree: FluxTree, s: ClipSource): boolean => s.kind === 'graphic' || !!sourceOf(tree, s)

/** What a clip's source is, when it is still in the project. */
export function sourceOf(tree: FluxTree, source: ClipSource): MediaObject | SequenceObject | TwinObject | null {
  const id = sourceId(source)
  const o = id ? tree.objects[id] : null
  return isMedia(o) || isSequence(o) || isTwin(o) ? o : null
}

/** The clips a source is used by, in every sequence. */
export function usesOf(tree: FluxTree, id: string): readonly ClipObject[] {
  const r = reading(tree)
  r.uses ??= gathered(Object.values(tree.objects).filter(isClip), (c) => sourceId(c.domain.source))
  return r.uses.get(id) ?? []
}

/** What a source gives a track of each kind. */
export function givesKinds(tree: FluxTree, source: ClipSource): { video: boolean; audio: boolean } {
  if (source.kind === 'graphic') return { video: true, audio: false }
  const o = sourceOf(tree, source)
  if (!o) return { video: false, audio: false }
  if (isTwin(o)) return { video: true, audio: false }
  if (isMedia(o)) return { video: o.domain.kind !== 'audio', audio: o.domain.kind !== 'image' && !!o.domain.file.audio }
  return { video: tracksOfKind(tree, o.id, 'video').length > 0, audio: tracksOfKind(tree, o.id, 'audio').some((t) => clipsOf(tree, t.id).length > 0) }
}

/** A key after everything a bin, or the project itself, holds. */
export const lastIn = (tree: FluxTree, parentId: string | null): string => nextOrderIn(tree, parentId)

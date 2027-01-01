import { nid } from '@/lib/id'
import { removeMany, updateObjects } from '../../../object/tree'
import { orderBetween } from '../../../object/node'
import { allClips, clipAt, clipsOf, endOf, hasSource, lastIn, linkedWith, makeBin, makeMedia, makeTrack, mediaOf, sequenceAt, sequencesOf, sequenceWithTracks, sourceLength, sourceOf, STILL_SECONDS, tracksOf, tracksOfKind, usesOf, wouldNest, type SequenceSettings } from '../model/document'
import {
  changeClips,
  closeGap,
  cutAt,
  cutsOf,
  extractRange,
  gapAt,
  liftRange,
  moveClips,
  pasteClips,
  placeSource,
  removeClips,
  resolvePoints,
  roll,
  setLinked,
  setSequence,
  setSpeed,
  slide,
  slip,
  trim,
  trimToFrame,
  type Copied,
  type Edge,
  type Edited,
  type PlaceMode,
  type SequenceChange,
} from '../model/edits'
import { letGo, loose } from '../model/nest'
import { batch, patchBetween, updateIn } from '../model/patch'
import { framesToSeconds, nominal, sameRate, secondsToFrame, type Rate } from '../model/time'
import { isBin, isMedia, isSequence, isTrack, isTwin, type ClipDomain, type ClipObject, type ClipSource, type FluxObject, type MarkerColor, type Placement, type SequenceDomain, type SequenceMarker, type Speed, type TrackKind, type TrackObject } from '../model/types'
import { ImportError } from '../media/library'
import { ProbeError } from '../media/probe'
import { numberedRuns, numberOf, packStills } from '../media/stills'
import type { FluxEditor } from './editor'
import { setValues } from './motion'
import type { FluxTool } from './tools'
import type { FluxStep } from './words'

/** What the keys, the menus and the panels ask of a project (30.4, 30.5), on what is selected and where the playhead is. */

const open = (e: FluxEditor) => (e.payload && e.sequenceId ? { tree: e.payload.tree, id: e.sequenceId } : null)
const linked = (e: FluxEditor) => e.preferences.linked

/* ---------------------------------- clips ---------------------------------- */

/** Cut at the playhead: the clips selected that are there, else the ones on the tracks a source goes on; `all` for every open track. */
export function splitAtPlayhead(e: FluxEditor, all = false): boolean {
  const o = open(e)
  if (!o) return false
  const inside = (c: ClipObject | null): c is ClipObject => !!c && c.domain.start < e.frame && endOf(c) > e.frame
  if (all) return e.edit(cutAt(o.tree, o.id, e.frame), 'split')
  const chosen = e.selection().filter(inside)
  const ids = (chosen.length ? chosen : [e.targets.video, e.targets.audio].flatMap((t) => (t && !e.isLocked(t) ? [clipAt(o.tree, t, e.frame)] : [])).filter(inside)).map((c) => c.id)
  return ids.length ? e.edit(cutAt(o.tree, o.id, e.frame, ids, linked(e)), 'split') : (e.say('refused.nothing'), false)
}

export function deleteSelection(e: FluxEditor, ripple = false): boolean {
  const o = open(e)
  if (!o) return false
  if (e.gap) return e.edit(closeGap(o.tree, o.id, e.gap.trackId, e.gap.frame), 'closeGap')
  return e.selected.size > 0 && e.edit(removeClips(o.tree, o.id, e.selected, ripple, linked(e)), ripple ? 'rippleDelete' : 'remove')
}

/** Close the hole the playhead is in, on the first track that has one. */
export function closeGapHere(e: FluxEditor): boolean {
  const o = open(e)
  if (!o) return false
  if (e.gap) return deleteSelection(e, true)
  const track = [e.targets.video, e.targets.audio].find((t) => t && gapAt(o.tree, t, e.frame))
  return track ? e.edit(closeGap(o.tree, o.id, track, e.frame), 'closeGap') : (e.say('refused.nothing'), false)
}

/** Take off what is before or after the playhead, of the clip there, and close up. */
export function trimHere(e: FluxEditor, edge: Edge): boolean {
  const o = open(e)
  if (!o) return false
  const under = (c: ClipObject | null | undefined) => !!c && c.domain.start < e.frame && endOf(c) > e.frame
  const clip = e.selection().find(under) ?? [e.targets.video, e.targets.audio].map((t) => (t ? clipAt(o.tree, t, e.frame) : null)).find(under)
  if (!clip) return e.say('refused.nothing'), false
  const at = clip.domain.start
  const done = e.edit(trimToFrame(o.tree, o.id, clip.id, edge, e.frame, linked(e)), 'ripple')
  // what was at the playhead is still at it
  if (done && edge === 'head') e.goTo(at)
  return done
}

export type TrimKind = 'trim' | 'ripple' | 'roll' | 'slip' | 'slide'

export function trimBy(e: FluxEditor, kind: TrimKind, clipId: string, edge: Edge, by: number): Edited {
  const o = open(e)
  if (!o) return { ok: false, reason: 'nothing' }
  switch (kind) {
    case 'slip':
      return slip(o.tree, o.id, clipId, by, linked(e))
    case 'slide':
      return slide(o.tree, o.id, clipId, by, linked(e))
    case 'roll':
      return roll(o.tree, o.id, clipId, edge, by, linked(e))
    default:
      return trim(o.tree, o.id, clipId, edge, by, { ripple: kind === 'ripple', linked: linked(e) })
  }
}

/** Move what is selected some frames, over what is there. */
export function nudge(e: FluxEditor, by: number): boolean {
  const o = open(e)
  return !!o && e.selected.size > 0 && e.edit(moveClips(o.tree, o.id, e.selected, by, { linked: linked(e) }), 'move')
}

export function duplicate(e: FluxEditor): boolean {
  const o = open(e)
  const chosen = e.selection()
  if (!o || !chosen.length) return false
  const span = Math.max(...chosen.map(endOf)) - chosen[0].domain.start
  return e.edit(moveClips(o.tree, o.id, e.selected, span, { copy: true, mode: 'insert', linked: linked(e) }), 'duplicate', { select: true })
}

export function toggleLink(e: FluxEditor): boolean {
  const o = open(e)
  const chosen = e.selection()
  if (!o || !chosen.length) return false
  const together = chosen.some((c) => linkedWith(o.tree, c).length > 1)
  return e.edit(setLinked(o.tree, o.id, e.selected, !together), together ? 'unlink' : 'link')
}

export function toggleEnabled(e: FluxEditor): boolean {
  const on = !e.selection().every((c) => c.domain.enabled)
  return change(e, 'enable', (d) => ({ ...d, enabled: on }))
}

/** Change what the selected clips say of themselves: `merge` for a field being dragged. */
export function change(e: FluxEditor, step: FluxStep, to: (d: ClipDomain) => ClipDomain, options: { merge?: string; linked?: boolean; ids?: readonly string[] } = {}): boolean {
  const o = open(e)
  const ids = options.ids ?? [...e.selected]
  if (!o || !ids.length) return false
  const done = changeClips(o.tree, o.id, ids, (c) => ({ ...c, domain: to(c.domain) }), options.linked ?? linked(e))
  return done.ok ? e.apply(done.patch, step, options.merge) : (done.reason !== 'nothing' && e.say(`refused.${done.reason}`), false)
}

/** Place clips: a property that moves gets a key where the playhead is. */
export const place = (e: FluxEditor, to: Partial<Placement>, ids?: readonly string[]): boolean => setValues(e, 'placement', to as Record<string, number>, ids)

export function renameObject(e: FluxEditor, id: string, name: string): boolean {
  const o = e.payload?.tree.objects[id]
  const to = name.trim()
  if (!o || !e.payload || (!to && !isTrack(o)) || to === o.name) return false
  return e.apply(updateIn(e.payload.tree, [{ ...o, name: to }]), 'rename')
}

export function retime(e: FluxEditor, speed: Speed, options: { reversed?: boolean; ripple?: boolean } = {}): boolean {
  const o = open(e)
  return !!o && e.selected.size > 0 && e.edit(setSpeed(o.tree, o.id, e.selected, speed, { ...options, linked: linked(e) }), 'speed')
}

/* -------------------------------- the clipboard -------------------------------- */

/** Kept for the page, and not in the system's: a clip means something only here. */
let copied: { projectId: string; rate: Rate; clips: Copied[] } | null = null

export function copy(e: FluxEditor): boolean {
  const o = open(e)
  const chosen = e.selection()
  if (!o || !chosen.length) return false
  const ids = new Set(chosen.flatMap((c) => [c.id, ...(linked(e) ? linkedWith(o.tree, c).map((m) => m.id) : [])]))
  copied = {
    projectId: e.documentId ?? '',
    rate: sequenceAt(o.tree, o.id)!.domain.rate,
    clips: allClips(o.tree, o.id)
      .filter((c) => ids.has(c.id))
      .map((clip) => {
        const track = o.tree.objects[clip.parentId!] as TrackObject
        return { clip, kind: track.domain.kind, lane: tracksOfKind(o.tree, o.id, track.domain.kind).findIndex((t) => t.id === track.id), ...(clip.domain.parent ? { loose: loose(o.tree, clip) } : {}) }
      }),
  }
  return true
}

export const canPaste = (e: FluxEditor): boolean => !!copied && copied.projectId === e.documentId

export function paste(e: FluxEditor, mode: PlaceMode = 'overwrite'): boolean {
  const o = open(e)
  if (!o || !copied) return false
  // the files of another project are not in this one
  if (!canPaste(e)) return e.say('otherProject'), false
  const from = copied.clips.filter(({ clip }) => hasSource(o.tree, clip.domain.source))
  const done = pasteClips(o.tree, o.id, from, e.frame, mode, copied.rate)
  if (!e.edit(done, 'paste', { select: true })) return false
  e.goTo(Math.max(...e.selection().map(endOf)))
  return true
}

/* ------------------------------ from a source ------------------------------ */

const marksOf = (e: FluxEditor, source: ClipSource): { in: number | null; out: number | null } => {
  const o = open(e)
  const s = o && sourceOf(o.tree, source)
  const rate = e.sequence?.domain.rate
  if (!s || !rate) return { in: null, out: null }
  if (!isMedia(s)) return { in: null, out: null }
  const at = (us: number | null) => (us === null ? null : secondsToFrame(us / 1e6 + 1e-4, rate))
  return { in: at(s.domain.marks.inUs), out: at(s.domain.marks.outUs) }
}
export const sourceMarks = (e: FluxEditor) => (e.source ? marksOf(e, e.source.of) : { in: null, out: null })

/** Put a source in the sequence. `at` puts it there, whatever is marked in the sequence; `tracks` on those tracks. */
export function putSource(e: FluxEditor, source: ClipSource, mode: PlaceMode, options: { at?: number; tracks?: { video: string | null; audio: string | null }; fit?: boolean } = {}): boolean {
  const o = open(e)
  const sequence = e.sequence
  const from = o && sourceOf(o.tree, source)
  if (!o || !sequence || !from) return false
  if (isSequence(from) && wouldNest(o.tree, from.id, o.id)) return e.say('refused.cycle'), false
  const marks = marksOf(e, source)
  const length = sourceLength(o.tree, source, sequence.domain.rate)
  const still = length === Infinity
  const range = options.at === undefined ? sequence.domain.range : { in: options.at, out: null }
  const points = resolvePoints(
    { sourceIn: marks.in, sourceOut: marks.out ?? (still && (range.in === null || range.out === null) ? secondsToFrame(STILL_SECONDS, sequence.domain.rate) : null), sourceLength: length, recordIn: range.in, recordOut: range.out, playhead: e.frame },
    options.fit,
  )
  if (typeof points === 'string') return e.say(`refused.${points}`), false
  const empty = !allClips(o.tree, o.id).length
  const name = from.name.replace(/\.[a-z0-9]{2,5}$/i, '')
  if (!e.edit(placeSource(o.tree, o.id, source, name, points, options.tracks ?? e.targets, mode), mode, { select: true })) return false
  if (options.at === undefined) e.goTo(points.at + points.duration)
  const v = isMedia(from) && from.domain.kind === 'video' ? from.domain.file.video : null
  // the first film put in a new sequence is what it is made for, more often than not: offered, and not done unasked
  if (empty && v && (v.width !== sequence.domain.width || v.height !== sequence.domain.height || (v.rate && !sameRate(v.rate, sequence.domain.rate)))) e.say('mismatch', from.id)
  return true
}

export function putFromMonitor(e: FluxEditor, mode: PlaceMode, fit = false): boolean {
  if (!e.source) return e.say('noSource'), false
  const { range } = e.sequence?.domain ?? { range: { in: null, out: null } }
  const marks = sourceMarks(e)
  // four points are marked and the lengths differ: the speed gives way
  return putSource(e, e.source.of, mode, { fit: fit || (marks.in !== null && marks.out !== null && range.in !== null && range.out !== null) })
}

/** Make a sequence what a source is. */
export function conformTo(e: FluxEditor, mediaId: string): boolean {
  const m = e.payload?.tree.objects[mediaId]
  const v = isMedia(m) ? m.domain.file.video : null
  if (!v || !e.sequence) return false
  const settings: SequenceChange = { width: v.width, height: v.height, ...(v.rate ? { rate: v.rate } : {}) }
  return changeSequence(e, e.sequence.id, settings)
}

/* ------------------------------ marks and markers ------------------------------ */

export function mark(e: FluxEditor, which: 'in' | 'out' | 'clear'): boolean {
  const p = e.payload
  const s = e.sequence
  if (!p || !s) return false
  if (e.focus === 'source' && e.source) {
    const m = sourceOf(p.tree, e.source.of)
    if (!isMedia(m)) return e.say('markSequence'), false
    const us = Math.round(framesToSeconds(e.source.frame + (which === 'out' ? 1 : 0), s.domain.rate) * 1e6)
    const { inUs, outUs } = m.domain.marks
    const marks = which === 'clear' ? { inUs: null, outUs: null } : which === 'in' ? { inUs: us, outUs: outUs !== null && outUs <= us ? null : outUs } : { inUs: inUs !== null && inUs >= us ? null : inUs, outUs: us }
    return e.apply(updateIn(p.tree, [{ ...m, domain: { ...m.domain, marks } }]), 'marks')
  }
  const { range } = s.domain
  const at = e.frame + (which === 'out' ? 1 : 0)
  const next = which === 'clear' ? { in: null, out: null } : which === 'in' ? { in: at, out: range.out !== null && range.out <= at ? null : range.out } : { in: range.in !== null && range.in >= at ? null : range.in, out: at }
  return setDomain(e, s.id, { range: next }, 'marks')
}

/** Mark what is selected, or the clip at the playhead. */
export function markClip(e: FluxEditor): boolean {
  const o = open(e)
  const here = o && [e.targets.video, e.targets.audio].map((t) => t && clipAt(o.tree, t, e.frame)).find((c) => c)
  const clips = e.selected.size ? e.selection() : here ? [here] : []
  return clips.length > 0 && setDomain(e, e.sequenceId!, { range: { in: Math.min(...clips.map((c) => c.domain.start)), out: Math.max(...clips.map(endOf)) } }, 'marks')
}

export function liftMarked(e: FluxEditor, close: boolean): boolean {
  const o = open(e)
  const range = e.sequence?.domain.range
  if (!o || range?.in == null || range.out === null) return e.say('noRange'), false
  const tracks = [e.targets.video, e.targets.audio].filter((t): t is string => !!t)
  const [from, to] = [range.in, range.out]
  const done = e.edit(close ? extractRange(o.tree, o.id, from, to) : liftRange(o.tree, o.id, from, to, tracks), close ? 'extract' : 'lift')
  if (done) e.goTo(from)
  return done
}

function setDomain(e: FluxEditor, id: string, change: Partial<SequenceDomain>, step: FluxStep, merge?: string): boolean {
  const s = e.payload?.tree.objects[id]
  return isSequence(s) && e.apply(updateIn(e.payload!.tree, [{ ...s, domain: { ...s.domain, ...change } }]), step, merge)
}

export function addMarker(e: FluxEditor, name = ''): boolean {
  const s = e.sequence
  if (!s) return false
  if (s.domain.markers.some((m) => m.at === e.frame)) return false
  return setDomain(e, s.id, { markers: [...s.domain.markers, { id: nid('mark'), at: e.frame, name, color: 'blue' as MarkerColor }].sort((a, b) => a.at - b.at) }, 'marker')
}

export const changeMarker = (e: FluxEditor, id: string, to: Partial<Omit<SequenceMarker, 'id'>> | null): boolean =>
  !!e.sequence && setDomain(e, e.sequence.id, { markers: e.sequence.domain.markers.flatMap((m) => (m.id !== id ? [m] : to ? [{ ...m, ...to }] : [])).sort((a, b) => a.at - b.at) }, 'marker', to ? `marker.${id}` : undefined)

/** Go to the cut before or after the playhead, on the tracks a source goes on, or on all of them. */
export function toCut(e: FluxEditor, by: 1 | -1, all = false): void {
  const o = open(e)
  if (!o) return
  const tracks = new Set([e.targets.video, e.targets.audio].filter((t): t is string => !!t))
  step(e, cutsOf(o.tree, o.id, all || !tracks.size ? undefined : tracks), by)
}

export function toMarker(e: FluxEditor, by: 1 | -1): void {
  step(e, (e.sequence?.domain.markers ?? []).map((m) => m.at), by)
}

function step(e: FluxEditor, stops: readonly number[], by: 1 | -1): void {
  const to = by > 0 ? stops.find((f) => f > e.frame) : [...stops].reverse().find((f) => f < e.frame)
  if (to !== undefined) e.goTo(to), e.reveal(to)
}

/* --------------------------------- tracks --------------------------------- */

export function addTrack(e: FluxEditor, kind: TrackKind): boolean {
  const o = open(e)
  return !!o && e.apply({ op: 'insert', objects: [makeTrack(o.id, kind, orderBetween(tracksOf(o.tree, o.id).reduce<string | null>((m, t) => (m === null || t.order > m ? t.order : m), null), null))] }, 'addTrack')
}

export function deleteTrack(e: FluxEditor, id: string): boolean {
  const o = open(e)
  const t = o?.tree.objects[id]
  if (!o || !isTrack(t)) return false
  if (t.flags.locked) return e.say('refused.locked'), false
  // there is always one of each to put something on
  if (tracksOfKind(o.tree, o.id, t.domain.kind).length < 2) return e.say('lastTrack'), false
  const clips = clipsOf(o.tree, id)
  return e.apply(batch([updateIn(o.tree, letGo(o.tree, o.id, new Set(clips.map((c) => c.id)))), { op: 'remove', objects: [t, ...clips] }]), 'deleteTrack')
}

/** Put a track where another of its kind is: that one, and those between, make room. */
export function placeTrack(e: FluxEditor, id: string, where: string): boolean {
  const o = open(e)
  const t = o?.tree.objects[id]
  if (!o || !isTrack(t) || id === where) return false
  const all = tracksOfKind(o.tree, o.id, t.domain.kind)
  const to = all.findIndex((x) => x.id === where)
  if (to < 0) return false
  const others = all.filter((x) => x.id !== id)
  return e.apply(updateIn(o.tree, [{ ...t, order: orderBetween(others[to - 1]?.order ?? null, others[to]?.order ?? null) }]), 'track')
}

/** One place up or down, as they are seen: the pictures over one another, the sounds under them. */
export function moveTrack(e: FluxEditor, id: string, way: 'up' | 'down'): boolean {
  const beside = trackBeside(e, id, way)
  return !!beside && placeTrack(e, id, beside)
}
export function trackBeside(e: FluxEditor, id: string, way: 'up' | 'down'): string | null {
  const o = open(e)
  const t = o?.tree.objects[id]
  if (!o || !isTrack(t)) return null
  const all = tracksOfKind(o.tree, o.id, t.domain.kind)
  const by = (way === 'up') === (t.domain.kind === 'video') ? 1 : -1
  return all[all.findIndex((x) => x.id === id) + by]?.id ?? null
}

export function changeTrack(e: FluxEditor, id: string, what: 'hidden' | 'locked' | 'muted' | 'solo'): boolean {
  const t = e.payload?.tree.objects[id]
  if (!isTrack(t)) return false
  const next = what === 'hidden' || what === 'locked' ? { ...t, flags: { ...t.flags, [what]: !t.flags[what] } } : { ...t, domain: { ...t.domain, [what]: !t.domain[what] } }
  return e.apply(updateIn(e.payload!.tree, [next]), 'track')
}

/* ------------------------------ the project ------------------------------ */

/** Where new things go: the bin chosen, or the one the thing chosen is in. */
function binFor(e: FluxEditor): string | null {
  const [id] = [...e.chosen]
  const o = id ? e.payload?.tree.objects[id] : undefined
  return isBin(o) ? o.id : (o?.parentId ?? null)
}

function nextName(e: FluxEditor, base: string): string {
  const taken = new Set(Object.values(e.payload?.tree.objects ?? {}).map((o) => o.name))
  let n = 1
  while (taken.has(`${base} ${n}`)) n++
  return `${base} ${n}`
}

export function newSequence(e: FluxEditor, settings?: SequenceSettings, name = nextName(e, e.names.sequence)): string | null {
  const p = e.payload
  if (!p) return null
  const parent = binFor(e)
  const like = e.sequence?.domain
  const objects = sequenceWithTracks(name, settings ?? (like ? { width: like.width, height: like.height, rate: like.rate, dropFrame: like.dropFrame, sampleRate: like.sampleRate } : { width: 1920, height: 1080, rate: { num: 25, den: 1 } }), lastIn(p.tree, parent), parent)
  if (!e.apply({ op: 'insert', objects }, 'newSequence')) return null
  e.openSequence(objects[0].id)
  return objects[0].id
}

/** A sequence made at what a source is, with it in. */
export function sequenceFrom(e: FluxEditor, source: ClipSource): boolean {
  const o = e.payload && sourceOf(e.payload.tree, source)
  if (!o) return false
  const v = isMedia(o) && o.domain.kind === 'video' ? o.domain.file.video : null
  const settings = isSequence(o) ? o.domain : v ? { width: v.width, height: v.height, rate: v.rate ?? { num: 25, den: 1 } } : undefined
  if (!newSequence(e, settings, o.name.replace(/\.[a-z0-9]{2,5}$/i, ''))) return false
  return putSource(e, source, 'overwrite', { at: 0 })
}

export function changeSequence(e: FluxEditor, id: string, settings: SequenceChange): boolean {
  const p = e.payload
  const s = p?.tree.objects[id]
  if (!p || !isSequence(s)) return false
  const seconds = framesToSeconds(e.frame, s.domain.rate)
  if (!e.apply(setSequence(p.tree, id, settings), 'sequenceSettings')) return false
  if (id === e.sequenceId && settings.rate) e.goTo(secondsToFrame(seconds, settings.rate))
  return true
}

export function newBin(e: FluxEditor): string | null {
  const p = e.payload
  if (!p) return null
  const bin = makeBin(nextName(e, e.names.bin), lastIn(p.tree, binFor(e)), binFor(e))
  return e.apply({ op: 'insert', objects: [bin] }, 'bin') ? (e.choose([bin.id]), bin.id) : null
}

export function moveToBin(e: FluxEditor, ids: Iterable<string>, binId: string | null): boolean {
  const p = e.payload
  if (!p) return false
  const inside = (id: string | null): boolean => id !== null && (moving.has(id) || inside(p.tree.objects[id]?.parentId ?? null))
  const moving = new Set(ids)
  // a bin does not go in itself
  if (inside(binId)) return false
  let order = lastIn(p.tree, binId)
  const next: FluxObject[] = []
  for (const id of moving) {
    const o = p.tree.objects[id]
    if (!o || !(isBin(o) || isMedia(o) || isSequence(o) || isTwin(o)) || o.parentId === binId) continue
    next.push({ ...o, parentId: binId, order })
    order = orderBetween(order, null)
  }
  return next.length > 0 && e.apply(updateIn(p.tree, next), 'moveToBin')
}

/** What deleting things of the project would take off the sequences. */
export function usesOfAll(e: FluxEditor, ids: Iterable<string>): ClipObject[] {
  const p = e.payload
  if (!p) return []
  const gone = new Set(removeMany(p.tree, [...ids]).removed)
  return [...gone].flatMap((id) => usesOf(p.tree, id)).filter((c) => !gone.has(c.id))
}

/** Delete from the project, and with it the clips made of it. The files stay on the device: another project may use them. */
export function deleteItems(e: FluxEditor, ids: Iterable<string>): boolean {
  const p = e.payload
  if (!p) return false
  const list = [...ids].filter((id) => p.tree.objects[id])
  if (!list.length) return false
  const clips = usesOfAll(e, list)
  const gone = new Set(clips.map((c) => c.id))
  const left = clips.length ? sequencesOf(p.tree).flatMap((s) => letGo(p.tree, s.id, gone)) : []
  const { tree } = removeMany(left.length ? updateObjects(p.tree, left) : p.tree, [...list, ...gone])
  if (!sequencesOf(tree).length) return e.say('lastSequence'), false
  return e.apply(patchBetween(p.tree, tree), 'deleteItem')
}

/* ---------------------------------- files ---------------------------------- */

export interface ImportOutcome {
  added: string[]
  failed: { name: string; reason: string; detail: string }[]
}

/** Take files in, one after another. One already in the project is not put there twice. */
export async function importFiles(e: FluxEditor, files: readonly File[], register: (name: string, m: { hash: string; mimeType: string; bytes: number; width?: number; height?: number }) => string): Promise<ImportOutcome> {
  const out: ImportOutcome = { added: [], failed: [] }
  const parent = binFor(e)
  const objects: FluxObject[] = []
  for (const [done, file] of files.entries()) {
    e.importing = { name: file.name, done, total: files.length, part: 0 }
    e.touch(true)
    try {
      let said = 0
      const { kind, file: info } = await e.media.take(file, (part) => {
        if (part < 1 && part - said < 0.02) return
        said = part
        e.importing = { name: file.name, done, total: files.length, part }
        e.touch(true)
      })
      if (e.isDisposed) return out
      const p = e.payload!
      const same = [...mediaOf(p.tree), ...objects.filter(isMedia)].find((m) => m.domain.file.hash === info.hash)
      if (same) {
        out.added.push(same.id)
        continue
      }
      const assetId = register(file.name, { hash: info.hash, mimeType: info.mimeType, bytes: info.bytes, width: info.video?.width, height: info.video?.height })
      const last = objects[objects.length - 1]?.order ?? null
      const m = makeMedia(file.name, kind, info, assetId, last ? orderBetween(last, null) : lastIn(p.tree, parent), parent)
      objects.push(m)
      out.added.push(m.id)
      if (e.preferences.makeProxies) e.media.offerProxy(info, file.name)
    } catch (error) {
      out.failed.push({ name: file.name, reason: error instanceof ImportError ? error.reason : 'failed', detail: error instanceof ImportError ? error.detail : ((error as Error)?.message ?? '') })
    }
  }
  e.importing = null
  if (objects.length && !e.isDisposed) {
    // the bin may have been deleted meanwhile
    const there = parent === null || !!e.payload!.tree.objects[parent]
    e.apply({ op: 'insert', objects: there ? objects : objects.map((o) => ({ ...o, parentId: null })) }, 'importMedia')
  }
  e.choose(out.added)
  if (out.failed.length) e.say(`import.${out.failed[0].reason}`, out.failed.map((f) => f.name).join(', '))
  return out
}

/**
 * Numbered pictures as one film, at the rate of the sequence (30.12). A number
 * that is missing is said, and the picture before it is held in its place, so that
 * what comes after stays where it was rendered to be.
 */
export async function importNumbered(e: FluxEditor, files: readonly File[], register: Parameters<typeof importFiles>[2], called: (name: string, n: number) => string = (name) => name): Promise<ImportOutcome> {
  const [run] = numberedRuns(files)
  if (!run) return e.say('noNumbers'), { added: [], failed: [] }
  const rate = e.sequence?.domain.rate ?? { num: 25, den: 1 }
  const held = new Set(run.missing)
  const from = numberOf(run.files[0].name)
  const every = Array.from({ length: run.files.length + run.missing.length }, () => run.files[0])
  let last = run.files[0]
  let next = 0
  for (let i = 0; i < every.length; i++) every[i] = held.has(from + i) ? last : (last = run.files[next++])
  let packed: File
  try {
    packed = await packStills(every, rate, called(run.name, every.length))
  } catch (error) {
    e.say(`import.${error instanceof ProbeError ? error.reason : 'failed'}`, error instanceof ProbeError && error.detail ? error.detail : run.name)
    return { added: [], failed: [{ name: run.name, reason: 'format', detail: '' }] }
  }
  const out = await importFiles(e, [packed], register)
  if (!out.failed.length && run.missing.length) e.say('numbersMissing', String(run.missing.length))
  return out
}

/** The microseconds of a source its clips show, to the last. */
function usedOf(e: FluxEditor, mediaId: string): number {
  const p = e.payload!
  return Math.max(0, ...usesOf(p.tree, mediaId).map((c) => {
    const s = p.tree.objects[p.tree.objects[c.parentId!]!.parentId!]
    const { in: at, duration, speed } = c.domain
    return isSequence(s) ? framesToSeconds((at + duration * speed.num) / speed.den, s.domain.rate) * 1e6 : 0
  }))
}

/**
 * Say which file a source is. The very one comes back as it was; another version
 * of it — graded, or saved again — takes its place when it is as long as what is
 * used of it.
 */
export async function relink(e: FluxEditor, mediaId: string, file: File, mayChange = true): Promise<boolean> {
  const m = e.payload?.tree.objects[mediaId]
  if (!isMedia(m)) return false
  e.importing = { name: file.name, done: 0, total: 1, part: 0 }
  e.touch(true)
  try {
    const { kind, file: info } = await e.media.take(file, (part) => {
      e.importing = { name: file.name, done: 0, total: 1, part }
      e.touch(true)
    })
    e.importing = null
    const now = e.payload?.tree.objects[mediaId]
    if (e.isDisposed || !isMedia(now)) return false
    if (info.hash === now.domain.file.hash) return e.say('relinked', now.name), true
    // the same film is only found again; another one changes the project, which not everybody may
    if (!mayChange) return e.say('relinkSame', now.name), false
    if (kind !== now.domain.kind) return e.say('relinkKind', file.name), false
    // half a frame is rounding, and not a shorter film
    if (kind !== 'image' && info.durationUs + 20_000 < usedOf(e, mediaId)) return e.say('relinkShort', file.name), false
    const done = e.apply(updateIn(e.payload!.tree, [{ ...now, domain: { ...now.domain, file: info } }]), 'relink')
    if (done) e.say('relinkedOther', file.name)
    return done
  } catch (error) {
    e.importing = null
    e.say(`import.${error instanceof ImportError ? error.reason : 'failed'}`, file.name)
    return false
  }
}

/** A fifth of a second: what a step with Shift is. */
export const bigStep = (e: FluxEditor): number => (e.sequence ? Math.max(1, Math.round(nominal(e.sequence.domain.rate) / 5)) : 5)

/* ------------------------------- by the keys ------------------------------- */

/** Select one clip and bring it into view, with the playhead at its start when it is not in it. */
function land(e: FluxEditor, clip: ClipObject | null | undefined): void {
  if (!clip) return
  e.select([clip.id])
  if (e.frame < clip.domain.start || e.frame >= endOf(clip)) e.goTo(clip.domain.start)
  e.reveal(e.frame)
}

/** The clip after or before the one selected, on its track; with none selected, the one at the playhead. */
export function selectBeside(e: FluxEditor, by: 1 | -1): void {
  const o = open(e)
  if (!o) return
  const [from] = e.selection()
  const track = from?.parentId ?? e.targets.video ?? e.targets.audio
  if (!track) return
  const clips = clipsOf(o.tree, track)
  const at = from ? clips.indexOf(from) + by : clips.findIndex((c) => endOf(c) > e.frame)
  land(e, clips[at])
}

/** The clip at the playhead on the track shown over this one, or under it: the next that has one there. */
export function selectAcross(e: FluxEditor, by: 1 | -1): void {
  const o = open(e)
  if (!o) return
  const rows = [...tracksOfKind(o.tree, o.id, 'video').reverse(), ...tracksOfKind(o.tree, o.id, 'audio')]
  const [from] = e.selection()
  const track = from?.parentId ?? e.targets.video
  for (let i = rows.findIndex((t) => t.id === track) - by; rows[i]; i -= by) {
    const clip = clipAt(o.tree, rows[i].id, e.frame)
    if (clip) return land(e, clip)
  }
}

/* -------------------------------- precisely -------------------------------- */

const TRIMS: readonly FluxTool[] = ['ripple', 'roll', 'slip', 'slide']
/** The trim the numbers of the precise edit are for: the tool in hand, or a plain one. */
export const trimKind = (e: FluxEditor): TrimKind => (TRIMS.includes(e.tool) ? (e.tool as TrimKind) : 'trim')

/** Show what a trim of so many frames would do, before it is done; none, and nothing is proposed. */
export function propose(e: FluxEditor, by: number): void {
  const point = e.editPoint
  if (!point || !by) return void e.setPreview(null)
  const kind = trimKind(e)
  e.tryOut(trimBy(e, kind, point.clipId, point.edge, by), kind, point.clipId, by)
  e.touch()
}

export function applyProposed(e: FluxEditor): boolean {
  const [f, point] = [e.feedback, e.editPoint]
  if (!f || !point || !f.asked) return false
  const kind = trimKind(e)
  return e.edit(trimBy(e, kind, point.clipId, point.edge, f.asked), kind)
}

import { newObjectId } from '../../../object/node.js'
import { reverseKeys } from './animate.js'
import { allClips, clipsOf, endOf, givesKinds, handles, linkedWith, makeClip, MAX_SPEED, newLink, NO_PLACEMENT, NORMAL, sequenceAt, sequenceLength, sourceLength, tracksOf, tracksOfKind, withEdge, wouldNest } from './document.js'
import { Draft, Refused, type Refusal } from './draft.js'
import { scaleTo, sizeOf } from './evaluate.js'
import type { Transition } from './look.js'
import { isRemapped, keysOf, propertyAt, remap, withKeys, withStretch } from './properties.js'
import { batch, updateIn, type FluxPatch } from './patch.js'
import { canDrop, convertFrames, sameRate, type Rate } from './time.js'
import { isClip, isTrack, type ClipDomain, type ClipObject, type ClipSource, type FluxTree, type SequenceDomain, type Speed, type TrackObject } from './types.js'

export type { Refusal } from './draft.js'

/**
 * The editing verbs (30.5), each a pure function of the timeline: what it would
 * do as one patch, how far it could really go, and the tracks a ripple left in
 * place — or why it cannot be done. A drag asks again at every move and shows the
 * answer; letting go applies the last one. `draft.ts` has the rules they share.
 */

export interface Done {
  ok: true
  patch: FluxPatch
  /** How many frames it went, of the ones asked for. */
  by: number
  held: readonly string[]
  /** The clips it is about, after it. */
  clips: readonly string[]
}
export type Edited = Done | { ok: false; reason: Refusal }

function edit(tree: FluxTree, sequenceId: string, run: (d: Draft) => { by?: number; clips?: readonly string[] } | void): Edited {
  try {
    const d = new Draft(tree, sequenceId)
    const said = run(d) ?? {}
    const patch = d.patch()
    return patch ? { ok: true, patch, by: said.by ?? 0, held: [...d.held], clips: said.clips ?? [] } : { ok: false, reason: 'nothing' }
  } catch (e) {
    if (e instanceof Refused) return { ok: false, reason: e.reason }
    throw e
  }
}

const clampTo = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v)) + 0

/** The clips asked for and the ones linked to them, refusing what is on a locked track. */
function chosen(d: Draft, ids: Iterable<string>, linked: boolean): ClipObject[] {
  const out = new Map<string, ClipObject>()
  for (const id of ids) {
    const c = d.get(id)
    if (!c) continue
    if (d.locked(c.parentId!)) throw new Refused('locked')
    out.set(id, c)
    if (linked) for (const m of linkedWith(d.tree, c)) if (!d.locked(m.parentId!)) out.set(m.id, d.get(m.id) ?? m)
  }
  if (!out.size) throw new Refused('nothing')
  return [...out.values()]
}

/* ---------------------------------- cuts ---------------------------------- */

/** Cut what is at a frame: the clips named and their linked ones, or everything on the open tracks. */
export const cutAt = (tree: FluxTree, sequenceId: string, frame: number, ids: Iterable<string> | null = null, linked = true): Edited =>
  edit(tree, sequenceId, (d) => ({ clips: d.cut(frame, ids && new Set(chosen(d, ids, linked).map((c) => c.id))).map((c) => c.id) }))

/** Join stretches that touch or overlap. */
function merged(ranges: readonly (readonly [number, number])[]): [number, number][] {
  const out: [number, number][] = []
  for (const [a, b] of [...ranges].sort((x, y) => x[0] - y[0])) {
    const last = out[out.length - 1]
    if (last && a <= last[1]) last[1] = Math.max(last[1], b)
    else out.push([a, b])
  }
  return out
}

/** Take clips off. `ripple` closes the time each was in, from the last to the first. */
export const removeClips = (tree: FluxTree, sequenceId: string, ids: Iterable<string>, ripple = false, linked = true): Edited =>
  edit(tree, sequenceId, (d) => {
    const gone = chosen(d, ids, linked)
    d.drop(...gone.map((c) => c.id))
    if (ripple) for (const [a, b] of merged(gone.map((c) => [c.domain.start, endOf(c)] as const)).reverse()) d.ripple(b, a - b)
  })

/** Lift: leave nothing between two frames of some tracks, and the hole where it was. */
export const liftRange = (tree: FluxTree, sequenceId: string, from: number, to: number, tracks: Iterable<string>): Edited =>
  edit(tree, sequenceId, (d) => d.clear([...tracks].filter((t) => !d.locked(t)), from, to))

/** Extract: take the time itself out, of every open track. */
export const extractRange = (tree: FluxTree, sequenceId: string, from: number, to: number): Edited =>
  edit(tree, sequenceId, (d) => {
    d.clear(d.open.map((t) => t.id), from, to)
    d.ripple(to, from - to)
  })

/** The hole a frame of a track is in: from the clip before it to the one after. Null when there is none, or nothing after. */
export function gapAt(tree: FluxTree, trackId: string, frame: number): { from: number; to: number } | null {
  const track = tree.objects[trackId]
  if (!isTrack(track)) return null
  let from = 0
  for (const c of clipsOf(tree, trackId)) {
    if (c.domain.start > frame) return { from, to: c.domain.start }
    if (endOf(c) > frame) return null
    from = endOf(c)
  }
  return null
}

export const closeGap = (tree: FluxTree, sequenceId: string, trackId: string, frame: number): Edited =>
  edit(tree, sequenceId, (d) => {
    const gap = gapAt(tree, trackId, frame)
    if (!gap) throw new Refused('nothing')
    d.ripple(gap.to, gap.from - gap.to)
    // the track one asked about could not: say so, rather than move the others alone
    if (d.held.has(trackId)) throw new Refused('blocked')
  })

/* ---------------------------------- trims ---------------------------------- */

export type Edge = 'head' | 'tail'
const edgeAt = (c: ClipObject, edge: Edge) => (edge === 'head' ? c.domain.start : endOf(c))

/** The clip, and the ones linked to it whose edge is at the same frame. */
function withSameEdge(d: Draft, id: string, edge: Edge, linked: boolean): ClipObject[] {
  const c = d.get(id)
  if (!c) throw new Refused('nothing')
  return chosen(d, [id], linked).filter((m) => m.id === id || edgeAt(m, edge) === edgeAt(c, edge))
}

/** Bring what was asked within reach, and say why when it cannot move at all. */
function reach(by: number, lo: number, hi: number, short: (asked: number) => Refusal): number {
  const to = clampTo(by, lo, hi)
  if (!to) throw new Refused(by ? short(by) : 'nothing')
  return to
}

/**
 * Move one edge of a clip. On its own it stops at the clip beside it and leaves a
 * hole; with `ripple` what comes after moves along, and the clip stays where it
 * starts. It stops where the source does either way.
 */
export const trim = (tree: FluxTree, sequenceId: string, id: string, edge: Edge, by: number, options: { ripple?: boolean; linked?: boolean } = {}): Edited =>
  edit(tree, sequenceId, (d) => {
    const { ripple = false, linked = true } = options
    const clips = withSameEdge(d, id, edge, linked)
    let lo = -Infinity
    let hi = Infinity
    let short: Refusal = 'source-end'
    for (const c of clips) {
      const more = handles(d.tree, c)
      const spare = c.domain.duration - 1
      if (edge === 'head') {
        const room = ripple ? Infinity : c.domain.start - (d.before(c) ? endOf(d.before(c)!) : 0)
        if (room < more.head) short = 'blocked'
        lo = Math.max(lo, -Math.min(more.head, room))
        hi = Math.min(hi, spare)
      } else {
        const next = d.after(c)
        const room = ripple || !next ? Infinity : next.domain.start - endOf(c)
        if (room < more.tail) short = 'blocked'
        lo = Math.max(lo, -spare)
        hi = Math.min(hi, Math.min(more.tail, room))
      }
    }
    const to = reach(by, lo, hi, (asked) => ((edge === 'head') === asked > 0 ? 'too-short' : short))
    const grows = edge === 'head' ? -to : to
    if (ripple) {
      const main = clips.find((c) => c.id === id)!
      const points = new Map(clips.map((c) => [c.parentId!, endOf(c)]))
      const trimmed = clips.map((c) => {
        const t = withEdge(c, edge, to)
        return edge === 'head' ? { ...t, domain: { ...t.domain, start: c.domain.start } } : t
      })
      // out of the way first when it grows, so that nothing is ever on top of anything
      if (grows > 0) d.ripple(endOf(main), grows, points)
      d.put(...trimmed)
      if (grows < 0) d.ripple(endOf(main), grows, points)
    } else d.put(...clips.map((c) => withEdge(c, edge, to)))
    return { by: to, clips: clips.map((c) => c.id) }
  })

/** Move the cut between two clips: one gives the frames the other takes. */
export const roll = (tree: FluxTree, sequenceId: string, id: string, edge: Edge, by: number, linked = true): Edited =>
  edit(tree, sequenceId, (d) => {
    const pairs = withSameEdge(d, id, edge, linked).flatMap((c) => {
      const [left, right] = edge === 'tail' ? [c, d.after(c)] : [d.before(c), c]
      return left && right && endOf(left) === right.domain.start ? [[left, right] as const] : []
    })
    if (!pairs.length) throw new Refused('blocked')
    let lo = -Infinity
    let hi = Infinity
    let short: [Refusal, Refusal] = ['source-end', 'source-end']
    for (const [left, right] of pairs) {
      const back = handles(d.tree, right).head
      const on = handles(d.tree, left).tail
      if (left.domain.duration - 1 < back) short = ['too-short', short[1]]
      if (right.domain.duration - 1 < on) short = [short[0], 'too-short']
      lo = Math.max(lo, -Math.min(left.domain.duration - 1, back))
      hi = Math.min(hi, Math.min(right.domain.duration - 1, on))
    }
    const to = reach(by, lo, hi, (asked) => short[asked < 0 ? 0 : 1])
    d.put(...pairs.flatMap(([left, right]) => [withEdge(left, 'tail', to), withEdge(right, 'head', to)]))
    return { by: to, clips: pairs.flatMap(([l, r]) => [l.id, r.id]) }
  })

/** Show an earlier or a later part of the source, where the clip is and as long as it is. */
export const slip = (tree: FluxTree, sequenceId: string, id: string, by: number, linked = true): Edited =>
  edit(tree, sequenceId, (d) => {
    // an image is the same at every frame: there is nothing to slip, and it does not stop what is linked to it
    const clips = chosen(d, [id], linked).filter((c) => sourceLength(d.tree, c.domain.source, d.sequence.domain.rate) !== Infinity)
    if (!clips.length) throw new Refused('nothing')
    let lo = -Infinity
    let hi = Infinity
    for (const c of clips) {
      const times = keysOf(c.domain, 'time').map((k) => k.v)
      const { head, tail } = times.length ? { head: Math.floor(Math.min(...times)), tail: Math.max(0, Math.floor(sourceLength(d.tree, c.domain.source, d.sequence.domain.rate) - 1 - Math.max(...times))) } : handles(d.tree, c)
      if (times.length) {
        lo = Math.max(lo, -head)
        hi = Math.min(hi, tail)
        continue
      }
      lo = Math.max(lo, -(c.domain.reversed ? tail : head))
      hi = Math.min(hi, c.domain.reversed ? head : tail)
    }
    const to = reach(by, lo, hi, () => 'source-end')
    d.put(...clips.map((c) => ({ ...c, domain: isRemapped(c.domain) ? withKeys(c.domain, 'time', keysOf(c.domain, 'time').map((k) => ({ ...k, v: k.v + to }))) : { ...c.domain, in: c.domain.in + to * c.domain.speed.num } })))
    return { by: to, clips: clips.map((c) => c.id) }
  })

/** Move a clip between the two beside it: one is lengthened by what the other is shortened by. */
export const slide = (tree: FluxTree, sequenceId: string, id: string, by: number, linked = true): Edited =>
  edit(tree, sequenceId, (d) => {
    const clips = chosen(d, [id], linked)
    const moving = new Set(clips.map((c) => c.id))
    let lo = -Infinity
    let hi = Infinity
    const sides = clips.map((c) => {
      const left = d.before(c)
      const right = d.after(c)
      if ((left && moving.has(left.id)) || (right && moving.has(right.id))) throw new Refused('blocked')
      const before = left && endOf(left) === c.domain.start ? left : null
      const after = right && right.domain.start === endOf(c) ? right : null
      lo = Math.max(lo, -Math.min(before ? before.domain.duration - 1 : c.domain.start - (left ? endOf(left) : 0), after ? handles(d.tree, after).head : Infinity))
      hi = Math.min(hi, Math.min(after ? after.domain.duration - 1 : right ? right.domain.start - endOf(c) : Infinity, before ? handles(d.tree, before).tail : Infinity))
      return [before, c, after] as const
    })
    const to = reach(by, lo, hi, () => 'blocked')
    d.put(...sides.flatMap(([before, c, after]) => [...(before ? [withEdge(before, 'tail', to)] : []), { ...c, domain: { ...c.domain, start: c.domain.start + to } }, ...(after ? [withEdge(after, 'head', to)] : [])]))
    return { by: to, clips: [...moving] }
  })

/** Take off what is before, or after, a frame of the clips it is inside of, and close the time. */
export const trimToFrame = (tree: FluxTree, sequenceId: string, id: string, edge: Edge, frame: number, linked = true): Edited => {
  const c = tree.objects[id]
  if (!isClip(c) || frame <= c.domain.start || frame >= endOf(c)) return { ok: false, reason: 'nothing' }
  return trim(tree, sequenceId, id, edge, frame - edgeAt(c, edge), { ripple: true, linked })
}

/* --------------------------------- placing --------------------------------- */

export type PlaceMode = 'insert' | 'overwrite'

/** Put clips down: over what is there, or moving what is there on. */
function place(d: Draft, clips: readonly ClipObject[], mode: PlaceMode): void {
  if (clips.some((c) => d.locked(c.parentId!))) throw new Refused('locked')
  const from = Math.min(...clips.map((c) => c.domain.start))
  const to = Math.max(...clips.map(endOf))
  if (mode === 'insert') {
    d.cut(from)
    d.ripple(from, to - from)
  } else {
    // a picture and its sound go over the same stretch in one go, so that what they part stays linked
    const stretches = new Map<string, ClipObject[]>()
    for (const c of clips) stretches.set(`${c.domain.start}+${c.domain.duration}`, [...(stretches.get(`${c.domain.start}+${c.domain.duration}`) ?? []), c])
    for (const list of stretches.values()) d.clear(list.map((c) => c.parentId!), list[0].domain.start, endOf(list[0]))
  }
  d.put(...clips)
}

/**
 * Move clips in time and across tracks. Overwriting, they are put down over what
 * is there; inserting, the time they leave is closed and time is opened for them.
 * `lanes` moves the ones of the same kind as `lead` that many tracks up. With
 * `copy` the ones there stay.
 */
export const moveClips = (tree: FluxTree, sequenceId: string, ids: Iterable<string>, by: number, options: { lanes?: number; lead?: string; mode?: PlaceMode; copy?: boolean; linked?: boolean } = {}): Edited =>
  edit(tree, sequenceId, (d) => {
    const { mode = 'overwrite', copy = false, linked = true } = options
    const clips = chosen(d, ids, linked)
    const leadTrack = tree.objects[tree.objects[options.lead ?? clips[0].id]?.parentId ?? ''] as TrackObject | undefined
    const kind = leadTrack?.domain.kind ?? 'video'
    const lanes = tracksOfKind(tree, sequenceId, kind)
    const at = (c: ClipObject) => lanes.findIndex((t) => t.id === c.parentId)
    const rows = clips.map(at).filter((i) => i >= 0)
    const up = rows.length ? clampTo(options.lanes ?? 0, -Math.min(...rows), lanes.length - 1 - Math.max(...rows)) : 0
    const first = Math.min(...clips.map((c) => c.domain.start))
    const to = Math.max(-first, by)
    if (!to && !up && !copy) throw new Refused('nothing')
    const links = new Map<string, string>()
    const again = (link: string | null) => link && (links.get(link) ?? (links.set(link, newLink()), links.get(link)!))
    // copies of a clip and of what is fixed to it are fixed to each other
    const made = new Map(copy ? clips.map((c) => [c.id, newObjectId()]) : [])
    let shift = to
    if (!copy) {
      d.drop(...clips.map((c) => c.id))
      if (mode === 'insert') {
        const target = first + to
        for (const [a, b] of merged(clips.map((c) => [c.domain.start, endOf(c)] as const)).reverse()) {
          d.ripple(b, a - b)
          // the place it goes to moved with the time that was closed before it
          if (target > a) shift -= Math.min(target, b) - a
        }
      }
    }
    const moved = clips.map((c) => ({
      ...c,
      id: made.get(c.id) ?? c.id,
      parentId: up && at(c) >= 0 ? lanes[at(c) + up].id : c.parentId,
      domain: { ...c.domain, start: c.domain.start + shift, link: copy ? again(c.domain.link) : c.domain.link, ...(c.domain.parent ? { parent: made.get(c.domain.parent) ?? c.domain.parent } : {}) },
    }))
    place(d, moved, mode)
    return { by: to, clips: moved.map((c) => c.id) }
  })

/** A clip as it is copied: `loose` is what it is where the one it is fixed to is not. */
export interface Copied {
  clip: ClipObject
  kind: 'video' | 'audio'
  lane: number
  loose?: ClipObject['domain']
}

/** What was copied, put down with its first clip at a frame, on the tracks it came from or the nearest there are. `from` is the rate it was counted at. */
export const pasteClips = (tree: FluxTree, sequenceId: string, copied: readonly Copied[], at: number, mode: PlaceMode, from?: Rate): Edited =>
  edit(tree, sequenceId, (d) => {
    if (!copied.length) throw new Refused('nothing')
    const { rate } = d.sequence.domain
    const made = new Map(copied.map((c) => [c.clip.id, newObjectId()]))
    // a clip is fixed to the copy of its parent when that came too, to its parent in the sequence that is in, and else to nothing
    const recounted = copied.map(({ clip, kind, lane, loose }): Copied => {
      const { parent, ...rest } = clip.domain
      const near = parent && (made.get(parent) ?? (d.get(parent) ? parent : null))
      return { clip: { ...clip, domain: near ? { ...rest, parent: near } : parent ? (loose ?? rest) : clip.domain }, kind, lane }
    })
    if (from && !sameRate(from, rate)) {
      const lanes = new Map<string, Copied[]>()
      for (const c of recounted) lanes.set(`${c.kind}${c.lane}`, [...(lanes.get(`${c.kind}${c.lane}`) ?? []), c])
      for (const list of lanes.values()) {
        list.sort((a, b) => a.clip.domain.start - b.clip.domain.start)
        atRate(tree, list.map((c) => c.clip), from, rate).forEach((clip, i) => (list[i].clip = clip))
      }
    }
    const first = Math.min(...recounted.map((c) => c.clip.domain.start))
    const links = new Map<string, string>()
    const clips = recounted.map(({ clip, kind, lane }) => {
      const lanes = tracksOfKind(tree, sequenceId, kind)
      if (!lanes.length) throw new Refused('no-track')
      const { source, link } = clip.domain
      if (source.kind === 'sequence' && wouldNest(tree, source.sequenceId, sequenceId)) throw new Refused('cycle')
      if (link && !links.has(link)) links.set(link, newLink())
      return { ...clip, id: made.get(clip.id)!, parentId: lanes[Math.min(lane, lanes.length - 1)].id, domain: { ...clip.domain, start: clip.domain.start - first + at, link: link && links.get(link)! } }
    })
    place(d, clips, mode)
    return { clips: clips.map((c) => c.id) }
  })

/* ---------------------------- from a source ----------------------------- */

export interface EditPoints {
  /** In frames of the sequence. */
  sourceIn: number | null
  sourceOut: number | null
  sourceLength: number
  recordIn: number | null
  recordOut: number | null
  playhead: number
}

export interface Resolved {
  at: number
  duration: number
  in: number
  speed: Speed
}

/**
 * Three-point and four-point editing. Two points on one side and one on the other
 * say everything; with fewer, the source's ends and the playhead stand in for what
 * is not marked. Marked at both ends on both sides, the source is changed in speed
 * to fill the place when `fit` says so, and otherwise its out point gives way.
 */
export function resolvePoints(p: EditPoints, fit = false): Resolved | Refusal {
  const { sourceIn, sourceOut, recordIn, recordOut } = p
  const still = p.sourceLength === Infinity
  const place = recordIn !== null && recordOut !== null ? recordOut - recordIn : null
  const from = sourceIn ?? 0
  const to = sourceOut ?? p.sourceLength
  if (place !== null && fit && !still) {
    if (place < 1 || to - from < 1) return 'nothing'
    const speed = reduced({ num: to - from, den: place })
    if (speed.num > MAX_SPEED * speed.den || speed.den > MAX_SPEED * speed.num) return 'too-short'
    return { at: recordIn!, duration: place, in: from * speed.den, speed }
  }
  // only the end of the source is marked: the place is filled back from it
  const back = place !== null && sourceIn === null && sourceOut !== null
  const duration = place ?? to - from
  const start = back ? to - duration : from
  if (duration < 1 || duration === Infinity) return 'nothing'
  if (start < 0 || start + duration > p.sourceLength) return 'source-end'
  const at = recordIn ?? (recordOut !== null ? recordOut - duration : p.playhead)
  return at < 0 ? 'blocked' : { at, duration, in: still ? 0 : start, speed: NORMAL }
}

export function reduced(s: Speed): Speed {
  let [a, b] = [s.num, s.den]
  while (b) [a, b] = [b, a % b]
  return { num: s.num / a, den: s.den / a }
}

/** Put a stretch of a source on a track for pictures, one for sound, or both, linked. A picture of another size is made to fit the frame. */
export const placeSource = (tree: FluxTree, sequenceId: string, source: ClipSource, name: string, at: Resolved, targets: { video: string | null; audio: string | null }, mode: PlaceMode): Edited =>
  edit(tree, sequenceId, (d) => {
    if (source.kind === 'sequence' && wouldNest(tree, source.sequenceId, sequenceId)) throw new Refused('cycle')
    const gives = givesKinds(tree, source)
    const tracks = [gives.video ? targets.video : null, gives.audio ? targets.audio : null].filter((t): t is string => !!t)
    if (!tracks.length) throw new Refused('no-track')
    const link = tracks.length > 1 ? newLink() : null
    const size = sizeOf(tree, source, d.sequence.domain)
    const frame = d.sequence.domain
    const scale = !size || (size.width === frame.width && size.height === frame.height) ? 1 : scaleTo('contain', size, frame)
    const clips = tracks.map((t) => makeClip(t, name, source, { start: at.at, duration: at.duration, in: at.in }, { link, speed: at.speed, placement: { ...NO_PLACEMENT, scale } }))
    place(d, clips, mode)
    return { clips: clips.map((c) => c.id) }
  })

/* --------------------------------- changes --------------------------------- */

/** Change how fast clips go, keeping what they show: slower is longer. What comes after moves along, or stops them. */
export const setSpeed = (tree: FluxTree, sequenceId: string, ids: Iterable<string>, speed: Speed, options: { reversed?: boolean; ripple?: boolean; linked?: boolean } = {}): Edited =>
  edit(tree, sequenceId, (d) => {
    const { ripple = true, linked = true } = options
    const to = reduced(speed)
    if (!(to.num > 0) || to.num > MAX_SPEED * to.den || to.den > MAX_SPEED * to.num) throw new Refused('too-short')
    const clips = chosen(d, ids, linked).sort((a, b) => b.domain.start - a.domain.start)
    const asked = new Set(clips.map((c) => c.id))
    const done = new Set<string>()
    for (const c of clips) {
      if (done.has(c.id)) continue
      // the ones that end together move what comes after them once
      const together = c.domain.link ? linkedWith(d.tree, c).filter((m) => asked.has(m.id) && !done.has(m.id) && endOf(m) === endOf(c) && m.domain.start === c.domain.start) : [c]
      const was = c.domain
      const still = sourceLength(d.tree, was.source, d.sequence.domain.rate) === Infinity
      const span = was.duration * was.speed.num * to.den
      let duration = still ? was.duration : Math.max(1, Math.floor(span / (was.speed.den * to.num)))
      if (!ripple) for (const m of together) duration = Math.min(duration, (d.after(m)?.domain.start ?? Infinity) - m.domain.start)
      const by = duration - was.duration
      const points = new Map(together.map((m) => [m.parentId!, endOf(m)]))
      const turned = (m: ClipObject) => isRemapped(m.domain) && (options.reversed ?? m.domain.reversed) !== m.domain.reversed
      const next = together.map((m) => ({ ...m, domain: { ...backwards(withStretch(m.domain, duration / was.duration), turned(m) ? duration - 1 : null), duration, speed: to, reversed: options.reversed ?? m.domain.reversed, in: still ? 0 : Math.floor((m.domain.in * to.den) / m.domain.speed.den) } }))
      if (ripple && by > 0) d.ripple(endOf(c), by, points)
      d.put(...next)
      if (ripple && by < 0) d.ripple(endOf(c), by, points)
      for (const m of together) done.add(m.id)
    }
    return { clips: clips.map((c) => c.id) }
  })

/** What it goes through in time the other way round, its first frame being its last. */
function backwards(d: ClipDomain, last: number | null): ClipDomain {
  const keys = keysOf(d, 'time')
  return last === null ? d : withKeys(d, 'time', reverseKeys(keys, new Set(keys.map((k) => k.at))).map((k) => ({ ...k, at: k.at + last - keys[0].at - keys[keys.length - 1].at })))
}

/** Give clips that begin together another length, and move what comes after them: later before they grow, sooner once they are shorter. */
function lasting(d: Draft, clips: readonly ClipObject[], by: number, ripple: boolean, make: (c: ClipObject) => ClipDomain): void {
  const [c] = clips
  if (!ripple && by > 0) for (const m of clips) if ((d.after(m)?.domain.start ?? Infinity) < endOf(m) + by) throw new Refused('blocked')
  const points = new Map(clips.map((m) => [m.parentId!, endOf(m)]))
  if (ripple && by > 0) d.ripple(endOf(c), by, points)
  d.put(...clips.map((m) => ({ ...m, domain: make(m) })))
  if (ripple && by < 0) d.ripple(endOf(c), by, points)
}

/** A clip and what goes together with it, going by as their keys say. */
function remapped(d: Draft, id: string, linked: boolean): ClipObject[] {
  const [c] = chosen(d, [id], false)
  const { start, duration } = c.domain
  const all = [c, ...(linked ? chosen(d, [id], true).filter((m) => m.id !== id && m.domain.start === start && m.domain.duration === duration) : [])].map((m) => ({ ...m, domain: remap(m.domain) }))
  if (!isRemapped(all[0].domain)) throw new Refused('nothing')
  return all
}

/** Make the stretch between two of a clip's moments go by at a speed, 1 being as it was filmed: the moments stay, and are as far apart as that takes. */
export const setSection = (tree: FluxTree, sequenceId: string, id: string, k: number, speed: number, options: { ripple?: boolean; linked?: boolean } = {}): Edited =>
  edit(tree, sequenceId, (d) => {
    const clips = remapped(d, id, options.linked ?? true)
    const keys = keysOf(clips[0].domain, 'time')
    const i = keys.findIndex((a, j) => keys[j + 1] && k >= a.at && k < keys[j + 1].at)
    const [a, b] = [keys[i], keys[i + 1]]
    // one that stands still lasts as long as it lasts
    if (!a || !b || a.v === b.v || !(speed >= 1 / MAX_SPEED && speed <= MAX_SPEED)) throw new Refused('nothing')
    const by = Math.max(1, Math.round(Math.abs(b.v - a.v) / speed)) - (b.at - a.at)
    if (!by) throw new Refused('nothing')
    lasting(d, clips, by, options.ripple ?? true, (m) => ({ ...withKeys(m.domain, 'time', keysOf(m.domain, 'time').map((q) => (q.at > a.at ? { ...q, at: q.at + by } : q.at === a.at && q.ease === 'hold' ? { ...q, ease: 'linear' as const } : q))), duration: Math.max(1, m.domain.duration + by) }))
    return { by, clips: clips.map((c) => c.id) }
  })

/** Stand still on a frame for some more, and then go on. */
export const freezeAt = (tree: FluxTree, sequenceId: string, id: string, k: number, frames: number, options: { ripple?: boolean; linked?: boolean } = {}): Edited =>
  edit(tree, sequenceId, (d) => {
    const clips = remapped(d, id, options.linked ?? true)
    const at = Math.round(k)
    if (at < 0 || at >= clips[0].domain.duration || !(frames >= 1)) throw new Refused('nothing')
    lasting(d, clips, frames, options.ripple ?? true, (m) => {
      const keys = keysOf(m.domain, 'time')
      const v = propertyAt(m.domain, 'time', at)
      const before = keys.filter((q) => q.at < at)
      const next = [...before, { at, v, ease: 'hold' as const }, { at: at + frames, v, ease: keys.find((q) => q.at === at)?.ease ?? before[before.length - 1]?.ease ?? ('linear' as const) }, ...keys.filter((q) => q.at > at).map((q) => ({ ...q, at: q.at + frames }))]
      return { ...withKeys(m.domain, 'time', next), duration: m.domain.duration + frames }
    })
    return { by: frames, clips: clips.map((c) => c.id) }
  })

/** Make clips go together, or let each go by itself. */
export const setLinked = (tree: FluxTree, sequenceId: string, ids: Iterable<string>, linked: boolean): Edited =>
  edit(tree, sequenceId, (d) => {
    const clips = chosen(d, ids, !linked)
    if (linked && clips.length < 2) throw new Refused('nothing')
    const link = linked ? newLink() : null
    d.put(...clips.map((c) => ({ ...c, domain: { ...c.domain, link } })))
    return { clips: clips.map((c) => c.id) }
  })

/** What a graphic shows, or which layers of a twin, may be changed; not what a clip is of. */
const sameThing = (a: ClipSource, b: ClipSource): boolean => a.kind === b.kind && (a.kind === 'graphic' || (a.kind === 'twin' && b.kind === 'twin' && a.twinId === b.twinId))

/** Change what a clip says of itself, and not where or how long it is. */
export const changeClips = (tree: FluxTree, sequenceId: string, ids: Iterable<string>, change: (c: ClipObject) => ClipObject, linked = false): Edited =>
  edit(tree, sequenceId, (d) => {
    const clips = chosen(d, ids, linked)
    d.put(
      ...clips.map((c) => {
        const next = change(c)
        const { start, duration, in: at, speed, source } = c.domain
        return { ...next, id: c.id, parentId: c.parentId, domain: { ...next.domain, start, duration, in: at, speed, source: sameThing(source, next.domain.source) ? next.domain.source : source } }
      }),
    )
    return { clips: clips.map((c) => c.id) }
  })

/**
 * The clips of a track, in order, counted at another rate. Every edge goes to the
 * nearest frame there is, so clips that touched still do; one shorter than a frame
 * of the new rate is given one.
 */
function atRate(tree: FluxTree, clips: readonly ClipObject[], from: Rate, to: Rate): ClipObject[] {
  const by = (to.num * from.den) / (to.den * from.num)
  const passing = (t: Transition | null | undefined) => t && { ...t, duration: Math.max(1, Math.round(t.duration * by)) }
  let end = 0
  return clips.map((c) => {
    const start = Math.max(end, convertFrames(c.domain.start, from, to))
    const duration = Math.max(1, convertFrames(endOf(c), from, to) - start)
    const length = sourceLength(tree, c.domain.source, to)
    const most = length === Infinity ? Infinity : Math.max(0, Math.floor(length * c.domain.speed.den - duration * c.domain.speed.num))
    const { enter, leave } = c.domain
    end = start + duration
    const again = withStretch(c.domain, by)
    return { ...c, domain: { ...withKeys(again, 'time', keysOf(again, 'time').map((k) => ({ ...k, v: k.v * by }))), ...(enter ? { enter: passing(enter) } : {}), ...(leave ? { leave: passing(leave) } : {}), start, duration, in: Math.min(most, convertFrames(c.domain.in, from, to)) } }
  })
}

/** A sequence's clips counted at another rate. */
export function clipsAtRate(tree: FluxTree, sequenceId: string, to: Rate): ClipObject[] {
  const from = sequenceAt(tree, sequenceId)?.domain.rate
  return !from || sameRate(from, to) ? [] : tracksOf(tree, sequenceId).flatMap((t) => atRate(tree, clipsOf(tree, t.id), from, to))
}

/** A clip where it was in a frame that is made `k` times as large, its movement as well. */
function resized(d: ClipDomain, k: number): ClipDomain {
  // what fills the frame still does: only what is cut out of it is as much larger
  const fills = d.source.kind === 'graphic' && (d.source.graphic.type === 'solid' || d.source.graphic.type === 'adjustment')
  const { x, y, scale, anchorX, anchorY } = d.placement
  const { mask } = d
  let out: ClipDomain = { ...d, placement: { ...d.placement, x: x * k, y: y * k, ...(fills ? { anchorX: anchorX * k, anchorY: anchorY * k } : { scale: scale * k }) } }
  if (fills && mask) out = { ...out, mask: { ...mask, x: mask.x * k, y: mask.y * k, width: mask.width * k, height: mask.height * k, radius: mask.radius * k, feather: mask.feather * k, ...(mask.points ? { points: mask.points.map((q) => ({ x: q.x * k, y: q.y * k, inX: q.inX * k, inY: q.inY * k, outX: q.outX * k, outY: q.outY * k })) } : {}) } }
  for (const name of fills ? ['x', 'y', 'anchorX', 'anchorY'] : ['x', 'y', 'scale']) out = withKeys(out, name, keysOf(out, name).map((key) => ({ ...key, v: key.v * k, ...(key.into ? { into: key.into * k } : {}), ...(key.out ? { out: key.out * k } : {}) })))
  return out
}

export type SequenceChange = Partial<Pick<SequenceDomain, 'width' | 'height' | 'rate' | 'dropFrame' | 'sampleRate' | 'startAt'>>

/**
 * What a sequence is made at, changed. At another rate everything in it is
 * counted again, and stays when it was to the nearest frame; at another size
 * every picture keeps its place in the frame.
 */
export function setSequence(tree: FluxTree, sequenceId: string, change: SequenceChange): FluxPatch | null {
  const s = sequenceAt(tree, sequenceId)
  if (!s || s.flags.locked) return null
  const was = s.domain
  const next = { ...was, ...change }
  const recount = (n: number) => convertFrames(n, was.rate, next.rate)
  const orNull = (n: number | null) => (n === null ? null : recount(n))
  const domain: SequenceDomain = sameRate(was.rate, next.rate)
    ? { ...next, dropFrame: next.dropFrame && canDrop(next.rate) }
    : {
        ...next,
        dropFrame: next.dropFrame && canDrop(next.rate),
        startAt: change.startAt ?? recount(was.startAt),
        range: { in: orNull(was.range.in), out: orNull(was.range.out) },
        markers: was.markers.map((m) => ({ ...m, at: recount(m.at) })),
      }
  const clips = new Map(clipsAtRate(tree, sequenceId, next.rate).map((c) => [c.id, c]))
  const k = Math.min(next.width / was.width, next.height / was.height)
  if (next.width !== was.width || next.height !== was.height) {
    for (const c of allClips(tree, sequenceId)) {
      // what is fixed to another goes where that one does, and is made larger with it
      if (c.domain.parent && tree.objects[c.domain.parent]) continue
      const now = clips.get(c.id) ?? c
      clips.set(c.id, { ...now, domain: resized(now.domain, k) })
    }
  }
  const same = JSON.stringify(domain) === JSON.stringify(was)
  return batch([same ? null : updateIn(tree, [{ ...s, domain }]), updateIn(tree, [...clips.values()])])
}

/** Where clips start and end, for going from cut to cut. */
export function cutsOf(tree: FluxTree, sequenceId: string, tracks?: ReadonlySet<string>): number[] {
  const at = new Set<number>([0, sequenceLength(tree, sequenceId)])
  for (const c of allClips(tree, sequenceId)) if (!tracks || tracks.has(c.parentId!)) at.add(c.domain.start).add(endOf(c))
  return [...at].sort((a, b) => a - b)
}

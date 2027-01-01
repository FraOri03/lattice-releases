import { compose, IDENTITY, type Matrix } from '../../../object/transform.js'
import { insertMany, removeMany, updateObjects } from '../../../object/tree.js'
import { sorted } from './animate.js'
import { allClips, endOf, lastIn, makeClip, makeSequence, makeTrack, newLink, sequenceAt, tracksOf, clipsOf } from './document.js'
import type { Edited } from './edits.js'
import { keepPlace } from './evaluate.js'
import { patchBetween } from './patch.js'
import { keysOf, propertyAt, withKeys } from './properties.js'
import type { ClipDomain, ClipObject, FluxObject, FluxTree } from './types.js'

/** Clips made to go together (30.7): several as one sequence, or one fixed to another. */

/** Put clips in a sequence of their own, and that where they were. Their tracks keep their order in it. */
export function nestClips(tree: FluxTree, sequenceId: string, ids: ReadonlySet<string>, name: string): Edited & { sequenceId?: string } {
  const sequence = sequenceAt(tree, sequenceId)
  const tracks = tracksOf(tree, sequenceId)
  const lanes = tracks.map((t) => ({ track: t, clips: clipsOf(tree, t.id).filter((c) => ids.has(c.id)) })).filter((l) => l.clips.length)
  if (!sequence || !lanes.length) return { ok: false, reason: 'nothing' }
  if (lanes.some((l) => l.track.flags.locked)) return { ok: false, reason: 'locked' }
  const all = lanes.flatMap((l) => l.clips)
  const from = Math.min(...all.map((c) => c.domain.start))
  const to = Math.max(...all.map(endOf))
  const { width, height, rate, dropFrame, sampleRate, pixelAspect } = sequence.domain
  const made = makeSequence(name, { width, height, rate, dropFrame, sampleRate }, lastIn(tree, sequence.parentId), sequence.parentId)
  const inner = { ...made, domain: { ...made.domain, pixelAspect } }
  const objects: FluxObject[] = [inner]
  const outside: ClipObject[] = []
  const pictures = lanes.filter((l) => l.track.domain.kind === 'video')
  const sounds = lanes.filter((l) => l.track.domain.kind === 'audio')
  const link = pictures.length && sounds.length ? newLink() : null
  for (const { track, clips } of lanes) {
    const t = { ...makeTrack(inner.id, track.domain.kind, track.order), name: track.name, domain: { ...track.domain, solo: false } }
    // one fixed to a clip that stays outside is let go, where it is: nothing is fixed across two sequences
    const free = (c: ClipObject): ClipDomain => (c.domain.parent && !ids.has(c.domain.parent) ? loose(tree, c) : c.domain)
    objects.push(t, ...clips.map((c) => ({ ...c, parentId: t.id, domain: { ...free(c), start: c.domain.start - from } })))
  }
  // each kind goes on the lowest of the tracks it came from that is free there: the ones left between are not covered over
  for (const side of [pictures, sounds]) {
    if (!side.length) continue
    const free = side.find((l) => clipsOf(tree, l.track.id).every((c) => ids.has(c.id) || endOf(c) <= from || c.domain.start >= to))
    if (!free) return { ok: false, reason: 'blocked' }
    outside.push(makeClip(free.track.id, name, { kind: 'sequence', sequenceId: inner.id }, { start: from, duration: to - from, in: 0 }, { link }))
  }
  // the clips keep their ids where they go: whatever names one still finds it
  const without = removeMany(tree, all.map((c) => c.id)).tree
  const left = letGo(tree, sequenceId, ids)
  const next = insertMany(left.length ? updateObjects(without, left) : without, [...objects, ...outside]) as FluxTree
  const patch = patchBetween(tree, next)
  return patch ? { ok: true, patch, by: 0, held: [], clips: outside.map((c) => c.id), sequenceId: inner.id } : { ok: false, reason: 'nothing' }
}

/** Fix a clip to another, or let it go, where it is at a frame. */
export function parented(tree: FluxTree, clip: ClipObject, parent: string | null, frame: number): ClipDomain | null {
  if (parent === (clip.domain.parent ?? null)) return null
  // not to itself, nor to one that is fixed to it
  for (let at = parent, n = 0; at && n < 1000; n++) {
    if (at === clip.id) return null
    const o = tree.objects[at]
    at = o?.domain.type === 'clip' ? (o.domain.parent ?? null) : null
  }
  const track = tree.objects[clip.parentId!]
  const sequence = track && sequenceAt(tree, track.parentId)
  if (!sequence) return null
  const { width, height } = sequence.domain
  const keep = keepPlace(tree, clip, parent, frame, sequence.domain)
  const d = moved(clip.domain, keep, { x: width / 2, y: height / 2 })
  const { parent: _was, ...free } = d
  return parent ? { ...free, parent } : free
}

/** A clip fixed to nothing, where it is at a frame: when it begins, unless said. */
export function loose(tree: FluxTree, clip: ClipObject, frame = clip.domain.start): ClipDomain {
  const { parent: _parent, ...rest } = clip.domain
  return parented(tree, clip, null, frame) ?? rest
}

/** The clips of a sequence that were fixed to ones that go, and stay: each let go, where it is. */
export const letGo = (tree: FluxTree, sequenceId: string, gone: ReadonlySet<string>): ClipObject[] =>
  allClips(tree, sequenceId).flatMap((c) => (c.domain.parent && gone.has(c.domain.parent) && !gone.has(c.id) ? [{ ...c, domain: loose(tree, c) }] : []))

/** A clip's whole movement seen through a transform of the frame: turned, made larger and moved with it. */
function moved(d: ClipDomain, m: Matrix, centre: { x: number; y: number }): ClipDomain {
  if (compose(m, IDENTITY).every((n, i) => Math.abs(n - IDENTITY[i]) < 1e-9)) return d
  const [a, b, c, dd, e, f] = m
  const scale = Math.hypot(a, b)
  const turn = (Math.atan2(b, a) * 180) / Math.PI
  const at = (x: number, y: number) => ({ x: a * (x + centre.x) + c * (y + centre.y) + e - centre.x, y: b * (x + centre.x) + dd * (y + centre.y) + f - centre.y })
  const p = at(d.placement.x, d.placement.y)
  let out: ClipDomain = { ...d, placement: { ...d.placement, ...p, scale: d.placement.scale * scale, rotation: d.placement.rotation + turn } }
  const frames = [...new Set([...keysOf(d, 'x'), ...keysOf(d, 'y')].map((k) => k.at))]
  if (frames.length) {
    const easeAt = (name: string, k: number) => keysOf(d, name).find((x) => x.at === k)?.ease ?? 'linear'
    const both = frames.map((k) => ({ k, ...at(propertyAt(d, 'x', k), propertyAt(d, 'y', k)), ease: keysOf(d, 'x').some((x) => x.at === k) ? easeAt('x', k) : easeAt('y', k) }))
    out = withKeys(out, 'x', sorted(both.map(({ k, x, ease }) => ({ at: k, v: x, ease }))))
    out = withKeys(out, 'y', sorted(both.map(({ k, y, ease }) => ({ at: k, v: y, ease }))))
  }
  for (const [name, to] of [['scale', (v: number) => v * scale], ['rotation', (v: number) => v + turn]] as const) if (keysOf(d, name).length) out = withKeys(out, name, keysOf(d, name).map((k) => ({ ...k, v: to(k.v) })))
  return out
}


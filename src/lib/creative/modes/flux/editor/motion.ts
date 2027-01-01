import { nid } from '@/lib/id'
import { moveKeys, sorted, withEase, withKey, withoutKey, type Ease, type Key, type Keys } from '../model/animate'
import { clipsOf, endOf, lastIn, makeClip, makeTrack, STILL_SECONDS, tracksOfKind } from '../model/document'
import { effectSpec, type Effect, type EffectKind, type Graphic, type Mask, type Transition } from '../model/look'
import { nestClips, parented } from '../model/nest'
import { updateIn, type FluxPatch } from '../model/patch'
import { graphicFor, withMotion, type GraphicName, type MotionName } from '../model/presets'
import { keysOf, propertyAt, propertyOf, settled, trackAt, trackKeys, trackLimits, withKeys, withValue, type TrackMove } from '../model/properties'
import { relinked, relinkedEffect } from '../model/swatches'
import { secondsToFrame } from '../model/time'
import { isClip, isSequence, isTrack, type ClipDomain, type ClipObject, type ClipSource, type FluxObject, type SequenceDomain, type TrackDomain } from '../model/types'
import type { FluxEditor } from './editor'
import type { FluxStep } from './words'

/**
 * What is done to a clip besides where it is on the timeline (30.6–30.10): how it
 * moves, what is done to its picture and its sound, and the ones Flux draws itself.
 */

/** The frame of a clip the playhead is on, which may be before it or after. */
export const localFrame = (e: FluxEditor, c: Pick<ClipObject, 'domain'>): number => e.frame - c.domain.start
/** The clip as it is where the playhead is. */
export const here = (e: FluxEditor, c: ClipObject): ClipDomain => settled(c.domain, localFrame(e, c))

const pictures = (e: FluxEditor, ids?: readonly string[]): ClipObject[] => {
  const tree = e.payload?.tree
  if (!tree) return []
  return (ids ?? [...e.selected]).map((id) => tree.objects[id]).filter(isClip)
}

/** Change clips each by its own playhead: every edit below is made of this. */
export function each(e: FluxEditor, step: FluxStep, fn: (c: ClipObject, k: number) => ClipDomain, options: { merge?: string; ids?: readonly string[] } = {}): boolean {
  const tree = e.payload?.tree
  if (!tree) return false
  const clips = pictures(e, options.ids)
  if (clips.some((c) => e.isLocked(c.parentId!))) return e.say('refused.locked'), false
  const next = clips.flatMap((c) => {
    const domain = fn(c, localFrame(e, c))
    return domain === c.domain ? [] : [{ ...c, domain }]
  })
  return next.length > 0 && e.apply(updateIn(tree, next), step, options.merge)
}

/* ------------------------------ keys and values ------------------------------ */

/** Give properties a value: where a property has keys, a key at the playhead; where it has none, the value itself. */
export function setValues(e: FluxEditor, step: FluxStep, values: Readonly<Record<string, number>>, ids?: readonly string[]): boolean {
  return each(e, step, (c, k) => withValues(c.domain, k, values), { merge: `set.${Object.keys(values).join()}.${e.frame}`, ids })
}

/** What giving clips these values comes to, each its own: a gesture shows it, and writes it at the end. `at`: at that frame of the clip, not at the playhead. */
export function valuesPatch(e: FluxEditor, values: ReadonlyMap<string, Readonly<Record<string, number>>>, at?: number): FluxPatch | null {
  const tree = e.payload?.tree
  if (!tree) return null
  return updateIn(tree, pictures(e, [...values.keys()]).flatMap((c) => (e.isLocked(c.parentId!) ? [] : [{ ...c, domain: withValues(c.domain, at ?? localFrame(e, c), values.get(c.id)!) }])))
}

/** Put the point a picture turns about somewhere else on it, leaving the picture where it is. */
function withAnchor(d: ClipDomain, k: number, to: { anchorX?: number; anchorY?: number }): ClipDomain {
  const p = here0(d, k)
  const { anchorX = p.anchorX, anchorY = p.anchorY } = to
  const turn = (p.rotation * Math.PI) / 180
  const [dx, dy] = [(anchorX - p.anchorX) * p.scale * p.stretch, (anchorY - p.anchorY) * p.scale]
  const by = { x: dx * Math.cos(turn) - dy * Math.sin(turn), y: dx * Math.sin(turn) + dy * Math.cos(turn) }
  let out = withValue(withValue(d, 'anchorX', anchorX), 'anchorY', anchorY)
  // all of the way it goes is moved: it goes as it did
  for (const axis of ['x', 'y'] as const) out = keysOf(d, axis).length ? withKeys(out, axis, keysOf(d, axis).map((q) => ({ ...q, v: q.v + by[axis] }))) : withValue(out, axis, d.placement[axis] + by[axis])
  return out
}
const here0 = (d: ClipDomain, k: number) => settled(d, k).placement

export function withValues(d: ClipDomain, k: number, given: Readonly<Record<string, number>>): ClipDomain {
  let out = d
  const { anchorX, anchorY, ...rest } = given
  const still = !keysOf(d, 'anchorX').length && !keysOf(d, 'anchorY').length
  const values: Readonly<Record<string, number>> = still ? rest : given
  if (still && (anchorX !== undefined || anchorY !== undefined)) out = withAnchor(d, k, { anchorX, anchorY })
  for (const [name, v] of Object.entries(values)) {
    const p = propertyOf(d, name)
    if (!p) continue
    const to = Math.min(p.max, Math.max(p.min, v))
    out = keysOf(d, name).length ? withKeys(out, name, withKey(keysOf(d, name), k, to)) : withValue(out, name, to)
  }
  return out
}

/** Begin to move, with a key at the playhead; or stop, as it is there. */
export const toggleKeys = (e: FluxEditor, names: string | readonly string[], ids?: readonly string[]): boolean => {
  const all = [names].flat()
  const on = pictures(e, ids).some((c) => all.some((name) => keysOf(c.domain, name).length))
  return each(e, 'keyframe', (c, k) => all.reduce((d, name) => {
    if (!propertyOf(d, name)) return d
    const v = propertyAt(d, name, k)
    return on ? withValue(withKeys(d, name, []), name, v) : withKeys(d, name, withKey([], k, v))
  }, c.domain), { ids })
}

/** Put a key at the playhead, or take away the one there. */
export const toggleKey = (e: FluxEditor, names: string | readonly string[], ids?: readonly string[]): boolean => {
  const all = [names].flat()
  return each(e, 'keyframe', (c, k) => {
    const there = all.some((name) => keysOf(c.domain, name).some((x) => x.at === k))
    return all.reduce((d, name) => {
      const keys = keysOf(d, name)
      if (!propertyOf(d, name)) return d
      const v = propertyAt(d, name, k)
      if (!there) return withKeys(d, name, withKey(keys, k, v))
      const rest = withoutKey(keys, k)
      return rest.length ? withKeys(d, name, rest) : withValue(withKeys(d, name, rest), name, v)
    }, c.domain)
  }, { ids })
}

/** Every frame of the sequence one of the clip's keys is at. */
export function keyFrames(c: ClipObject, name?: string): number[] {
  const tracks = name ? [keysOf(c.domain, name)] : Object.values(c.domain.keys ?? {})
  return [...new Set(tracks.flat().map((k) => k.at + c.domain.start))].sort((a, b) => a - b)
}

export function toKey(e: FluxEditor, by: 1 | -1, name?: string): void {
  const stops = [...new Set(e.selection().flatMap((c) => keyFrames(c, name)))].sort((a, b) => a - b)
  const to = by > 0 ? stops.find((f) => f > e.frame) : [...stops].reverse().find((f) => f < e.frame)
  if (to !== undefined && to >= 0) e.goTo(to), e.reveal(to)
}

/* ------------------------------ the keys chosen ------------------------------ */

const same = (a: KeyRef, b: KeyRef) => a.clipId === b.clipId && a.name === b.name && a.at === b.at
export interface KeyRef {
  clipId: string
  name: string
  at: number
}

export function chooseKeys(e: FluxEditor, refs: readonly KeyRef[], more = false): void {
  const was = more ? e.keys : []
  e.keys = more ? [...was.filter((a) => !refs.some((b) => same(a, b))), ...refs.filter((b) => !was.some((a) => same(a, b)))] : [...refs]
  e.touch()
}
export const isKeyChosen = (e: FluxEditor, ref: KeyRef): boolean => e.keys.some((k) => same(k, ref))

/** Change the keys chosen, a property of a clip at a time. */
export function editKeys(e: FluxEditor, step: FluxStep, fn: (keys: readonly Key[], which: ReadonlySet<number>) => readonly Key[], merge?: string): boolean {
  const by = new Map<string, Map<string, Set<number>>>()
  for (const r of e.keys) {
    const names = by.get(r.clipId) ?? new Map<string, Set<number>>()
    by.set(r.clipId, names.set(r.name, (names.get(r.name) ?? new Set()).add(r.at)))
  }
  return each(e, step, (c, k) => {
    let d = c.domain
    for (const [name, which] of by.get(c.id) ?? []) {
      const before = keysOf(d, name)
      const after = fn(before, which)
      if (after === before) continue
      d = after.length ? withKeys(d, name, after) : withValue(withKeys(d, name, []), name, propertyAt(d, name, k))
    }
    return d
  }, { merge, ids: [...by.keys()] })
}

export function moveChosenKeys(e: FluxEditor, frames: number): boolean {
  if (!frames || !e.keys.length) return false
  const refs = e.keys.map((r) => ({ ...r, at: r.at + frames }))
  if (!editKeys(e, 'keyframe', (keys, which) => moveKeys(keys, which, frames))) return false
  chooseKeys(e, refs)
  return true
}

export function deleteChosenKeys(e: FluxEditor): boolean {
  if (!e.keys.length) return false
  const done = editKeys(e, 'keyframe', (keys, which) => keys.filter((k) => !which.has(k.at)))
  if (done) chooseKeys(e, [])
  return done
}

export const easeChosenKeys = (e: FluxEditor, ease: Ease, merge?: string): boolean => editKeys(e, 'easing', (keys, which) => [...which].reduce((k, at) => withEase(k, at, ease), keys), merge)

export const setKeyValue = (e: FluxEditor, ref: KeyRef, to: { at?: number; v?: number }, merge?: string): boolean => {
  const done = each(e, 'keyframe', (c) => {
    const keys = keysOf(c.domain, ref.name)
    const p = propertyOf(c.domain, ref.name)
    if (!p || !keys.some((k) => k.at === ref.at)) return c.domain
    return withKeys(c.domain, ref.name, sorted([...keys.filter((k) => k.at !== ref.at), ...keys.filter((k) => k.at === ref.at).map((k) => ({ ...k, at: to.at ?? k.at, v: to.v === undefined ? k.v : Math.min(p.max, Math.max(p.min, to.v)) }))]))
  }, { ids: [ref.clipId], merge })
  if (done && to.at !== undefined) chooseKeys(e, [{ ...ref, at: to.at }])
  return done
}

/** Keys copied: by how far each is from the first. */
let copiedKeys: { name: string; key: Key }[] | null = null
export const hasCopiedKeys = (): boolean => !!copiedKeys?.length
export function copyKeys(e: FluxEditor): boolean {
  const tree = e.payload?.tree
  if (!tree || !e.keys.length) return false
  const found = e.keys.flatMap((r) => {
    const c = tree.objects[r.clipId]
    const key = isClip(c) ? keysOf(c.domain, r.name).find((k) => k.at === r.at) : undefined
    return key ? [{ name: r.name, key }] : []
  })
  const first = Math.min(...found.map((f) => f.key.at))
  copiedKeys = found.map(({ name, key }) => ({ name, key: { ...key, at: key.at - first } }))
  return found.length > 0
}
/** Put them on the clips selected, from the playhead on. */
export const pasteKeys = (e: FluxEditor): boolean =>
  !!copiedKeys &&
  each(e, 'keyframe', (c, k) => {
    let d = c.domain
    for (const { name, key } of copiedKeys!) if (propertyOf(d, name)) d = withKeys(d, name, sorted([...keysOf(d, name), { ...key, at: key.at + k }]))
    return d
  })

export function applyMotion(e: FluxEditor, name: MotionName, ids?: readonly string[]): boolean {
  const s = e.sequence?.domain
  if (!s) return false
  const frames = Math.max(2, secondsToFrame(0.6, s.rate))
  return each(e, 'motion', (c) => withMotion(c.domain, name, s, frames), { ids })
}

/* ---------------------------------- effects ---------------------------------- */

export type Holder = { kind: 'clip'; ids?: readonly string[] } | { kind: 'track'; id: string }

const effectsOn = (list: readonly Effect[] | undefined): readonly Effect[] => list ?? []

/** Change the effects of clips, or of a track. */
function withEffects(e: FluxEditor, on: Holder, fn: (list: readonly Effect[]) => readonly Effect[], merge?: string): boolean {
  if (on.kind === 'track') return setTrack(e, on.id, (d) => put(d, fn(effectsOn(d.effects))), 'effect', merge)
  return each(e, 'effect', (c) => put(c.domain, fn(effectsOn(c.domain.effects))), { ids: on.ids, merge })
}
function put<T extends { effects?: readonly Effect[] }>(d: T, list: readonly Effect[]): T {
  if (list === d.effects) return d
  const { effects: _was, ...rest } = d
  return (list.length ? { ...rest, effects: list } : rest) as T
}

/** The clips selected this can be done to: a picture's effect is not for its sound. */
export function effectTargets(e: FluxEditor, what: 'video' | 'audio'): string[] {
  const tree = e.payload?.tree
  return tree ? e.selection().filter((c) => { const t = tree.objects[c.parentId!]; return isTrack(t) && t.domain.kind === what }).map((c) => c.id) : []
}

export function addEffect(e: FluxEditor, kind: EffectKind, on?: Holder, values: Readonly<Record<string, number>> = {}): boolean {
  const holder = on ?? { kind: 'clip' as const, ids: effectTargets(e, effectSpec(kind).for) }
  if (holder.kind === 'clip' && !(holder.ids ?? [...e.selected]).length) return e.say('refused.nothing'), false
  return withEffects(e, holder, (list) => [...list, { id: nid('fx'), kind, on: true, values }])
}
export const removeEffect = (e: FluxEditor, on: Holder, id: string): boolean => withEffects(e, on, (list) => list.filter((x) => x.id !== id))
export const changeEffect = (e: FluxEditor, on: Holder, id: string, to: Partial<Pick<Effect, 'on' | 'values'>>, merge?: string): boolean =>
  withEffects(e, on, (list) => list.map((x) => (x.id === id ? relinkedEffect(x, { ...x, ...to, values: to.values ? { ...x.values, ...to.values } : x.values }) : x)), merge)
export const resetEffect = (e: FluxEditor, on: Holder, id: string): boolean => withEffects(e, on, (list) => list.map((x) => (x.id === id ? relinkedEffect(x, { ...x, values: {} }) : x)))
export function moveEffect(e: FluxEditor, on: Holder, id: string, by: 1 | -1): boolean {
  return withEffects(e, on, (list) => {
    const i = list.findIndex((x) => x.id === id)
    if (i < 0 || !list[i + by]) return list
    const next = [...list]
    ;[next[i], next[i + by]] = [next[i + by], next[i]]
    return next
  })
}

/** The clip's own correction of a kind: the first of its effects that is one, and not one a look came with. */
export const gradeOf = (editor: FluxEditor, id: string, kind: EffectKind) => {
  const c = editor.payload?.tree.objects[id]
  return isClip(c) ? c.domain.effects?.find((x) => x.kind === kind && !x.look) : undefined
}

/** Set numbers of a correction, which is put on the clip by being used: before its look, which is made for a picture already right. */
export function grade(editor: FluxEditor, id: string, kind: EffectKind, values: Readonly<Record<string, number>>): void {
  const fx = gradeOf(editor, id, kind)
  if (fx) setValues(editor, 'effect', Object.fromEntries(Object.entries(values).map(([k, v]) => [`fx.${fx.id}.${k}`, v])), [id])
  else
    withEffects(editor, { kind: 'clip', ids: [id] }, (list) => {
      const looks = list.findIndex((x) => x.look)
      const at = looks < 0 ? list.length : looks
      return [...list.slice(0, at), { id: nid('fx'), kind, on: true, values }, ...list.slice(at)]
    })
}

/** What a clip looks and sounds like, copied to put on another: where it is, and what is done to it. */
let copiedLook: Partial<ClipDomain> | null = null
export function copyLook(e: FluxEditor): boolean {
  const [c] = e.selection()
  if (!c) return false
  const { placement, opacity, blend, gain, pan, effects, mask, motionBlur, shutter } = c.domain
  // which moments of its film it shows is not what it looks like
  copiedLook = { placement, opacity, blend, gain, pan, keys: withKeys(c.domain, 'time', []).keys, effects, mask, motionBlur, shutter }
  return true
}
export const pasteLook = (e: FluxEditor): boolean =>
  !!copiedLook &&
  each(e, 'pasteLook', (c) => {
    const kept = Object.fromEntries(Object.entries(copiedLook!).filter(([, v]) => v !== undefined))
    const { pan: _p, keys: _k, effects: _e, mask: _m, motionBlur: _b, shutter: _s, ...d } = c.domain
    return withKeys({ ...d, ...kept } as ClipDomain, 'time', keysOf(c.domain, 'time'))
  })

/* --------------------------------- transitions --------------------------------- */

export type Side = 'enter' | 'leave'

export function setTransition(e: FluxEditor, clipId: string, side: Side, to: Transition | null, merge?: string): boolean {
  return each(e, 'transition', (c) => {
    if (!to) {
      const { [side]: was, ...d } = c.domain
      return was ? (d as ClipDomain) : c.domain
    }
    return { ...c.domain, [side]: { ...to, duration: Math.max(1, Math.min(Math.round(to.duration), c.domain.duration)) } }
  }, { ids: [clipId], merge })
}

/** The edge nearest the playhead on what is selected, or on the tracks a source goes on: where a transition would go. */
export function edgeHere(e: FluxEditor): { clip: ClipObject; side: Side } | null {
  const tree = e.payload?.tree
  if (!tree || !e.sequenceId) return null
  const chosen = e.selection()
  const clips = chosen.length ? chosen : [e.targets.video, e.targets.audio].flatMap((t) => (t ? clipsOf(tree, t) : []))
  let best: { clip: ClipObject; side: Side; far: number } | null = null
  for (const clip of clips) {
    for (const side of ['enter', 'leave'] as const) {
      const far = Math.abs((side === 'enter' ? clip.domain.start : endOf(clip)) - e.frame)
      // where two touch, it is the second that comes in over the first
      if (!best || far < best.far || (far === best.far && side === 'enter')) best = { clip, side, far }
    }
  }
  if (best?.side === 'leave') {
    const next = clipsOf(tree, best.clip.parentId!).find((c) => c.domain.start === endOf(best!.clip))
    if (next) return { clip: next, side: 'enter' }
  }
  return best
}

export function addTransition(e: FluxEditor, kind: Transition['kind'] = 'dissolve', at = edgeHere(e)): boolean {
  const s = e.sequence?.domain
  if (!at || !s) return e.say('refused.nothing'), false
  return setTransition(e, at.clip.id, at.side, { kind, duration: at.clip.domain[at.side]?.duration ?? secondsToFrame(1, s.rate), side: at.clip.domain[at.side]?.side ?? 'left' })
}

/* ---------------------------- masks, mattes, parents ---------------------------- */

const withoutMask = (keys: ClipDomain['keys'], of = 'mask.') => Object.fromEntries(Object.entries(keys ?? {}).filter(([name]) => !name.startsWith(of)))

export function setMask(e: FluxEditor, to: Partial<Mask> | null, size?: { width: number; height: number }): boolean {
  return each(e, 'mask', (c) => {
    if (!to) {
      const { mask: was, keys, ...d } = c.domain
      if (!was) return c.domain
      const left = withoutMask(keys)
      return Object.keys(left).length ? { ...d, keys: left } : d
    }
    const from: Mask = c.domain.mask ?? { shape: 'rect', x: 0, y: 0, width: Math.round((size?.width ?? 960) * 0.6), height: Math.round((size?.height ?? 540) * 0.6), radius: 0, feather: 0, inverted: false }
    const mask = { ...from, ...to }
    // another shape has not the points of the one before, nor what they did
    if (to.shape && to.shape !== 'path') delete (mask as { points?: unknown }).points
    const { keys, ...d } = c.domain
    const left = withoutMask(keys, 'mask.p')
    return to.shape && Object.keys(left).length < Object.keys(keys ?? {}).length ? { ...d, ...(Object.keys(left).length ? { keys: left } : {}), mask } : { ...c.domain, mask }
  }, { merge: to ? `mask.${Object.keys(to).join()}` : undefined })
}

/** Say something of a clip that is not a number, or stop saying it. */
export function setFact<K extends 'matte' | 'motionBlur' | 'shutter' | 'between' | 'channels'>(e: FluxEditor, what: K, to: ClipDomain[K] | null): boolean {
  return each(e, ({ matte: 'mask', motionBlur: 'motion', shutter: 'motion', between: 'speed', channels: 'gain' } as const)[what], (c) => {
    const { [what]: was, ...d } = c.domain
    if (!to) return was ? (d as ClipDomain) : c.domain
    return { ...c.domain, [what]: to }
  }, { ids: effectTargets(e, what === 'channels' ? 'audio' : 'video'), merge: what === 'shutter' ? 'shutter' : undefined })
}

/** Fix clips to another, which they then follow; `null` lets them go. They stay where they are now. */
export function setParent(e: FluxEditor, parent: string | null): boolean {
  const tree = e.payload?.tree
  if (!tree) return false
  return each(e, 'parent', (c) => parented(tree, c, parent, e.frame) ?? c.domain, { ids: effectTargets(e, 'video').filter((id) => id !== parent) })
}

export function nestSelection(e: FluxEditor): boolean {
  const tree = e.payload?.tree
  if (!tree || !e.sequenceId || !e.selected.size) return false
  let n = 1
  const names = new Set(Object.values(tree.objects).map((o) => o.name))
  while (names.has(`${e.names.nest} ${n}`)) n++
  return e.edit(nestClips(tree, e.sequenceId, e.selected, `${e.names.nest} ${n}`), 'nest', { select: true })
}

/* ---------------------------------- graphics ---------------------------------- */

/** Put something on the highest video track that is free there, or on a new one over them all. */
export function putOnTop(e: FluxEditor, source: ClipSource, name: string, options: { at?: number; duration?: number; x?: number; y?: number; scale?: number } = {}): string | null {
  const tree = e.payload?.tree
  const s = e.sequence
  if (!tree || !s) return null
  const start = options.at ?? e.frame
  const duration = Math.max(1, options.duration ?? secondsToFrame(STILL_SECONDS, s.domain.rate))
  const tracks = tracksOfKind(tree, s.id, 'video')
  const free = (id: string) => !tree.objects[id]?.flags.locked && !clipsOf(tree, id).some((c) => c.domain.start < start + duration && endOf(c) > start)
  // over what is there, and not in a hole under it
  let track: FluxObject | null = null
  for (const t of [...tracks].reverse()) {
    if (!free(t.id)) break
    track = t
  }
  const made = track ? null : makeTrack(s.id, 'video', lastIn(tree, s.id))
  const clip = makeClip((track ?? made!).id, name, source, { start, duration, in: 0 })
  const at = { ...clip, domain: { ...clip.domain, placement: { ...clip.domain.placement, x: options.x ?? 0, y: options.y ?? 0, scale: options.scale ?? 1 } } }
  if (!e.apply({ op: 'insert', objects: made ? [made, at] : [at] }, 'graphic')) return null
  e.select([at.id])
  return at.id
}

export function addGraphic(e: FluxEditor, name: GraphicName, label: string, more: Partial<Graphic> = {}): string | null {
  const s = e.sequence?.domain
  if (!s) return null
  const { graphic, x, y } = graphicFor(name, s)
  return putOnTop(e, { kind: 'graphic', graphic: { ...graphic, ...more } as Graphic }, label, { x, y })
}

/** Change what graphics are; numbers that move get a key, as everywhere. */
export function setGraphic(e: FluxEditor, to: Partial<Record<string, unknown>>, ids?: readonly string[], merge?: string): boolean {
  return each(e, 'graphic', (c, k) => {
    const { source } = c.domain
    if (source.kind !== 'graphic') return c.domain
    const moving = Object.entries(to).filter(([name, v]) => typeof v === 'number' && propertyOf(c.domain, `g.${name}`))
    const still = Object.fromEntries(Object.entries(to).filter(([name]) => !moving.some(([m]) => m === name)))
    const d: ClipDomain = Object.keys(still).length ? { ...c.domain, source: { kind: 'graphic', graphic: relinked(source.graphic, { ...source.graphic, ...still } as Graphic) } } : c.domain
    return withValues(d, k, Object.fromEntries(moving.map(([name, v]) => [`g.${name}`, v as number])))
  }, { ids, merge: merge ?? `graphic.${Object.keys(to).join()}` })
}

/* ------------------------------ tracks and the whole ------------------------------ */

export function setTrack(e: FluxEditor, id: string, fn: (d: TrackDomain) => TrackDomain, step: FluxStep = 'track', merge?: string): boolean {
  const t = e.payload?.tree.objects[id]
  if (!isTrack(t)) return false
  const domain = fn(t.domain)
  return domain !== t.domain && e.apply(updateIn(e.payload!.tree, [{ ...t, domain }]), step, merge)
}
/** Of what moves, a key where the playhead is; of what does not, the value itself. */
export const setTrackLevel = (e: FluxEditor, id: string, to: Partial<Record<TrackMove, number>>): boolean =>
  setTrack(e, id, (d) => (Object.entries(to) as [TrackMove, number][]).reduce((out, [name, v]) => {
    const { min, max } = trackLimits(name)
    const value = Math.min(max, Math.max(min, v))
    return trackKeys(d, name).length ? withTrackKeys(out, name, withKey(trackKeys(d, name), e.frame, value)) : { ...out, [name]: value }
  }, d), 'gain', `track.${id}.${Object.keys(to).join()}.${e.frame}`)

function withTrackKeys(d: TrackDomain, name: TrackMove, keys: Keys): TrackDomain {
  const { keys: was, ...rest } = d
  const { [name]: _gone, ...others } = was ?? {}
  const next = keys.length ? { ...others, [name]: keys } : others
  return Object.keys(next).length ? { ...rest, keys: next } : rest
}
/** A track's fader or its side begins to move, or stays as it is here. */
export const toggleTrackMoves = (e: FluxEditor, id: string, name: TrackMove): boolean =>
  setTrack(e, id, (d) => {
    const v = trackAt(d, name, e.frame)
    return trackKeys(d, name).length ? { ...withTrackKeys(d, name, []), [name]: v } : withTrackKeys(d, name, withKey([], e.frame, v))
  }, 'keyframe')
/** A key where the playhead is, or not the one there. */
export const toggleTrackKey = (e: FluxEditor, id: string, name: TrackMove): boolean =>
  setTrack(e, id, (d) => {
    const [keys, v] = [trackKeys(d, name), trackAt(d, name, e.frame)]
    if (!keys.some((k) => k.at === e.frame)) return withTrackKeys(d, name, withKey(keys, e.frame, v))
    const rest = withoutKey(keys, e.frame)
    return rest.length ? withTrackKeys(d, name, rest) : { ...withTrackKeys(d, name, []), [name]: v }
  }, 'keyframe')
/** To the key of a track before the playhead, or after. */
export function toTrackKey(e: FluxEditor, id: string, name: TrackMove, by: 1 | -1): void {
  const t = e.payload?.tree.objects[id]
  if (!isTrack(t)) return
  const at = trackKeys(t.domain, name).map((k) => k.at)
  const to = by > 0 ? at.find((f) => f > e.frame) : at.filter((f) => f < e.frame).pop()
  if (to === undefined) return
  e.goTo(to)
  e.reveal(to)
}

export function setMaster(e: FluxEditor, to: Partial<Pick<SequenceDomain, 'gain' | 'limiter'>>): boolean {
  const s = e.payload && e.sequenceId ? e.payload.tree.objects[e.sequenceId] : null
  return isSequence(s) && e.apply(updateIn(e.payload!.tree, [{ ...s, domain: { ...s.domain, ...to } }]), 'gain', `master.${Object.keys(to).join()}`)
}



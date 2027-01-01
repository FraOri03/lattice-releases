import { reverseKeys, scaleKeys, smoothed, straightened, type Ease } from '../model/animate'
import { linkedWith } from '../model/document'
import { freezeAt, setSection } from '../model/edits'
import type { MaskPoint } from '../model/look'
import { pointNames, pointsOf, repointed } from '../model/maskPath'
import { updateIn, type FluxPatch } from '../model/patch'
import { isRemapped, keysOf, propertyAt, propertyOf, remap, withKeys } from '../model/properties'
import { readEase } from '../model/readLook'
import { isClip, type ClipDomain, type ClipObject } from '../model/types'
import type { FluxEditor } from './editor'
import { chooseKeys, each, editKeys, localFrame, setMask, withValues } from './motion'
import '@/lib/storage/onceShared'
import { vaultLocal } from '@/lib/storage/vaultLocal'
import { vaultKey } from '@/lib/storage/vaultScope'

/** The shape of a movement (30.6, 30.7): the way it goes on the frame, how a film's own time goes by, and outlines drawn by hand. */

/* ------------------------------- a film's own time ------------------------------- */

/** The clips asked about and, when they go together, what is linked to them: a picture and its sound keep one time. */
function timed(e: FluxEditor, ids: readonly string[] = [...e.selected]): ClipObject[] {
  const tree = e.payload?.tree
  if (!tree) return []
  const all = new Map<string, ClipObject>()
  for (const id of ids) {
    const c = tree.objects[id]
    if (!isClip(c)) continue
    for (const m of e.preferences.linked ? linkedWith(tree, c) : [c]) if (propertyOf(m.domain, 'time')) all.set(m.id, m)
  }
  return [...all.values()]
}

/** Let clips go by as keys say, beginning with what they do now; or at their speed again. */
export function toggleRemap(e: FluxEditor, ids?: readonly string[]): boolean {
  const clips = timed(e, ids)
  if (!clips.length) return e.say('refused.nothing'), false
  const on = clips.some((c) => isRemapped(c.domain))
  return each(e, 'speed', (c) => (on ? withKeys(c.domain, 'time', []) : remap(c.domain)), { ids: clips.map((c) => c.id) })
}

/** The stretch of a clip's time the playhead is in: how fast it goes, all told, and whether that changes on the way. */
export function sectionAt(d: ClipDomain, k: number): { from: number; to: number; speed: number; eased: boolean } | null {
  const keys = keysOf(d, 'time')
  const i = keys.findIndex((a, j) => keys[j + 1] && k >= a.at && k < keys[j + 1].at)
  if (i < 0) return null
  const [a, b] = [keys[i], keys[i + 1]]
  return { from: a.at, to: b.at, speed: a.ease === 'hold' ? 0 : (b.v - a.v) / (b.at - a.at), eased: a.ease !== 'linear' && a.ease !== 'hold' }
}

/** Make the stretch under the playhead go by at a speed: it lasts as long as that takes, and what comes after moves. */
export function paceHere(e: FluxEditor, clip: ClipObject, speed: number, ripple = true): boolean {
  const s = e.sequence
  return !!s && !!e.payload && e.edit(setSection(e.payload.tree, s.id, clip.id, localFrame(e, clip), speed, { ripple, linked: e.preferences.linked }), 'speed')
}

/** Stand still at the playhead for some frames, and then go on. */
export function freezeHere(e: FluxEditor, clip: ClipObject, frames: number, ripple = true): boolean {
  const s = e.sequence
  return !!s && !!e.payload && e.edit(freezeAt(e.payload.tree, s.id, clip.id, localFrame(e, clip), frames, { ripple, linked: e.preferences.linked }), 'speed')
}

/* -------------------------------- the keys chosen -------------------------------- */

export function reverseChosenKeys(e: FluxEditor): boolean {
  const all = e.keys
  if (!editKeys(e, 'keyframe', (keys, which) => reverseKeys(keys, which))) return false
  // each property's are turned about their own first and last
  chooseKeys(e, all.map((r) => {
    const at = all.filter((x) => x.clipId === r.clipId && x.name === r.name).map((x) => x.at)
    return { ...r, at: Math.min(...at) + Math.max(...at) - r.at }
  }))
  return true
}

/** Bring the keys chosen closer together, or take them further apart: from the first of them all, or from the last. */
export function scaleChosenKeys(e: FluxEditor, by: number, from: 'first' | 'last' = 'first'): boolean {
  const tree = e.payload?.tree
  if (!tree || e.keys.length < 2 || !(by > 0) || by === 1) return false
  const startOf = (id: string) => (tree.objects[id] as ClipObject).domain.start
  const all = e.keys
  const at = all.map((r) => r.at + startOf(r.clipId))
  const still = from === 'first' ? Math.min(...at) : Math.max(...at)
  let done = false
  for (const [i, clipId] of [...new Set(all.map((r) => r.clipId))].entries()) {
    e.keys = all.filter((r) => r.clipId === clipId)
    done = editKeys(e, 'keyframe', (keys, which) => scaleKeys(keys, which, still - startOf(clipId), by), i ? 'keys.scale' : undefined) || done
  }
  chooseKeys(e, all.map((r) => ({ ...r, at: Math.round(still - startOf(r.clipId) + (r.at + startOf(r.clipId) - still) * by) })))
  return done
}

/* ------------------------------- the way on the frame ------------------------------- */

const AXES = ['x', 'y'] as const
/** The keys a clip's place has on both axes: where its way can bend. */
export const turnsOf = (d: ClipDomain): number[] => keysOf(d, 'x').map((k) => k.at).filter((at) => keysOf(d, 'y').some((k) => k.at === at))

/** A clip's way with the handles of one of its points moved; the other follows, unless it is let go. */
export function bendPatch(e: FluxEditor, clip: ClipObject, at: number, side: 'into' | 'out', to: { x: number; y: number }, alone = false): FluxPatch | null {
  const tree = e.payload?.tree
  if (!tree || e.isLocked(clip.parentId!)) return null
  const other = side === 'into' ? 'out' : 'into'
  const far = Math.hypot(to.x, to.y)
  const was = Math.hypot(...AXES.map((axis) => keysOf(clip.domain, axis).find((k) => k.at === at)?.[other] ?? 0))
  // it stays as long as it was, the other way
  const k = alone || !far ? 0 : (was || far) / far
  const d = AXES.reduce<ClipDomain>((out, axis) => withKeys(out, axis, keysOf(out, axis).map((q) => (q.at === at ? { ...q, [side]: to[axis], ...(alone ? {} : { [other]: -to[axis] * k || 0 }) } : q))), clip.domain)
  return updateIn(tree, [{ ...clip, domain: d }])
}

/** Take the way of clips through its points with no corner, or straight from one to the next; the points chosen, or all of them. */
export function bendWay(e: FluxEditor, how: 'smooth' | 'straight', ids?: readonly string[], only?: number): boolean {
  return each(e, 'motion', (c) => {
    const turns = turnsOf(c.domain)
    if (turns.length < 2) return c.domain
    const chosen = e.keys.filter((k) => k.clipId === c.id && (k.name === 'x' || k.name === 'y')).map((k) => k.at)
    const which = new Set(only !== undefined ? [only] : chosen.length ? chosen : turns)
    return AXES.reduce<ClipDomain>((d, axis) => withKeys(d, axis, (how === 'smooth' ? smoothed : straightened)(keysOf(d, axis), which)), c.domain)
  }, { ids })
}
export const isSmooth = (d: ClipDomain, at: number): boolean => AXES.some((axis) => keysOf(d, axis).some((k) => k.at === at && (!!k.into || !!k.out)))

/* ------------------------------- outlines by hand ------------------------------- */

/** Give a clip a mask drawn by hand. Points in pixels of its picture, from its middle. */
export const drawMask = (e: FluxEditor, points: readonly MaskPoint[]): boolean => points.length >= 3 && setMask(e, { shape: 'path', points, x: 0, y: 0 })
/** Go on by hand from the shape a mask is. */
export const maskToPath = (e: FluxEditor): boolean => each(e, 'mask', (c) => (c.domain.mask && c.domain.mask.shape !== 'path' ? { ...c.domain, mask: { ...c.domain.mask, shape: 'path', points: pointsOf(c.domain.mask) } } : c.domain))
export const editPoints = (e: FluxEditor, id: string, change: (points: readonly MaskPoint[]) => readonly MaskPoint[]): boolean => each(e, 'mask', (c) => repointed(c.domain, change), { ids: [id] })

/** What moving points of a mask comes to: where they have keys, keys at the playhead. */
export function pointPatch(e: FluxEditor, clip: ClipObject, values: Readonly<Record<string, number>>): FluxPatch | null {
  const tree = e.payload?.tree
  if (!tree || e.isLocked(clip.parentId!)) return null
  return updateIn(tree, [{ ...clip, domain: withValues(clip.domain, localFrame(e, clip), values) }])
}
export const maskNames = (c: ClipObject): string[] => pointNames(c.domain.mask?.points?.length ?? 0)
export const pointAt = (c: ClipObject, i: number, k: number): MaskPoint => Object.fromEntries((['x', 'y', 'inX', 'inY', 'outX', 'outY'] as const).map((what) => [what, propertyAt(c.domain, `mask.p${i}.${what}`, k)])) as unknown as MaskPoint

/* ------------------------------- one's own easings ------------------------------- */

const KEY = vaultKey('lattice-flux-easings')
const MOST = 40
export interface OwnEase {
  name: string
  ease: Ease
}
let own: readonly OwnEase[] | null = null
const listeners = new Set<() => void>()
function readOwn(): readonly OwnEase[] {
  try {
    const raw: unknown = JSON.parse(vaultLocal.getItem(KEY) ?? '[]')
    return Array.isArray(raw) ? raw.slice(0, MOST).flatMap((x: { name?: unknown; ease?: unknown }) => (typeof x?.name === 'string' && x.name && Array.isArray(x.ease) ? [{ name: x.name.slice(0, 60), ease: readEase(x.ease) }] : [])) : []
  } catch {
    return []
  }
}
export const ownEases = (): readonly OwnEase[] => (own ??= readOwn())
export function watchEases(fn: () => void): () => void {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}
function write(next: readonly OwnEase[]): boolean {
  try {
    vaultLocal.setItem(KEY, JSON.stringify(next))
  } catch {
    return false
  }
  own = next
  for (const fn of listeners) fn()
  return true
}
/** Keep a curve under a name; one kept under it before is this one now. */
export const keepEase = (name: string, ease: Ease): boolean => !!name.trim() && typeof ease !== 'string' && write([...readOwn().filter((x) => x.name !== name.trim()), { name: name.trim().slice(0, 60), ease }].slice(-MOST))
export const forgetEase = (name: string): boolean => write(readOwn().filter((x) => x.name !== name))


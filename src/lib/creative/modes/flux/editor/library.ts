import { nid } from '@/lib/id'
import { effectSpec, type Effect, type EffectKind } from '../model/look'
import { aimOf, kept, takes, withPreset, type Aim, type Preset } from '../model/library'
import { readEffects } from '../model/readLook'
import { isClip, isTrack, type ClipObject } from '../model/types'
import type { FluxEditor } from './editor'
import { each, setValues } from './motion'
import '@/lib/storage/onceShared'
import { vaultLocal } from '@/lib/storage/vaultLocal'
import { vaultKey } from '@/lib/storage/vaultScope'

/** Putting what is ready-made on clips (30.8), and keeping one's own. */

/** The clips, of the ones named or selected, that this can be put on. */
export function presetTargets(e: FluxEditor, aim: Aim, ids: readonly string[] = [...e.selected]): string[] {
  const tree = e.payload?.tree
  if (!tree) return []
  return ids.filter((id) => {
    const c = tree.objects[id]
    const track = isClip(c) ? tree.objects[c.parentId!] : null
    return isClip(c) && isTrack(track) && takes(c.domain, aim, track.domain.kind)
  })
}

/** One step, whatever it brings. */
export function applyPreset(e: FluxEditor, preset: Preset, name: string, on?: readonly string[]): boolean {
  const s = e.sequence?.domain
  const ids = presetTargets(e, aimOf(preset), on)
  if (!s || !ids.length) return e.say('refused.nothing'), false
  return each(e, 'preset', (c) => withPreset(c.domain, preset, name, s, () => nid('fx')), { ids })
}

/* ----------------------------------- the look ----------------------------------- */

export interface WornLook {
  name: string
  effects: readonly Effect[]
  /** How strong its effects are said to be; `null` when each says something else. */
  strength: number | null
  on: boolean
}

export function lookOf(c: ClipObject | null | undefined): WornLook | null {
  const effects = c?.domain.effects?.filter((x) => x.look) ?? []
  if (!effects.length) return null
  const strengths = new Set(effects.map((x) => x.values.strength ?? 100))
  return { name: effects[0].look!, effects, strength: strengths.size === 1 ? [...strengths][0] : null, on: effects.some((x) => x.on) }
}

export const setLookStrength = (e: FluxEditor, c: ClipObject, v: number): boolean => {
  const look = lookOf(c)
  return !!look && setValues(e, 'effect', Object.fromEntries(look.effects.map((x) => [`fx.${x.id}.strength`, v])), [c.id])
}
export const setLookOn = (e: FluxEditor, ids: readonly string[], on: boolean): boolean =>
  each(e, 'effect', (c) => (c.domain.effects?.some((x) => x.look && x.on !== on) ? { ...c.domain, effects: c.domain.effects.map((x) => (x.look ? { ...x, on } : x)) } : c.domain), { ids })
export const removeLook = (e: FluxEditor, ids: readonly string[]): boolean =>
  each(e, 'effect', (c) => {
    if (!lookOf(c)) return c.domain
    const { effects, ...d } = c.domain
    const left = effects!.filter((x) => !x.look)
    return left.length ? { ...d, effects: left } : d
  }, { ids })

/* ------------------------------------ one's own ------------------------------------ */

/** Presets a person made, kept on this device as their other habits are. */
export interface OwnPreset {
  id: string
  name: string
  preset: Preset
}

const KEY = vaultKey('lattice-flux-looks')
const MOST = 200
let own: readonly OwnPreset[] | null = null
const listeners = new Set<() => void>()

/** Read as if somebody else had written it: whatever is not an effect of ours is left out. */
function readOwn(): readonly OwnPreset[] {
  try {
    const raw: unknown = JSON.parse(vaultLocal.getItem(KEY) ?? '[]')
    if (!Array.isArray(raw)) return []
    return raw.slice(0, MOST).flatMap((one: { id?: unknown; name?: unknown; grade?: unknown; effects?: unknown }) => {
      if (typeof one?.id !== 'string' || typeof one.name !== 'string' || !Array.isArray(one.effects)) return []
      const effects = readEffects(one.effects.map((x, i) => (Array.isArray(x) ? { id: `e${i}`, kind: x[0], values: x[1] } : null)))
      return effects ? [{ id: one.id, name: one.name.slice(0, 80), preset: { ...(one.grade === true ? { grade: true as const } : {}), effects: effects.map((x) => [x.kind, x.values] as const) } }] : []
    })
  } catch {
    return []
  }
}
export const ownPresets = (): readonly OwnPreset[] => (own ??= readOwn())
export function watchOwn(fn: () => void): () => void {
  // another tab may have kept one
  const heard = (ev: StorageEvent) => ev.key === KEY && ((own = null), fn())
  globalThis.addEventListener?.('storage', heard)
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
    globalThis.removeEventListener?.('storage', heard)
  }
}

function writeOwn(next: readonly OwnPreset[]): boolean {
  try {
    vaultLocal.setItem(KEY, JSON.stringify(next.map(({ id, name, preset }) => ({ id, name, grade: preset.grade, effects: preset.effects }))))
  } catch {
    return false
  }
  own = next
  for (const fn of listeners) fn()
  return true
}

const GRADING = ['colour', 'grade']
/** Keep the effects of a clip under a name. All of them colour, they are a look: put on a clip that has one, it takes its place. */
export function keepPreset(e: FluxEditor, c: ClipObject, name: string): boolean {
  const s = e.sequence?.domain
  const effects = c.domain.effects?.filter((x) => x.on) ?? []
  if (!s || !effects.length || !name.trim()) return false
  const grade = effects.every((x) => GRADING.includes(effectSpec(x.kind).group) || !!x.look)
  const list: [EffectKind, Record<string, number>][] = effects.map((x) => kept(x, s))
  // read again, not from what this tab remembers: another may have kept one since
  return writeOwn([...readOwn(), { id: nid('own'), name: name.trim().slice(0, 80), preset: { ...(grade ? { grade: true as const } : {}), effects: list } }].slice(-MOST))
}
export const forgetPreset = (id: string): boolean => writeOwn(readOwn().filter((x) => x.id !== id))

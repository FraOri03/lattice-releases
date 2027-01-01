import { bent, eased, isBent, keyBefore, shifted, stretched, valueAt, type Key, type Keys, type KeyTracks } from './animate.js'
import { between, GRAPHIC_PARAMS, paramOf, valueOf, type Param } from './look.js'
import { relinkedEffect } from './swatches.js'
import type { ClipDomain, Placement, TrackDomain } from './types.js'

/**
 * Every number of a clip that can change over time, by name (30.6):
 *
 * - `x`, `y`, `scale`, `stretch`, `rotation`, `anchorX`, `anchorY`, `opacity`, `gain`, `pan`
 * - `time`: which moment of its source it shows, in frames of the sequence. Without
 *   keys the source goes by at the clip's speed; with them it goes as they say
 *   (30.7), faster, slower, standing still or backwards
 * - `mask.x`, `mask.width`, `mask.feather`…, and `mask.p3.x`, `mask.p3.outY`… of a mask drawn point by point
 * - `g.size`, `g.trimEnd`… of a graphic
 * - `fx.<effect id>.<parameter>`
 *
 * `settled` is the clip as it is at a frame: the same object when nothing in it
 * moves. Everything that draws, measures or shows a clip asks for that and then
 * reads plain numbers, so nothing else has to know that keys exist.
 */

export const PLACED = ['x', 'y', 'scale', 'stretch', 'rotation', 'anchorX', 'anchorY'] as const satisfies readonly (keyof Placement)[]
const MASKED = ['x', 'y', 'width', 'height', 'radius', 'feather'] as const

const spec = (id: string, min: number, max: number, by: number, step: number, unit?: Param['unit']): Param => ({ id, min, max, default: by, step, ...(unit ? { unit } : {}) })
const OWN: Readonly<Record<string, Param>> = {
  x: spec('x', -1e6, 1e6, 0, 1, 'px'),
  y: spec('y', -1e6, 1e6, 0, 1, 'px'),
  scale: spec('scale', 0, 1000, 1, 0.01),
  stretch: spec('stretch', -100, 100, 1, 0.01),
  rotation: spec('rotation', -1e6, 1e6, 0, 0.1, '°'),
  anchorX: spec('anchorX', -1e6, 1e6, 0, 1, 'px'),
  anchorY: spec('anchorY', -1e6, 1e6, 0, 1, 'px'),
  opacity: spec('opacity', 0, 1, 1, 0.01),
  gain: spec('gain', -96, 24, 0, 0.1, 'dB'),
  pan: spec('pan', -1, 1, 0, 0.01),
}
const TIME = spec('time', 0, 1e9, 0, 1)
/** What a point of a mask says: where it is, and its two handles from there. */
export const POINT = ['x', 'y', 'inX', 'inY', 'outX', 'outY'] as const
const MASK_PARAM = spec('mask', -1e5, 1e5, 0, 1, 'px')

/** What a property of this clip may be, or null when it has no such property. */
export function propertyOf(d: ClipDomain, name: string): Param | null {
  if (OWN[name]) return OWN[name]
  const [kind, a, b] = name.split('.')
  if (name === 'time') return d.source.kind === 'media' || d.source.kind === 'sequence' ? TIME : null
  if (kind === 'mask' && b) return d.mask?.points?.[Number(a.slice(1))] && (POINT as readonly string[]).includes(b) ? MASK_PARAM : null
  if (kind === 'mask') return d.mask && (MASKED as readonly string[]).includes(a) ? MASK_PARAM : null
  if (kind === 'g') return d.source.kind === 'graphic' ? (GRAPHIC_PARAMS[d.source.graphic.type].find((x) => x.id === a) ?? null) : null
  if (kind === 'fx') {
    const effect = d.effects?.find((e) => e.id === a)
    return (effect && paramOf(effect.kind, b)) ?? null
  }
  return null
}

/** What it is without its keys. */
export function restingValue(d: ClipDomain, name: string): number {
  if ((PLACED as readonly string[]).includes(name)) return d.placement[name as keyof Placement]
  if (name === 'opacity') return d.opacity
  if (name === 'gain') return d.gain
  if (name === 'pan') return d.pan ?? 0
  const [kind, a, b] = name.split('.')
  if (kind === 'mask' && b) return d.mask?.points?.[Number(a.slice(1))]?.[b as (typeof POINT)[number]] ?? 0
  if (kind === 'mask') return (d.mask as unknown as Record<string, number> | null | undefined)?.[a] ?? 0
  if (kind === 'g') return d.source.kind === 'graphic' ? Number((d.source.graphic as unknown as Record<string, unknown>)[a] ?? 0) : 0
  const effect = kind === 'fx' ? d.effects?.find((e) => e.id === a) : undefined
  return effect ? valueOf(effect, b) : 0
}

/** With the value itself changed, whatever its keys are. */
export function withValue(d: ClipDomain, name: string, v: number): ClipDomain {
  if ((PLACED as readonly string[]).includes(name)) return { ...d, placement: { ...d.placement, [name]: v } }
  if (name === 'opacity' || name === 'gain' || name === 'pan') return { ...d, [name]: v }
  const [kind, a, b] = name.split('.')
  if (kind === 'mask' && b) return d.mask?.points ? { ...d, mask: { ...d.mask, points: d.mask.points.map((p, i) => (i === Number(a.slice(1)) ? { ...p, [b]: v } : p)) } } : d
  if (kind === 'mask') return d.mask ? { ...d, mask: { ...d.mask, [a]: v } } : d
  if (kind === 'g') return d.source.kind === 'graphic' ? { ...d, source: { kind: 'graphic', graphic: { ...d.source.graphic, [a]: v } as typeof d.source.graphic } } : d
  if (kind === 'fx') return { ...d, effects: d.effects?.map((e) => (e.id === a ? relinkedEffect(e, { ...e, values: { ...e.values, [b]: v } }) : e)) }
  return d
}

export const keysOf = (d: ClipDomain, name: string): Keys => d.keys?.[name] ?? []

/** With these keys, or with none: an empty list is no list. */
export function withKeys(d: ClipDomain, name: string, keys: Keys): ClipDomain {
  const { [name]: _was, ...rest } = d.keys ?? {}
  const next: KeyTracks = keys.length ? { ...rest, [name]: keys } : rest
  if (Object.keys(next).length) return { ...d, keys: next }
  const { keys: _keys, ...still } = d
  return still
}

/** Where in the source a clip's k-th frame is when nothing but its speed says so, in frames of its sequence. */
export const plainTime = (d: ClipDomain, k: number): number => (d.in + (d.reversed ? d.duration - 1 - k : k) * d.speed.num) / d.speed.den
/** Whether a clip's source goes by as its keys say. */
export const isRemapped = (d: ClipDomain): boolean => !!d.keys?.time?.length

/** The same clip going by as keys say, which say what it did without them. */
export function remap(d: ClipDomain): ClipDomain {
  if (isRemapped(d) || !propertyOf(d, 'time')) return d
  // the last moment is the one after its last frame, so that every frame keeps its own; backwards there is none before the first
  const last = Math.max(1, d.reversed ? d.duration - 1 : d.duration)
  return withKeys(d, 'time', [{ at: 0, v: plainTime(d, 0), ease: 'linear' }, { at: last, v: Math.max(0, plainTime(d, last)), ease: 'linear' }])
}

/** How long a stretch of a path is by its parts: the same distance is gone in the same time, however it bends. */
const PARTS = 48
const lengths = new WeakMap<Key, { y: Key; next: readonly [Key, Key]; at: number[] }>()
/** How far along its curve something is that has gone `p` of the way between two keys. */
function alongPath(ax: Key, bx: Key, ay: Key, by: Key, p: number): number {
  if (p <= 0 || p >= 1) return p
  let known = lengths.get(ax)
  if (!known || known.y !== ay || known.next[0] !== bx || known.next[1] !== by) {
    const at = [0]
    let [x, y] = [ax.v, ay.v]
    for (let i = 1; i <= PARTS; i++) {
      const [nx, ny] = [bent(ax, bx, i / PARTS), bent(ay, by, i / PARTS)]
      at.push(at[i - 1] + Math.hypot(nx - x, ny - y))
      ;[x, y] = [nx, ny]
    }
    lengths.set(ax, (known = { y: ay, next: [bx, by], at }))
  }
  const { at } = known
  const far = p * at[PARTS]
  if (!far) return p
  const i = Math.min(PARTS, Math.max(1, at.findIndex((l) => l >= far)))
  return (i - 1 + (at[i] - at[i - 1] ? (far - at[i - 1]) / (at[i] - at[i - 1]) : 0)) / PARTS
}

/** The value at a frame of the clip. */
export function propertyAt(d: ClipDomain, name: string, k: number): number {
  const keys = keysOf(d, name)
  if (!keys.length) return name === 'time' ? plainTime(d, k) : restingValue(d, name)
  if (name === 'x' || name === 'y') {
    const i = keyBefore(keys, k)
    const [a, b] = [keys[i], keys[i + 1]]
    const other = keysOf(d, name === 'x' ? 'y' : 'x')
    const j = a && b ? keyBefore(other, k) : -1
    const [c, e] = [other[j], other[j + 1]]
    // the two are one path when they have their keys together: then it is gone along at the speed the easing says
    if (a && b && c && e && c.at === a.at && e.at === b.at && (isBent(a, b) || isBent(c, e))) {
      const p = eased(a.ease, (k - a.at) / (b.at - a.at))
      return bent(a, b, name === 'x' ? alongPath(a, b, c, e, p) : alongPath(c, e, a, b, p))
    }
  }
  if (!propertyOf(d, name)?.color) return valueAt(keys, k)
  const i = keyBefore(keys, k)
  const [a, b] = [keys[Math.max(0, i)], keys[i + 1]]
  return i < 0 || !b ? a.v : between(a.v, b.v, eased(a.ease, (k - a.at) / (b.at - a.at)))
}

/** The clip as it is at one of its frames. */
export function settled(d: ClipDomain, k: number): ClipDomain {
  if (!d.keys) return d
  let out = d
  for (const name of Object.keys(d.keys)) {
    // which moment of the source it is, is asked of `sourceFrame`: nothing of the clip is that
    if (name === 'time') continue
    const param = propertyOf(d, name)
    // an effect that was taken away leaves its keys to whoever puts it back
    if (param) out = withValue(out, name, Math.min(param.max, Math.max(param.min, propertyAt(d, name, k))))
  }
  return out
}

/** Its keys some frames later, or as much further apart. */
export const withShift = (d: ClipDomain, by: number): ClipDomain => (d.keys ? { ...d, keys: shifted(d.keys, by) } : d)
export const withStretch = (d: ClipDomain, by: number): ClipDomain => (d.keys ? { ...d, keys: stretched(d.keys, by) } : d)

/** Whether anything that is drawn moves by itself between two frames. */
export const movesPicture = (d: ClipDomain): boolean => !!d.keys && PLACED.some((name) => (d.keys![name]?.length ?? 0) > 1)

/* --------------------------------- tracks --------------------------------- */

/** What of a track moves, by the frame of the sequence: its fader and its side. */
export type TrackMove = 'gain' | 'pan'
export const trackKeys = (d: TrackDomain, name: TrackMove): Keys => d.keys?.[name] ?? []
export const trackAt = (d: TrackDomain, name: TrackMove, frame: number): number => (trackKeys(d, name).length ? valueAt(trackKeys(d, name), frame) : (d[name] ?? 0))
export const trackLimits = (name: TrackMove): Param => OWN[name]

/**
 * Values that change over time (30.6).
 *
 * A **key** is a value at a frame of its clip, counted from the clip's first one;
 * between two of them the first says how the value goes. A key may be before the
 * clip begins or after it ends: trimming a clip hides a part of its movement and
 * does not lose it, and the two parts of a clip cut in two go on moving as the
 * one did.
 *
 * Every property has its own keys, under its own name (`properties.ts`), so two
 * people can move a clip and fade it at the same time.
 */

/** A cubic Bézier from (0,0) to (1,1), as in CSS: the time of its two handles in 0…1, their value anywhere. */
export type Curve = readonly [number, number, number, number]
export type Ease = 'linear' | 'hold' | 'bounce' | 'elastic' | Curve

export interface Key {
  readonly at: number
  readonly v: number
  /** How the value goes from here to the next key. */
  readonly ease: Ease
  /**
   * Of a place, the way it goes (30.6), which is not how fast: the two handles of
   * the path at this key, on this axis, from the key itself. The one towards the
   * key before and the one towards the next. Without them it goes straight.
   */
  readonly into?: number
  readonly out?: number
}
/** In order of time, no two at one frame. */
export type Keys = readonly Key[]
export type KeyTracks = Readonly<Record<string, Keys>>

/** The shapes offered by name; a person's own are drawn in the graph. */
export const EASES = {
  linear: 'linear',
  hold: 'hold',
  easeIn: [0.42, 0, 1, 1],
  easeOut: [0, 0, 0.58, 1],
  easeInOut: [0.42, 0, 0.58, 1],
  swiftOut: [0.16, 1, 0.3, 1],
  swiftInOut: [0.76, 0, 0.24, 1],
  anticipate: [0.36, 0, 0.66, -0.56],
  overshoot: [0.34, 1.56, 0.64, 1],
  bounce: 'bounce',
  elastic: 'elastic',
} as const satisfies Record<string, Ease>
export type EaseName = keyof typeof EASES
export const EASE_NAMES = Object.keys(EASES) as readonly EaseName[]

export const sameEase = (a: Ease, b: Ease): boolean => a === b || (typeof a !== 'string' && typeof b !== 'string' && a.every((n, i) => n === b[i]))
export const easeName = (e: Ease): EaseName | null => EASE_NAMES.find((n) => sameEase(EASES[n], e)) ?? null

/** One coordinate of the curve. */
const along = (a: number, b: number, t: number): number => ((1 - 3 * b + 3 * a) * t + (3 * b - 6 * a)) * t * t + 3 * a * t

/** How far a curve has got, when `x` of its time has gone by. */
export function curveAt([x1, y1, x2, y2]: Curve, x: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1
  // time never goes back along the curve, so halving always finds it
  let lo = 0
  let hi = 1
  let t = x
  for (let i = 0; i < 24; i++) {
    const at = along(x1, x2, t)
    if (Math.abs(at - x) < 1e-7) break
    if (at < x) lo = t
    else hi = t
    t = (lo + hi) / 2
  }
  return along(y1, y2, t)
}

function bounce(x: number): number {
  const n = 7.5625
  const d = 2.75
  if (x < 1 / d) return n * x * x
  if (x < 2 / d) return n * (x - 1.5 / d) ** 2 + 0.75
  if (x < 2.5 / d) return n * (x - 2.25 / d) ** 2 + 0.9375
  return n * (x - 2.625 / d) ** 2 + 0.984375
}

export function eased(ease: Ease, x: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1
  if (ease === 'linear') return x
  if (ease === 'hold') return 0
  if (ease === 'bounce') return bounce(x)
  if (ease === 'elastic') return 2 ** (-10 * x) * Math.sin(((x * 10 - 0.75) * 2 * Math.PI) / 3) + 1
  return curveAt(ease, x)
}

/** The key at or before a frame. −1 when it is before them all. */
export function keyBefore(keys: Keys, at: number): number {
  let lo = 0
  let hi = keys.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (keys[mid].at <= at) lo = mid + 1
    else hi = mid
  }
  return lo - 1
}

/** The value at a frame, which may be between two: motion blur asks for halves. */
export function valueAt(keys: Keys, at: number): number {
  const i = keyBefore(keys, at)
  if (i < 0) return keys[0]?.v ?? 0
  const a = keys[i]
  const b = keys[i + 1]
  return b ? bent(a, b, eased(a.ease, (at - a.at) / (b.at - a.at))) : a.v
}

/** Whether the way between two keys has handles. */
export const isBent = (a: Key, b: Key): boolean => !!a.out || !!b.into
/** One axis of the way between two keys, `t` along its curve: straight when it has no handles. */
export function bent(a: Key, b: Key, t: number): number {
  if (!isBent(a, b)) return a.v + (b.v - a.v) * t
  const s = 1 - t
  return s * s * s * a.v + 3 * s * s * t * (a.v + (a.out ?? 0)) + 3 * s * t * t * (b.v + (b.into ?? 0)) + t * t * t * b.v
}

/* --------------------------------- editing --------------------------------- */

/** With a key at a frame. One that is there keeps how it goes on, unless told. */
export function withKey(keys: Keys, at: number, v: number, ease?: Ease): Keys {
  const there = keys.find((k) => k.at === at)
  // a new one between two goes on as the one before it does
  const how = ease ?? there?.ease ?? keys[keyBefore(keys, at)]?.ease ?? EASES.easeInOut
  return sorted([...keys.filter((k) => k.at !== at), { ...there, at, v, ease: how }])
}

export const withoutKey = (keys: Keys, at: number): Keys => keys.filter((k) => k.at !== at)
export const withEase = (keys: Keys, at: number, ease: Ease): Keys => keys.map((k) => (k.at === at ? { ...k, ease } : k))

/** In order of time; of two at one frame, the last given. */
export function sorted(keys: Iterable<Key>): Keys {
  const by = new Map<number, Key>()
  for (const k of keys) by.set(k.at, k)
  return [...by.values()].sort((a, b) => a.at - b.at)
}

/** Move some keys in time; one put on another takes its place. */
export function moveKeys(keys: Keys, which: ReadonlySet<number>, by: number): Keys {
  const moved = keys.filter((k) => which.has(k.at)).map((k) => ({ ...k, at: k.at + by }))
  return moved.length && by ? sorted([...keys.filter((k) => !which.has(k.at)), ...moved]) : keys
}

/** The same curve gone along from its end. */
export const mirrored = (e: Ease): Ease => (typeof e === 'string' ? e : [1 - e[2], 1 - e[3], 1 - e[0], 1 - e[1]])

/** Some keys, the last one first: each stretch goes as it did, backwards. The others stay. */
export function reverseKeys(keys: Keys, which: ReadonlySet<number>): Keys {
  const some = keys.filter((k) => which.has(k.at))
  if (some.length < 2) return keys
  const [first, last] = [some[0].at, some[some.length - 1].at]
  const back = some.map((k, i): Key => {
    const { into, out, ...rest } = k
    return { ...rest, at: first + last - k.at, ease: i ? mirrored(some[i - 1].ease) : some[some.length - 1].ease, ...(out ? { into: out } : {}), ...(into ? { out: into } : {}) }
  })
  return sorted([...keys.filter((k) => !which.has(k.at)), ...back])
}

/** Some keys closer together or further apart, from a frame that stays. */
export function scaleKeys(keys: Keys, which: ReadonlySet<number>, from: number, by: number): Keys {
  const moved = keys.filter((k) => which.has(k.at)).map((k) => ({ ...k, at: Math.round(from + (k.at - from) * by) }))
  return moved.length && by !== 1 ? sorted([...keys.filter((k) => !which.has(k.at)), ...moved]) : keys
}

/** Handles that take a way through its keys with no corner: along the line from the key before to the one after. */
export function smoothed(keys: Keys, which?: ReadonlySet<number>): Keys {
  return keys.map((k, i) => {
    if (which && !which.has(k.at)) return k
    const [a, b] = [keys[i - 1], keys[i + 1]]
    const slope = a && b ? (b.v - a.v) / (b.at - a.at) : 0
    const { into: _i, out: _o, ...rest } = k
    return slope ? { ...rest, into: -(slope * (k.at - a.at)) / 3, out: (slope * (b.at - k.at)) / 3 } : rest
  })
}
export const straightened = (keys: Keys, which?: ReadonlySet<number>): Keys =>
  keys.map((k) => {
    if (which && !which.has(k.at)) return k
    const { into: _i, out: _o, ...rest } = k
    return rest
  })

const each = (tracks: KeyTracks | undefined, fn: (k: Keys) => Keys): KeyTracks | undefined => tracks && Object.fromEntries(Object.entries(tracks).map(([p, k]) => [p, fn(k)]))

/** Every key some frames later: what a clip's first frame moving does to them. */
export const shifted = (tracks: KeyTracks | undefined, by: number): KeyTracks | undefined => (by ? each(tracks, (keys) => keys.map((k) => ({ ...k, at: k.at + by }))) : tracks)
/** Every key as much closer together or further apart: what a clip's speed does to them. */
export const stretched = (tracks: KeyTracks | undefined, by: number): KeyTracks | undefined => (by === 1 ? tracks : each(tracks, (keys) => sorted(keys.map((k) => ({ ...k, at: Math.round(k.at * by) })))))

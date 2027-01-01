import { slotsOf } from './swatches.js'
import { EASES, sorted, type Ease, type KeyTracks } from './animate.js'
import {
  DEFAULT_SHAPE,
  DEFAULT_SOLID,
  DEFAULT_TEXT,
  EFFECT_KINDS,
  effectSpec,
  paramsOf,
  GRAPHIC_TYPES,
  SHAPES,
  SIDES,
  TEXT_CASES,
  TEXT_MOVES,
  TEXT_ROLLS,
  TEXT_UNITS,
  TRANSITIONS,
  type Effect,
  type Graphic,
  MOST_POINTS,
  type Mask,
  type MaskPoint,
  type TextSetting,
  type Transition,
} from './look.js'

/** What `look.ts` describes, read from a file or from somebody else with every field checked. */

type Raw = Record<string, unknown>
const obj = (v: unknown): Raw => (!!v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {})
const num = (v: unknown, or: number, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : or)
const whole = (v: unknown, or: number, min: number, max: number) => Math.round(num(v, or, min, max))
const oneOf = <T,>(v: unknown, list: readonly T[], or: T): T => (list.includes(v as T) ? (v as T) : or)
const word = (v: unknown, most = 200) => (typeof v === 'string' && v ? v.slice(0, most) : null)
export const color = (v: unknown, or: string): string => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : or)

/** The most keys a property has, effects a clip has, and letters a title has. */
const MOST_KEYS = 20_000
const MOST_EFFECTS = 40
export const MOST_TEXT = 20_000
const FAR = 1e7

export function readEase(v: unknown): Ease {
  if (Array.isArray(v) && v.length === 4 && v.every((n) => typeof n === 'number' && Number.isFinite(n))) return [num(v[0], 0, 0, 1), num(v[1], 0, -10, 10), num(v[2], 1, 0, 1), num(v[3], 1, -10, 10)]
  return oneOf(v, ['linear', 'hold', 'bounce', 'elastic'] as const, EASES.linear)
}

const bend = (name: 'into' | 'out', v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v ? { [name]: num(v, 0, -1e6, 1e6) } : {})

export function readKeys(v: unknown): KeyTracks | undefined {
  const out: Record<string, KeyTracks[string]> = {}
  for (const [name, keys] of Object.entries(obj(v))) {
    if (!Array.isArray(keys) || !/^[a-zA-Z][\w.-]{0,80}$/.test(name)) continue
    const list = sorted(keys.slice(0, MOST_KEYS).flatMap((k) => (typeof obj(k).at === 'number' && typeof obj(k).v === 'number' ? [{ at: whole(obj(k).at, 0, -FAR, FAR), v: num(obj(k).v, 0, -1e9, 1e9), ease: readEase(obj(k).ease), ...bend('into', obj(k).into), ...bend('out', obj(k).out) }] : [])))
    if (list.length) out[name] = list
  }
  return Object.keys(out).length ? out : undefined
}

export function readEffects(v: unknown, what?: 'video' | 'audio'): readonly Effect[] | undefined {
  if (!Array.isArray(v)) return undefined
  const out: Effect[] = []
  for (const raw of v.slice(0, MOST_EFFECTS)) {
    const e = obj(raw)
    const kind = EFFECT_KINDS.find((k) => k === e.kind)
    const id = word(e.id, 60)
    if (!kind || !id || (what && effectSpec(kind).for !== what) || out.some((o) => o.id === id)) continue
    const values: Record<string, number> = {}
    for (const p of paramsOf(kind)) {
      const n = obj(e.values)[p.id]
      if (typeof n === 'number') values[p.id] = num(n, p.default, p.min, p.max)
    }
    const look = word(e.look, 80)
    out.push({ id, kind, on: e.on !== false, ...(look ? { look } : {}), values, ...links(e.swatches, paramsOf(kind).filter((p) => p.color).map((p) => p.id)) })
  }
  return out.length ? out : undefined
}

export function readTransition(v: unknown): Transition | undefined {
  const t = obj(v)
  const kind = TRANSITIONS.find((k) => k === t.kind)
  return kind && { kind, duration: whole(t.duration, 12, 1, 100_000), side: oneOf(t.side, SIDES, 'left') }
}

export function readMask(v: unknown): Mask | undefined {
  const m = obj(v)
  if (m.shape !== 'rect' && m.shape !== 'ellipse' && m.shape !== 'path') return undefined
  const far = (n: unknown) => num(n, 0, -1e5, 1e5)
  const points = Array.isArray(m.points) ? m.points.slice(0, MOST_POINTS).map(obj).map((q): MaskPoint => ({ x: far(q.x), y: far(q.y), inX: far(q.inX), inY: far(q.inY), outX: far(q.outX), outY: far(q.outY) })) : []
  // without an inside there is nothing to show
  if (m.shape === 'path' && points.length < 3) return undefined
  return { shape: m.shape, ...(m.shape === 'path' ? { points } : {}), x: num(m.x, 0, -1e5, 1e5), y: num(m.y, 0, -1e5, 1e5), width: num(m.width, 100, 0, 1e5), height: num(m.height, 100, 0, 1e5), radius: num(m.radius, 0, 0, 1e5), feather: num(m.feather, 0, 0, 1e4), inverted: m.inverted === true }
}

function readSetting(v: unknown): TextSetting | undefined {
  const s = obj(v)
  const features = Object.entries(obj(s.features)).filter(([tag, n]) => /^[a-z0-9]{4}$/.test(tag) && typeof n === 'number' && Number.isFinite(n)).slice(0, 40) as [string, number][]
  const language = word(s.language, 20)
  const kind = oneOf(s.case, TEXT_CASES, 'none')
  const scaleX = num(s.scaleX, 1, 0.1, 10)
  const out: TextSetting = { ...(kind !== 'none' ? { case: kind } : {}), ...(features.length ? { features: Object.fromEntries(features) } : {}), ...(scaleX !== 1 ? { scaleX } : {}), ...(language ? { language } : {}) }
  return Object.keys(out).length ? out : undefined
}

/** The swatches some colours are of: only of colours there are. */
function links(v: unknown, names: readonly string[]): { swatches?: Record<string, string> } {
  const kept = names.flatMap((n) => (word(obj(v)[n], 200) ? [[n, obj(v)[n] as string]] : []))
  return kept.length ? { swatches: Object.fromEntries(kept) } : {}
}

const stroke = (v: unknown) => (v && typeof v === 'object' ? { color: color(obj(v).color, '#000000'), width: num(obj(v).width, 4, 0, 2000) } : null)

export function readGraphic(v: unknown): Graphic | null {
  const g = readPlain(v)
  return g && { ...g, ...links(obj(v).swatches, slotsOf(g)) }
}

function readPlain(v: unknown): Graphic | null {
  const g = obj(v)
  const type = GRAPHIC_TYPES.find((t) => t === g.type)
  switch (type) {
    case 'text': {
      const d = DEFAULT_TEXT
      const [box, move] = [obj(g.box), obj(g.move)]
      const set = readSetting(g.set)
      const style = word(obj(g.style).id, 200)
      const roll = TEXT_ROLLS.find((r) => r === g.roll)
      return {
        type,
        text: typeof g.text === 'string' ? g.text.slice(0, MOST_TEXT) : d.text,
        font: word(g.font) ?? d.font,
        size: num(g.size, d.size, 1, 2000),
        weight: whole(g.weight, d.weight, 100, 900),
        italic: g.italic === true,
        align: oneOf(g.align, ['left', 'center', 'right'] as const, d.align),
        leading: num(g.leading, d.leading, 0.5, 5),
        tracking: num(g.tracking, d.tracking, -500, 2000),
        color: color(g.color, d.color),
        stroke: stroke(g.stroke),
        box: g.box && typeof g.box === 'object' ? { color: color(box.color, '#000000'), opacity: num(box.opacity, 0.6, 0, 1), padding: num(box.padding, 24, 0, 2000), radius: num(box.radius, 12, 0, 2000) } : null,
        wrap: num(g.wrap, d.wrap, 0, 16384),
        ...(set ? { set } : {}),
        ...(style ? { style: { kind: obj(g.style).kind === 'character' ? ('character' as const) : ('paragraph' as const), id: style } } : {}),
        ...(roll ? { roll } : {}),
        move: { in: oneOf(move.in, TEXT_MOVES, 'none'), out: oneOf(move.out, TEXT_MOVES, 'none'), unit: oneOf(move.unit, TEXT_UNITS, 'letter'), frames: whole(move.frames, d.move.frames, 1, 10_000), stagger: num(move.stagger, d.move.stagger, 0, 1000) },
      }
    }
    case 'shape': {
      const d = DEFAULT_SHAPE
      return { type, shape: oneOf(g.shape, SHAPES, d.shape), width: num(g.width, d.width, 0, 16384), height: num(g.height, d.height, 0, 16384), radius: num(g.radius, 0, 0, 8192), sides: whole(g.sides, d.sides, 3, 60), fill: g.fill === null ? null : color(g.fill, d.fill!), stroke: stroke(g.stroke), trimStart: num(g.trimStart, 0, 0, 100), trimEnd: num(g.trimEnd, 100, 0, 100) }
    }
    case 'solid':
      return { type, color: color(g.color, DEFAULT_SOLID.color), to: g.to ? color(g.to, '#000000') : null, angle: num(g.angle, 0, -3600, 3600) }
    case 'adjustment':
    case 'null':
      return { type }
    default:
      return null
  }
}

import type { RasterBlendMode } from '../../../services/blendModes'
import type { CurvePoint } from '../raster/curve'

/**
 * The brush model (28.5).
 *
 * A brush is a **tip** stamped along a stroke — round with a hardness, or a
 * sampled shape — and **dynamics** that let what the hand does (pressure,
 * tilt, the pen's rotation, speed) or chance change each stamp's size,
 * opacity, flow, angle, roundness, position and colour. Everything is plain
 * data, so a brush is a preset, a preset is a project record, and a project
 * record travels with the project to whoever shares it.
 */

/** What can drive a dynamic. */
export type DynamicControl = 'off' | 'pressure' | 'tilt' | 'rotation' | 'velocity' | 'random'

export interface Dynamic {
  control: DynamicControl
  /** The value when the control is at its lowest, as a fraction of the brush's own (0..1). */
  min: number
  /** Random variation on top, 0..1 of the full range. */
  jitter: number
}

export interface BrushTip {
  kind: 'round' | 'sampled'
  /** 0..1: the share of the radius that is fully solid; the rest fades out. */
  hardness: number
  /** 0..1: the tip's minor axis over its major — 1 is a circle. */
  roundness: number
  /** Degrees. */
  angle: number
  /** A sampled tip: its alpha, `size × size`, row by row. Absent for a round tip. */
  sample?: { size: number; alpha: number[] }
}

export interface BrushSettings {
  /** Diameter in document pixels. */
  size: number
  tip: BrushTip
  /** Distance between stamps, as a fraction of the size. */
  spacing: number
  /** 0..1: how much each stamp deposits; stamps build up to the opacity. */
  flow: number
  /** 0..1: the most the stroke can cover, however many stamps overlap. */
  opacity: number
  blend: RasterBlendMode
  dynamics: {
    size: Dynamic
    opacity: Dynamic
    flow: Dynamic
    angle: Dynamic
    roundness: Dynamic
    /** Stamps thrown sideways by up to `amount` × size, `count` of them per step. */
    scatter: { amount: number; count: number; bothAxes: boolean }
    /** Colour jitter per stamp: hue in turns, saturation and brightness as fractions; `fgBg` mixes towards the background. */
    color: { hue: number; saturation: number; brightness: number; fgBg: Dynamic }
  }
  /** How pressure reads: input 0..1 to output 0..1, a monotone curve. */
  pressureCurve: readonly CurvePoint[]
  /** 0..1: how strongly the stroke is pulled behind the pointer to steady it. */
  smoothing: number
  /** Pixels over which a stroke grows from nothing at its start. */
  taper: number
  /** Airbrush: keep depositing while the pointer rests. */
  buildUp: boolean
  /** Paint collects at the edge of each stamp, as watercolour does. */
  wetEdges: boolean
  /** A texture that modulates every stamp: none, paper grain, or canvas weave. */
  texture: { kind: 'none' | 'grain' | 'canvas'; scale: number; depth: number }
  /** A second, smaller tip that the first one shows only through: dry, broken marks. */
  dual: { enabled: boolean; size: number; spacing: number; scatter: number }
}

export type Symmetry = 'none' | 'vertical' | 'horizontal' | 'both' | 'radial'

export interface BrushPreset {
  id: string
  /** The preset's name; built-in presets name a catalogue key instead. */
  name: string
  /** A built-in preset's key in the painting words (`paint.brushes`), so its name follows the reader's language. */
  nameKey?: string
  group: string
  settings: BrushSettings
  builtIn?: boolean
}

const OFF: Dynamic = { control: 'off', min: 0, jitter: 0 }

export const DEFAULT_BRUSH: BrushSettings = {
  size: 48,
  tip: { kind: 'round', hardness: 0.2, roundness: 1, angle: 0 },
  spacing: 0.08,
  flow: 0.35,
  opacity: 1,
  blend: 'normal',
  dynamics: {
    size: { control: 'pressure', min: 0.2, jitter: 0 },
    opacity: OFF,
    flow: OFF,
    angle: OFF,
    roundness: OFF,
    scatter: { amount: 0, count: 1, bothAxes: false },
    color: { hue: 0, saturation: 0, brightness: 0, fgBg: OFF },
  },
  pressureCurve: [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ],
  smoothing: 0.15,
  taper: 0,
  buildUp: false,
  wetEdges: false,
  texture: { kind: 'none', scale: 1, depth: 0.5 },
  dual: { enabled: false, size: 12, spacing: 0.5, scatter: 0.5 },
}

function preset(id: string, group: string, change: (b: BrushSettings) => BrushSettings): BrushPreset {
  return { id, name: id, nameKey: id, group, settings: change(structuredClone(DEFAULT_BRUSH)), builtIn: true }
}

/**
 * The presets of the owner's Painting frame — soft graphite, dry ink, soft and
 * hard round, chalk, watercolour, charcoal — plus the eraser's.
 */
export const BUILT_IN_PRESETS: readonly BrushPreset[] = [
  preset('softGraphite', 'sketch', (b) => ({ ...b, size: 48, tip: { ...b.tip, hardness: 0.2 }, flow: 0.35, texture: { kind: 'grain', scale: 1, depth: 0.35 } })),
  preset('dryInk', 'ink', (b) => ({ ...b, size: 14, tip: { ...b.tip, hardness: 0.95 }, flow: 1, spacing: 0.05, dynamics: { ...b.dynamics, size: { control: 'pressure', min: 0.05, jitter: 0 } }, dual: { enabled: true, size: 6, spacing: 0.4, scatter: 0.6 } })),
  preset('softRound', 'basic', (b) => ({ ...b, size: 60, tip: { ...b.tip, hardness: 0 }, flow: 0.5, dynamics: { ...b.dynamics, size: OFF, opacity: { control: 'pressure', min: 0, jitter: 0 } } })),
  preset('hardRound', 'basic', (b) => ({ ...b, size: 30, tip: { ...b.tip, hardness: 1 }, flow: 1, dynamics: { ...b.dynamics, size: OFF } })),
  preset('chalk', 'sketch', (b) => ({ ...b, size: 40, tip: { ...b.tip, hardness: 0.7, roundness: 0.6, angle: 30 }, flow: 0.8, texture: { kind: 'canvas', scale: 1.5, depth: 0.7 }, dynamics: { ...b.dynamics, angle: { control: 'random', min: 0, jitter: 0.15 } } })),
  preset('watercolor', 'paint', (b) => ({ ...b, size: 90, tip: { ...b.tip, hardness: 0.3 }, flow: 0.25, opacity: 0.85, wetEdges: true, texture: { kind: 'grain', scale: 2, depth: 0.25 } })),
  preset('charcoal', 'sketch', (b) => ({ ...b, size: 36, tip: { ...b.tip, hardness: 0.6, roundness: 0.5, angle: 45 }, flow: 0.6, texture: { kind: 'grain', scale: 0.8, depth: 0.8 }, dynamics: { ...b.dynamics, scatter: { amount: 0.08, count: 1, bothAxes: true } } })),
  preset('eraser', 'basic', (b) => ({ ...b, size: 40, tip: { ...b.tip, hardness: 0.8 }, flow: 1, dynamics: { ...b.dynamics, size: OFF } })),
]

export function builtInPreset(id: string): BrushPreset | undefined {
  return BUILT_IN_PRESETS.find((p) => p.id === id)
}

/* ------------------------------------------------------------------ */
/* Checking what is read                                               */
/* ------------------------------------------------------------------ */

const num = (v: unknown, lo: number, hi: number, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback)
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const CONTROLS: readonly DynamicControl[] = ['off', 'pressure', 'tilt', 'rotation', 'velocity', 'random']

function checkDynamic(raw: unknown, fallback: Dynamic): Dynamic {
  if (!isObj(raw)) return fallback
  return {
    control: CONTROLS.includes(raw.control as DynamicControl) ? (raw.control as DynamicControl) : fallback.control,
    min: num(raw.min, 0, 1, fallback.min),
    jitter: num(raw.jitter, 0, 1, fallback.jitter),
  }
}

/** A brush read from a file or a record: every field checked, every missing one the default's. */
export function checkBrush(raw: unknown): BrushSettings {
  const d = DEFAULT_BRUSH
  if (!isObj(raw)) return structuredClone(d)
  const tip = isObj(raw.tip) ? raw.tip : {}
  const dyn = isObj(raw.dynamics) ? raw.dynamics : {}
  const scatter = isObj(dyn.scatter) ? dyn.scatter : {}
  const color = isObj(dyn.color) ? dyn.color : {}
  const texture = isObj(raw.texture) ? raw.texture : {}
  const dual = isObj(raw.dual) ? raw.dual : {}
  const sample = isObj(tip.sample) && typeof tip.sample.size === 'number' && Array.isArray(tip.sample.alpha) ? { size: tip.sample.size as number, alpha: (tip.sample.alpha as unknown[]).map((v) => num(v, 0, 1, 0)) } : undefined
  const curve = Array.isArray(raw.pressureCurve)
    ? (raw.pressureCurve as unknown[]).filter(isObj).map((p) => ({ x: num(p.x, 0, 1, 0), y: num(p.y, 0, 1, 0) }))
    : d.pressureCurve
  return {
    size: num(raw.size, 1, 5000, d.size),
    tip: {
      kind: tip.kind === 'sampled' && sample ? 'sampled' : 'round',
      hardness: num(tip.hardness, 0, 1, d.tip.hardness),
      roundness: num(tip.roundness, 0.01, 1, d.tip.roundness),
      angle: num(tip.angle, -360, 360, d.tip.angle),
      ...(sample ? { sample } : {}),
    },
    spacing: num(raw.spacing, 0.01, 10, d.spacing),
    flow: num(raw.flow, 0, 1, d.flow),
    opacity: num(raw.opacity, 0, 1, d.opacity),
    blend: typeof raw.blend === 'string' ? (raw.blend as RasterBlendMode) : d.blend,
    dynamics: {
      size: checkDynamic(dyn.size, d.dynamics.size),
      opacity: checkDynamic(dyn.opacity, d.dynamics.opacity),
      flow: checkDynamic(dyn.flow, d.dynamics.flow),
      angle: checkDynamic(dyn.angle, d.dynamics.angle),
      roundness: checkDynamic(dyn.roundness, d.dynamics.roundness),
      scatter: { amount: num(scatter.amount, 0, 10, 0), count: Math.round(num(scatter.count, 1, 16, 1)), bothAxes: scatter.bothAxes === true },
      color: { hue: num(color.hue, 0, 1, 0), saturation: num(color.saturation, 0, 1, 0), brightness: num(color.brightness, 0, 1, 0), fgBg: checkDynamic(color.fgBg, d.dynamics.color.fgBg) },
    },
    pressureCurve: curve.length >= 2 ? curve : d.pressureCurve,
    smoothing: num(raw.smoothing, 0, 1, d.smoothing),
    taper: num(raw.taper, 0, 5000, 0),
    buildUp: raw.buildUp === true,
    wetEdges: raw.wetEdges === true,
    texture: { kind: texture.kind === 'grain' || texture.kind === 'canvas' ? texture.kind : 'none', scale: num(texture.scale, 0.1, 10, 1), depth: num(texture.depth, 0, 1, 0.5) },
    dual: { enabled: dual.enabled === true, size: num(dual.size, 1, 2000, 12), spacing: num(dual.spacing, 0.01, 10, 0.5), scatter: num(dual.scatter, 0, 10, 0.5) },
  }
}

/** A preset file: `{ forgeBrushes: 1, presets: [...] }`. What Import brushes reads and Export writes. */
export function readPresetFile(raw: unknown): BrushPreset[] {
  if (!isObj(raw) || raw.forgeBrushes !== 1 || !Array.isArray(raw.presets)) throw new Error('not a Forge brush file')
  return (raw.presets as unknown[]).filter(isObj).map((p, i) => ({
    id: typeof p.id === 'string' ? p.id : `imported-${i}`,
    name: typeof p.name === 'string' ? p.name : `Brush ${i + 1}`,
    group: typeof p.group === 'string' ? p.group : 'imported',
    settings: checkBrush(p.settings),
  }))
}

export function writePresetFile(presets: readonly BrushPreset[]): string {
  return JSON.stringify({ forgeBrushes: 1, presets: presets.map((p) => ({ id: p.id, name: p.name, group: p.group, settings: p.settings })) }, null, 2)
}

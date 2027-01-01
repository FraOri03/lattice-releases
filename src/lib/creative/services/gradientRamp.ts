import { convert, type ColorSpace, type CreativeColor } from './color'
import { GRADIENT_INTERPOLATIONS, GRADIENT_KINDS, sampleGradient, type ColorConverter, type Gradient, type GradientStop } from './gradients'

/**
 * A gradient as a ramp, and where a point sits on it (25.5, from 26.5 and 28.3).
 *
 * Trace's renderers and Forge's fill layers, gradient overlays and gradient
 * tool all draw a gradient the same way: the colour at a position along it is
 * the Core's `sampleGradient` (stops, midpoints, opacity and the space it mixes
 * in are its business), baked once into a ramp of `RAMP_SIZE` straight-alpha
 * colours that the renderers read back by linear interpolation; and the
 * position of a point is a function of its coordinates in the gradient's own
 * frame. Both lived in Trace's `render/paint.ts`. They are here so Forge uses
 * the same code and not a copy: "the gradient tool must produce the same
 * gradient a Trace gradient fill produces, from the same definition" (#164)
 * is then true because there is one function, and a test holds Trace's ramp to
 * this one.
 */

/** A straight-alpha colour in the display space (sRGB), 0..1. */
export interface RampColor {
  r: number
  g: number
  b: number
  a: number
}

export const RAMP_SIZE = 256

export type GradientShape = 'linear' | 'radial' | 'angular'

/** The position along a ramp at frame coordinates `(x, y)`, before clamping. */
export function gradientPosition(shape: GradientShape, x: number, y: number): number {
  if (shape === 'linear') return x
  if (shape === 'radial') return Math.hypot(x, y)
  const a = Math.atan2(y, x) / (Math.PI * 2)
  return a < 0 ? a + 1 : a
}

/** Linear interpolation into a ramp of straight-alpha colours; `t` clamped to 0..1. */
export function sampleRamp(ramp: Float32Array, t: number): RampColor {
  const n = ramp.length / 4
  const f = Math.min(1, Math.max(0, t)) * (n - 1)
  const i = Math.min(n - 2, Math.floor(f))
  const u = f - i
  const k = i * 4
  const mix = (a: number, b: number) => a + (b - a) * u
  return { r: mix(ramp[k], ramp[k + 4]), g: mix(ramp[k + 1], ramp[k + 5]), b: mix(ramp[k + 2], ramp[k + 6]), a: mix(ramp[k + 3], ramp[k + 7]) }
}

/** A colour in the display space, clamped: what an unmanaged RGB document shows of it. */
export function displayColor(color: CreativeColor): RampColor {
  const [r, g, b] = convert(color, 'srgb').components
  const clamp = (v: number) => Math.min(1, Math.max(0, v))
  return { r: clamp(r), g: clamp(g), b: clamp(b), a: clamp(color.alpha) }
}

const RAMPS = new WeakMap<Gradient, Float32Array>()

/**
 * A gradient's ramp: `RAMP_SIZE` straight-alpha display colours, first stop to
 * last. A gradient that cannot be sampled (no stops) is transparent black, as
 * Trace's is. Cached per gradient object: a gradient is never mutated.
 */
export function rampFor(gradient: Gradient, via?: ColorConverter): Float32Array {
  if (!via) {
    const known = RAMPS.get(gradient)
    if (known) return known
  }
  const ramp = new Float32Array(RAMP_SIZE * 4)
  for (let i = 0; i < RAMP_SIZE; i++) {
    let color: CreativeColor
    try {
      color = via ? sampleGradient(gradient, i / (RAMP_SIZE - 1), via) : sampleGradient(gradient, i / (RAMP_SIZE - 1))
    } catch {
      color = { space: 'srgb', components: [0, 0, 0], alpha: 0 }
    }
    const c = displayColor(color)
    ramp.set([c.r, c.g, c.b, c.a], i * 4)
  }
  if (!via) RAMPS.set(gradient, ramp)
  return ramp
}

/** How the shapes a raster editor offers are mapped onto the frame's coordinates. */
export type RasterGradientStyle = 'linear' | 'radial' | 'angular' | 'reflected' | 'diamond'

export const RASTER_GRADIENT_STYLES: readonly RasterGradientStyle[] = ['linear', 'radial', 'angular', 'reflected', 'diamond']

/**
 * The position along the ramp for a raster gradient style, at frame
 * coordinates `(x, y)` where the frame has its origin at the gradient's start
 * and `x = 1` at its end. Linear, radial and angular are the shared
 * `gradientPosition`; reflected mirrors the linear ramp about the start, and
 * diamond is the radial one measured in the Chebyshev sense (a square).
 */
export function rasterGradientPosition(style: RasterGradientStyle, x: number, y: number): number {
  switch (style) {
    case 'linear':
    case 'radial':
    case 'angular':
      return gradientPosition(style, x, y)
    case 'reflected':
      return Math.abs(x)
    case 'diamond':
      return Math.abs(x) + Math.abs(y)
  }
}

const SPACES: readonly ColorSpace[] = ['srgb', 'linear-srgb', 'display-p3', 'xyz', 'lab', 'oklab', 'cmyk', 'gray']
const COMPONENTS: Record<ColorSpace, number> = { srgb: 3, 'linear-srgb': 3, 'display-p3': 3, 'adobe-rgb': 3, prophoto: 3, xyz: 3, lab: 3, oklab: 3, cmyk: 4, gray: 1 }

/** A stored colour, checked: a known space with its number of finite components, an alpha in 0..1. */
export function checkCreativeColor(raw: unknown): CreativeColor | null {
  if (!raw || typeof raw !== 'object') return null
  const c = raw as { space?: unknown; components?: unknown; alpha?: unknown }
  if (!SPACES.includes(c.space as ColorSpace)) return null
  const space = c.space as ColorSpace
  if (!Array.isArray(c.components) || c.components.length !== COMPONENTS[space] || !c.components.every((n) => typeof n === 'number' && Number.isFinite(n))) return null
  const alpha = typeof c.alpha === 'number' && Number.isFinite(c.alpha) ? Math.min(1, Math.max(0, c.alpha)) : 1
  return { space, components: c.components as number[], alpha }
}

/**
 * A stored gradient, checked: at least one stop whose colour reads back, and
 * every number finite. `null` when nothing can be made of it — the caller
 * decides what a layer with no gradient is; this never invents colours.
 */
export function checkGradient(raw: unknown): Gradient | null {
  if (!raw || typeof raw !== 'object') return null
  const g = raw as { kind?: unknown; stops?: unknown; interpolation?: unknown; angle?: unknown; points?: unknown }
  if (!Array.isArray(g.stops)) return null
  const stops: GradientStop[] = []
  for (const s of g.stops) {
    if (!s || typeof s !== 'object') continue
    const stop = s as { offset?: unknown; color?: unknown; midpoint?: unknown }
    const color = checkCreativeColor(stop.color)
    if (!color || typeof stop.offset !== 'number' || !Number.isFinite(stop.offset)) continue
    stops.push({ offset: Math.min(1, Math.max(0, stop.offset)), color, ...(typeof stop.midpoint === 'number' && Number.isFinite(stop.midpoint) ? { midpoint: Math.min(0.99, Math.max(0.01, stop.midpoint)) } : {}) })
  }
  if (!stops.length) return null
  return {
    kind: GRADIENT_KINDS.includes(g.kind as Gradient['kind']) ? (g.kind as Gradient['kind']) : 'linear',
    stops,
    interpolation: GRADIENT_INTERPOLATIONS.includes(g.interpolation as ColorSpace) ? (g.interpolation as ColorSpace) : 'lab',
    angle: typeof g.angle === 'number' && Number.isFinite(g.angle) ? g.angle : 0,
  }
}

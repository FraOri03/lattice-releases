import { convert, requiresProfile, type ColorSpace, type CreativeColor } from './color'

/** How a gradient's colours reach the space they mix in: the Core's exact conversion, or a document's managed one (26.11). */
export type ColorConverter = (color: CreativeColor, to: ColorSpace) => CreativeColor

/**
 * Gradients (25.5) — the definition and the interpolation are shared; the
 * rendering is each environment's own.
 *
 * ## The interpolation space is part of the gradient, not a global setting
 *
 * A black-to-white ramp interpolated in gamma-encoded sRGB is visibly too dark
 * in the middle, and a red-to-green ramp interpolated in linear light goes
 * through a muddy olive. There is no single right answer, which is exactly why
 * the space belongs to the gradient: the designer chooses it per gradient and
 * the file records the choice, rather than every renderer picking its own and
 * the same document looking different in two environments.
 *
 * Lab is the default because it is the one that behaves the way a person
 * expects a colour ramp to behave, and because it is the space the print half
 * of the suite will want.
 */

/**
 * `angular` is what Trace's panels call *conic*: the ramp runs round a centre.
 * `freeform` (26.5) has no ramp — colours sit at points, and every place in
 * between mixes the nearest ones; its `points` carry them and `stops` is unused.
 */
export type GradientKind = 'linear' | 'radial' | 'angular' | 'freeform'

export const GRADIENT_KINDS: readonly GradientKind[] = ['linear', 'radial', 'angular', 'freeform']

/**
 * The spaces a person may mix a gradient in (26.5). Display P3 and XYZ are
 * left out on purpose: mixing in P3 is mixing in gamma-encoded sRGB with other
 * primaries, and nobody picks XYZ for how it looks.
 */
export const GRADIENT_INTERPOLATIONS: readonly ColorSpace[] = ['oklab', 'lab', 'linear-srgb', 'srgb']

export interface GradientStop {
  /** 0..1 along the ramp. */
  offset: number
  /** The stop's colour; its alpha is the stop's opacity. */
  color: CreativeColor
  /**
   * Where between this stop and the next their mix is half and half, as a
   * fraction of the distance between them (26.5). Absent means 0.5 — the
   * midpoint every editor draws as a diamond between two stops.
   */
  midpoint?: number
}

/** A colour placed at a point of a freeform gradient, in the unit square of what it fills. */
export interface FreeformPoint {
  x: number
  y: number
  color: CreativeColor
  /** How far the point's colour reaches, 0..1. Absent means 0.5. */
  spread?: number
}

export interface Gradient {
  kind: GradientKind
  stops: GradientStop[]
  /** Where the components are mixed. See the module comment. */
  interpolation: ColorSpace
  /** Radians, for a linear or angular gradient. */
  angle: number
  /** A freeform gradient's colours. */
  points?: FreeformPoint[]
}

/** The space a new gradient mixes in, in every environment. See the module comment. */
export const DEFAULT_GRADIENT_INTERPOLATION: ColorSpace = 'lab'

export function linearGradient(stops: GradientStop[], angle = 0): Gradient {
  return { kind: 'linear', stops, interpolation: DEFAULT_GRADIENT_INTERPOLATION, angle }
}

/** Stops in ramp order, with anything outside 0..1 pulled back into it. */
export function normalizeStops(stops: readonly GradientStop[]): GradientStop[] {
  return [...stops]
    .map((s) => ({ ...s, offset: Math.min(1, Math.max(0, s.offset)) }))
    .sort((a, b) => a.offset - b.offset)
}

/**
 * The colour at `t` along the ramp, mixed in the gradient's own space.
 *
 * Alpha is interpolated separately and linearly, in every space: alpha is a
 * coverage fraction rather than a colour component, and running it through a
 * perceptual transform makes a fade to transparent stop being a straight line.
 */
export function sampleGradient(gradient: Gradient, t: number, via: ColorConverter = convert): CreativeColor {
  const stops = normalizeStops(gradient.stops)
  if (!stops.length) throw new Error('a gradient needs at least one stop')
  const at = Math.min(1, Math.max(0, t))
  if (at <= stops[0].offset) return stops[0].color
  if (at >= stops[stops.length - 1].offset) return stops[stops.length - 1].color

  let i = 0
  while (i < stops.length - 1 && stops[i + 1].offset < at) i++
  const a = stops[i]
  const b = stops[i + 1]
  const span = b.offset - a.offset
  const u = bias(span <= 0 ? 0 : (at - a.offset) / span, a.midpoint)

  // two stops in one ink space mix as inks do, in that space: a press interpolates
  // a CMYK gradient's plates, not its look (26.11)
  const device = a.color.space === b.color.space && (requiresProfile(a.color.space) || a.color.space === 'gray')
  const space = device ? a.color.space : gradient.interpolation
  const from = device ? a.color : via(a.color, space)
  const to = device ? b.color : via(b.color, space)
  return {
    space,
    components: from.components.map((c, k) => c + (to.components[k] - c) * u),
    alpha: a.color.alpha + (b.color.alpha - a.color.alpha) * u,
  }
}

/**
 * Move where the mix is half and half to `midpoint`, keeping 0 at 0 and 1 at 1:
 * `u^k` with `k` chosen so that `midpoint^k = 0.5`. The curve every editor
 * that has midpoints uses, because it is smooth and monotonic and 0.5 leaves
 * the ramp exactly linear.
 */
export function bias(u: number, midpoint = 0.5): number {
  const m = Math.min(0.99, Math.max(0.01, midpoint))
  if (Math.abs(m - 0.5) < 1e-9 || u <= 0 || u >= 1) return u
  return Math.pow(u, Math.log(0.5) / Math.log(m))
}

/**
 * The colour of a freeform gradient at `(x, y)` in the unit square it fills:
 * the points' colours mixed in the gradient's space, each weighted by the
 * inverse square of its distance — so a point's own colour is exact at the
 * point, and the influence of each falls off smoothly and never reaches zero.
 * `spread` scales a point's reach.
 */
export function sampleFreeform(gradient: Gradient, x: number, y: number, via: ColorConverter = convert): CreativeColor {
  const points = gradient.points ?? []
  if (!points.length) throw new Error('a freeform gradient needs at least one point')
  const space = gradient.interpolation
  let total = 0
  let alpha = 0
  let acc: number[] | null = null
  for (const p of points) {
    const d2 = (p.x - x) ** 2 + (p.y - y) ** 2
    if (d2 < 1e-12) return p.color
    const reach = 0.25 + 1.5 * Math.min(1, Math.max(0, p.spread ?? 0.5))
    const w = (reach * reach) / d2
    const c = via(p.color, space).components
    if (!acc) acc = c.map(() => 0)
    for (let k = 0; k < c.length; k++) acc[k] += c[k] * w
    alpha += p.color.alpha * w
    total += w
  }
  return { space, components: acc!.map((c) => c / total), alpha: alpha / total }
}

/** `n` evenly spaced samples — what a renderer uploads as a ramp texture. */
export function rasterizeGradient(gradient: Gradient, n: number): CreativeColor[] {
  if (n < 2) throw new Error('a gradient ramp needs at least two samples')
  return Array.from({ length: n }, (_, i) => sampleGradient(gradient, i / (n - 1)))
}

import { applyToPoint, invert, type Matrix } from '../../../object/transform'
import type { ColorSpace, CreativeColor } from '../../../services/color'
import { gradientPosition } from '../../../services/gradientRamp'
import { GRADIENT_INTERPOLATIONS, linearGradient, normalizeStops, sampleGradient, type Gradient, type GradientKind, type GradientStop } from '../../../services/gradients'
import { isObj, num, oneOf, readColor } from './reading'
import type { FrameDomain } from './types'

/**
 * A frame filled with a gradient (29.3): the suite's own, with its stops, its
 * midpoints and the space it mixes in; what is Folio's is only where it lies.
 *
 * It is painted instead of the frame's fill, which stays the colour a frame with
 * one has: whatever only asks whether a frame is filled goes on asking that, and
 * a build that knows no gradients shows a colour and not a hole.
 *
 * Its stops are mixed, so an ink of its own cannot be one: a stop is what the ink
 * looks like, and the ink's name stays with flat colours.
 */

export const FRAME_GRADIENTS: readonly GradientKind[] = ['linear', 'radial', 'angular']

const unnamed = (color: CreativeColor): CreativeColor => {
  if (!color.spot) return color
  const { spot: _s, ...plain } = color
  return plain
}

/** One a frame can have: in order, of a kind it can show, with no ink's name in it. */
export function frameGradient(g: Gradient): Gradient {
  return { ...g, kind: FRAME_GRADIENTS.includes(g.kind) ? g.kind : 'linear', stops: normalizeStops(g.stops).map((s) => ({ ...s, color: unnamed(s.color) })) }
}

/** The first a frame is given: from its colour to paper. */
export function firstGradient(fill: CreativeColor): Gradient {
  const paper: CreativeColor = fill.space === 'cmyk' ? { space: 'cmyk', components: [0, 0, 0, 0], alpha: 1 } : { space: 'srgb', components: [1, 1, 1], alpha: 1 }
  return frameGradient(linearGradient([{ offset: 0, color: fill }, { offset: 1, color: paper }]))
}

export function readGradient(v: unknown): Gradient | null {
  if (!isObj(v) || !Array.isArray(v.stops)) return null
  const stops = v.stops.flatMap((s: unknown): GradientStop[] => {
    const color = isObj(s) ? readColor(s.color) : null
    return isObj(s) && color ? [{ offset: num(s.offset, 0, 0, 1), color, ...(typeof s.midpoint === 'number' ? { midpoint: num(s.midpoint, 0.5, 0.01, 0.99) } : {}) }] : []
  })
  if (stops.length < 2) return null
  return frameGradient({ kind: oneOf(v.kind, FRAME_GRADIENTS, 'linear'), stops, interpolation: oneOf<ColorSpace>(v.interpolation, GRADIENT_INTERPOLATIONS, 'lab'), angle: num(v.angle, 0) })
}

/** From the gradient's own frame, its origin where it starts and 1 along x where it ends, to the frame it fills. */
export function gradientMatrix(d: Pick<FrameDomain, 'width' | 'height'>, g: Gradient): Matrix {
  const [cos, sin] = [Math.cos(g.angle), Math.sin(g.angle)]
  const [cx, cy] = [d.width / 2, d.height / 2]
  if (g.kind !== 'linear') {
    // round the middle, as far as the longer side's edge
    const r = Math.max(cx, cy)
    return [r * cos, r * sin, -r * sin, r * cos, cx, cy]
  }
  // through the middle, from corner to corner as they lie along it
  const half = Math.abs(cx * cos) + Math.abs(cy * sin)
  return [2 * half * cos, 2 * half * sin, -2 * half * sin, 2 * half * cos, cx - half * cos, cy - half * sin]
}

/** The colours a frame's fill is made of. */
export const fillColors = (d: Pick<FrameDomain, 'fill' | 'gradient'>): readonly CreativeColor[] => (!d.fill ? [] : d.gradient ? d.gradient.stops.map((s) => s.color) : [d.fill])

/** The colour of a frame's fill at a point of it. */
export function fillAt(d: FrameDomain, x: number, y: number): CreativeColor | null {
  const back = d.fill && d.gradient && invert(gradientMatrix(d, d.gradient))
  if (!back) return d.fill
  const p = applyToPoint(back, { x, y })
  return sampleGradient(d.gradient!, gradientPosition(d.gradient!.kind as 'linear', p.x, p.y))
}

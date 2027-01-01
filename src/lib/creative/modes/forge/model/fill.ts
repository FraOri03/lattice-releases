import { linearGradient, type Gradient } from '../../../services/gradients'
import { checkGradient, RASTER_GRADIENT_STYLES, type RasterGradientStyle } from '../../../services/gradientRamp'

/**
 * Fill layers (28.3): a layer with no pixels of its own, whose colour is a
 * function of where it is — a solid colour, a gradient, or a pattern — covering
 * the canvas, re-editable, and costing nothing in storage however large the
 * canvas is. It is drawn as any layer is (blend mode, opacity, fill, mask,
 * clipping, styles, filters) from tiles made on demand (`computed/`).
 *
 * The gradient is the Core's (`services/gradients.ts`, `gradientRamp.ts`), the
 * same definition and the same ramp Trace draws, so a gradient made here and a
 * gradient made there look alike when they are the same gradient (#164).
 */

export type PatternKind = 'checker' | 'stripes' | 'dots' | 'grid' | 'hatch' | 'noise'
export const PATTERN_KINDS: readonly PatternKind[] = ['checker', 'stripes', 'dots', 'grid', 'hatch', 'noise']

/** A point of the canvas as a fraction of its width and height: 0,0 the top left corner, 1,1 the bottom right. */
export interface CanvasPoint {
  x: number
  y: number
}

export type FillSpec =
  | { kind: 'solid'; color: string; alpha: number }
  | {
      kind: 'gradient'
      gradient: Gradient
      style: RasterGradientStyle
      /** Where the ramp starts and ends. Its second axis is the perpendicular, as long. */
      from: CanvasPoint
      to: CanvasPoint
      reverse: boolean
    }
  | { kind: 'pattern'; pattern: PatternKind; /** Pixels of one cell. */ scale: number; /** Degrees. */ angle: number; color: string; color2: string; seed: number }

const HEX = /^#[0-9a-f]{6}$/i

export function hexOr(raw: unknown, fallback: string): string {
  return typeof raw === 'string' && HEX.test(raw) ? raw.toLowerCase() : fallback
}

const num = (v: unknown, lo: number, hi: number, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback)

export const DEFAULT_GRADIENT: Gradient = linearGradient(
  [
    { offset: 0, color: { space: 'srgb', components: [0, 0, 0], alpha: 1 } },
    { offset: 1, color: { space: 'srgb', components: [1, 1, 1], alpha: 1 } },
  ],
  0,
)

export function solidFill(color = '#808080', alpha = 1): FillSpec {
  return { kind: 'solid', color: hexOr(color, '#808080'), alpha: num(alpha, 0, 1, 1) }
}

export function gradientFill(gradient: Gradient = DEFAULT_GRADIENT, style: RasterGradientStyle = 'linear'): FillSpec {
  return { kind: 'gradient', gradient, style, from: { x: 0, y: 0.5 }, to: { x: 1, y: 0.5 }, reverse: false }
}

export function patternFill(pattern: PatternKind = 'checker'): FillSpec {
  return { kind: 'pattern', pattern, scale: 32, angle: 0, color: '#000000', color2: '#ffffff', seed: 1 }
}

/** A stored fill, checked and repaired where there is one honest repair. A kind this build does not know is refused by the caller. */
export function checkFill(raw: unknown): FillSpec | null {
  if (!raw || typeof raw !== 'object') return null
  const f = raw as Record<string, unknown>
  if (f.kind === 'solid') return { kind: 'solid', color: hexOr(f.color, '#808080'), alpha: num(f.alpha, 0, 1, 1) }
  if (f.kind === 'gradient') {
    const gradient = checkGradient(f.gradient)
    if (!gradient) return null
    const pt = (raw: unknown, fallback: CanvasPoint): CanvasPoint => {
      const p = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
      return { x: num(p.x, -10, 10, fallback.x), y: num(p.y, -10, 10, fallback.y) }
    }
    return {
      kind: 'gradient',
      gradient,
      style: RASTER_GRADIENT_STYLES.includes(f.style as RasterGradientStyle) ? (f.style as RasterGradientStyle) : 'linear',
      from: pt(f.from, { x: 0, y: 0.5 }),
      to: pt(f.to, { x: 1, y: 0.5 }),
      reverse: f.reverse === true,
    }
  }
  if (f.kind === 'pattern') {
    return {
      kind: 'pattern',
      pattern: PATTERN_KINDS.includes(f.pattern as PatternKind) ? (f.pattern as PatternKind) : 'checker',
      scale: num(f.scale, 2, 2048, 32),
      angle: num(f.angle, -360, 360, 0),
      color: hexOr(f.color, '#000000'),
      color2: hexOr(f.color2, '#ffffff'),
      seed: Math.round(num(f.seed, 0, 1e9, 1)),
    }
  }
  return null
}

import type { ImagePixels } from '../../../services/images'
import { applyToPoint, compose, invert, type Matrix } from '../../../object/transform'
import { convert, requiresProfile, type ColorSpace, type CreativeColor } from '../../../services/color'
import { engineFor, type ColorEngine } from '../../../services/colorManagement'
import { sampleFreeform, sampleGradient, type Gradient } from '../../../services/gradients'
import { gradientPosition, RAMP_SIZE, sampleRamp, type GradientShape } from '../../../services/gradientRamp'
import { geometryBounds, type PathGeometry } from '../geometry/path'
import type { GradientPaint, SpotUse, UnitPoint } from '../model/types'

/**
 * Where paint comes from, per pixel (26.5).
 *
 * A solid colour is one value. A gradient or a pattern is a function of
 * position, and both renderers — the GPU and the software rasteriser the
 * fixtures use — must evaluate the same function. This module is that
 * function's definition: the ramp a gradient is sampled from, the frame its
 * handles define, the grid a freeform gradient is baked into, and
 * `sampleResolved`, which the software rasteriser and the Eyedropper call and
 * the shaders mirror.
 *
 * ## Ramps are baked once, from the shared service
 *
 * The colour at a position along a gradient is the Core's `sampleGradient`:
 * stops, midpoints, opacity and the interpolation space are all its business,
 * so the four environments cannot disagree about a gradient. Evaluating it per
 * pixel would be exact and slow; instead it is sampled at 256 points into a
 * ramp, and the renderers interpolate the ramp linearly. 256 steps across a
 * gradient is below what 8-bit output can show. A freeform gradient is baked
 * the same way into a 64 × 64 grid over the unit square.
 */

/** A straight-alpha colour in the display space (sRGB), 0..1. */
export interface RGBA {
  r: number
  g: number
  b: number
  a: number
}

// the ramp and the position along it are the Core's (`services/gradientRamp.ts`), shared with Forge (28.3)
export { gradientPosition, RAMP_SIZE, sampleRamp, type GradientShape }
export const FREEFORM_GRID = 64

/** How a colour is painted (26.11): over or knocking out what is beneath, and as which ink. */
export interface PaintUse {
  overprint?: boolean
  spot?: SpotUse | null
}

/**
 * Where a paint's colour becomes a colour to draw (26.11). On screen it is
 * the document's colour engine — CMYK through the document's profile — and
 * for a separation it is that plate's share of the ink: the same display
 * list, compiled through a different resolver, is every plate.
 */
export interface ColorResolver {
  /** Identity for caches of things resolved through it: ramps, grids, pattern art. */
  readonly key: string
  /** The engine colours convert through, for whatever must be mixed before it is resolved. */
  readonly engine: ColorEngine
  resolve(color: CreativeColor, use?: PaintUse): RGBA
  /**
   * An image's pixels as this resolver draws them (26.12): a plate's are its
   * ink, Display P3's its P3 numbers. Absent: the image's own sRGB pixels,
   * which are what the screen shows.
   */
  resolveImage?(image: ImagePixels): ImagePixels
}

/** How a document's colours look on screen: its colour engine's answer. */
export function displayResolver(engine: ColorEngine): ColorResolver {
  return {
    key: `display:${engine.key}`,
    engine,
    resolve(color) {
      const c = engine.display(color)
      return { r: c.r, g: c.g, b: c.b, a: c.a }
    },
  }
}

/** Mixing colours for a ramp through an engine: managed where it can be, exact otherwise. */
function converterOf(engine: ColorEngine) {
  return (color: CreativeColor, to: ColorSpace): CreativeColor => {
    try {
      return engine.convert(color, to)
    } catch {
      return convert({ space: 'srgb', components: [0, 0, 0], alpha: 0 }, to)
    }
  }
}

/**
 * Resolve a colour to the display space. A colour that needs a profile this
 * build does not have (CMYK, until 26.11) is shown through the documented
 * naive approximation and flagged, never silently: the flag is what the status
 * bar's colour slot reads.
 */
export function resolveColor(color: CreativeColor): { rgba: RGBA; approximate: boolean } {
  if (requiresProfile(color.space)) {
    const [c = 0, m = 0, y = 0, k = 0] = color.components
    return {
      rgba: {
        r: 1 - Math.min(1, c + k),
        g: 1 - Math.min(1, m + k),
        b: 1 - Math.min(1, y + k),
        a: color.alpha,
      },
      approximate: true,
    }
  }
  const [r, g, b] = convert(color, 'srgb').components
  const clamp = (v: number) => Math.min(1, Math.max(0, v))
  return { rgba: { r: clamp(r), g: clamp(g), b: clamp(b), a: clamp(color.alpha) }, approximate: false }
}

function safeSample(gradient: Gradient, t: number, resolver?: ColorResolver): CreativeColor {
  try {
    return resolver ? sampleGradient(gradient, t, converterOf(resolver.engine)) : sampleGradient(gradient, t)
  } catch {
    return { space: 'srgb', components: [0, 0, 0], alpha: 0 }
  }
}

/** Per gradient, per resolver: a ramp is what a gradient looks like through one resolver. */
const RAMPS = new WeakMap<Gradient, Map<string, Float32Array>>()

function cachedFor(cache: WeakMap<Gradient, Map<string, Float32Array>>, gradient: Gradient, key: string, make: () => Float32Array): Float32Array {
  let byKey = cache.get(gradient)
  if (!byKey) {
    byKey = new Map()
    cache.set(gradient, byKey)
  }
  let out = byKey.get(key)
  if (!out) {
    out = make()
    if (byKey.size > 8) byKey.clear()
    byKey.set(key, out)
  }
  return out
}

/**
 * A gradient's ramp: `RAMP_SIZE` straight-alpha colours, first stop to last —
 * through `resolver` (the document's engine, or a plate), or the unmanaged
 * default without one.
 */
export function rampOf(gradient: Gradient, resolver?: ColorResolver, use?: PaintUse): Float32Array {
  const key = `${resolver?.key ?? 'default'}:${use?.overprint ? 'op' : ''}`
  return cachedFor(RAMPS, gradient, key, () => {
    const ramp = new Float32Array(RAMP_SIZE * 4)
    for (let i = 0; i < RAMP_SIZE; i++) {
      const color = safeSample(gradient, i / (RAMP_SIZE - 1), resolver)
      const c = resolver ? resolver.resolve(color, use) : resolveColor(color).rgba
      ramp.set([c.r, c.g, c.b, c.a], i * 4)
    }
    return ramp
  })
}

const GRIDS = new WeakMap<Gradient, Map<string, Float32Array>>()

/** A freeform gradient baked over the unit square, texel centres at `(i + ½) / N`. */
export function freeformGridOf(gradient: Gradient, resolver?: ColorResolver, use?: PaintUse): Float32Array {
  const key = `${resolver?.key ?? 'default'}:${use?.overprint ? 'op' : ''}`
  return cachedFor(GRIDS, gradient, key, () => {
    const n = FREEFORM_GRID
    const grid = new Float32Array(n * n * 4)
    const via = resolver ? converterOf(resolver.engine) : undefined
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        let color: CreativeColor
        try {
          color = sampleFreeform(gradient, (i + 0.5) / n, (j + 0.5) / n, via)
        } catch {
          color = { space: 'srgb', components: [0, 0, 0], alpha: 0 }
        }
        const c = resolver ? resolver.resolve(color, use) : resolveColor(color).rgba
        grid.set([c.r, c.g, c.b, c.a], (j * n + i) * 4)
      }
    }
    return grid
  })
}

/** The default display resolver: an RGB document in sRGB, no profiles. */
export const DEFAULT_RESOLVER: ColorResolver = displayResolver(engineFor(undefined))

/**
 * The object's paint box: its geometric bounds in its own space, as the map
 * from the unit square onto them. A box with no width or no height — a
 * straight line — is given the other dimension, so the square stays a square
 * and the map stays invertible.
 */
export function paintBox(geometry: PathGeometry): Matrix {
  const b = geometryBounds(geometry)
  const w = b.width > 1e-9 ? b.width : Math.max(b.height, 1)
  const h = b.height > 1e-9 ? b.height : Math.max(b.width, 1)
  const x = b.width > 1e-9 ? b.x : b.x - w / 2
  const y = b.height > 1e-9 ? b.y : b.y - h / 2
  return [w, 0, 0, h, x, y]
}

/** A unit-square point in the object's own space. */
export function unitToLocal(box: Matrix, p: UnitPoint): { x: number; y: number } {
  return applyToPoint(box, p)
}

/** The second axis a gradient has when its paint names none: perpendicular, as long. */
export function defaultCross(box: Matrix, paint: Pick<GradientPaint, 'origin' | 'end'>): { x: number; y: number } {
  const o = unitToLocal(box, paint.origin)
  const e = unitToLocal(box, paint.end)
  return { x: o.x - (e.y - o.y), y: o.y + (e.x - o.x) }
}

/**
 * The gradient's frame in the object's own space: origin at the gradient's
 * origin, the x axis reaching its end, the y axis its second axis. A linear
 * gradient's position is the frame's x; a radial one's the distance from the
 * origin; a conic one's the angle round it, from the main axis.
 */
export function gradientFrame(box: Matrix, paint: GradientPaint): Matrix {
  const o = unitToLocal(box, paint.origin)
  const e = unitToLocal(box, paint.end)
  const c = paint.cross ? unitToLocal(box, paint.cross) : defaultCross(box, paint)
  return [e.x - o.x, e.y - o.y, c.x - o.x, c.y - o.y, o.x, o.y]
}

/** Bilinear interpolation into a freeform grid at unit-square `(u, v)`, clamped at the edges. */
export function sampleGrid(grid: Float32Array, u: number, v: number): RGBA {
  const n = Math.round(Math.sqrt(grid.length / 4))
  const fx = Math.min(n - 1, Math.max(0, u * n - 0.5))
  const fy = Math.min(n - 1, Math.max(0, v * n - 0.5))
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const x1 = Math.min(n - 1, x0 + 1)
  const y1 = Math.min(n - 1, y0 + 1)
  const tx = fx - x0
  const ty = fy - y0
  const at = (x: number, y: number, c: number) => grid[(y * n + x) * 4 + c]
  const channel = (c: number) =>
    (at(x0, y0, c) * (1 - tx) + at(x1, y0, c) * tx) * (1 - ty) + (at(x0, y1, c) * (1 - tx) + at(x1, y1, c) * tx) * ty
  return { r: channel(0), g: channel(1), b: channel(2), a: channel(3) }
}

/** Document → gradient frame, for an object drawn with `world`. Null when the handles coincide. */
export function documentToFrame(world: Matrix, box: Matrix, paint: GradientPaint): Matrix | null {
  return invert(compose(world, gradientFrame(box, paint)))
}

/** Document → the unit square of the paint box. */
export function documentToUnit(world: Matrix, box: Matrix): Matrix | null {
  return invert(compose(world, box))
}

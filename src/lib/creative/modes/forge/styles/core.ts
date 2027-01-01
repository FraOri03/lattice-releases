import { srgbToLinear } from '../../../services/color'
import { rampFor, rasterGradientPosition, sampleRamp, type RasterGradientStyle, RASTER_GRADIENT_STYLES } from '../../../services/gradientRamp'
import { gaussianBlur } from '../raster/blur'
import { distanceTo } from '../raster/mask'
import { DEFAULT_GRADIENT } from '../model/fill'
import { registerStyle, styleDefinition, type ParamSpec, type StyleContext, type StyleDefinition, type StyleDraw } from './registry'

/**
 * The core layer styles (28.3): eight effects, each a function of the layer's
 * silhouette — its alpha, a tile and the margin the effect reaches — to the
 * premultiplied images it draws.
 *
 * Distances are Euclidean and exact (the transform the selection tools use),
 * blurs are the Gaussian the filters use, and every length is multiplied by the
 * level's scale, so a zoomed-out preview is the same picture at a smaller size
 * (a proxy, as for filters). Colours are the document's working space.
 */

const DEG = Math.PI / 180
const num = (v: unknown): number => (typeof v === 'number' ? v : 0)
const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t))

/** The direction towards the light, in screen coordinates (y grows down): 120° is up and to the left. */
function lightDir(angleDeg: number): { x: number; y: number } {
  return { x: Math.cos(angleDeg * DEG), y: -Math.sin(angleDeg * DEG) }
}

function workingColor(hex: unknown, linear: boolean): [number, number, number] {
  const n = typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex) ? parseInt(hex.slice(1), 16) : 0
  const c = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
  return linear ? [srgbToLinear(c[0]), srgbToLinear(c[1]), srgbToLinear(c[2])] : [c[0], c[1], c[2]]
}

/** Premultiplied RGBA of one colour, through a field of coverage. */
function paint(coverage: Float32Array, rgb: readonly [number, number, number]): Float32Array {
  const out = new Float32Array(coverage.length * 4)
  for (let i = 0; i < coverage.length; i++) {
    const a = coverage[i]
    if (a <= 0) continue
    out[i * 4] = rgb[0] * a
    out[i * 4 + 1] = rgb[1] * a
    out[i * 4 + 2] = rgb[2] * a
    out[i * 4 + 3] = a
  }
  return out
}

/** A copy shifted by whole pixels, the edge pixel repeated: the region's border stands for more of the same, not for nothing. */
function shift(src: Float32Array, w: number, h: number, dx: number, dy: number): Float32Array {
  if (!dx && !dy) return new Float32Array(src)
  const out = new Float32Array(src.length)
  for (let y = 0; y < h; y++) {
    const sy = Math.min(h - 1, Math.max(0, y - dy))
    for (let x = 0; x < w; x++) out[y * w + x] = src[sy * w + Math.min(w - 1, Math.max(0, x - dx))]
  }
  return out
}

/** Grow a coverage field by `by` pixels, by the Euclidean distance to it: the choke of a shadow. */
function grow(a: Float32Array, w: number, h: number, by: number): Float32Array {
  if (by <= 0) return a
  const inside = new Uint8Array(a.length)
  for (let i = 0; i < a.length; i++) inside[i] = a[i] >= 0.5 ? 1 : 0
  const dist = distanceTo(inside, w, h)
  const out = new Float32Array(a.length)
  for (let i = 0; i < a.length; i++) out[i] = Math.max(a[i], Math.min(1, Math.max(0, by + 1 - dist[i])))
  return out
}

interface Edges {
  /** Pixels outside the silhouette: distance to the nearest inside pixel, from the edge. 0 inside. */
  outside: Float32Array
  /** Pixels inside it: distance to the nearest outside pixel, from the edge. 0 outside. */
  inside: Float32Array
}

/** Distances from the silhouette's edge, measured from the edge and not from the centre of the nearest pixel. */
function edges(alpha: Float32Array, w: number, h: number, wantOutside: boolean, wantInside: boolean): Edges {
  const inMask = new Uint8Array(alpha.length)
  const outMask = new Uint8Array(alpha.length)
  for (let i = 0; i < alpha.length; i++) {
    if (alpha[i] >= 0.5) inMask[i] = 1
    else outMask[i] = 1
  }
  const outside = wantOutside ? distanceTo(inMask, w, h) : new Float32Array(0)
  const inside = wantInside ? distanceTo(outMask, w, h) : new Float32Array(0)
  if (wantOutside) for (let i = 0; i < outside.length; i++) outside[i] = inMask[i] ? 0 : Math.max(0, outside[i] - 0.5)
  if (wantInside) for (let i = 0; i < inside.length; i++) inside[i] = outMask[i] ? 0 : Math.max(0, inside[i] - 0.5)
  return { outside, inside }
}

const P = {
  color: (key: string, def: string): ParamSpec => ({ key, kind: 'color', default: def, labelKey: key }),
  px: (key: string, def: number, max = 250): ParamSpec => ({ key, kind: 'number', default: def, min: 0, max, step: 1, unit: 'px', length: true, labelKey: key }),
  pct: (key: string, def: number): ParamSpec => ({ key, kind: 'number', default: def, min: 0, max: 100, step: 1, unit: '%', labelKey: key }),
  angle: (key: string, def: number): ParamSpec => ({ key, kind: 'number', default: def, min: -360, max: 360, step: 1, unit: '°', labelKey: key }),
  choice: (key: string, def: string, choices: readonly string[]): ParamSpec => ({ key, kind: 'choice', default: def, choices, labelKey: key }),
  bool: (key: string, def: boolean): ParamSpec => ({ key, kind: 'boolean', default: def, labelKey: key }),
}

const HIGHLIGHT_BLENDS = ['screen', 'normal', 'overlay', 'soft-light', 'color-dodge', 'linear-dodge', 'lighten'] as const
const SHADOW_BLENDS = ['multiply', 'normal', 'overlay', 'soft-light', 'color-burn', 'linear-burn', 'darken'] as const

function single(ctx: StyleContext, rgba: Float32Array): StyleDraw[] {
  return [{ rgba, blend: ctx.blend, opacity: 1 }]
}

const shadowOffset = (ctx: StyleContext): { dx: number; dy: number } => {
  const l = lightDir(num(ctx.params.angle))
  const d = num(ctx.params.distance) * ctx.scale
  return { dx: Math.round(-l.x * d), dy: Math.round(-l.y * d) }
}

const DROP_SHADOW: StyleDefinition = {
  id: 'dropShadow',
  nameKey: 'dropShadow',
  placement: 'below',
  rank: 0,
  params: [P.color('color', '#000000'), P.angle('angle', 120), P.px('distance', 5), P.pct('spread', 0), P.px('size', 5), P.bool('knockout', true)],
  defaultBlend: 'multiply',
  defaultOpacity: 0.75,
  clipped: false,
  reach: (p) => Math.ceil(num(p.distance) + num(p.size) * 1.5) + 2,
  run(ctx) {
    const { alpha, width: w, height: h } = ctx
    const size = num(ctx.params.size) * ctx.scale
    const { dx, dy } = shadowOffset(ctx)
    let a = shift(alpha, w, h, dx, dy)
    a = grow(a, w, h, (num(ctx.params.spread) / 100) * size)
    if (size > 0) a = gaussianBlur(a, w, h, 1, size / 2)
    // the layer knocks the shadow out, so what shows through a part-transparent layer is not shadowed twice
    if (ctx.params.knockout) for (let i = 0; i < a.length; i++) a[i] *= 1 - alpha[i]
    return single(ctx, paint(a, workingColor(ctx.params.color, ctx.linear)))
  },
}

const INNER_SHADOW: StyleDefinition = {
  id: 'innerShadow',
  nameKey: 'innerShadow',
  placement: 'above',
  rank: 3,
  params: [P.color('color', '#000000'), P.angle('angle', 120), P.px('distance', 5), P.pct('choke', 0), P.px('size', 5)],
  defaultBlend: 'multiply',
  defaultOpacity: 0.75,
  clipped: true,
  reach: (p) => Math.ceil(num(p.distance) + num(p.size) * 1.5) + 2,
  run(ctx) {
    const { alpha, width: w, height: h } = ctx
    const size = num(ctx.params.size) * ctx.scale
    const { dx, dy } = shadowOffset(ctx)
    // the shadow is what is outside, moved in from the edge the light is behind
    const out = new Float32Array(alpha.length)
    for (let i = 0; i < out.length; i++) out[i] = 1 - alpha[i]
    let s = shift(out, w, h, dx, dy)
    s = grow(s, w, h, (num(ctx.params.choke) / 100) * size)
    if (size > 0) s = gaussianBlur(s, w, h, 1, size / 2)
    for (let i = 0; i < s.length; i++) s[i] *= alpha[i]
    return single(ctx, paint(s, workingColor(ctx.params.color, ctx.linear)))
  },
}

const OUTER_GLOW: StyleDefinition = {
  id: 'outerGlow',
  nameKey: 'outerGlow',
  placement: 'below',
  rank: 1,
  params: [P.color('color', '#ffffbe'), P.pct('spread', 0), P.px('size', 5)],
  defaultBlend: 'screen',
  defaultOpacity: 0.75,
  clipped: false,
  reach: (p) => Math.ceil(num(p.size)) + 2,
  run(ctx) {
    const { alpha, width: w, height: h } = ctx
    const size = Math.max(0.5, num(ctx.params.size) * ctx.scale)
    const spread = Math.min(0.99, num(ctx.params.spread) / 100)
    const { outside } = edges(alpha, w, h, true, false)
    const a = new Float32Array(alpha.length)
    for (let i = 0; i < a.length; i++) {
      // full strength at the edge and under the layer, fading to nothing `size` pixels out; spread holds it full for part of that
      a[i] = alpha[i] >= 0.5 ? 1 : smooth(1 - Math.max(0, outside[i] - spread * size) / Math.max(0.5, size * (1 - spread)))
    }
    return single(ctx, paint(a, workingColor(ctx.params.color, ctx.linear)))
  },
}

const INNER_GLOW: StyleDefinition = {
  id: 'innerGlow',
  nameKey: 'innerGlow',
  placement: 'above',
  rank: 2,
  params: [P.color('color', '#ffffbe'), P.choice('source', 'edge', ['edge', 'center']), P.pct('choke', 0), P.px('size', 5)],
  defaultBlend: 'screen',
  defaultOpacity: 0.75,
  clipped: true,
  reach: (p) => Math.ceil(num(p.size)) + 2,
  run(ctx) {
    const { alpha, width: w, height: h } = ctx
    const size = Math.max(0.5, num(ctx.params.size) * ctx.scale)
    const choke = Math.min(0.99, num(ctx.params.choke) / 100)
    const { inside } = edges(alpha, w, h, false, true)
    const a = new Float32Array(alpha.length)
    const center = ctx.params.source === 'center'
    for (let i = 0; i < a.length; i++) {
      if (alpha[i] <= 0) continue
      const d = inside[i]
      const g = center ? smooth(d / size) : smooth(1 - Math.max(0, d - choke * size) / Math.max(0.5, size * (1 - choke)))
      a[i] = g * alpha[i]
    }
    return single(ctx, paint(a, workingColor(ctx.params.color, ctx.linear)))
  },
}

const STROKE: StyleDefinition = {
  id: 'stroke',
  nameKey: 'stroke',
  placement: 'above',
  rank: 5,
  params: [P.color('color', '#000000'), P.px('size', 3), P.choice('position', 'outside', ['outside', 'inside', 'center'])],
  defaultBlend: 'normal',
  defaultOpacity: 1,
  clipped: false,
  reach: (p) => Math.ceil(num(p.size)) + 2,
  run(ctx) {
    const { alpha, width: w, height: h } = ctx
    const size = num(ctx.params.size) * ctx.scale
    const position = ctx.params.position
    const e = edges(alpha, w, h, position !== 'inside', position !== 'outside')
    // a band `s` pixels wide, antialiased by how much of the pixel the band covers
    const band = (d: number, s: number) => Math.min(1, Math.max(0, s - d + 0.5))
    const out = new Float32Array(alpha.length)
    for (let i = 0; i < out.length; i++) {
      const a = alpha[i]
      let v = 0
      if (position === 'outside') v = a >= 0.5 ? 0 : band(e.outside[i], size) * (1 - a)
      else if (position === 'inside') v = a >= 0.5 ? band(e.inside[i], size) * a : 0
      else v = Math.min(1, (a >= 0.5 ? 0 : band(e.outside[i], size / 2) * (1 - a)) + (a >= 0.5 ? band(e.inside[i], size / 2) * a : 0))
      out[i] = v
    }
    return single(ctx, paint(out, workingColor(ctx.params.color, ctx.linear)))
  },
}

const COLOR_OVERLAY: StyleDefinition = {
  id: 'colorOverlay',
  nameKey: 'colorOverlay',
  placement: 'above',
  rank: 0,
  params: [P.color('color', '#ff0000')],
  defaultBlend: 'normal',
  defaultOpacity: 1,
  clipped: true,
  reach: () => 0,
  run: (ctx) => single(ctx, paint(ctx.alpha, workingColor(ctx.params.color, ctx.linear))),
}

const GRADIENT_OVERLAY: StyleDefinition = {
  id: 'gradientOverlay',
  nameKey: 'gradientOverlay',
  placement: 'above',
  rank: 1,
  params: [P.choice('style', 'linear', RASTER_GRADIENT_STYLES), P.angle('angle', 90), { key: 'scale', kind: 'number', default: 100, min: 10, max: 200, step: 1, unit: '%', labelKey: 'scale' }, P.bool('reverse', false)],
  defaultBlend: 'normal',
  defaultOpacity: 1,
  gradient: true,
  clipped: true,
  reach: () => 0,
  run(ctx) {
    const { alpha, width: w, height: h, bounds: b } = ctx
    const gradient = ctx.gradient ?? DEFAULT_GRADIENT
    const ramp = rampFor(gradient)
    const style = (RASTER_GRADIENT_STYLES.includes(ctx.params.style as RasterGradientStyle) ? ctx.params.style : 'linear') as RasterGradientStyle
    const l = lightDir(num(ctx.params.angle))
    const k = Math.max(0.1, num(ctx.params.scale) / 100)
    const cx = b.x + b.width / 2
    const cy = b.y + b.height / 2
    // how far the layer reaches along the gradient's own axis, which the ramp is laid across
    const along = Math.max(1, Math.abs(b.width * l.x) + Math.abs(b.height * l.y))
    const half = Math.max(1, Math.hypot(b.width, b.height) / 2)
    const out = new Float32Array(alpha.length * 4)
    const sign = ctx.params.reverse ? -1 : 1
    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        const i = py * w + px
        const a = alpha[i]
        if (a <= 0) continue
        const dx = ctx.originX + px + 0.5 - cx
        const dy = ctx.originY + py + 0.5 - cy
        const u = (dx * l.x + dy * l.y) * sign
        const v = (-dx * l.y + dy * l.x) * sign
        // frame coordinates: 0 at the ramp's start, 1 at its end, along the axis; the shared position maths does the rest
        let t: number
        if (style === 'linear') t = u / (along * k) + 0.5
        else if (style === 'reflected') t = rasterGradientPosition('reflected', u / ((along * k) / 2), 0)
        else if (style === 'diamond') t = rasterGradientPosition('diamond', u / (half * k), v / (half * k))
        else if (style === 'radial') t = rasterGradientPosition('radial', u / (half * k), v / (half * k))
        else t = rasterGradientPosition('angular', u, v)
        const c = sampleRamp(ramp, t)
        const ca = c.a * a
        if (ca <= 0) continue
        const r = ctx.linear ? srgbToLinear(c.r) : c.r
        const g = ctx.linear ? srgbToLinear(c.g) : c.g
        const bl = ctx.linear ? srgbToLinear(c.b) : c.b
        out[i * 4] = r * ca
        out[i * 4 + 1] = g * ca
        out[i * 4 + 2] = bl * ca
        out[i * 4 + 3] = ca
      }
    }
    return single(ctx, out)
  },
}

const BEVEL: StyleDefinition = {
  id: 'bevel',
  nameKey: 'bevel',
  placement: 'above',
  rank: 4,
  params: [
    P.choice('style', 'inner', ['inner', 'outer', 'emboss']),
    P.pct('depth', 100),
    P.choice('direction', 'up', ['up', 'down']),
    P.px('size', 5, 100),
    P.px('soften', 0, 16),
    P.angle('angle', 120),
    { key: 'altitude', kind: 'number', default: 30, min: 0, max: 90, step: 1, unit: '°', labelKey: 'altitude' },
    P.color('highlightColor', '#ffffff'),
    P.choice('highlightBlend', 'screen', HIGHLIGHT_BLENDS),
    P.pct('highlightOpacity', 75),
    P.color('shadowColor', '#000000'),
    P.choice('shadowBlend', 'multiply', SHADOW_BLENDS),
    P.pct('shadowOpacity', 75),
  ],
  defaultBlend: 'normal',
  defaultOpacity: 1,
  clipped: true,
  reach: (p) => Math.ceil(num(p.size) + num(p.soften) * 1.5) + 3,
  run(ctx) {
    const { alpha, width: w, height: h } = ctx
    const size = Math.max(1, num(ctx.params.size) * ctx.scale)
    const depth = num(ctx.params.depth) / 100
    const style = ctx.params.style
    const { outside, inside } = edges(alpha, w, h, style !== 'inner', style !== 'outer')
    // the height of the surface: a ridge that rises over `size` pixels from the edge
    let height = new Float32Array(alpha.length)
    for (let i = 0; i < height.length; i++) {
      const isIn = alpha[i] >= 0.5
      if (style === 'inner') height[i] = isIn ? smooth(inside[i] / size) : 0
      else if (style === 'outer') height[i] = isIn ? 1 : smooth(1 - outside[i] / size)
      else height[i] = isIn ? 0.5 + 0.5 * smooth(inside[i] / size) : 0.5 * smooth(1 - outside[i] / size)
    }
    const soften = num(ctx.params.soften) * ctx.scale
    if (soften > 0) height = gaussianBlur(height, w, h, 1, soften / 2)
    const lamp = lightDir(num(ctx.params.angle))
    const alt = num(ctx.params.altitude) * DEG
    const lx = Math.cos(alt) * lamp.x
    const ly = Math.cos(alt) * lamp.y
    const lz = Math.sin(alt)
    const lift = depth * size * 0.75
    const flip = ctx.params.direction === 'down' ? -1 : 1
    const hi = new Float32Array(alpha.length)
    const lo = new Float32Array(alpha.length)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        const a = alpha[i]
        // inner bevels shade the layer, outer ones what is around it, an emboss both
        const reach = style === 'inner' ? a : style === 'outer' ? 1 - a : 1
        if (reach <= 0) continue
        const gx = (height[y * w + Math.min(w - 1, x + 1)] - height[y * w + Math.max(0, x - 1)]) / 2
        const gy = (height[Math.min(h - 1, y + 1) * w + x] - height[Math.max(0, y - 1) * w + x]) / 2
        const nx = -gx * lift
        const ny = -gy * lift
        const inv = 1 / Math.hypot(nx, ny, 1)
        const shade = (nx * lx + ny * ly + lz) * inv - lz
        const d = shade * flip * 3
        if (d > 0) hi[i] = Math.min(1, d) * reach
        else lo[i] = Math.min(1, -d) * reach
      }
    }
    return [
      { rgba: paint(hi, workingColor(ctx.params.highlightColor, ctx.linear)), blend: ctx.params.highlightBlend as StyleDraw['blend'], opacity: num(ctx.params.highlightOpacity) / 100 },
      { rgba: paint(lo, workingColor(ctx.params.shadowColor, ctx.linear)), blend: ctx.params.shadowBlend as StyleDraw['blend'], opacity: num(ctx.params.shadowOpacity) / 100 },
    ]
  },
}

let registered = false

/** Register the core layer styles. Idempotent: reading a document and building a panel both ask for them. */
export function registerCoreStyles(): void {
  if (registered || styleDefinition('dropShadow')) return
  registered = true
  for (const def of [DROP_SHADOW, OUTER_GLOW, COLOR_OVERLAY, GRADIENT_OVERLAY, INNER_GLOW, INNER_SHADOW, BEVEL, STROKE]) registerStyle(def)
}

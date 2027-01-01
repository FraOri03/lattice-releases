/**
 * Blend modes, as a shared service (28.1).
 *
 * The first sixteen are the W3C *Compositing and Blending Level 1* modes, by
 * the same formulas and the same names the vector environment already uses —
 * a layer set to *Soft light* in one environment and a fill set to *Soft
 * light* in another are the same operation, and `crossModeBlend.test.ts`
 * holds the two implementations to the same numbers. The rest are the raster
 * modes every image editor has and the W3C list does not: dissolve, the linear
 * and vivid families, hard mix, subtract and divide, darker and lighter
 * colour, and a group's pass-through.
 *
 * Written twice, side by side, as the vector environment's are: once in
 * TypeScript for the software compositor (the reference that tests, exports
 * and the histogram use) and once as GLSL for the GPU compositor (`BLEND_MODE_GLSL`).
 * A change to one is a diff next to the other.
 *
 * Every function takes **straight** (not premultiplied) colour channels in
 * 0..1. Whether those channels are gamma-encoded or linear light is the
 * caller's choice (a document setting); the formulas do not change.
 */

export const BLEND_MODES = [
  'normal',
  'dissolve',
  'darken',
  'multiply',
  'color-burn',
  'linear-burn',
  'darker-color',
  'lighten',
  'screen',
  'color-dodge',
  'linear-dodge',
  'lighter-color',
  'overlay',
  'soft-light',
  'hard-light',
  'vivid-light',
  'linear-light',
  'pin-light',
  'hard-mix',
  'difference',
  'exclusion',
  'subtract',
  'divide',
  'hue',
  'saturation',
  'color',
  'luminosity',
] as const

export type RasterBlendMode = (typeof BLEND_MODES)[number]

/** What a group may blend as, besides the modes: its children blend straight into what is below. */
export type GroupBlendMode = RasterBlendMode | 'pass-through'

/** The menu's groups, in the order raster editors draw them (a separator between each). */
export const BLEND_GROUPS: readonly (readonly RasterBlendMode[])[] = [
  ['normal', 'dissolve'],
  ['darken', 'multiply', 'color-burn', 'linear-burn', 'darker-color'],
  ['lighten', 'screen', 'color-dodge', 'linear-dodge', 'lighter-color'],
  ['overlay', 'soft-light', 'hard-light', 'vivid-light', 'linear-light', 'pin-light', 'hard-mix'],
  ['difference', 'exclusion', 'subtract', 'divide'],
  ['hue', 'saturation', 'color', 'luminosity'],
]

/** The modes the W3C list and the vector environment share — the cross-mode terminology. */
export const W3C_BLEND_MODES: readonly RasterBlendMode[] = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
]

/** The index the GLSL switch reads. Stable: it is a uniform, not a name. */
export const BLEND_MODE_INDEX: Readonly<Record<RasterBlendMode, number>> = Object.fromEntries(
  BLEND_MODES.map((mode, i) => [mode, i]),
) as Record<RasterBlendMode, number>

export function isBlendMode(value: unknown): value is RasterBlendMode {
  return typeof value === 'string' && (BLEND_MODES as readonly string[]).includes(value)
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

function colorDodge(cb: number, cs: number): number {
  if (cb === 0) return 0
  if (cs >= 1) return 1
  return Math.min(1, cb / (1 - cs))
}

function colorBurn(cb: number, cs: number): number {
  if (cb >= 1) return 1
  if (cs <= 0) return 0
  return 1 - Math.min(1, (1 - cb) / cs)
}

function hardLight(cb: number, cs: number): number {
  return cs <= 0.5 ? cb * 2 * cs : cb + (2 * cs - 1) - cb * (2 * cs - 1)
}

function softLight(cb: number, cs: number): number {
  if (cs <= 0.5) return cb - (1 - 2 * cs) * cb * (1 - cb)
  const d = cb <= 0.25 ? ((16 * cb - 12) * cb + 4) * cb : Math.sqrt(cb)
  return cb + (2 * cs - 1) * (d - cb)
}

function vividLight(cb: number, cs: number): number {
  return cs <= 0.5 ? colorBurn(cb, 2 * cs) : colorDodge(cb, 2 * (cs - 0.5))
}

/** One channel of a separable mode: backdrop `cb`, source `cs`, both straight, 0..1. */
export function blendChannel(mode: RasterBlendMode, cb: number, cs: number): number {
  switch (mode) {
    case 'multiply':
      return cb * cs
    case 'screen':
      return cb + cs - cb * cs
    case 'overlay':
      return hardLight(cs, cb)
    case 'darken':
      return Math.min(cb, cs)
    case 'lighten':
      return Math.max(cb, cs)
    case 'color-dodge':
      return colorDodge(cb, cs)
    case 'color-burn':
      return colorBurn(cb, cs)
    case 'hard-light':
      return hardLight(cb, cs)
    case 'soft-light':
      return softLight(cb, cs)
    case 'difference':
      return Math.abs(cb - cs)
    case 'exclusion':
      return cb + cs - 2 * cb * cs
    case 'linear-burn':
      return Math.max(0, cb + cs - 1)
    case 'linear-dodge':
      return Math.min(1, cb + cs)
    case 'vivid-light':
      return vividLight(cb, cs)
    case 'linear-light':
      return clamp01(cb + 2 * cs - 1)
    case 'pin-light':
      return cs <= 0.5 ? Math.min(cb, 2 * cs) : Math.max(cb, 2 * cs - 1)
    case 'hard-mix':
      // the threshold of vivid light: every channel goes to 0 or 1
      return cb + cs >= 1 ? 1 : 0
    case 'subtract':
      return Math.max(0, cb - cs)
    case 'divide':
      if (cs <= 0) return cb <= 0 ? 0 : 1
      return Math.min(1, cb / cs)
    default:
      return cs
  }
}

type RGB = [number, number, number]

const lum = (r: number, g: number, b: number) => 0.3 * r + 0.59 * g + 0.11 * b

function clipColor(c: RGB): RGB {
  const l = lum(c[0], c[1], c[2])
  const n = Math.min(c[0], c[1], c[2])
  const x = Math.max(c[0], c[1], c[2])
  let out: RGB = c
  if (n < 0) out = out.map((v) => l + ((v - l) * l) / (l - n)) as RGB
  if (x > 1) out = out.map((v) => l + ((v - l) * (1 - l)) / (x - l)) as RGB
  return out
}

function setLum(c: RGB, l: number): RGB {
  const d = l - lum(c[0], c[1], c[2])
  return clipColor([c[0] + d, c[1] + d, c[2] + d])
}

const sat = (c: RGB) => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2])

function setSat(c: RGB, s: number): RGB {
  const out: RGB = [0, 0, 0]
  const idx = [0, 1, 2].sort((a, b) => c[a] - c[b])
  const [lo, mid, hi] = idx
  if (c[hi] > c[lo]) {
    out[mid] = ((c[mid] - c[lo]) * s) / (c[hi] - c[lo])
    out[hi] = s
  }
  out[lo] = 0
  return out
}

/**
 * The blended colour of one pixel — `B(Cb, Cs)` in the specification — for
 * every mode except dissolve, which is a coverage decision the compositor
 * makes, not a colour.
 */
export function blendColor(mode: RasterBlendMode, cb: RGB, cs: RGB): RGB {
  switch (mode) {
    case 'hue':
      return setLum(setSat(cs, sat(cb)), lum(cb[0], cb[1], cb[2]))
    case 'saturation':
      return setLum(setSat(cb, sat(cs)), lum(cb[0], cb[1], cb[2]))
    case 'color':
      return setLum(cs, lum(cb[0], cb[1], cb[2]))
    case 'luminosity':
      return setLum(cb, lum(cs[0], cs[1], cs[2]))
    case 'darker-color':
      // by the sum of the channels, as raster editors compare them
      return cs[0] + cs[1] + cs[2] < cb[0] + cb[1] + cb[2] ? cs : cb
    case 'lighter-color':
      return cs[0] + cs[1] + cs[2] > cb[0] + cb[1] + cb[2] ? cs : cb
    case 'normal':
    case 'dissolve':
      return cs
    default:
      return [blendChannel(mode, cb[0], cs[0]), blendChannel(mode, cb[1], cs[1]), blendChannel(mode, cb[2], cs[2])]
  }
}

/**
 * Dissolve's coverage at a pixel: a fixed pseudo-random threshold per
 * document pixel, so the speckle stays put as the view moves and is the same
 * in an export as on screen. The GLSL twin is `forgeDissolveNoise`.
 */
export function dissolveThreshold(x: number, y: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h ^= h >>> 13
  return ((h >>> 8) & 0xffff) / 65536
}

/**
 * Source-over with a blend mode, on premultiplied backdrop `dst` (in place,
 * offset `i`) and a straight source colour with coverage `as`. This is the
 * W3C general formula: `Cs' = (1 − αb)·Cs + αb·B(Cb, Cs)`, then source-over.
 */
export function compositePixel(
  mode: RasterBlendMode,
  dst: Float32Array,
  i: number,
  sr: number,
  sg: number,
  sb: number,
  as: number,
): void {
  if (as <= 0) return
  const ab = dst[i + 3]
  if (ab <= 0) {
    dst[i] = sr * as
    dst[i + 1] = sg * as
    dst[i + 2] = sb * as
    dst[i + 3] = as
    return
  }
  let r = sr
  let g = sg
  let b = sb
  if (mode !== 'normal' && mode !== 'dissolve') {
    const cb: RGB = [dst[i] / ab, dst[i + 1] / ab, dst[i + 2] / ab]
    const mixed = blendColor(mode, cb, [sr, sg, sb])
    r = (1 - ab) * sr + ab * clamp01(mixed[0])
    g = (1 - ab) * sg + ab * clamp01(mixed[1])
    b = (1 - ab) * sb + ab * clamp01(mixed[2])
  }
  const keep = 1 - as
  dst[i] = r * as + dst[i] * keep
  dst[i + 1] = g * as + dst[i + 1] * keep
  dst[i + 2] = b * as + dst[i + 2] * keep
  dst[i + 3] = as + ab * keep
}

/**
 * The same formulas in GLSL ES 3.0. `forgeBlend(mode, cb, cs)` returns
 * `B(Cb, Cs)`; the compositor's shader does the coverage and source-over, as
 * `compositePixel` does above.
 */
export const BLEND_MODE_GLSL = /* glsl */ `
float bmDodge(float cb, float cs) { if (cb <= 0.0) return 0.0; if (cs >= 1.0) return 1.0; return min(1.0, cb / (1.0 - cs)); }
float bmBurn(float cb, float cs) { if (cb >= 1.0) return 1.0; if (cs <= 0.0) return 0.0; return 1.0 - min(1.0, (1.0 - cb) / cs); }
float bmHard(float cb, float cs) { return cs <= 0.5 ? cb * 2.0 * cs : cb + (2.0 * cs - 1.0) - cb * (2.0 * cs - 1.0); }
float bmSoft(float cb, float cs) {
  if (cs <= 0.5) return cb - (1.0 - 2.0 * cs) * cb * (1.0 - cb);
  float d = cb <= 0.25 ? ((16.0 * cb - 12.0) * cb + 4.0) * cb : sqrt(cb);
  return cb + (2.0 * cs - 1.0) * (d - cb);
}
float bmVivid(float cb, float cs) { return cs <= 0.5 ? bmBurn(cb, 2.0 * cs) : bmDodge(cb, 2.0 * (cs - 0.5)); }
float bmChannel(int m, float cb, float cs) {
  if (m == 3) return cb * cs;
  if (m == 8) return cb + cs - cb * cs;
  if (m == 12) return bmHard(cs, cb);
  if (m == 2) return min(cb, cs);
  if (m == 7) return max(cb, cs);
  if (m == 9) return bmDodge(cb, cs);
  if (m == 4) return bmBurn(cb, cs);
  if (m == 14) return bmHard(cb, cs);
  if (m == 13) return bmSoft(cb, cs);
  if (m == 19) return abs(cb - cs);
  if (m == 20) return cb + cs - 2.0 * cb * cs;
  if (m == 5) return max(0.0, cb + cs - 1.0);
  if (m == 10) return min(1.0, cb + cs);
  if (m == 15) return bmVivid(cb, cs);
  if (m == 16) return clamp(cb + 2.0 * cs - 1.0, 0.0, 1.0);
  if (m == 17) return cs <= 0.5 ? min(cb, 2.0 * cs) : max(cb, 2.0 * cs - 1.0);
  if (m == 18) return cb + cs >= 1.0 ? 1.0 : 0.0;
  if (m == 21) return max(0.0, cb - cs);
  if (m == 22) { if (cs <= 0.0) return cb <= 0.0 ? 0.0 : 1.0; return min(1.0, cb / cs); }
  return cs;
}
float bmLum(vec3 c) { return dot(c, vec3(0.3, 0.59, 0.11)); }
vec3 bmClip(vec3 c) {
  float l = bmLum(c); float n = min(c.r, min(c.g, c.b)); float x = max(c.r, max(c.g, c.b));
  if (n < 0.0) c = l + (c - l) * l / (l - n);
  if (x > 1.0) c = l + (c - l) * (1.0 - l) / (x - l);
  return c;
}
vec3 bmSetLum(vec3 c, float l) { return bmClip(c + (l - bmLum(c))); }
float bmSat(vec3 c) { return max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b)); }
vec3 bmSetSat(vec3 c, float s) {
  float mx = max(c.r, max(c.g, c.b)); float mn = min(c.r, min(c.g, c.b));
  if (mx <= mn) return vec3(0.0);
  return (c - mn) * s / (mx - mn);
}
vec3 forgeBlend(int m, vec3 cb, vec3 cs) {
  if (m == 0 || m == 1) return cs;
  if (m == 23) return bmSetLum(bmSetSat(cs, bmSat(cb)), bmLum(cb));
  if (m == 24) return bmSetLum(bmSetSat(cb, bmSat(cs)), bmLum(cb));
  if (m == 25) return bmSetLum(cs, bmLum(cb));
  if (m == 26) return bmSetLum(cb, bmLum(cs));
  if (m == 6) return (cs.r + cs.g + cs.b) < (cb.r + cb.g + cb.b) ? cs : cb;
  if (m == 11) return (cs.r + cs.g + cs.b) > (cb.r + cb.g + cb.b) ? cs : cb;
  return vec3(bmChannel(m, cb.r, cs.r), bmChannel(m, cb.g, cs.g), bmChannel(m, cb.b, cs.b));
}
float forgeDissolveNoise(vec2 p) {
  uint x = uint(int(floor(p.x))); uint y = uint(int(floor(p.y)));
  uint h = (x * 0x27d4eb2du) ^ (y * 0x165667b1u);
  h = (h ^ (h >> 15u)) * 0x85ebca6bu;
  h ^= h >> 13u;
  return float((h >> 8u) & 0xffffu) / 65536.0;
}
`

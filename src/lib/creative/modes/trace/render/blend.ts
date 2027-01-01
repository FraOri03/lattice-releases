import type { BlendMode } from '../model/types'

/**
 * Blend modes (26.5), by the W3C *Compositing and Blending Level 1* formulas —
 * the reference behaviour, because SVG and CSS are where Trace's artwork goes
 * and PDF uses the same definitions.
 *
 * Written twice, on purpose: once here in TypeScript, for the software
 * rasteriser that the fixture matrix renders with, and once as GLSL for the
 * GPU (`BLEND_GLSL` below). The two are kept side by side in one file so a
 * change to one is a diff next to the other, and `blend.test.ts` checks the
 * TypeScript against the specification's worked values.
 *
 * Blending happens in the document's display space (sRGB, gamma-encoded), as
 * it does in CSS, SVG and every design tool whose output this must match —
 * not in linear light, which would be more physical and different from what
 * the file shows anywhere else.
 */

export const BLEND_INDEX: Record<BlendMode, number> = {
  normal: 0,
  multiply: 1,
  screen: 2,
  overlay: 3,
  darken: 4,
  lighten: 5,
  'color-dodge': 6,
  'color-burn': 7,
  'hard-light': 8,
  'soft-light': 9,
  difference: 10,
  exclusion: 11,
  hue: 12,
  saturation: 13,
  color: 14,
  luminosity: 15,
}

type RGB = [number, number, number]

function separable(mode: BlendMode, cb: number, cs: number): number {
  switch (mode) {
    case 'multiply':
      return cb * cs
    case 'screen':
      return cb + cs - cb * cs
    case 'overlay':
      return separable('hard-light', cs, cb)
    case 'darken':
      return Math.min(cb, cs)
    case 'lighten':
      return Math.max(cb, cs)
    case 'color-dodge':
      if (cb === 0) return 0
      if (cs >= 1) return 1
      return Math.min(1, cb / (1 - cs))
    case 'color-burn':
      if (cb >= 1) return 1
      if (cs <= 0) return 0
      return 1 - Math.min(1, (1 - cb) / cs)
    case 'hard-light':
      return cs <= 0.5 ? cb * 2 * cs : separable('screen', cb, 2 * cs - 1)
    case 'soft-light': {
      if (cs <= 0.5) return cb - (1 - 2 * cs) * cb * (1 - cb)
      const d = cb <= 0.25 ? ((16 * cb - 12) * cb + 4) * cb : Math.sqrt(cb)
      return cb + (2 * cs - 1) * (d - cb)
    }
    case 'difference':
      return Math.abs(cb - cs)
    case 'exclusion':
      return cb + cs - 2 * cb * cs
    default:
      return cs
  }
}

const lum = (c: RGB) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]

function clipColor(c: RGB): RGB {
  const l = lum(c)
  const n = Math.min(c[0], c[1], c[2])
  const x = Math.max(c[0], c[1], c[2])
  let out: RGB = [c[0], c[1], c[2]]
  if (n < 0) out = out.map((v) => l + ((v - l) * l) / (l - n)) as RGB
  if (x > 1) out = out.map((v) => l + ((v - l) * (1 - l)) / (x - l)) as RGB
  return out
}

function setLum(c: RGB, l: number): RGB {
  const d = l - lum(c)
  return clipColor([c[0] + d, c[1] + d, c[2] + d])
}

const sat = (c: RGB) => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2])

function setSat(c: RGB, s: number): RGB {
  const max = Math.max(c[0], c[1], c[2])
  const min = Math.min(c[0], c[1], c[2])
  if (max <= min) return [0, 0, 0]
  return c.map((v) => ((v - min) * s) / (max - min)) as RGB
}

/** The blend function B(Cb, Cs) of the specification, on straight colours. */
export function blendColor(mode: BlendMode, cb: RGB, cs: RGB): RGB {
  switch (mode) {
    case 'hue':
      return setLum(setSat(cs, sat(cb)), lum(cb))
    case 'saturation':
      return setLum(setSat(cb, sat(cs)), lum(cb))
    case 'color':
      return setLum(cs, lum(cb))
    case 'luminosity':
      return setLum(cb, lum(cs))
    default:
      return [separable(mode, cb[0], cs[0]), separable(mode, cb[1], cs[1]), separable(mode, cb[2], cs[2])]
  }
}

/**
 * Composite a premultiplied source onto a premultiplied backdrop with a blend
 * mode — source-over with the blended colour where both are present:
 *
 *   co = (1 − αb)·cs + (1 − αs)·cb + αs·αb·B(Cb, Cs),   αo = αs + αb − αs·αb
 *
 * Writes the result into `dst` at `i`.
 */
export function compositeInto(
  dst: Float32Array,
  i: number,
  sr: number,
  sg: number,
  sb: number,
  sa: number,
  mode: BlendMode,
): void {
  const br = dst[i]
  const bg = dst[i + 1]
  const bb = dst[i + 2]
  const ba = dst[i + 3]
  if (mode === 'normal' || ba <= 0 || sa <= 0) {
    const inv = 1 - sa
    dst[i] = sr + br * inv
    dst[i + 1] = sg + bg * inv
    dst[i + 2] = sb + bb * inv
    dst[i + 3] = sa + ba * inv
    return
  }
  const cs: RGB = [sr / sa, sg / sa, sb / sa]
  const cb: RGB = [br / ba, bg / ba, bb / ba]
  const b = blendColor(mode, cb, cs)
  const both = sa * ba
  dst[i] = (1 - ba) * sr + (1 - sa) * br + both * b[0]
  dst[i + 1] = (1 - ba) * sg + (1 - sa) * bg + both * b[1]
  dst[i + 2] = (1 - ba) * sb + (1 - sa) * bb + both * b[2]
  dst[i + 3] = sa + ba - both
}

/** The same functions in GLSL ES 3.0, for the composite program. */
export const BLEND_GLSL = `
float sepBlend(int m, float cb, float cs) {
  if (m == 1) return cb * cs;
  if (m == 2) return cb + cs - cb * cs;
  if (m == 3) return cb <= 0.5 ? cs * 2.0 * cb : cs + (2.0 * cb - 1.0) - cs * (2.0 * cb - 1.0);
  if (m == 4) return min(cb, cs);
  if (m == 5) return max(cb, cs);
  if (m == 6) { if (cb <= 0.0) return 0.0; if (cs >= 1.0) return 1.0; return min(1.0, cb / (1.0 - cs)); }
  if (m == 7) { if (cb >= 1.0) return 1.0; if (cs <= 0.0) return 0.0; return 1.0 - min(1.0, (1.0 - cb) / cs); }
  if (m == 8) return cs <= 0.5 ? cb * 2.0 * cs : cb + (2.0 * cs - 1.0) - cb * (2.0 * cs - 1.0);
  if (m == 9) {
    if (cs <= 0.5) return cb - (1.0 - 2.0 * cs) * cb * (1.0 - cb);
    float d = cb <= 0.25 ? ((16.0 * cb - 12.0) * cb + 4.0) * cb : sqrt(cb);
    return cb + (2.0 * cs - 1.0) * (d - cb);
  }
  if (m == 10) return abs(cb - cs);
  if (m == 11) return cb + cs - 2.0 * cb * cs;
  return cs;
}
float lumOf(vec3 c) { return dot(c, vec3(0.3, 0.59, 0.11)); }
vec3 clipColor(vec3 c) {
  float l = lumOf(c);
  float n = min(min(c.r, c.g), c.b);
  float x = max(max(c.r, c.g), c.b);
  if (n < 0.0) c = l + (c - l) * l / (l - n);
  if (x > 1.0) c = l + (c - l) * (1.0 - l) / (x - l);
  return c;
}
vec3 setLum(vec3 c, float l) { return clipColor(c + (l - lumOf(c))); }
float satOf(vec3 c) { return max(max(c.r, c.g), c.b) - min(min(c.r, c.g), c.b); }
vec3 setSat(vec3 c, float s) {
  float mx = max(max(c.r, c.g), c.b);
  float mn = min(min(c.r, c.g), c.b);
  if (mx <= mn) return vec3(0.0);
  return (c - mn) * s / (mx - mn);
}
vec3 blendColor(int m, vec3 cb, vec3 cs) {
  if (m == 12) return setLum(setSat(cs, satOf(cb)), lumOf(cb));
  if (m == 13) return setLum(setSat(cb, satOf(cs)), lumOf(cb));
  if (m == 14) return setLum(cs, lumOf(cb));
  if (m == 15) return setLum(cb, lumOf(cs));
  return vec3(sepBlend(m, cb.r, cs.r), sepBlend(m, cb.g, cs.g), sepBlend(m, cb.b, cs.b));
}
vec4 composite(int m, vec4 b, vec4 s) {
  if (m == 0 || b.a <= 0.0 || s.a <= 0.0) return s + b * (1.0 - s.a);
  vec3 bl = blendColor(m, b.rgb / b.a, s.rgb / s.a);
  float both = s.a * b.a;
  return vec4((1.0 - b.a) * s.rgb + (1.0 - s.a) * b.rgb + both * bl, s.a + b.a - both);
}
`

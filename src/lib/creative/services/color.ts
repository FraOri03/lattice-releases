/**
 * The colour service (25.5) — one implementation for every environment.
 *
 * ## The decision, and why it is this one
 *
 * `docs/architecture/creative-suite.md` lists colour representation as an open
 * decision requiring approval: **float and linear and colour-managed from the
 * start, or 8-bit sRGB.** It also states the consequence: choosing 8-bit sRGB
 * makes 26.11, 28.10 and 29.12 undeliverable.
 *
 * This is float, linear-capable, and colour-managed from the start.
 *
 * The argument is not aesthetic. Compositing in 8-bit sRGB is compositing in a
 * space where the numbers are not proportional to light, so every blend, every
 * gradient and every filter is subtly wrong in a way that cannot be corrected
 * afterwards — the information is gone by the time it is stored. And a raster
 * environment that stores 8 bits per channel cannot hold a 16-bit scan, which
 * is the file professional photography arrives in. The cost of choosing float
 * now is arithmetic; the cost of choosing it after four renderers assume 8-bit
 * sRGB is four renderers.
 *
 * ## What "colour-managed from the start" means here, honestly
 *
 * It means every colour carries the space it is in, conversions go through a
 * defined connection space, and **no conversion happens silently**. This
 * module converts between the spaces that define themselves — sRGB, Display
 * P3, linear sRGB, XYZ, Lab, OkLab and a neutral grey — exactly. CMYK means
 * nothing without an ICC profile, and this module has none: `requiresProfile`
 * is how a caller finds out, and `colorManagement.ts` (26.11) is where a
 * document's profiles turn CMYK into colour. Without one, the screen shows the
 * documented naive approximation, labelled as one, and nothing converts.
 *
 * ## The connection space is D50 (26.11)
 *
 * XYZ and Lab are relative to **D50**, the ICC profile connection space and
 * what CSS Color 4's `lab()` means; the RGB spaces are defined against D65,
 * and cross with the Bradford adaptation CSS Color 4 publishes. So a Lab value
 * typed from a printed colour book means here what it means there.
 */

export type ColorSpace =
  /** Gamma-encoded sRGB. What the screen and the CSS layer speak. */
  | 'srgb'
  /** Linear-light sRGB primaries. Where compositing and filters happen. */
  | 'linear-srgb'
  /** Wide-gamut display space. */
  | 'display-p3'
  /**
   * Adobe RGB (1998), the photographer's wide-gamut working space (28.10): the
   * sRGB-like D65 white, a green primary far greener than sRGB's, and a pure
   * power curve of 563/256 (2.19921875) rather than sRGB's piecewise one.
   */
  | 'adobe-rgb'
  /**
   * ProPhoto RGB (ROMM RGB, 28.10): primaries wide enough that two of them are
   * not colours at all, a D50 white — it is the one RGB space here that is
   * defined against the connection space's own white — and a gamma of 1.8 with
   * a short linear toe. A space to edit in at 16 bits, never to publish in.
   */
  | 'prophoto'
  /** CIE XYZ, D50-adapted. The connection space; never stored on an object. */
  | 'xyz'
  /** CIE Lab, D50. Perceptual work, spot colours' alternates, and the interpolation space for gradients. */
  | 'lab'
  /**
   * OkLab (Ottosson, 2020). Perceptual like Lab, and keeps hue steady where Lab
   * drifts — a blue-to-white ramp in Lab passes through purple, in OkLab it
   * does not. What CSS Color 4 mixes gradients in by default (26.5).
   */
  | 'oklab'
  /** Process ink. Meaningless without a profile — see `requiresProfile`. */
  | 'cmyk'
  /**
   * Grey ink (26.11): one component, the amount of black — 0 is white paper,
   * 1 full black — as a grayscale document shows it. Without a profile it is
   * the neutral of the same lightness in sRGB; a document's grey profile
   * (`colorManagement.ts`) can say otherwise, as a dot gain does.
   */
  | 'gray'

/**
 * A colour value. Components are floats in the natural range of the space
 * (0..1 for RGB and CMYK, Lab's own ranges), and **not clamped**: a value
 * outside 0..1 in a linear space is a legal high-dynamic-range colour and
 * clamping it on the way in is the loss this representation exists to avoid.
 */
export interface CreativeColor {
  space: ColorSpace
  components: readonly number[]
  alpha: number
  /**
   * The spot ink it is printed with (29.12), when it is one: the colour itself is
   * then what that ink looks like at its tint. An environment whose colours are
   * kept as plain values carries the ink here, so it travels wherever the colour does.
   */
  spot?: SpotInk
}

/** A premixed ink, at a tint of its full strength. */
export interface SpotInk {
  name: string
  tint: number
  /** What it looks like at full strength. */
  alternate: { space: ColorSpace; components: readonly number[]; alpha: number }
}

export const BLACK: CreativeColor = { space: 'srgb', components: [0, 0, 0], alpha: 1 }
export const WHITE: CreativeColor = { space: 'srgb', components: [1, 1, 1], alpha: 1 }

export function srgb(r: number, g: number, b: number, alpha = 1): CreativeColor {
  return { space: 'srgb', components: [r, g, b], alpha }
}

/** A colour space whose meaning depends on an ICC profile this build has not got. */
export function requiresProfile(space: ColorSpace): boolean {
  return space === 'cmyk'
}

/* ------------------------------------------------------------------ */
/* Transfer functions                                                  */
/* ------------------------------------------------------------------ */

/**
 * The sRGB breakpoints.
 *
 * The specification quotes 0.04045 and 0.0031308, and those two numbers are
 * not exactly each other's image under the linear segment: 0.04045 / 12.92 is
 * 0.0031308049…, so a value sitting exactly on the breakpoint decodes on one
 * branch and encodes on the other, and the round trip loses about 3e-8. Small,
 * and precisely the kind of small that accumulates over a filter stack.
 *
 * So the linear breakpoint is *derived* rather than quoted. The pair is then
 * exactly consistent, the round trip is exact everywhere, and the difference
 * from the quoted constant is five parts in a hundred million — well inside
 * the tolerance the specification itself rounds to.
 */
const SRGB_BREAK = 0.04045
const LINEAR_BREAK = SRGB_BREAK / 12.92

/** sRGB gamma decode, exact piecewise form rather than the 2.2 approximation. */
export function srgbToLinear(c: number): number {
  const sign = c < 0 ? -1 : 1
  const a = Math.abs(c)
  return sign * (a <= SRGB_BREAK ? a / 12.92 : Math.pow((a + 0.055) / 1.055, 2.4))
}

export function linearToSrgb(c: number): number {
  const sign = c < 0 ? -1 : 1
  const a = Math.abs(c)
  return sign * (a <= LINEAR_BREAK ? a * 12.92 : 1.055 * Math.pow(a, 1 / 2.4) - 0.055)
}

/* ------------------------------------------------------------------ */
/* Matrices — sRGB and Display P3 primaries against D65 XYZ            */
/* ------------------------------------------------------------------ */

type M3 = readonly [number, number, number, number, number, number, number, number, number]

const LINEAR_SRGB_TO_XYZ: M3 = [
  0.4123907992659595, 0.35758433938387796, 0.1804807884018343,
  0.21263900587151036, 0.7151686787677559, 0.07219231536073371,
  0.01933081871559185, 0.11919477979462599, 0.9505321522496606,
]

const XYZ_TO_LINEAR_SRGB: M3 = [
  3.2409699419045213, -1.5373831775700935, -0.4986107602930033,
  -0.9692436362808798, 1.8759675015077206, 0.04155505740717561,
  0.05563007969699361, -0.20397695888897657, 1.0569715142428786,
]

const LINEAR_P3_TO_XYZ: M3 = [
  0.4865709486482162, 0.26566769316909306, 0.1982172852343625,
  0.2289745640697488, 0.6917385218365064, 0.079286914093745,
  0.0, 0.04511338185890264, 1.043944368900976,
]

const XYZ_TO_LINEAR_P3: M3 = [
  2.493496911941425, -0.9313836179191239, -0.40271078445071684,
  -0.8294889695615747, 1.7626640603183463, 0.023624685841943577,
  0.03584583024378447, -0.07617238926804182, 0.9568845240076872,
]

/** Bradford chromatic adaptation, D65 → D50 and back (CSS Color 4's published matrices). */
const D65_TO_D50: M3 = [
  1.0479297925449969, 0.022946870601609652, -0.05019226628920524,
  0.02962780877005599, 0.9904344267538799, -0.017073799063418826,
  -0.009243040646204504, 0.015055191490298152, 0.7518742814281371,
]

const D50_TO_D65: M3 = [
  0.955473421488075, -0.02309845494876471, 0.06325924320057072,
  -0.0283697093338637, 1.0099953980813041, 0.021041441191917323,
  0.012314014864481998, -0.020507649298898964, 1.330365926242124,
]

function apply(m: M3, v: readonly number[]): number[] {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ]
}

/* ------------------------------------------------------------------ */
/* Adobe RGB and ProPhoto (28.10), from their published chromaticities  */
/* ------------------------------------------------------------------ */

function invert3(m: M3): M3 {
  const [a, b, c, d, e, f, g, h, i] = m
  const A = e * i - f * h
  const B = -(d * i - f * g)
  const C = d * h - e * g
  const det = a * A + b * B + c * C
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det]
}

/**
 * The matrix from a linear RGB space to XYZ, built from the chromaticities of
 * its primaries and white — the construction every RGB space's standard states
 * its matrix by. Adobe RGB and ProPhoto are defined by those numbers, so they
 * are written down once, here, and the matrices follow; the tests hold the
 * result to the primaries' xy.
 */
function rgbToXyz(r: readonly [number, number], g: readonly [number, number], b: readonly [number, number], white: readonly [number, number]): M3 {
  const xyz = ([x, y]: readonly [number, number]) => [x / y, 1, (1 - x - y) / y]
  const R = xyz(r)
  const G = xyz(g)
  const B = xyz(b)
  const base: M3 = [R[0], G[0], B[0], R[1], G[1], B[1], R[2], G[2], B[2]]
  const s = apply(invert3(base), xyz(white))
  return [base[0] * s[0], base[1] * s[1], base[2] * s[2], base[3] * s[0], base[4] * s[1], base[5] * s[2], base[6] * s[0], base[7] * s[1], base[8] * s[2]]
}

/** Adobe RGB (1998): D65 white (0.3127, 0.3290). Matrices against D65 XYZ, like sRGB's. */
const LINEAR_ADOBE_TO_XYZ: M3 = rgbToXyz([0.64, 0.33], [0.21, 0.71], [0.15, 0.06], [0.3127, 0.329])
const XYZ_TO_LINEAR_ADOBE: M3 = invert3(LINEAR_ADOBE_TO_XYZ)

/** ProPhoto RGB: D50 white (0.3457, 0.3585), so against D50 XYZ — the connection space. */
const LINEAR_PROPHOTO_TO_XYZ50: M3 = rgbToXyz([0.7347, 0.2653], [0.1596, 0.8404], [0.0366, 0.0001], [0.3457, 0.3585])
const XYZ50_TO_LINEAR_PROPHOTO: M3 = invert3(LINEAR_PROPHOTO_TO_XYZ50)

/** Adobe RGB's curve: a pure power of 563/256, no linear toe. */
const ADOBE_GAMMA = 563 / 256

export function adobeToLinear(c: number): number {
  return c < 0 ? -Math.pow(-c, ADOBE_GAMMA) : Math.pow(c, ADOBE_GAMMA)
}

export function linearToAdobe(c: number): number {
  return c < 0 ? -Math.pow(-c, 1 / ADOBE_GAMMA) : Math.pow(c, 1 / ADOBE_GAMMA)
}

/** ProPhoto's curve: gamma 1.8, linear below 1/512 of linear light (16/512 encoded). */
const PROPHOTO_ET = 1 / 512

export function prophotoToLinear(c: number): number {
  const a = Math.abs(c)
  const v = a < 16 * PROPHOTO_ET ? a / 16 : Math.pow(a, 1.8)
  return c < 0 ? -v : v
}

export function linearToProphoto(c: number): number {
  const a = Math.abs(c)
  const v = a < PROPHOTO_ET ? a * 16 : Math.pow(a, 1 / 1.8)
  return c < 0 ? -v : v
}

/* ------------------------------------------------------------------ */
/* Matrix and curve: the RGB spaces convert by arithmetic, not a grid   */
/* ------------------------------------------------------------------ */

/**
 * The four RGB working spaces are each a curve and a matrix, so a conversion
 * between two of them is a decode, a 3 × 3 product and an encode — exact, where
 * a baked colour grid is an interpolation that is wrong next to the edge of a
 * gamut (the grid's corners beyond it are clipped, and the cells that straddle
 * the edge average clipped with unclipped). Pixels go through this; colours go
 * through `convert`, which is the same arithmetic by another route, and a test
 * holds the two to each other.
 */
export type MatrixRgbSpace = 'srgb' | 'display-p3' | 'adobe-rgb' | 'prophoto'

const mul3 = (a: M3, b: M3): M3 => {
  const out = new Array<number>(9)
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]
  return out as unknown as M3
}

const DECODE: Record<MatrixRgbSpace, (c: number) => number> = { srgb: srgbToLinear, 'display-p3': srgbToLinear, 'adobe-rgb': adobeToLinear, prophoto: prophotoToLinear }
const ENCODE: Record<MatrixRgbSpace, (c: number) => number> = { srgb: linearToSrgb, 'display-p3': linearToSrgb, 'adobe-rgb': linearToAdobe, prophoto: linearToProphoto }
const TO_XYZ65: Record<MatrixRgbSpace, M3> = {
  srgb: LINEAR_SRGB_TO_XYZ,
  'display-p3': LINEAR_P3_TO_XYZ,
  'adobe-rgb': LINEAR_ADOBE_TO_XYZ,
  prophoto: mul3(D50_TO_D65, LINEAR_PROPHOTO_TO_XYZ50),
}
const FROM_XYZ65: Record<MatrixRgbSpace, M3> = {
  srgb: XYZ_TO_LINEAR_SRGB,
  'display-p3': XYZ_TO_LINEAR_P3,
  'adobe-rgb': XYZ_TO_LINEAR_ADOBE,
  prophoto: mul3(XYZ50_TO_LINEAR_PROPHOTO, D65_TO_D50),
}

/** A space's curve, encoded value to linear light, and back. */
export const rgbDecode = (space: MatrixRgbSpace): ((c: number) => number) => DECODE[space]
export const rgbEncode = (space: MatrixRgbSpace): ((c: number) => number) => ENCODE[space]

/** The row-major 3 × 3 matrix from one space's linear light to another's, through D65 XYZ as `convert` goes. */
export function rgbLinearMatrix(from: MatrixRgbSpace, to: MatrixRgbSpace): readonly number[] {
  return mul3(FROM_XYZ65[to], TO_XYZ65[from])
}

/* ------------------------------------------------------------------ */
/* Lab, against D50                                                    */
/* ------------------------------------------------------------------ */

/** The D50 white, Y = 1: the reference white of XYZ and Lab here (CSS Color 4's value). */
export const D50_WHITE: readonly number[] = [0.3457 / 0.3585, 1, (1 - 0.3457 - 0.3585) / 0.3585]
const LAB_E = 216 / 24389
const LAB_K = 24389 / 27

/** D50 XYZ to Lab against `white` (D50 unless a caller has another reference). */
export function xyzToLab(xyz: readonly number[], white: readonly number[] = D50_WHITE): number[] {
  const f = xyz.map((c, i) => {
    const r = c / white[i]
    return r > LAB_E ? Math.cbrt(r) : (LAB_K * r + 16) / 116
  })
  return [116 * f[1] - 16, 500 * (f[0] - f[1]), 200 * (f[1] - f[2])]
}

/** Lab to D50 XYZ against `white`. */
export function labToXyz(lab: readonly number[], white: readonly number[] = D50_WHITE): number[] {
  const fy = (lab[0] + 16) / 116
  const fx = lab[1] / 500 + fy
  const fz = fy - lab[2] / 200
  const inv = (f: number) => {
    const c = f * f * f
    return c > LAB_E ? c : (116 * f - 16) / LAB_K
  }
  const y = lab[0] > LAB_K * LAB_E ? Math.pow((lab[0] + 16) / 116, 3) : lab[0] / LAB_K
  return [inv(fx) * white[0], y * white[1], inv(fz) * white[2]]
}

/* ------------------------------------------------------------------ */
/* OkLab, via linear sRGB                                              */
/* ------------------------------------------------------------------ */

/**
 * Ottosson's published matrices, which are defined from linear sRGB rather
 * than from XYZ: going through his LMS directly is the form whose reference
 * values everyone checks against, and it round-trips exactly with the sRGB
 * matrices above.
 */
function linearSrgbToOklab(c: readonly number[]): number[] {
  const l = Math.cbrt(0.4122214708 * c[0] + 0.5363325363 * c[1] + 0.0514459929 * c[2])
  const m = Math.cbrt(0.2119034982 * c[0] + 0.6806995451 * c[1] + 0.1073969566 * c[2])
  const s = Math.cbrt(0.0883024619 * c[0] + 0.2817188376 * c[1] + 0.6299787005 * c[2])
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

function oklabToLinearSrgb(c: readonly number[]): number[] {
  const l = (c[0] + 0.3963377774 * c[1] + 0.2158037573 * c[2]) ** 3
  const m = (c[0] - 0.1055613458 * c[1] - 0.0638541728 * c[2]) ** 3
  const s = (c[0] - 0.0894841775 * c[1] - 1.291485548 * c[2]) ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
}

/* ------------------------------------------------------------------ */
/* Conversion                                                          */
/* ------------------------------------------------------------------ */

export class UnmanagedConversion extends Error {
  constructor(from: ColorSpace, to: ColorSpace) {
    super(`converting ${from} to ${to} needs an ICC profile this build does not have`)
    this.name = 'UnmanagedConversion'
  }
}

/**
 * To XYZ against D65, the white the RGB spaces are defined on — the internal
 * crossing, so sRGB to OkLab never takes a detour through an adaptation.
 */
function toXyz65(color: CreativeColor): number[] {
  switch (color.space) {
    case 'xyz':
      return apply(D50_TO_D65, color.components)
    case 'lab':
      return apply(D50_TO_D65, labToXyz(color.components))
    case 'oklab':
      return apply(LINEAR_SRGB_TO_XYZ, oklabToLinearSrgb(color.components))
    case 'linear-srgb':
      return apply(LINEAR_SRGB_TO_XYZ, color.components)
    case 'srgb':
      return apply(LINEAR_SRGB_TO_XYZ, color.components.map(srgbToLinear))
    case 'display-p3':
      return apply(LINEAR_P3_TO_XYZ, color.components.map(srgbToLinear))
    case 'adobe-rgb':
      return apply(LINEAR_ADOBE_TO_XYZ, color.components.map(adobeToLinear))
    case 'prophoto':
      // defined against D50: adapted to the D65 this function speaks, and back when it is asked for D50
      return apply(D50_TO_D65, apply(LINEAR_PROPHOTO_TO_XYZ50, color.components.map(prophotoToLinear)))
    case 'gray': {
      const l = srgbToLinear(1 - (color.components[0] ?? 0))
      return apply(LINEAR_SRGB_TO_XYZ, [l, l, l])
    }
    case 'cmyk':
      throw new UnmanagedConversion('cmyk', 'xyz')
  }
}

function fromXyz65(xyz: readonly number[], space: ColorSpace, alpha: number): CreativeColor {
  switch (space) {
    case 'xyz':
      return { space, components: apply(D65_TO_D50, xyz), alpha }
    case 'lab':
      return { space, components: xyzToLab(apply(D65_TO_D50, xyz)), alpha }
    case 'oklab':
      return { space, components: linearSrgbToOklab(apply(XYZ_TO_LINEAR_SRGB, xyz)), alpha }
    case 'linear-srgb':
      return { space, components: apply(XYZ_TO_LINEAR_SRGB, xyz), alpha }
    case 'srgb':
      return { space, components: apply(XYZ_TO_LINEAR_SRGB, xyz).map(linearToSrgb), alpha }
    case 'display-p3':
      return { space, components: apply(XYZ_TO_LINEAR_P3, xyz).map(linearToSrgb), alpha }
    case 'adobe-rgb':
      return { space, components: apply(XYZ_TO_LINEAR_ADOBE, xyz).map(linearToAdobe), alpha }
    case 'prophoto':
      return { space, components: apply(XYZ50_TO_LINEAR_PROPHOTO, apply(D65_TO_D50, xyz)).map(linearToProphoto), alpha }
    case 'gray':
      // the neutral of the same luminance
      return { space, components: [1 - linearToSrgb(xyz[1])], alpha }
    case 'cmyk':
      throw new UnmanagedConversion('xyz', 'cmyk')
  }
}

/** A colour's D50 XYZ — the ICC profile connection space (26.11). Throws for CMYK. */
export function toXyzD50(color: CreativeColor): number[] {
  return color.space === 'xyz' ? [...color.components] : apply(D65_TO_D50, toXyz65(color))
}

/** A colour in `space` from D50 XYZ. Throws for CMYK. */
export function fromXyzD50(xyz: readonly number[], space: ColorSpace, alpha = 1): CreativeColor {
  return space === 'xyz' ? { space, components: [...xyz], alpha } : fromXyz65(apply(D50_TO_D65, xyz), space, alpha)
}

/**
 * Convert between spaces through XYZ.
 *
 * Throws for CMYK in either direction rather than applying the naive
 * `1 - min(...)` formula. That formula is not a conversion, it is a guess that
 * looks like one, and a print environment that shipped it would be telling a
 * designer a colour will print a way it will not.
 */
export function convert(color: CreativeColor, to: ColorSpace): CreativeColor {
  if (color.space === to) return color
  if (requiresProfile(color.space) || requiresProfile(to)) {
    throw new UnmanagedConversion(color.space, to)
  }
  return fromXyz65(toXyz65(color), to, color.alpha)
}

/** A CSS colour for the screen. Out-of-gamut components are clamped *here*, at
 *  the last possible moment, and never in the stored value. */
export function toCss(color: CreativeColor): string {
  if (requiresProfile(color.space)) {
    // the honest answer for an unmanaged space: a documented approximation,
    // returned as such, so a caller can label it the way the prototype does
    const [c, m, y, k] = color.components
    const r = (1 - Math.min(1, c + k)) * 255
    const g = (1 - Math.min(1, m + k)) * 255
    const b = (1 - Math.min(1, y + k)) * 255
    return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${color.alpha})`
  }
  const rgb = convert(color, 'srgb').components.map((c) => Math.round(clamp01(c) * 255))
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${color.alpha})`
}

function clamp01(c: number): number {
  return Math.min(1, Math.max(0, c))
}

/**
 * Is any component outside the space's own range? The gamut of the *space*;
 * whether a colour prints is the output profile's question (`colorManagement`).
 */
export function outOfGamut(color: CreativeColor): boolean {
  if (color.space === 'lab' || color.space === 'oklab' || color.space === 'xyz') return false
  return color.components.some((c) => c < -1e-6 || c > 1 + 1e-6)
}

/** Hex, for the places a person types one. Loses everything outside sRGB. */
export function toHex(color: CreativeColor): string {
  const rgb = convert(color, 'srgb').components.map((c) =>
    Math.round(clamp01(c) * 255)
      .toString(16)
      .padStart(2, '0'),
  )
  return `#${rgb.join('')}`
}

export function fromHex(hex: string): CreativeColor | null {
  const value = hex.trim().replace(/^#/, '')
  const full =
    value.length === 3
      ? value
          .split('')
          .map((c) => c + c)
          .join('')
      : value
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null
  return srgb(
    parseInt(full.slice(0, 2), 16) / 255,
    parseInt(full.slice(2, 4), 16) / 255,
    parseInt(full.slice(4, 6), 16) / 255,
  )
}

/** Are two colours the same value? Float equality with a tolerance. */
export function colorEquals(a: CreativeColor, b: CreativeColor, epsilon = 1e-6): boolean {
  if (a.space !== b.space || a.components.length !== b.components.length) return false
  if (Math.abs(a.alpha - b.alpha) > epsilon) return false
  if (a.spot?.name !== b.spot?.name || Math.abs((a.spot?.tint ?? 0) - (b.spot?.tint ?? 0)) > epsilon) return false
  return a.components.every((c, i) => Math.abs(c - b.components[i]) <= epsilon)
}

import { convert, requiresProfile, toHex, toXyzD50, type ColorSpace, type CreativeColor } from './color'
import { deltaE2000 } from './colorManagement'
import type { Swatch } from './swatches'

/**
 * A colour, read every way a person may want it (26.16) — what the shared
 * colour picker shows, and what a colour card states.
 *
 * Ported from Color Picker Pro, the Illustrator panel this picker replaces:
 * its values (hex, RGB, CSS, CMYK), its chromaticity diagram and its spectral
 * responses, joined by what Lattice's colour service knows besides (HSB, HSL,
 * Lab, LCH, OkLCH, XYZ, contrast, gamut). Two things are deliberately not
 * ported:
 *
 *  - **its Pantone, RAL and NCS look-alike lists.** `docs/colour-licensing.md`
 *    settles that Lattice ships no named colour system — "no look-alike lists
 *    that map a system's numbers to approximations" — so the nearest named
 *    colour is the nearest swatch of the person's own libraries, the `.ase`
 *    files they imported into the project, by CIEDE2000;
 *  - **its naive CMYK.** CMYK is the document's CMYK profile's answer
 *    (`colorManagement.ts`), or none: a formula that looks like a conversion
 *    is the guess the colour service refuses to make.
 *
 * Pure: no DOM, so every number here is a test's.
 */

/** What a manager (the document's colour management) can answer, as the picker uses it. */
export interface ColorReader {
  convert(color: CreativeColor, space: ColorSpace): CreativeColor
  /** Converted exactly — not a CMYK colour without its profile. */
  managed(color: CreativeColor): boolean
  /** The document has a CMYK profile: anything can be made CMYK. */
  cmyk: boolean
  /** Outside what the document's press prints; null when there is no press to ask. */
  outOfPrint(color: CreativeColor): boolean | null
}

export interface ColorReading {
  /** Null where the colour has no sRGB value (CMYK without its profile). */
  hex: string | null
  rgb255: [number, number, number] | null
  /** CSS for the screen: `rgb()`, or `color(display-p3 …)` outside sRGB. */
  css: string | null
  /** Hue in degrees, saturation and value/lightness in percent, of the (clamped) sRGB colour. */
  hsb: [number, number, number] | null
  hsl: [number, number, number] | null
  /** Percent, from the document's CMYK profile — null without one. */
  cmyk: [number, number, number, number] | null
  /** CIE Lab against D50, what the ICC connection space and CSS `lab()` mean. */
  lab: [number, number, number] | null
  lch: [number, number, number] | null
  oklab: [number, number, number] | null
  /** OkLCH as CSS writes it: lightness 0..1, chroma, hue in degrees. */
  oklch: [number, number, number] | null
  /** XYZ against D50, 0..100. */
  xyz: [number, number, number] | null
  /** CIE 1931 chromaticity of the colour as a D65 display shows it. */
  xy: [number, number] | null
  /** Relative luminance, 0..1, as WCAG 2 defines it. */
  luminance: number | null
  /** WCAG 2 contrast ratios against white and black text. */
  contrast: { white: number; black: number } | null
  inside: { srgb: boolean; p3: boolean } | null
  /** Prints as it looks? null when there is no press to ask. */
  printable: boolean | null
  alpha: number
}

const round = (v: number, digits = 2) => {
  const f = Math.pow(10, digits)
  return Math.round(v * f) / f
}

/** The linear sRGB → XYZ (D65) matrix of IEC 61966-2-1. */
const SRGB_TO_XYZ65 = [
  [0.4124564, 0.3575761, 0.1804375],
  [0.2126729, 0.7151522, 0.072175],
  [0.0193339, 0.119192, 0.9503041],
]
const XYZ65_TO_SRGB = [
  [3.2404542, -1.5371385, -0.4985314],
  [-0.969266, 1.8760108, 0.041556],
  [0.0556434, -0.2040259, 1.0572252],
]

function mul(m: number[][], v: readonly number[]): [number, number, number] {
  return [m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2], m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2], m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2]]
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
const encode = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)

/** Hue, saturation and value of an sRGB colour, each 0..1 in, degrees and percent out. */
export function hsbOf(rgb: readonly number[]): [number, number, number] {
  const [r, g, b] = rgb.map(clamp01)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  let h = 0
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  return [h, max === 0 ? 0 : (d / max) * 100, max * 100]
}

export function hslOf(rgb: readonly number[]): [number, number, number] {
  const [r, g, b] = rgb.map(clamp01)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1))
  return [hsbOf(rgb)[0], s * 100, l * 100]
}

/** An sRGB colour from hue (degrees), saturation and value (percent). */
export function fromHsb(h: number, s: number, v: number, alpha = 1): CreativeColor {
  const S = clamp01(s / 100)
  const V = clamp01(v / 100)
  const H = (((h % 360) + 360) % 360) / 60
  const c = V * S
  const x = c * (1 - Math.abs((H % 2) - 1))
  const m = V - c
  const [r, g, b] = H < 1 ? [c, x, 0] : H < 2 ? [x, c, 0] : H < 3 ? [0, c, x] : H < 4 ? [0, x, c] : H < 5 ? [x, 0, c] : [c, 0, x]
  return { space: 'srgb', components: [r + m, g + m, b + m], alpha }
}

export function fromHsl(h: number, s: number, l: number, alpha = 1): CreativeColor {
  const S = clamp01(s / 100)
  const L = clamp01(l / 100)
  const v = L + S * Math.min(L, 1 - L)
  const sv = v === 0 ? 0 : 2 * (1 - L / v)
  return fromHsb(h, sv * 100, v * 100, alpha)
}

/** Lab from LCH: lightness, chroma and hue in degrees. */
export function fromLch(l: number, c: number, h: number, alpha = 1): CreativeColor {
  const rad = (h * Math.PI) / 180
  return { space: 'lab', components: [l, c * Math.cos(rad), c * Math.sin(rad)], alpha }
}

/** OkLab from OkLCH as CSS writes it. */
export function fromOklch(l: number, c: number, h: number, alpha = 1): CreativeColor {
  const rad = (h * Math.PI) / 180
  return { space: 'oklab', components: [l, c * Math.cos(rad), c * Math.sin(rad)], alpha }
}

function polar(a: number, b: number): [number, number] {
  const c = Math.hypot(a, b)
  let h = (Math.atan2(b, a) * 180) / Math.PI
  if (h < 0) h += 360
  return [c, c < 1e-9 ? 0 : h]
}

/** The colour in `space`, through the document's management where it has some; null where nothing can say. */
function inSpace(color: CreativeColor, space: ColorSpace, reader?: ColorReader): CreativeColor | null {
  if (color.space === space) return color
  try {
    if (reader) return reader.convert(color, space)
    if (requiresProfile(color.space) || requiresProfile(space)) return null
    return convert(color, space)
  } catch {
    return null
  }
}

/** Read a colour every way the picker shows it. */
export function readColor(color: CreativeColor, reader?: ColorReader): ColorReading {
  const rgb = inSpace(color, 'srgb', reader)
  const lin = inSpace(color, 'linear-srgb', reader)
  const lab = inSpace(color, 'lab', reader)
  const ok = inSpace(color, 'oklab', reader)
  const p3 = inSpace(color, 'display-p3', reader)
  const cmyk = color.space === 'cmyk' ? color : reader?.cmyk ? inSpace(color, 'cmyk', reader) : null
  let xyz: [number, number, number] | null = null
  try {
    xyz = lab ? (toXyzD50(lab).map((v) => v * 100) as [number, number, number]) : null
  } catch {
    xyz = null
  }
  const xyz65 = lin ? mul(SRGB_TO_XYZ65, lin.components) : null
  const sum = xyz65 ? xyz65[0] + xyz65[1] + xyz65[2] : 0
  const lum = rgb ? (() => {
    const [r, g, b] = rgb.components.map((c) => linear(clamp01(c)))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  })() : null
  const inGamut = (c: CreativeColor | null) => !!c && c.components.every((v) => v >= -1e-6 && v <= 1 + 1e-6)
  const srgbInside = inGamut(rgb)
  const p3Inside = inGamut(p3)
  let hex: string | null = null
  try {
    hex = rgb ? toHex(rgb).toUpperCase() : null
  } catch {
    hex = null
  }
  const rgb255 = rgb ? (rgb.components.map((c) => Math.round(clamp01(c) * 255)) as [number, number, number]) : null
  const css = !rgb
    ? null
    : srgbInside || !p3
      ? color.alpha < 1
        ? `rgb(${rgb255!.join(' ')} / ${round(color.alpha * 100, 0)}%)`
        : `rgb(${rgb255!.join(' ')})`
      : `color(display-p3 ${p3.components.map((c) => round(c, 4)).join(' ')}${color.alpha < 1 ? ` / ${round(color.alpha * 100, 0)}%` : ''})`
  return {
    hex,
    rgb255,
    css,
    hsb: rgb ? hsbOf(rgb.components) : null,
    hsl: rgb ? hslOf(rgb.components) : null,
    cmyk: cmyk ? (cmyk.components.map((c) => c * 100) as [number, number, number, number]) : null,
    lab: lab ? ([...lab.components] as [number, number, number]) : null,
    lch: lab ? [lab.components[0], ...polar(lab.components[1], lab.components[2])] : null,
    oklab: ok ? ([...ok.components] as [number, number, number]) : null,
    oklch: ok ? [ok.components[0], ...polar(ok.components[1], ok.components[2])] : null,
    xyz,
    xy: xyz65 && sum > 1e-9 ? [xyz65[0] / sum, xyz65[1] / sum] : xyz65 ? [D65_XY[0], D65_XY[1]] : null,
    luminance: lum,
    contrast: lum === null ? null : { white: 1.05 / (lum + 0.05), black: (lum + 0.05) / 0.05 },
    inside: rgb ? { srgb: srgbInside, p3: p3Inside } : null,
    printable: reader ? (() => {
      const out = reader.outOfPrint(color)
      return out === null ? null : !out
    })() : null,
    alpha: color.alpha,
  }
}

/** Black or white, whichever reads better on the colour — as the plugin's card chose its text. */
export function textOn(reading: ColorReading): 'black' | 'white' {
  if (!reading.contrast) return 'black'
  return reading.contrast.black >= reading.contrast.white ? 'black' : 'white'
}

/* ------------------------------------------------------------------ */
/* The person's own libraries                                          */
/* ------------------------------------------------------------------ */

export interface SwatchMatch {
  swatch: Swatch
  /** CIEDE2000 between the colour and the swatch. Under 1 is not seen; under 2.3 is a near match. */
  deltaE: number
}

/**
 * The swatches nearest a colour, by CIEDE2000 — the project's palette and the
 * libraries imported into it (26.11's `.ase` files). Gradient swatches and
 * colours nothing can convert are left out.
 */
export function nearestSwatches(color: CreativeColor, swatches: readonly Swatch[], count = 3, reader?: ColorReader): SwatchMatch[] {
  const lab = inSpace(color, 'lab', reader)
  if (!lab) return []
  const out: SwatchMatch[] = []
  for (const swatch of swatches) {
    if (swatch.gradient) continue
    const other = inSpace(swatch.color, 'lab', reader)
    if (!other) continue
    out.push({ swatch, deltaE: deltaE2000(lab.components, other.components) })
  }
  return out.sort((a, b) => a.deltaE - b.deltaE).slice(0, count)
}

/* ------------------------------------------------------------------ */
/* CIE 1931                                                            */
/* ------------------------------------------------------------------ */

/**
 * The spectral locus of the CIE 1931 2° standard observer, 380–700 nm — the
 * published chromaticity coordinates (CIE 15), every 10 nm and every 5 nm
 * where the locus turns fastest. The red end is a straight line, so 660–700
 * need no more points.
 */
export const SPECTRAL_LOCUS: readonly (readonly [number, number, number])[] = [
  [380, 0.1741, 0.005],
  [400, 0.1733, 0.0048],
  [420, 0.1714, 0.0051],
  [430, 0.1689, 0.0069],
  [440, 0.1644, 0.0109],
  [450, 0.1566, 0.0177],
  [460, 0.144, 0.0297],
  [470, 0.1241, 0.0578],
  [475, 0.1096, 0.0868],
  [480, 0.0913, 0.1327],
  [485, 0.0687, 0.2007],
  [490, 0.0454, 0.295],
  [495, 0.0235, 0.4127],
  [500, 0.0082, 0.5384],
  [505, 0.0039, 0.6548],
  [510, 0.0139, 0.7502],
  [515, 0.0389, 0.812],
  [520, 0.0743, 0.8338],
  [525, 0.1142, 0.8262],
  [530, 0.1547, 0.8059],
  [540, 0.2296, 0.7543],
  [550, 0.3016, 0.6923],
  [560, 0.3731, 0.6245],
  [570, 0.4441, 0.5547],
  [580, 0.5125, 0.4866],
  [590, 0.5752, 0.4242],
  [600, 0.627, 0.3725],
  [610, 0.6658, 0.334],
  [620, 0.6915, 0.3083],
  [630, 0.7079, 0.292],
  [640, 0.719, 0.2809],
  [650, 0.726, 0.274],
  [660, 0.7303, 0.2697],
  [700, 0.7347, 0.2653],
]

export const D65_XY: readonly [number, number] = [0.3127, 0.329]
export const SRGB_PRIMARIES: readonly (readonly [number, number])[] = [
  [0.64, 0.33],
  [0.3, 0.6],
  [0.15, 0.06],
]
export const P3_PRIMARIES: readonly (readonly [number, number])[] = [
  [0.68, 0.32],
  [0.265, 0.69],
  [0.15, 0.06],
]

/**
 * What a point of the diagram looks like on an sRGB screen: the chromaticity
 * at full luminance, brought into the screen's range by its brightest channel
 * — an impression, which is all a diagram of colours a screen cannot show can
 * be. Components 0..1, gamma-encoded.
 */
export function chromaticityDisplay(x: number, y: number): [number, number, number] {
  const Y = 1
  const X = y > 0 ? (x * Y) / y : 0
  const Z = y > 0 ? ((1 - x - y) * Y) / y : 0
  let [r, g, b] = mul(XYZ65_TO_SRGB, [X, Y, Z])
  const max = Math.max(r, g, b)
  if (max > 1) {
    r /= max
    g /= max
    b /= max
  }
  return [encode(Math.max(0, r)), encode(Math.max(0, g)), encode(Math.max(0, b))].map(clamp01) as [number, number, number]
}

/* ------------------------------------------------------------------ */
/* Spectral responses                                                  */
/* ------------------------------------------------------------------ */

/** A Gaussian with a different width either side of its centre. */
function lobe(w: number, centre: number, left: number, right = left): number {
  const d = (w - centre) / (w < centre ? left : right)
  return Math.exp(-0.5 * d * d)
}

/**
 * The CIE 1931 colour-matching functions, by the multi-lobe fit of Wyman,
 * Sloan and Shirley (JCGT 2013) — the curves the plugin drew. Good for their
 * shape; the locus above is the published table, since the fit is least
 * exact at the spectrum's ends, where chromaticity is most sensitive.
 */
export function cmf(w: number): [number, number, number] {
  return [
    1.056 * lobe(w, 599.8, 37.9, 31.0) + 0.362 * lobe(w, 442.0, 16.0, 26.7) - 0.065 * lobe(w, 501.1, 20.4, 26.2),
    0.821 * lobe(w, 568.8, 46.9, 40.5) + 0.286 * lobe(w, 530.9, 16.3, 31.1),
    1.217 * lobe(w, 437.0, 11.8, 36.0) + 0.681 * lobe(w, 459.0, 26.0, 13.8),
  ]
}

export interface SpectralCurve {
  /** led.r, cone.l, cie.x … */
  id: 'led.r' | 'led.g' | 'led.b' | 'cone.l' | 'cone.m' | 'cone.s' | 'cie.x' | 'cie.y' | 'cie.z'
  family: 'led' | 'cone' | 'cie'
  channel: 'r' | 'g' | 'b'
  /** One value per wavelength of `SpectralResponses.wavelengths`. */
  values: number[]
}

export interface SpectralResponses {
  wavelengths: number[]
  curves: SpectralCurve[]
  /** The graph's top: the first whole number above the highest value, at least 1. */
  max: number
}

/**
 * The colour's spectral responses, as Color Picker Pro drew them (26.16): an
 * RGB display's three emissions weighted by the colour's linear channels; the
 * eye's S, M and L cones, weighted by their excitation; and the CIE 1931
 * functions weighted by the colour's tristimulus values. Illustrative curves —
 * narrow Gaussians stand in for real emitters — said as such where shown.
 */
export function spectralResponses(color: CreativeColor, reader?: ColorReader, step = 4): SpectralResponses | null {
  const lin = inSpace(color, 'linear-srgb', reader)
  if (!lin) return null
  const [R, G, B] = lin.components.map((c) => Math.max(0, c))
  const [X, Y, Z] = mul(SRGB_TO_XYZ65, [R, G, B])
  const L = 0.31399 * R + 0.639512 * G + 0.046497 * B
  const M = 0.155372 * R + 0.757894 * G + 0.086701 * B
  const S = 0.017752 * R + 0.109442 * G + 0.872569 * B
  const wavelengths: number[] = []
  for (let w = 380; w <= 730; w += step) wavelengths.push(w)
  const curve = (id: SpectralCurve['id'], family: SpectralCurve['family'], channel: SpectralCurve['channel'], f: (w: number) => number): SpectralCurve => ({
    id,
    family,
    channel,
    values: wavelengths.map(f),
  })
  const curves = [
    curve('led.b', 'led', 'b', (w) => B * lobe(w, 460, 10)),
    curve('led.g', 'led', 'g', (w) => G * lobe(w, 530, 12)),
    curve('led.r', 'led', 'r', (w) => R * lobe(w, 630, 10)),
    curve('cone.s', 'cone', 'b', (w) => S * lobe(w, 445, 27)),
    curve('cone.m', 'cone', 'g', (w) => M * lobe(w, 535, 42)),
    curve('cone.l', 'cone', 'r', (w) => L * lobe(w, 565, 48)),
    curve('cie.x', 'cie', 'r', (w) => X * cmf(w)[0]),
    curve('cie.y', 'cie', 'g', (w) => Y * cmf(w)[1]),
    curve('cie.z', 'cie', 'b', (w) => Z * cmf(w)[2]),
  ]
  let peak = 0
  for (const c of curves) for (const v of c.values) peak = Math.max(peak, v)
  return { wavelengths, curves, max: Math.max(1, Math.ceil(peak - 1e-7)) }
}

/** The space a value typed in a model is kept in. */
export const MODEL_SPACE: Record<'rgb' | 'hsb' | 'hsl' | 'lab' | 'lch' | 'oklch' | 'cmyk', ColorSpace> = {
  rgb: 'srgb',
  hsb: 'srgb',
  hsl: 'srgb',
  lab: 'lab',
  lch: 'lab',
  oklch: 'oklab',
  cmyk: 'cmyk',
}

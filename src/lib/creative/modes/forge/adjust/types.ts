/**
 * Adjustments (28.8): the sixteen of #166, and Develop (28.12), as plain data
 * — what an adjustment layer stores, a preset keeps, and a test states.
 * Numbers are in the units the controls show (percentages, degrees, stops),
 * so a stored adjustment reads like its panel; `compile.ts` turns one into
 * arithmetic.
 */

export interface CurvePointData {
  x: number
  y: number
}

export interface LevelsChannel {
  /** 0..1 input black and white points; output black and white points. */
  inBlack: number
  inWhite: number
  /** 0.1..10: the midtone gamma (1 = none). */
  gamma: number
  outBlack: number
  outWhite: number
}

export interface HueRange {
  /** Degrees, −180..180. */
  hue: number
  /** −100..100. */
  saturation: number
  /** −100..100. */
  lightness: number
}

export type HueRangeName = 'reds' | 'yellows' | 'greens' | 'cyans' | 'blues' | 'magentas'
export const HUE_RANGES: readonly HueRangeName[] = ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas']

export type SelectiveRange = HueRangeName | 'whites' | 'neutrals' | 'blacks'
export const SELECTIVE_RANGES: readonly SelectiveRange[] = [...HUE_RANGES, 'whites', 'neutrals', 'blacks']

/** Cyan, magenta, yellow, black: −100..100 each. */
export type Cmyk = [number, number, number, number]

/** Cyan–red, magenta–green, yellow–blue: −100..100 each. */
export type Balance = [number, number, number]

export interface GradientStopData {
  /** 0..1 along the gradient. */
  pos: number
  /** Straight sRGB 0..1. */
  color: [number, number, number]
}

export type Adjustment =
  | { kind: 'levels'; master: LevelsChannel; red: LevelsChannel; green: LevelsChannel; blue: LevelsChannel }
  | { kind: 'curves'; master: CurvePointData[]; red: CurvePointData[]; green: CurvePointData[]; blue: CurvePointData[] }
  | { kind: 'exposure'; exposure: number; offset: number; gamma: number }
  | { kind: 'brightnessContrast'; brightness: number; contrast: number }
  | { kind: 'vibrance'; vibrance: number; saturation: number }
  | ({ kind: 'hueSaturation'; master: HueRange; colorize: boolean; colorizeHue: number; colorizeSaturation: number; colorizeLightness: number } & Record<HueRangeName, HueRange>)
  | { kind: 'colorBalance'; shadows: Balance; midtones: Balance; highlights: Balance; preserveLuminosity: boolean }
  | ({ kind: 'blackWhite'; tint: boolean; tintHue: number; tintSaturation: number } & Record<HueRangeName, number>)
  | { kind: 'photoFilter'; color: [number, number, number]; density: number; preserveLuminosity: boolean }
  | { kind: 'channelMixer'; red: [number, number, number, number]; green: [number, number, number, number]; blue: [number, number, number, number]; monochrome: boolean; gray: [number, number, number, number] }
  | { kind: 'colorLookup'; name: string; dimension: 1 | 3; size: number; domainMin: [number, number, number]; domainMax: [number, number, number]; data: number[] }
  | { kind: 'selectiveColor'; relative: boolean; ranges: Record<SelectiveRange, Cmyk> }
  | { kind: 'gradientMap'; stops: GradientStopData[]; reverse: boolean }
  | { kind: 'invert' }
  | { kind: 'posterize'; levels: number }
  | { kind: 'threshold'; level: number }
  /**
   * A photograph's developing controls (28.12), on rendered pixels: exposure
   * in stops, −5..5; everything else −100..100. Not a raw developer — see
   * "The RAW decision" in `docs/architecture/forge.md`.
   */
  | { kind: 'develop'; exposure: number; contrast: number; highlights: number; shadows: number; whites: number; blacks: number; temperature: number; tint: number; vibrance: number; saturation: number }

export type AdjustmentKind = Adjustment['kind']

export const ADJUSTMENT_KINDS: readonly AdjustmentKind[] = [
  'levels',
  'curves',
  'exposure',
  'brightnessContrast',
  'vibrance',
  'hueSaturation',
  'colorBalance',
  'blackWhite',
  'photoFilter',
  'channelMixer',
  'colorLookup',
  'selectiveColor',
  'gradientMap',
  'invert',
  'posterize',
  'threshold',
  'develop',
]

const LEVELS: LevelsChannel = { inBlack: 0, inWhite: 1, gamma: 1, outBlack: 0, outWhite: 1 }
const LINE: CurvePointData[] = [
  { x: 0, y: 0 },
  { x: 1, y: 1 },
]
const RANGE: HueRange = { hue: 0, saturation: 0, lightness: 0 }

/** A new adjustment of a kind: one that changes nothing, as the reference editors' do, except where a kind cannot. */
export function defaultAdjustment(kind: AdjustmentKind): Adjustment {
  switch (kind) {
    case 'levels':
      return { kind, master: { ...LEVELS }, red: { ...LEVELS }, green: { ...LEVELS }, blue: { ...LEVELS } }
    case 'curves':
      return { kind, master: [...LINE], red: [...LINE], green: [...LINE], blue: [...LINE] }
    case 'exposure':
      return { kind, exposure: 0, offset: 0, gamma: 1 }
    case 'brightnessContrast':
      return { kind, brightness: 0, contrast: 0 }
    case 'vibrance':
      return { kind, vibrance: 0, saturation: 0 }
    case 'hueSaturation':
      return { kind, master: { ...RANGE }, reds: { ...RANGE }, yellows: { ...RANGE }, greens: { ...RANGE }, cyans: { ...RANGE }, blues: { ...RANGE }, magentas: { ...RANGE }, colorize: false, colorizeHue: 30, colorizeSaturation: 25, colorizeLightness: 0 }
    case 'colorBalance':
      return { kind, shadows: [0, 0, 0], midtones: [0, 0, 0], highlights: [0, 0, 0], preserveLuminosity: true }
    case 'blackWhite':
      // the reference editors' default mix
      return { kind, reds: 40, yellows: 60, greens: 40, cyans: 60, blues: 20, magentas: 80, tint: false, tintHue: 35, tintSaturation: 20 }
    case 'photoFilter':
      // "warming": an amber filter at a quarter density
      return { kind, color: [0.925, 0.541, 0], density: 0.25, preserveLuminosity: true }
    case 'channelMixer':
      return { kind, red: [100, 0, 0, 0], green: [0, 100, 0, 0], blue: [0, 0, 100, 0], monochrome: false, gray: [40, 40, 20, 0] }
    case 'colorLookup': {
      // an identity cube until a LUT is loaded
      const size = 2
      const data: number[] = []
      for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) data.push(r / (size - 1), g / (size - 1), b / (size - 1))
      return { kind, name: '', dimension: 3, size, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data }
    }
    case 'selectiveColor': {
      const ranges = {} as Record<SelectiveRange, Cmyk>
      for (const r of SELECTIVE_RANGES) ranges[r] = [0, 0, 0, 0]
      return { kind, relative: true, ranges }
    }
    case 'gradientMap':
      return {
        kind,
        stops: [
          { pos: 0, color: [0, 0, 0] },
          { pos: 1, color: [1, 1, 1] },
        ],
        reverse: false,
      }
    case 'invert':
      return { kind }
    case 'posterize':
      return { kind, levels: 4 }
    case 'threshold':
      return { kind, level: 128 / 255 }
    case 'develop':
      return { kind, exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, temperature: 0, tint: 0, vibrance: 0, saturation: 0 }
  }
}

/* ------------------------------------------------------------------ */
/* Reading back what was stored                                        */
/* ------------------------------------------------------------------ */

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const num = (v: unknown, lo: number, hi: number, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback)
const tuple = <N extends number>(v: unknown, n: N, lo: number, hi: number, fallback: readonly number[]): number[] => (Array.isArray(v) && v.length === n ? v.map((x, i) => num(x, lo, hi, fallback[i])) : [...fallback])

function levels(v: unknown): LevelsChannel {
  const o = isObj(v) ? v : {}
  const c = { inBlack: num(o.inBlack, 0, 1, 0), inWhite: num(o.inWhite, 0, 1, 1), gamma: num(o.gamma, 0.1, 10, 1), outBlack: num(o.outBlack, 0, 1, 0), outWhite: num(o.outWhite, 0, 1, 1) }
  if (c.inWhite <= c.inBlack) c.inWhite = Math.min(1, c.inBlack + 1 / 255)
  return c
}

function curve(v: unknown): CurvePointData[] {
  if (!Array.isArray(v)) return [...LINE]
  const pts = v.filter(isObj).map((p) => ({ x: num(p.x, 0, 1, 0), y: num(p.y, 0, 1, 0) }))
  return pts.length >= 2 ? pts.slice(0, 32) : [...LINE]
}

function range(v: unknown): HueRange {
  const o = isObj(v) ? v : {}
  return { hue: num(o.hue, -180, 180, 0), saturation: num(o.saturation, -100, 100, 0), lightness: num(o.lightness, -100, 100, 0) }
}

/** The largest LUT side read: 65³ is the common maximum; past it a file is refused, not truncated. */
export const MAX_LUT_SIZE = 65

/** An adjustment read from a document, a preset or a file: every field checked, the kind's default for what is wrong. */
export function checkAdjustment(raw: unknown): Adjustment {
  const o = isObj(raw) ? raw : {}
  const kind = ADJUSTMENT_KINDS.includes(o.kind as AdjustmentKind) ? (o.kind as AdjustmentKind) : 'levels'
  const d = defaultAdjustment(kind)
  switch (d.kind) {
    case 'levels':
      return { kind: 'levels', master: levels(o.master), red: levels(o.red), green: levels(o.green), blue: levels(o.blue) }
    case 'curves':
      return { kind: 'curves', master: curve(o.master), red: curve(o.red), green: curve(o.green), blue: curve(o.blue) }
    case 'exposure':
      return { kind: 'exposure', exposure: num(o.exposure, -20, 20, 0), offset: num(o.offset, -0.5, 0.5, 0), gamma: num(o.gamma, 0.01, 9.99, 1) }
    case 'brightnessContrast':
      return { kind: 'brightnessContrast', brightness: num(o.brightness, -150, 150, 0), contrast: num(o.contrast, -50, 100, 0) }
    case 'vibrance':
      return { kind: 'vibrance', vibrance: num(o.vibrance, -100, 100, 0), saturation: num(o.saturation, -100, 100, 0) }
    case 'hueSaturation':
      return {
        ...d,
        master: range(o.master),
        reds: range(o.reds),
        yellows: range(o.yellows),
        greens: range(o.greens),
        cyans: range(o.cyans),
        blues: range(o.blues),
        magentas: range(o.magentas),
        colorize: o.colorize === true,
        colorizeHue: num(o.colorizeHue, 0, 360, d.colorizeHue),
        colorizeSaturation: num(o.colorizeSaturation, 0, 100, d.colorizeSaturation),
        colorizeLightness: num(o.colorizeLightness, -100, 100, d.colorizeLightness),
      }
    case 'colorBalance':
      return {
        kind: 'colorBalance',
        shadows: tuple(o.shadows, 3, -100, 100, [0, 0, 0]) as Balance,
        midtones: tuple(o.midtones, 3, -100, 100, [0, 0, 0]) as Balance,
        highlights: tuple(o.highlights, 3, -100, 100, [0, 0, 0]) as Balance,
        preserveLuminosity: o.preserveLuminosity !== false,
      }
    case 'blackWhite': {
      const out = { ...d }
      for (const r of HUE_RANGES) out[r] = num(o[r], -200, 300, d[r])
      return { ...out, tint: o.tint === true, tintHue: num(o.tintHue, 0, 360, d.tintHue), tintSaturation: num(o.tintSaturation, 0, 100, d.tintSaturation) }
    }
    case 'photoFilter':
      return { kind: 'photoFilter', color: tuple(o.color, 3, 0, 1, d.color) as [number, number, number], density: num(o.density, 0, 1, d.density), preserveLuminosity: o.preserveLuminosity !== false }
    case 'channelMixer': {
      const row = (v: unknown, f: readonly number[]) => tuple(v, 4, -200, 200, f) as [number, number, number, number]
      return { kind: 'channelMixer', red: row(o.red, d.red), green: row(o.green, d.green), blue: row(o.blue, d.blue), monochrome: o.monochrome === true, gray: row(o.gray, d.gray) }
    }
    case 'colorLookup': {
      const dimension = o.dimension === 1 ? 1 : 3
      const size = Math.round(num(o.size, 2, dimension === 1 ? 65536 : MAX_LUT_SIZE, 2))
      const want = (dimension === 1 ? size : size * size * size) * 3
      const data = Array.isArray(o.data) && o.data.length === want ? o.data.map((v) => num(v, -1e6, 1e6, 0)) : null
      if (!data) return d
      return { kind: 'colorLookup', name: typeof o.name === 'string' ? o.name.slice(0, 200) : '', dimension, size, domainMin: tuple(o.domainMin, 3, -1e6, 1e6, [0, 0, 0]) as [number, number, number], domainMax: tuple(o.domainMax, 3, -1e6, 1e6, [1, 1, 1]) as [number, number, number], data }
    }
    case 'selectiveColor': {
      const ranges = {} as Record<SelectiveRange, Cmyk>
      const src = isObj(o.ranges) ? o.ranges : {}
      for (const r of SELECTIVE_RANGES) ranges[r] = tuple(src[r], 4, -100, 100, [0, 0, 0, 0]) as Cmyk
      return { kind: 'selectiveColor', relative: o.relative !== false, ranges }
    }
    case 'gradientMap': {
      const stops = Array.isArray(o.stops)
        ? o.stops
            .filter(isObj)
            .map((s) => ({ pos: num(s.pos, 0, 1, 0), color: tuple(s.color, 3, 0, 1, [0, 0, 0]) as [number, number, number] }))
            .sort((a, b) => a.pos - b.pos)
        : []
      return { kind: 'gradientMap', stops: stops.length >= 2 ? stops.slice(0, 32) : d.stops, reverse: o.reverse === true }
    }
    case 'invert':
      return { kind: 'invert' }
    case 'posterize':
      return { kind: 'posterize', levels: Math.round(num(o.levels, 2, 255, 4)) }
    case 'threshold':
      return { kind: 'threshold', level: num(o.level, 0, 1, d.level) }
    case 'develop': {
      const pct = (v: unknown) => num(v, -100, 100, 0)
      return {
        kind: 'develop',
        exposure: num(o.exposure, -5, 5, 0),
        contrast: pct(o.contrast),
        highlights: pct(o.highlights),
        shadows: pct(o.shadows),
        whites: pct(o.whites),
        blacks: pct(o.blacks),
        temperature: pct(o.temperature),
        tint: pct(o.tint),
        vibrance: pct(o.vibrance),
        saturation: pct(o.saturation),
      }
    }
  }
}

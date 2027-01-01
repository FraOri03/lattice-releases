import {
  convert,
  fromXyzD50,
  labToXyz,
  requiresProfile,
  toXyzD50,
  UnmanagedConversion,
  xyzToLab,
  type ColorSpace,
  type CreativeColor,
} from './color'
import {
  ADOBE_RGB_PROFILE,
  bakeGrid,
  DISPLAY_P3_PROFILE,
  deviceToXyz,
  GRAY_PROFILE,
  gridAt,
  ICC_D50,
  parseIcc,
  profileTransform,
  PROPHOTO_PROFILE,
  SRGB_PROFILE,
  type Grid,
  type IccParse,
  type IccProfile,
  type RenderingIntent,
  type Stage,
} from './icc'

/**
 * A document's colour, managed (26.11) — the layer every environment paints
 * and converts through, over the ICC engine (`icc.ts`). One implementation:
 * Trace's CMYK and Forge's (28.10) are this.
 *
 * ## The document colour mode
 *
 * A document is **RGB**, **CMYK** or **greyscale**. The mode says what new
 * colours are made in and what the document is for; it does not forbid the
 * other spaces — a CMYK drawing may hold an RGB colour pasted into it, which
 * then converts on its way to print and is reported as out of gamut when it
 * will not print as it looks.
 *
 * - **CMYK numbers mean nothing without a profile.** The document names its
 *   CMYK profile, which is both what its CMYK colours are in and where it is
 *   going to print. Without one the screen shows the documented naive
 *   approximation, flagged as such everywhere it shows, and every conversion
 *   to or from CMYK is refused rather than guessed.
 * - **RGB** documents work in sRGB or Display P3, which define themselves.
 * - **Grey** is ink, 0 white and 1 black; without a profile it is the sRGB
 *   tone curve's neutral.
 *
 * ## Nothing converts silently
 *
 * This layer converts; it does not decide to. Changing a document's mode,
 * assigning or converting a profile — each is planned (`ConversionPlan`),
 * shown to the person in words, and only then applied, as one undoable step.
 */

/** A profile a document names: the digest of its bytes, and its name for when they are not here. */
export interface ProfileRef {
  id: string
  name: string
}

export type DocumentColorMode = 'rgb' | 'cmyk' | 'gray'

export const COLOR_MODES: readonly DocumentColorMode[] = ['rgb', 'cmyk', 'gray']

/**
 * The spaces an RGB document can work in. sRGB and Display P3 define
 * themselves; Adobe RGB and ProPhoto (28.10) are the wide spaces photography
 * works in. Trace offers the first two and coerces any other to sRGB on
 * reading; Forge offers all four.
 */
export type RgbWorkingSpace = 'srgb' | 'display-p3' | 'adobe-rgb' | 'prophoto'

export const RGB_WORKING_SPACES: readonly RgbWorkingSpace[] = ['srgb', 'display-p3', 'adobe-rgb', 'prophoto']

/** The profile an RGB working space is: the one every conversion to or from it goes through. */
export function rgbProfileOf(space: RgbWorkingSpace): IccProfile {
  switch (space) {
    case 'display-p3':
      return DISPLAY_P3_PROFILE
    case 'adobe-rgb':
      return ADOBE_RGB_PROFILE
    case 'prophoto':
      return PROPHOTO_PROFILE
    default:
      return SRGB_PROFILE
  }
}

export interface DocumentColor {
  mode: DocumentColorMode
  /** The space RGB colours are made in. */
  rgb: RgbWorkingSpace
  /** What CMYK numbers mean, and where the document will print. */
  cmyk: ProfileRef | null
  /** What grey numbers mean; null is the sRGB tone curve. */
  gray: ProfileRef | null
  /** How colour that must change space does. */
  intent: RenderingIntent
  /** Black point compensation. */
  bpc: boolean
}

export const DEFAULT_DOCUMENT_COLOR: DocumentColor = { mode: 'rgb', rgb: 'srgb', cmyk: null, gray: null, intent: 'relative', bpc: true }

/** ΔE2000 beyond which a colour no longer prints as it looks. */
export const GAMUT_TOLERANCE = 2

/* ------------------------------------------------------------------ */
/* Profiles available to this window                                   */
/* ------------------------------------------------------------------ */

/**
 * The ICC profiles this window has bytes for, by digest. Projects provide
 * theirs (`projectProfiles.ts`); a document names one by its digest and is
 * told when it is not here.
 */
export class ProfileRegistry {
  private readonly profiles = new Map<string, IccProfile>()
  /** The bytes each came from — what a PDF embeds as its output intent (26.12). */
  private readonly sources = new Map<string, Uint8Array>()
  private readonly listeners = new Set<() => void>()
  private epoch = 0

  /** Read and keep a profile's bytes. Refused, with the reason, when they are not a usable profile. */
  provide(id: string, bytes: ArrayBuffer | Uint8Array): IccParse {
    const parsed = parseIcc(bytes)
    if (parsed.ok) {
      this.sources.set(id, bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes.slice(0)))
      this.add(id, parsed.profile)
    }
    return parsed
  }

  /** A profile's bytes, when it was provided as bytes. */
  bytes(id: string): Uint8Array | undefined {
    return this.sources.get(id)
  }

  add(id: string, profile: IccProfile): void {
    if (this.profiles.get(id) === profile) return
    this.profiles.set(id, profile)
    this.changed()
  }

  get(id: string): IccProfile | undefined {
    return this.profiles.get(id)
  }

  has(id: string): boolean {
    return this.profiles.has(id)
  }

  /** Changes whenever a profile arrives: what caches over profiles key on. */
  get version(): number {
    return this.epoch
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** Tests start clean. */
  reset(): void {
    this.profiles.clear()
    this.sources.clear()
    this.changed()
  }

  private changed(): void {
    this.epoch++
    for (const fn of [...this.listeners]) fn()
  }
}

export const iccProfiles = new ProfileRegistry()

/* ------------------------------------------------------------------ */
/* Spot colours                                                        */
/* ------------------------------------------------------------------ */

/**
 * A spot colour at a tint: what its ink looks like at `tint` of full
 * strength. A CMYK alternate scales, as the separation it stands in for
 * would; any other mixes towards paper white in Lab — the tint transform a
 * separation colour space with a Lab alternate uses.
 */
export function spotTint(alternate: CreativeColor, tint: number): CreativeColor {
  const t = Math.min(1, Math.max(0, tint))
  if (t >= 1) return alternate
  if (alternate.space === 'cmyk' || alternate.space === 'gray') {
    return { ...alternate, components: alternate.components.map((c) => c * t) }
  }
  const lab = alternate.space === 'lab' ? alternate.components : convert(alternate, 'lab').components
  return { space: 'lab', components: [100 - (100 - lab[0]) * t, lab[1] * t, lab[2] * t], alpha: alternate.alpha }
}

/* ------------------------------------------------------------------ */
/* Colour difference                                                   */
/* ------------------------------------------------------------------ */

/** CIEDE2000 (Sharma, Wu and Dalal's formulation), kL = kC = kH = 1. */
export function deltaE2000(lab1: readonly number[], lab2: readonly number[]): number {
  const [L1, a1, b1] = lab1
  const [L2, a2, b2] = lab2
  const rad = Math.PI / 180
  const C1 = Math.hypot(a1, b1)
  const C2 = Math.hypot(a2, b2)
  const Cm = (C1 + C2) / 2
  const G = 0.5 * (1 - Math.sqrt(Math.pow(Cm, 7) / (Math.pow(Cm, 7) + Math.pow(25, 7))))
  const a1p = (1 + G) * a1
  const a2p = (1 + G) * a2
  const C1p = Math.hypot(a1p, b1)
  const C2p = Math.hypot(a2p, b2)
  const hue = (b: number, a: number) => {
    if (a === 0 && b === 0) return 0
    const h = Math.atan2(b, a) / rad
    return h < 0 ? h + 360 : h
  }
  const h1p = hue(b1, a1p)
  const h2p = hue(b2, a2p)
  const dLp = L2 - L1
  const dCp = C2p - C1p
  let dhp = 0
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p
    if (dhp > 180) dhp -= 360
    else if (dhp < -180) dhp += 360
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * rad)
  const Lpm = (L1 + L2) / 2
  const Cpm = (C1p + C2p) / 2
  let hpm = h1p + h2p
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) > 180) hpm = h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2
    else hpm = (h1p + h2p) / 2
  }
  const T =
    1 -
    0.17 * Math.cos((hpm - 30) * rad) +
    0.24 * Math.cos(2 * hpm * rad) +
    0.32 * Math.cos((3 * hpm + 6) * rad) -
    0.2 * Math.cos((4 * hpm - 63) * rad)
  const dTheta = 30 * Math.exp(-Math.pow((hpm - 275) / 25, 2))
  const Rc = 2 * Math.sqrt(Math.pow(Cpm, 7) / (Math.pow(Cpm, 7) + Math.pow(25, 7)))
  const Sl = 1 + (0.015 * Math.pow(Lpm - 50, 2)) / Math.sqrt(20 + Math.pow(Lpm - 50, 2))
  const Sc = 1 + 0.045 * Cpm
  const Sh = 1 + 0.015 * Cpm * T
  const Rt = -Math.sin(2 * dTheta * rad) * Rc
  return Math.sqrt(Math.pow(dLp / Sl, 2) + Math.pow(dCp / Sc, 2) + Math.pow(dHp / Sh, 2) + Rt * (dCp / Sc) * (dHp / Sh))
}

/* ------------------------------------------------------------------ */
/* The engine a document paints and converts through                   */
/* ------------------------------------------------------------------ */

/** A colour on screen: sRGB, 0..1, and whether it is the unmanaged approximation. */
export interface DisplayColor {
  r: number
  g: number
  b: number
  a: number
  approximate: boolean
}

const clamp01 = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x)

/** The naive CMYK look, labelled as such wherever it is shown — what a CMYK colour without its profile gets. */
function naiveCmyk(color: CreativeColor): DisplayColor {
  const [c = 0, m = 0, y = 0, k = 0] = color.components
  return { r: 1 - Math.min(1, c + k), g: 1 - Math.min(1, m + k), b: 1 - Math.min(1, y + k), a: clamp01(color.alpha), approximate: true }
}

function colorKey(c: CreativeColor): string {
  return `${c.space}:${c.components.join(',')}:${c.alpha}`
}

/** Baked grids shared by every engine over the same profile and options, for per-pixel work. */
const BAKED = new WeakMap<IccProfile, Map<string, Grid>>()

function bakedFor(profile: IccProfile, key: string, make: () => Grid): Grid {
  let byKey = BAKED.get(profile)
  if (!byKey) {
    byKey = new Map()
    BAKED.set(profile, byKey)
  }
  let g = byKey.get(key)
  if (!g) {
    g = make()
    byKey.set(key, g)
  }
  return g
}

/**
 * Colour for one document: its settings, over the profiles this window has.
 * Answers are cached per colour, so a drawing of fifty thousand objects in a
 * dozen colours converts a dozen times.
 */
export class ColorEngine {
  /** Identity for caches of things resolved through this engine. */
  readonly key: string
  /**
   * Answers by colour object, then by value: a colour is an immutable value
   * an unchanged object keeps from one compile to the next, so most lookups
   * never build a key at all.
   */
  private readonly displayByObject = new WeakMap<CreativeColor, DisplayColor>()
  private readonly displayCache = new Map<string, DisplayColor>()
  private readonly inkCache = new Map<string, number[] | null>()
  private toSrgbFromCmyk: Stage | null | undefined
  private toCmykCache = new Map<string, Stage | null>()

  constructor(
    readonly settings: DocumentColor,
    private readonly registry: ProfileRegistry = iccProfiles,
  ) {
    this.key = `${JSON.stringify(settings)}#${registry.version}`
  }

  /** The profile CMYK numbers are in; null when the document names none or its bytes are not here. */
  get cmykProfile(): IccProfile | null {
    return this.settings.cmyk ? (this.registry.get(this.settings.cmyk.id) ?? null) : null
  }

  get grayProfile(): IccProfile {
    return (this.settings.gray && this.registry.get(this.settings.gray.id)) || GRAY_PROFILE
  }

  get rgbProfile(): IccProfile {
    return rgbProfileOf(this.settings.rgb)
  }

  /** Profiles the document names that this window has not got. */
  missing(): ProfileRef[] {
    return [this.settings.cmyk, this.settings.gray].filter((p): p is ProfileRef => !!p && !this.registry.has(p.id))
  }

  /** Can this colour be converted exactly — not a CMYK colour without its profile? */
  managed(color: CreativeColor): boolean {
    return !requiresProfile(color.space) || !!this.cmykProfile
  }

  /** D50 XYZ, or null for CMYK without its profile. Grey through the document's grey profile. */
  xyz(color: CreativeColor, intent: RenderingIntent = 'relative'): number[] | null {
    if (color.space === 'cmyk') {
      const p = this.cmykProfile
      const to = p ? deviceToXyz(p, intent) : null
      return to ? to(color.components.map(clamp01)) : null
    }
    if (color.space === 'gray' && this.settings.gray) {
      const to = deviceToXyz(this.grayProfile, intent)
      return to ? to([1 - clamp01(color.components[0] ?? 0)]) : null
    }
    return toXyzD50(color)
  }

  /** D50 Lab, or null for CMYK without its profile. */
  lab(color: CreativeColor): number[] | null {
    const xyz = this.xyz(color)
    return xyz ? xyzToLab(xyz) : null
  }

  /**
   * The colour on screen. CMYK goes through the document's profile —
   * relative colorimetric, black point compensated, so its black is the
   * screen's — and without one through the naive approximation, flagged.
   */
  display(color: CreativeColor): DisplayColor {
    const known = this.displayByObject.get(color)
    if (known) return known
    const key = colorKey(color)
    const hit = this.displayCache.get(key)
    if (hit) {
      this.displayByObject.set(color, hit)
      return hit
    }
    let out: DisplayColor
    if (color.space === 'cmyk') {
      const p = this.cmykProfile
      if (!p) out = naiveCmyk(color)
      else {
        if (this.toSrgbFromCmyk === undefined) this.toSrgbFromCmyk = profileTransform(p, SRGB_PROFILE, { intent: 'relative', bpc: true })
        const s = this.toSrgbFromCmyk
        if (!s) out = naiveCmyk(color)
        else {
          const [r, g, b] = s(color.components.map(clamp01))
          out = { r, g, b, a: clamp01(color.alpha), approximate: false }
        }
      }
    } else if (color.space === 'gray' && this.settings.gray) {
      const xyz = this.xyz(color)
      const [r, g, b] = xyz ? fromXyzD50(xyz, 'srgb').components : [0, 0, 0]
      out = { r: clamp01(r), g: clamp01(g), b: clamp01(b), a: clamp01(color.alpha), approximate: !xyz }
    } else {
      const [r, g, b] = convert(color, 'srgb').components
      out = { r: clamp01(r), g: clamp01(g), b: clamp01(b), a: clamp01(color.alpha), approximate: false }
    }
    if (this.displayCache.size > 100000) this.displayCache.clear()
    this.displayCache.set(key, out)
    this.displayByObject.set(color, out)
    return out
  }

  /** A transform into the CMYK profile from D50 XYZ, under an intent. */
  private intoCmyk(intent: RenderingIntent, bpc: boolean): Stage | null {
    const p = this.cmykProfile
    if (!p) return null
    const key = `${intent}:${bpc}`
    if (!this.toCmykCache.has(key)) {
      // the source is the connection space itself: a colour already in D50 XYZ
      const from = profileTransform(XYZ_IDENTITY, p, { intent, bpc })
      this.toCmykCache.set(key, from)
    }
    return this.toCmykCache.get(key)!
  }

  /**
   * Convert, managed: to and from CMYK through the document's profile under
   * `intent` (the document's, unless a caller asks for another), grey through
   * its grey profile. Throws `UnmanagedConversion` when a CMYK profile is
   * needed and missing — never a guess.
   */
  convert(color: CreativeColor, to: ColorSpace, intent: RenderingIntent = this.settings.intent): CreativeColor {
    if (color.space === to) return color
    // between spaces that define themselves, the Core's exact conversion: no profile, no intent
    const profiled = (s: ColorSpace) => s === 'cmyk' || (s === 'gray' && !!this.settings.gray)
    if (!profiled(color.space) && !profiled(to)) return convert(color, to)
    if (to === 'cmyk') {
      if (color.space === 'gray') {
        // grey ink is black ink
        return { space: 'cmyk', components: [0, 0, 0, clamp01(color.components[0] ?? 0)], alpha: color.alpha }
      }
      const xyz = this.xyz(color, intent)
      const into = this.intoCmyk(intent, this.settings.bpc)
      if (!xyz || !into) throw new UnmanagedConversion(color.space, 'cmyk')
      return { space: 'cmyk', components: into(xyz), alpha: color.alpha }
    }
    if (to === 'gray' && this.settings.gray) {
      const xyz = this.xyz(color, intent)
      const from = this.grayProfile.fromXyz(intent === 'absolute' ? 'relative' : intent)
      if (!xyz || !from) throw new UnmanagedConversion(color.space, 'gray')
      return { space: 'gray', components: [1 - from(xyz)[0]], alpha: color.alpha }
    }
    const xyz = this.xyz(color, intent)
    if (!xyz) throw new UnmanagedConversion(color.space, to)
    return fromXyzD50(xyz, to, color.alpha)
  }

  /**
   * The process inks a colour prints with in the document's CMYK profile, C,
   * M, Y, K in 0..1 — what its separations show. CMYK prints its own numbers,
   * grey prints black only; anything else converts with the document's intent.
   * Null without a CMYK profile, unless the colour is CMYK or grey already.
   */
  inks(color: CreativeColor): number[] | null {
    if (color.space === 'cmyk') return [0, 1, 2, 3].map((i) => clamp01(color.components[i] ?? 0))
    if (color.space === 'gray') return [0, 0, 0, clamp01(color.components[0] ?? 0)]
    const key = colorKey(color)
    if (this.inkCache.has(key)) return this.inkCache.get(key)!
    let out: number[] | null = null
    try {
      out = this.convert(color, 'cmyk').components.map(clamp01)
    } catch {
      out = null
    }
    if (this.inkCache.size > 20000) this.inkCache.clear()
    this.inkCache.set(key, out)
    return out
  }

  /**
   * Does the colour print as it looks? The difference, ΔE2000, between it and
   * its round trip through the output profile (relative colorimetric, no
   * black point compensation — the profile's own gamut). Null without one.
   */
  gamut(color: CreativeColor, output: IccProfile | null = this.cmykProfile): { deltaE: number; inGamut: boolean } | null {
    if (!output || color.space === 'cmyk' || color.space === 'gray') return output ? { deltaE: 0, inGamut: true } : null
    const xyz = this.xyz(color)
    if (!xyz) return null
    const into = profileTransform(XYZ_IDENTITY, output, { intent: 'relative', bpc: false })
    const back = output.toXyz('relative')
    if (!into || !back) return null
    const deltaE = deltaE2000(xyzToLab(xyz), xyzToLab(back(into(xyz))))
    return { deltaE, inGamut: deltaE <= GAMUT_TOLERANCE }
  }

  /**
   * CMYK to screen sRGB as a grid of `size` points a side, for work done per
   * pixel — a separations composite. Shared by every engine over the profile.
   */
  cmykDisplayGrid(size = 13): Grid | null {
    const p = this.cmykProfile
    if (!p) return null
    return bakedFor(p, `display:${size}`, () => {
      const s = profileTransform(p, SRGB_PROFILE, { intent: 'relative', bpc: true })!
      return bakeGrid(s, 4, 3, size)
    })
  }

  /**
   * Screen sRGB to the document's process inks as a grid (26.12), with the
   * document's intent and black point compensation — for pixels: a placed
   * image's on a plate, or flattened artwork in a print file. Null without a
   * CMYK profile.
   */
  srgbInkGrid(size = 17): Grid | null {
    const p = this.cmykProfile
    if (!p) return null
    const { intent, bpc } = this.settings
    return bakedFor(p, `inks:${intent}:${bpc}:${size}`, () => {
      const s = profileTransform(SRGB_PROFILE, p, { intent, bpc })!
      return bakeGrid(s, 3, 4, size)
    })
  }
}

/** The connection space as a profile: D50 XYZ in, D50 XYZ out — the source of a conversion that starts from XYZ. */
const XYZ_IDENTITY: IccProfile = {
  name: 'D50 XYZ',
  copyright: '',
  version: 4.3,
  deviceClass: 'colorspace',
  space: 'RGB',
  channels: 3,
  pcs: 'XYZ',
  mediaWhite: [...ICC_D50],
  intents: ['perceptual', 'relative', 'saturation', 'absolute'],
  builtIn: true,
  toXyz: () => (v) => [...v],
  fromXyz: () => (v) => [...v],
}

const ENGINES = new Map<string, ColorEngine>()

/** The engine for a document's settings over the window's profiles, shared while neither changes. */
export function engineFor(settings: DocumentColor | undefined, registry: ProfileRegistry = iccProfiles): ColorEngine {
  const s = settings ?? DEFAULT_DOCUMENT_COLOR
  const key = `${JSON.stringify(s)}#${registry === iccProfiles ? 'app' : 'own'}#${registry.version}`
  let e = registry === iccProfiles ? ENGINES.get(key) : undefined
  if (!e) {
    e = new ColorEngine(s, registry)
    if (registry === iccProfiles) {
      if (ENGINES.size > 32) ENGINES.clear()
      ENGINES.set(key, e)
    }
  }
  return e
}

/** Grid lookup for per-pixel callers that hold a baked grid. */
export { gridAt, labToXyz }

/* ------------------------------------------------------------------ */
/* Plans: a conversion said before it is done                          */
/* ------------------------------------------------------------------ */

export type ConversionKind = 'mode' | 'convert' | 'assign'

/**
 * What a conversion will do, counted before anything changes — the words the
 * person reads before they agree to it (25.6's no-silent-conversion rule).
 */
export interface ConversionPlan {
  kind: ConversionKind
  /** What the colours are in now, and what they will be in. */
  from: string
  to: string
  intent: RenderingIntent
  bpc: boolean
  /** Distinct colours whose numbers change. */
  colors: number
  /** Places — fills, strokes, stops, effects — that hold them. */
  uses: number
  /** Of the changing colours, how many will look different (beyond the gamut tolerance). */
  outOfGamut: number
  /** Spot colours left as spots: a conversion never turns an ink into a process build. */
  spots: number
  /** Colours from project swatches, left as they are: the swatch is the project's, converted where it is kept. */
  swatches: number
}

import type { CreativeColor } from './color.js'

/**
 * The typographic style model of the suite (26.8): character attributes,
 * paragraph attributes, and named character and paragraph styles.
 *
 * #152 asks for "the same style model as Folio's [29.6], shared through
 * 25.5" — one engine, one style model, three consumers (Trace, Folio, Flux).
 * So the model is here, in the Core, and says nothing about any environment:
 * an environment keeps its styles in its own document and resolves them with
 * these functions.
 *
 * ## The cascade
 *
 * A character's attributes are, in order of increasing precedence: the
 * defaults, its paragraph style's character attributes, its character style,
 * and what was set on the characters themselves. Styles are **based on**
 * other styles, and a chain is followed to its root (a cycle is cut where it
 * closes — a person can build one with two clicks, and it must not hang).
 *
 * Units: sizes, leading, indents, spacing and baseline shift are in the
 * document's units (Trace: points, one per unit); tracking in thousandths of
 * an em, as every typesetter has it.
 */

export type TextCase = 'none' | 'upper' | 'lower' | 'title' | 'smallCaps' | 'allSmallCaps'
export type TextPosition = 'normal' | 'superscript' | 'subscript'
export type Kerning = 'metrics' | 'optical' | 'none'
export type ParagraphAlign = 'start' | 'center' | 'end' | 'justify' | 'justifyAll'
export type Composer = 'single' | 'paragraph'
export type GridAlign = 'none' | 'first' | 'all'
export type ParagraphStart = 'anywhere' | 'column' | 'frame' | 'page'
/** The least, the wanted, the most. */
export type Range3 = readonly [number, number, number]

/** An object standing in the text (29.3), on a character of its own (`\uFFFC`): how much room it takes. What it is, its environment knows. */
export interface InlineObject {
  id: string
  /** Its box, its foot on the baseline. Nothing wide or high when the environment puts it elsewhere, by where the character is. */
  width: number
  height: number
  /** How far above the baseline its foot is. */
  shift: number
}

export interface CharacterAttributes {
  family: string
  weight: number
  italic: boolean
  size: number
  /** Distance between baselines; `auto` is 120% of the largest size on the line. */
  leading: number | 'auto'
  /** Thousandths of an em, added after every character. */
  tracking: number
  kerning: Kerning
  /** Up is positive. */
  baselineShift: number
  scaleX: number
  scaleY: number
  case: TextCase
  position: TextPosition
  /**
   * OpenType features by tag: 1 on, 0 off, n > 1 the n-th alternate. What is
   * not listed is the font's default (`liga`, `kern`, `calt` on).
   */
  features: Readonly<Record<string, number>>
  /** BCP 47 — shaping, hyphenation and case follow it. */
  language: string
  /** A colour for these characters; absent, the text object's own paint. */
  color?: CreativeColor
  /** What stands in the text at this character, if it is a place for one. */
  object?: InlineObject
}

export interface ParagraphAttributes {
  align: ParagraphAlign
  firstIndent: number
  startIndent: number
  endIndent: number
  spaceBefore: number
  spaceAfter: number
  hyphenate: boolean
  /** One line at a time, or the whole paragraph weighed at once (Knuth–Plass). */
  composer: Composer
  direction: 'ltr' | 'rtl'
  /*
   * What text that flows through columns is kept to (29.5). One frame of text
   * has nowhere to break to, so `layoutRich` reads none of these;
   * `services/textFlow` does.
   */
  /*
   * How far a justified line may go from what is wanted (29.4): each the least,
   * the wanted and the most. Word spaces and glyphs are shares of their own
   * width; a letter space is a share of the size, added after every character.
   */
  wordSpacing: Range3
  letterSpacing: Range3
  glyphScaling: Range3
  /** Set by eye: points, quotes and hyphens stand a little outside the margins. */
  opticalMargins: boolean
  /** Which words may be divided, and how: their least length, the letters left before the hyphen and after it. */
  hyphenMinWord: number
  hyphenMinBefore: number
  hyphenMinAfter: number
  /** The most lines one after the other that end in a hyphen; 0, no limit. */
  hyphenLimit: number
  /** How short a ragged line may fall rather than divide a word. */
  hyphenZone: number
  /** Words that begin with a capital are divided too. */
  hyphenateCapitals: boolean
  /** Set the lines on the baseline grid of the page: none of them, the first, or every one. */
  alignToGrid: GridAlign
  /** The least lines of a paragraph left at the foot of a column, and carried to the head of the next. 1: no rule. */
  orphans: number
  widows: number
  /** Not parted from the paragraph after it: a heading and its text. */
  keepWithNext: boolean
  /** Not broken over two columns. */
  keepTogether: boolean
  /** Begins at the head of a new column, frame or page. */
  startsIn: ParagraphStart
  /** How many columns it is set in, over the whole width of its frame: 1, a title across them all; 0, those the frame has. */
  across: number
  /** What follows a line's last tab stands at its end, and this is repeated in the room before it: `.` for a table of contents. Absent, a tab is a space. */
  endTab?: string
}

export interface CharacterStyle {
  id: string
  name: string
  basedOn: string | null
  /** What it is listed under. */
  group?: string
  attributes: Partial<CharacterAttributes>
}

export interface ParagraphStyle {
  id: string
  name: string
  basedOn: string | null
  group?: string
  /** The style of the paragraph typed after one of this. */
  next?: string | null
  paragraph: Partial<ParagraphAttributes>
  /** The characters' attributes in a paragraph of this style. */
  character: Partial<CharacterAttributes>
}

export interface TypeStyles {
  character: readonly CharacterStyle[]
  paragraph: readonly ParagraphStyle[]
  /** Words this document divides its own way, by language, as `ta-ble`; with no hyphen in it, a word is not divided. */
  hyphenation?: Readonly<Record<string, readonly string[]>>
}

export const EMPTY_TYPE_STYLES: TypeStyles = { character: [], paragraph: [] }

export const DEFAULT_CHARACTER: CharacterAttributes = {
  family: 'Inter',
  weight: 400,
  italic: false,
  size: 24,
  leading: 'auto',
  tracking: 0,
  kerning: 'metrics',
  baselineShift: 0,
  scaleX: 1,
  scaleY: 1,
  case: 'none',
  position: 'normal',
  features: {},
  language: 'en',
}

export const DEFAULT_PARAGRAPH: ParagraphAttributes = {
  align: 'start',
  firstIndent: 0,
  startIndent: 0,
  endIndent: 0,
  spaceBefore: 0,
  spaceAfter: 0,
  hyphenate: false,
  composer: 'single',
  direction: 'ltr',
  wordSpacing: [2 / 3, 1, 1.5],
  letterSpacing: [0, 0, 0],
  glyphScaling: [1, 1, 1],
  opticalMargins: false,
  hyphenMinWord: 6,
  hyphenMinBefore: 2,
  hyphenMinAfter: 3,
  hyphenLimit: 0,
  hyphenZone: 0,
  hyphenateCapitals: true,
  alignToGrid: 'none',
  orphans: 1,
  widows: 1,
  keepWithNext: false,
  keepTogether: false,
  startsIn: 'anywhere',
  across: 0,
}

/** Leading when it is `auto`: 120% of the size, the typesetters' convention. */
export const AUTO_LEADING = 1.2

/** The features a panel offers by name, in the order a designer looks for them. */
export const OPENTYPE_FEATURES = [
  'liga',
  'dlig',
  'calt',
  'swsh',
  'salt',
  'smcp',
  'c2sc',
  'onum',
  'lnum',
  'pnum',
  'tnum',
  'frac',
  'ordn',
  'zero',
  'ss01',
  'ss02',
  'ss03',
  'ss04',
  'ss05',
  'ss06',
  'ss07',
  'ss08',
] as const

/** Every key of a paragraph's attributes. */
export const PARAGRAPH_KEYS = Object.keys(DEFAULT_PARAGRAPH) as (keyof ParagraphAttributes)[]

/** The style and everything it is based on, from the root; one based on itself is followed once. */
export function styleChain<T extends { id: string; basedOn: string | null }>(list: readonly T[], id: string | null | undefined): T[] {
  const out: T[] = []
  const seen = new Set<string>()
  let cur = id ? list.find((s) => s.id === id) : undefined
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id)
    out.unshift(cur)
    const parent: string | null = cur.basedOn
    cur = parent ? list.find((s) => s.id === parent) : undefined
  }
  return out
}

/** Whether basing `id` on `parent` would have it based, in the end, on itself. */
export const styleWouldLoop = (list: readonly { id: string; basedOn: string | null }[], id: string, parent: string): boolean => styleChain(list, parent).some((s) => s.id === id)

function mergeCharacter(base: Partial<CharacterAttributes>, over: Partial<CharacterAttributes>): Partial<CharacterAttributes> {
  const out: Partial<CharacterAttributes> = { ...base }
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) continue
    if (k === 'features') out.features = { ...(base.features ?? {}), ...(v as Record<string, number>) }
    else (out as Record<string, unknown>)[k] = v
  }
  return out
}

/** A character style with everything it is based on folded in. */
export function characterStyleAttributes(styles: TypeStyles, id: string | null | undefined): Partial<CharacterAttributes> {
  return styleChain(styles.character, id).reduce<Partial<CharacterAttributes>>((acc, s) => mergeCharacter(acc, s.attributes), {})
}

/** A paragraph style with everything it is based on folded in. */
export function paragraphStyleAttributes(
  styles: TypeStyles,
  id: string | null | undefined,
): { paragraph: Partial<ParagraphAttributes>; character: Partial<CharacterAttributes> } {
  let paragraph: Partial<ParagraphAttributes> = {}
  let character: Partial<CharacterAttributes> = {}
  for (const s of styleChain(styles.paragraph, id)) {
    paragraph = { ...paragraph, ...s.paragraph }
    character = mergeCharacter(character, s.character)
  }
  return { paragraph, character }
}

const RESOLVED = new WeakMap<TypeStyles, Map<string, string>>()

/** What a style comes to, as a word: two that set text alike read the same, whatever else is in the lists they are from. */
export function styleStamp(styles: TypeStyles, kind: 'paragraph' | 'character', id: string | null | undefined): string {
  if (!id) return ''
  let have = RESOLVED.get(styles)
  if (!have) RESOLVED.set(styles, (have = new Map()))
  const key = `${kind}:${id}`
  let stamp = have.get(key)
  if (stamp === undefined) have.set(key, (stamp = JSON.stringify(kind === 'paragraph' ? paragraphStyleAttributes(styles, id) : characterStyleAttributes(styles, id))))
  return stamp
}

/** Every attribute of a character, through the cascade. */
export function resolveCharacter(
  styles: TypeStyles,
  paragraphStyle: string | null | undefined,
  characterStyle: string | null | undefined,
  local: Partial<CharacterAttributes>,
): CharacterAttributes {
  let acc: Partial<CharacterAttributes> = { ...DEFAULT_CHARACTER }
  acc = mergeCharacter(acc, paragraphStyleAttributes(styles, paragraphStyle).character)
  acc = mergeCharacter(acc, characterStyleAttributes(styles, characterStyle))
  acc = mergeCharacter(acc, local)
  return acc as CharacterAttributes
}

/** Every attribute of a paragraph, through the cascade. */
export function resolveParagraph(styles: TypeStyles, paragraphStyle: string | null | undefined, local: Partial<ParagraphAttributes>): ParagraphAttributes {
  return { ...DEFAULT_PARAGRAPH, ...paragraphStyleAttributes(styles, paragraphStyle).paragraph, ...stripUndefined(local) }
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  const out: Partial<T> = {}
  for (const [k, v] of Object.entries(o)) if (v !== undefined) (out as Record<string, unknown>)[k] = v
  return out
}

/**
 * The HarfBuzz feature settings a character's attributes mean. Kerning off
 * (or optical, which replaces the font's pairs) turns `kern` off; small caps
 * ask for `smcp` (and `c2sc` for all small caps); super- and subscript ask
 * for `sups`/`subs` when the face has them — `faceFeatures` says which it has,
 * and what it lacks the layout synthesises.
 */
export function featureSettings(attrs: CharacterAttributes, faceFeatures: ReadonlySet<string>): string[] {
  const out: string[] = []
  for (const [tag, value] of Object.entries(attrs.features)) {
    if (!/^[a-z0-9]{4}$/.test(tag)) continue
    out.push(value === 0 ? `-${tag}` : value === 1 ? tag : `${tag}=${value}`)
  }
  if (attrs.kerning !== 'metrics') out.push('-kern')
  if ((attrs.case === 'smallCaps' || attrs.case === 'allSmallCaps') && faceFeatures.has('smcp')) out.push('smcp')
  if (attrs.case === 'allSmallCaps' && faceFeatures.has('c2sc')) out.push('c2sc')
  if (attrs.position === 'superscript' && faceFeatures.has('sups')) out.push('sups')
  if (attrs.position === 'subscript' && faceFeatures.has('subs')) out.push('subs')
  return out
}

/* ------------------------------------------------------------------ */
/* Validation, for documents read from storage or a collaborator       */
/* ------------------------------------------------------------------ */

const CASES = new Set<TextCase>(['none', 'upper', 'lower', 'title', 'smallCaps', 'allSmallCaps'])
const POSITIONS = new Set<TextPosition>(['normal', 'superscript', 'subscript'])
const KERNING = new Set<Kerning>(['metrics', 'optical', 'none'])
const ALIGNS = new Set<ParagraphAlign>(['start', 'center', 'end', 'justify', 'justifyAll'])

/** The most columns a paragraph may be set in by itself. */
export const MOST_ACROSS = 20

const STARTS = new Set<ParagraphStart>(['anywhere', 'column', 'frame', 'page'])

const finite = (v: unknown) => typeof v === 'number' && Number.isFinite(v)

/** Keep only the well-formed attributes: a malformed one is dropped, not fatal. */
export function cleanCharacterAttributes(raw: unknown): Partial<CharacterAttributes> {
  if (!raw || typeof raw !== 'object') return {}
  const r = raw as Record<string, unknown>
  const out: Partial<CharacterAttributes> = {}
  if (typeof r.family === 'string' && r.family.trim()) out.family = r.family
  if (finite(r.weight) && (r.weight as number) >= 1 && (r.weight as number) <= 1000) out.weight = r.weight as number
  if (typeof r.italic === 'boolean') out.italic = r.italic
  if (finite(r.size) && (r.size as number) > 0) out.size = r.size as number
  if (r.leading === 'auto' || (finite(r.leading) && (r.leading as number) >= 0)) out.leading = r.leading as number | 'auto'
  if (finite(r.tracking)) out.tracking = r.tracking as number
  if (KERNING.has(r.kerning as Kerning)) out.kerning = r.kerning as Kerning
  if (finite(r.baselineShift)) out.baselineShift = r.baselineShift as number
  if (finite(r.scaleX) && (r.scaleX as number) > 0) out.scaleX = r.scaleX as number
  if (finite(r.scaleY) && (r.scaleY as number) > 0) out.scaleY = r.scaleY as number
  if (CASES.has(r.case as TextCase)) out.case = r.case as TextCase
  if (POSITIONS.has(r.position as TextPosition)) out.position = r.position as TextPosition
  if (r.features && typeof r.features === 'object') {
    const f: Record<string, number> = {}
    for (const [k, v] of Object.entries(r.features as object)) if (/^[a-z0-9]{4}$/.test(k) && finite(v) && (v as number) >= 0) f[k] = v as number
    out.features = f
  }
  if (typeof r.language === 'string' && r.language) out.language = r.language
  if (r.color && typeof r.color === 'object') out.color = r.color as CreativeColor
  const o = r.object as Partial<InlineObject> | null | undefined
  if (o && typeof o === 'object' && typeof o.id === 'string' && [o.width, o.height, o.shift].every(finite) && o.width! >= 0 && o.height! >= 0) out.object = { id: o.id, width: o.width!, height: o.height!, shift: o.shift! }
  return out
}

export function cleanParagraphAttributes(raw: unknown): Partial<ParagraphAttributes> {
  if (!raw || typeof raw !== 'object') return {}
  const r = raw as Record<string, unknown>
  const out: Partial<ParagraphAttributes> = {}
  if (ALIGNS.has(r.align as ParagraphAlign)) out.align = r.align as ParagraphAlign
  for (const k of ['firstIndent', 'startIndent', 'endIndent', 'spaceBefore', 'spaceAfter'] as const) if (finite(r[k])) out[k] = r[k] as number
  if (typeof r.hyphenate === 'boolean') out.hyphenate = r.hyphenate
  if (r.composer === 'single' || r.composer === 'paragraph') out.composer = r.composer
  if (r.direction === 'ltr' || r.direction === 'rtl') out.direction = r.direction
  if (r.alignToGrid === 'none' || r.alignToGrid === 'first' || r.alignToGrid === 'all') out.alignToGrid = r.alignToGrid
  for (const k of ['wordSpacing', 'glyphScaling', 'letterSpacing'] as const) {
    const v = r[k]
    const least = k === 'letterSpacing' ? -1 : 0.1
    if (Array.isArray(v) && v.length === 3 && v.every(finite) && v[0] >= least && v[0] <= v[1] && v[1] <= v[2] && v[2] <= 10) out[k] = [v[0], v[1], v[2]]
  }
  for (const k of ['hyphenMinWord', 'hyphenMinBefore', 'hyphenMinAfter'] as const) if (finite(r[k])) out[k] = Math.min(25, Math.max(1, Math.round(r[k] as number)))
  for (const k of ['hyphenLimit', 'hyphenZone'] as const) if (finite(r[k])) out[k] = Math.max(0, r[k] as number)
  for (const k of ['opticalMargins', 'hyphenateCapitals'] as const) if (typeof r[k] === 'boolean') out[k] = r[k] as boolean
  for (const k of ['orphans', 'widows'] as const) if (finite(r[k])) out[k] = Math.min(50, Math.max(1, Math.round(r[k] as number)))
  for (const k of ['keepWithNext', 'keepTogether'] as const) if (typeof r[k] === 'boolean') out[k] = r[k] as boolean
  if (finite(r.across)) out.across = Math.min(MOST_ACROSS, Math.max(0, Math.round(r.across as number)))
  if (typeof r.endTab === 'string') out.endTab = r.endTab.slice(0, 4)
  if (STARTS.has(r.startsIn as ParagraphStart)) out.startsIn = r.startsIn as ParagraphStart
  return out
}

export function cleanTypeStyles(raw: unknown): TypeStyles {
  if (!raw || typeof raw !== 'object') return EMPTY_TYPE_STYLES
  const r = raw as { character?: unknown; paragraph?: unknown; hyphenation?: unknown }
  const words = r.hyphenation && typeof r.hyphenation === 'object' ? Object.entries(r.hyphenation).map(([l, list]) => [l, Array.isArray(list) ? list.filter((w): w is string => typeof w === 'string' && !!w) : []] as const).filter(([, list]) => list.length) : []
  const named = (s: unknown): s is { id: string; name: string; basedOn?: unknown } =>
    !!s && typeof s === 'object' && typeof (s as { id?: unknown }).id === 'string' && typeof (s as { name?: unknown }).name === 'string'
  const basedOn = (s: { basedOn?: unknown }) => (typeof s.basedOn === 'string' ? s.basedOn : null)
  const text = (s: object, key: 'group' | 'next') => {
    const v = (s as Record<string, unknown>)[key]
    return typeof v === 'string' && v ? { [key]: v } : {}
  }
  return {
    character: (Array.isArray(r.character) ? r.character : []).filter(named).map((s) => ({
      id: s.id,
      name: s.name,
      basedOn: basedOn(s),
      ...text(s, 'group'),
      attributes: cleanCharacterAttributes((s as { attributes?: unknown }).attributes),
    })),
    paragraph: (Array.isArray(r.paragraph) ? r.paragraph : []).filter(named).map((s) => ({
      id: s.id,
      name: s.name,
      basedOn: basedOn(s),
      ...text(s, 'group'),
      ...text(s, 'next'),
      paragraph: cleanParagraphAttributes((s as { paragraph?: unknown }).paragraph),
      character: cleanCharacterAttributes((s as { character?: unknown }).character),
    })),
    ...(words.length ? { hyphenation: Object.fromEntries(words) } : {}),
  }
}

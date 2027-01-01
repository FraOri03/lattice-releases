import { EMPTY_RECT, union, type Rect } from '../../../object/bounds'
import { createObject } from '../../../object/node'
import { applyToPoint, compose, invert, type Matrix } from '../../../object/transform'
import { convert, srgb, type CreativeColor } from '../../../services/color'
import { engineFor, spotTint, type ColorEngine } from '../../../services/colorManagement'
import type { FidelityNote } from '../../../services/exportPipeline'
import { gridAt } from '../../../services/icc'
import { creativeImages, decodeImage, type ImagePixels, type ImageStore } from '../../../services/images'
import { encodePng } from '../../../services/png'
import { latin1, nameOf, parseContent, PdfDocument, PdfReadError, PName, PStream, type PDict, type PObj } from '../../../services/pdf/pdfReader'
import { richFromPlain } from '../../../services/richText'
import type { GradientStop } from '../../../services/gradients'
import { geometryBounds, type PathGeometry } from '../geometry/path'
import { fillItem, solid, strokeItem, NONE } from '../model/appearance'
import { imageObject, pathObject, textObject } from '../model/document'
import type { AppearanceItem, BlendMode, GroupDomain, Paint, PatternArt, SpotUse, StrokeProps, TraceObject, TracePattern } from '../model/types'
import { paintBox } from '../render/paint'
import { PathBuilder } from './pathIn'
import { readFunction, type PdfFunction } from './pdfFunctions'
import { fidelityOf, type TraceImport } from './svgImport'

/**
 * PDF into a Trace drawing (26.12) — artwork, with a statement of what did
 * not come across as it was. An Illustrator file saved with PDF content (the
 * default) is a PDF, and comes in the same way.
 *
 * The page's content stream is interpreted: paths become paths in document
 * space, clipping becomes clipping groups, colours keep their kind — **CMYK
 * stays CMYK, a Separation stays its spot ink**, so a print file opens with
 * its numbers — axial and radial shadings become gradients, coloured tiling
 * patterns patterns, images placed images (a JPEG as the JPEG it was), form
 * XObjects their content, a transparency group a group with its opacity and
 * blend mode, a luminosity soft mask an opacity mask. Text becomes live text
 * in the font the file names, laid out again by Trace's engine — said,
 * because the positions are Trace's now.
 *
 * Said and left out: knockout groups, Type 3 text, text used as a clip,
 * annotations, images in codecs browsers do not read (JPEG 2000, JBIG2,
 * CCITT). Said and kept differently: DeviceN colours (as their alternate),
 * alpha soft masks (as luminosity ones). Encrypted files are refused.
 */

export interface PdfImportOptions {
  name: string
  parentId: string
  order: string
  /** 1-based page numbers; the first page when absent. */
  pages?: readonly number[]
  /** The first page's top-left corner in the document; later pages to its right. */
  at?: { x: number; y: number }
  images?: ImageStore
  /** The document's colour engine: what CMYK and Lab images are shown through. */
  engine?: ColorEngine
  /** A page's name in the reader's language — its group's, and its artboard's. */
  pageName?: (page: number) => string
}

export interface PdfImport extends TraceImport {
  /** Each imported page's box in the document — what artboards for them would be. */
  pages: { page: number; box: Rect; name: string }[]
}

export class PdfImportError extends Error {
  constructor(readonly reason: 'not-pdf' | 'encrypted' | 'damaged' | 'ai-without-pdf' | 'no-pages') {
    super(reason)
    this.name = 'PdfImportError'
  }
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]
const PAGE_GAP = 40
const BLENDS: Record<string, BlendMode> = {
  Normal: 'normal',
  Compatible: 'normal',
  Multiply: 'multiply',
  Screen: 'screen',
  Overlay: 'overlay',
  Darken: 'darken',
  Lighten: 'lighten',
  ColorDodge: 'color-dodge',
  ColorBurn: 'color-burn',
  HardLight: 'hard-light',
  SoftLight: 'soft-light',
  Difference: 'difference',
  Exclusion: 'exclusion',
  Hue: 'hue',
  Saturation: 'saturation',
  Color: 'color',
  Luminosity: 'luminosity',
}

/* ------------------------------------------------------------------ */
/* Colour spaces                                                       */
/* ------------------------------------------------------------------ */

type ColourSpace =
  | { kind: 'gray' | 'rgb' | 'cmyk' }
  | { kind: 'lab' }
  | { kind: 'separation'; name: string; alt: ColourSpace; fn: PdfFunction | null }
  | { kind: 'devicen'; names: string[]; alt: ColourSpace; fn: PdfFunction | null }
  | { kind: 'indexed'; base: ColourSpace; hival: number; lookup: Uint8Array }
  | { kind: 'pattern' }
  | { kind: 'unknown'; n: number }

function components(cs: ColourSpace): number {
  switch (cs.kind) {
    case 'gray':
    case 'separation':
    case 'indexed':
      return 1
    case 'rgb':
    case 'lab':
      return 3
    case 'cmyk':
      return 4
    case 'devicen':
      return cs.names.length
    case 'pattern':
      return 0
    case 'unknown':
      return cs.n
  }
}

interface Paintable {
  color: CreativeColor
  spot?: SpotUse
}

const GRAY: ColourSpace = { kind: 'gray' }

/** A colour in a colour space as a Trace colour: CMYK as CMYK, a spot ink as itself. Null for no paint (`None`). */
function colourOf(cs: ColourSpace, v: readonly number[], notes: Notes): Paintable | null {
  switch (cs.kind) {
    case 'gray':
      return { color: { space: 'gray', components: [1 - (v[0] ?? 0)], alpha: 1 } }
    case 'rgb':
      return { color: srgb(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0) }
    case 'cmyk':
      return { color: { space: 'cmyk', components: [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0, v[3] ?? 0], alpha: 1 } }
    case 'lab':
      return { color: { space: 'lab', components: [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0], alpha: 1 } }
    case 'indexed': {
      const n = components(cs.base)
      const i = Math.max(0, Math.min(cs.hival, Math.round(v[0] ?? 0)))
      const base = Array.from({ length: n }, (_, k) => (cs.lookup[i * n + k] ?? 0) / 255)
      return colourOf(cs.base, cs.base.kind === 'lab' ? [base[0] * 100, base[1] * 255 - 128, base[2] * 255 - 128] : base, notes)
    }
    case 'separation': {
      if (cs.name === 'None') return null
      const tint = Math.max(0, Math.min(1, v[0] ?? 0))
      const full = cs.fn ? cs.fn([1]) : [0, 0, 0, 1]
      const alt = colourOf(cs.alt, full, notes)?.color ?? { space: 'cmyk', components: [0, 0, 0, 1], alpha: 1 }
      // registration prints on every plate: kept as the process inks it is
      if (cs.name === 'All') {
        notes.add('registration', 'degrades')
        return { color: { space: 'cmyk', components: [tint, tint, tint, tint], alpha: 1 } }
      }
      const alternate = alt.space === 'cmyk' || alt.space === 'lab' ? alt : convert(alt, 'lab')
      return { color: spotTint(alternate, tint), spot: { name: cs.name, alternate, tint } }
    }
    case 'devicen': {
      notes.add('deviceN', 'degrades')
      const out = cs.fn ? cs.fn(v) : [0, 0, 0, 1]
      return colourOf(cs.alt, out, notes)
    }
    case 'pattern':
      return null
    case 'unknown':
      return { color: v.length >= 4 ? { space: 'cmyk', components: v.slice(0, 4), alpha: 1 } : v.length === 3 ? srgb(v[0], v[1], v[2]) : { space: 'gray', components: [1 - (v[0] ?? 0)], alpha: 1 } }
  }
}

class Notes {
  private readonly counts = new Map<string, { severity: 'degrades' | 'lost'; count: number }>()
  add(key: string, severity: 'degrades' | 'lost' = 'lost'): void {
    const c = this.counts.get(key)
    if (c) c.count++
    else this.counts.set(key, { severity, count: 1 })
  }
  list(): FidelityNote[] {
    return [...this.counts].map(([key, v]) => ({ key: `trace.import.note.${key}`, severity: v.severity, count: v.count }))
  }
}

/* ------------------------------------------------------------------ */
/* Fonts and text                                                      */
/* ------------------------------------------------------------------ */

interface FontInfo {
  twoByte: boolean
  type3: boolean
  /** Code → the text it stands for. */
  text(code: number): string
  /** Code → width in thousandths of an em. */
  width(code: number): number
  family: string
  weight: number
  italic: boolean
}

const WIN_ANSI_HIGH: Record<number, string> = {
  128: '€', 130: '‚', 131: 'ƒ', 132: '„', 133: '…', 134: '†', 135: '‡', 136: 'ˆ', 137: '‰', 138: 'Š', 139: '‹', 140: 'Œ', 142: 'Ž',
  145: '‘', 146: '’', 147: '“', 148: '”', 149: '•', 150: '–', 151: '—', 152: '˜', 153: '™', 154: 'š', 155: '›', 156: 'œ', 158: 'ž', 159: 'Ÿ',
}

const GLYPH_NAMES: Record<string, string> = {
  space: ' ', exclam: '!', quotedbl: '"', numbersign: '#', dollar: '$', percent: '%', ampersand: '&', quotesingle: "'", quoteright: '’', quoteleft: '‘',
  parenleft: '(', parenright: ')', asterisk: '*', plus: '+', comma: ',', hyphen: '-', minus: '−', period: '.', slash: '/', colon: ':', semicolon: ';',
  less: '<', equal: '=', greater: '>', question: '?', at: '@', bracketleft: '[', backslash: '\\', bracketright: ']', underscore: '_', braceleft: '{',
  bar: '|', braceright: '}', asciitilde: '~', endash: '–', emdash: '—', bullet: '•', ellipsis: '…', quotedblleft: '“', quotedblright: '”',
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', fi: 'fi', fl: 'fl', ff: 'ff', ffi: 'ffi', ffl: 'ffl',
  agrave: 'à', aacute: 'á', egrave: 'è', eacute: 'é', igrave: 'ì', iacute: 'í', ograve: 'ò', oacute: 'ó', ugrave: 'ù', uacute: 'ú', ccedilla: 'ç', ntilde: 'ñ',
  Agrave: 'À', Aacute: 'Á', Egrave: 'È', Eacute: 'É', Igrave: 'Ì', Ograve: 'Ò', Ugrave: 'Ù', degree: '°', copyright: '©', registered: '®', trademark: '™', Euro: '€',
}

function glyphText(name: string): string {
  if (GLYPH_NAMES[name]) return GLYPH_NAMES[name]
  if (/^[A-Za-z]$/.test(name)) return name
  const uni = /^uni([0-9A-F]{4})/.exec(name) ?? /^u([0-9A-F]{4,6})$/.exec(name)
  if (uni) return String.fromCodePoint(parseInt(uni[1], 16))
  return ''
}

/** A ToUnicode CMap: codes to text, with the code length its code space ranges set. */
function parseToUnicode(source: string): { map: Map<number, string>; twoByte: boolean } {
  const map = new Map<number, string>()
  const hexText = (h: string) => {
    let s = ''
    for (let i = 0; i + 3 < h.length + 1 && i < h.length; i += 4) s += String.fromCharCode(parseInt(h.slice(i, i + 4).padEnd(4, '0'), 16))
    return s
  }
  const twoByte = /<[0-9A-Fa-f]{4}>\s*<[0-9A-Fa-f]{4}>/.test(/begincodespacerange([\s\S]*?)endcodespacerange/.exec(source)?.[1] ?? '<0000> <FFFF>')
  for (const block of source.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]*)>/g)) map.set(parseInt(m[1], 16), hexText(m[2]))
  }
  for (const block of source.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(<[0-9A-Fa-f]*>|\[[^\]]*\])/g)) {
      const lo = parseInt(m[1], 16)
      const hi = parseInt(m[2], 16)
      if (hi - lo > 65535) continue
      if (m[3].startsWith('[')) {
        const items = [...m[3].matchAll(/<([0-9A-Fa-f]*)>/g)].map((x) => hexText(x[1]))
        for (let c = lo; c <= hi; c++) map.set(c, items[c - lo] ?? '')
      } else {
        const base = m[3].slice(1, -1)
        const first = hexText(base)
        for (let c = lo; c <= hi; c++) {
          const last = first.charCodeAt(first.length - 1) + (c - lo)
          map.set(c, first.slice(0, -1) + String.fromCharCode(last))
        }
      }
    }
  }
  return { map, twoByte }
}

/** A font's family, weight and slant from its PostScript name: `ABCDEF+Inter-SemiBoldItalic` → Inter, 600, italic. */
export function fontFromName(base: string): { family: string; weight: number; italic: boolean } {
  const name = base.replace(/^[A-Z]{6}\+/, '')
  const [familyPart, stylePart = ''] = name.split(/[-,]/)
  const style = `${stylePart} ${name}`.toLowerCase()
  const weight = /black|heavy/.test(style) ? 900 : /extrabold|ultrabold/.test(style) ? 800 : /semibold|demibold/.test(style) ? 600 : /bold/.test(style) ? 700 : /medium/.test(style) ? 500 : /extralight|ultralight/.test(style) ? 200 : /light/.test(style) ? 300 : /thin|hairline/.test(style) ? 100 : 400
  const family = familyPart
    .replace(/(PS|MT|Std|Pro|LT)$/g, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim()
  return { family: family || 'Inter', weight, italic: /italic|oblique/.test(style) }
}

/* ------------------------------------------------------------------ */
/* The interpreter                                                     */
/* ------------------------------------------------------------------ */

interface PaintState {
  cs: ColourSpace
  values: number[]
  pattern?: string
}

interface GState {
  ctm: Matrix
  fill: PaintState
  stroke: PaintState
  lineWidth: number
  cap: 0 | 1 | 2
  join: 0 | 1 | 2
  miterLimit: number
  dash: number[]
  dashPhase: number
  fillAlpha: number
  strokeAlpha: number
  blend: BlendMode
  overprintFill: boolean
  overprintStroke: boolean
  /** Where objects go: the page's group, or a clipping group opened in this state. */
  target: string
  font: FontInfo | null
  fontSize: number
  charSpacing: number
  wordSpacing: number
  hScale: number
  leading: number
  rise: number
  render: number
}

/**
 * A clip or a soft mask opened by the content: a Trace group the objects
 * after it go into, closed — its clip path or mask artwork added as its
 * topmost child — when the graphics state it was opened in is restored.
 */
interface Scope {
  group: string
  /** The state depth the scope belongs to: it closes when that state is restored. */
  depth: number
  clip?: { geometry: PathGeometry; rule: 'nonzero' | 'evenodd' }
  mask?: { form: PStream; ctm: Matrix; resources: PDict }
}

interface SoftMask {
  form: PStream
  invert: boolean
  clip: boolean
}

interface TextRun {
  text: string
  font: FontInfo
  size: number
  start: { x: number; y: number }
  dir: { x: number; y: number }
  end: { x: number; y: number }
  fill: Paintable | null
  alpha: number
  target: string
}

class PdfReader {
  readonly objects: TraceObject[] = []
  readonly patterns: TracePattern[] = []
  readonly notes = new Notes()
  bounds: Rect = EMPTY_RECT
  private readonly orders = new Map<string, number>()
  private readonly fonts = new Map<PDict, FontInfo>()
  private readonly spaces = new Map<unknown, ColourSpace>()
  private readonly patternIds = new Map<unknown, string>()
  private run: TextRun | null = null
  private readonly used = new Set<string>()

  constructor(
    readonly doc: PdfDocument,
    readonly images: ImageStore,
    readonly engine: ColorEngine,
  ) {}

  order(parentId: string): string {
    const n = this.orders.get(parentId) ?? 0
    this.orders.set(parentId, n + 1)
    return `a${String(n).padStart(6, '0')}`
  }

  group(parentId: string, name: string, domain: Omit<GroupDomain, 'type'>): string {
    const o = createObject({ name, parentId, order: this.order(parentId), domain: { type: 'trace.group' as const, ...domain } }) as TraceObject
    this.objects.push(o)
    return o.id
  }

  private push(o: TraceObject): void {
    this.objects.push(o)
    if (o.parentId) this.used.add(o.parentId)
  }

  /* -------------------------------------------------------------- */
  /* Resources                                                      */
  /* -------------------------------------------------------------- */

  async colourSpace(raw: PObj | undefined, resources: PDict, depth = 0): Promise<ColourSpace> {
    if (depth > 6) return GRAY
    const nameRef = nameOf(raw)
    if (nameRef) {
      if (nameRef === 'DeviceGray' || nameRef === 'G' || nameRef === 'CalGray') return GRAY
      if (nameRef === 'DeviceRGB' || nameRef === 'RGB' || nameRef === 'CalRGB') return { kind: 'rgb' }
      if (nameRef === 'DeviceCMYK' || nameRef === 'CMYK') return { kind: 'cmyk' }
      if (nameRef === 'Pattern') return { kind: 'pattern' }
      const named = (await this.doc.dict(resources.get('ColorSpace'))).get(nameRef)
      return named ? this.colourSpace(named, resources, depth + 1) : GRAY
    }
    const v = await this.doc.get(raw)
    if (this.spaces.has(v)) return this.spaces.get(v)!
    let cs: ColourSpace = GRAY
    if (Array.isArray(v)) {
      const kind = nameOf(v[0])
      if (kind === 'ICCBased') {
        const stream = await this.doc.get(v[1])
        const n = stream instanceof PStream ? Number(await this.doc.get(stream.dict.get('N'))) : 3
        cs = n === 4 ? { kind: 'cmyk' } : n === 1 ? GRAY : { kind: 'rgb' }
      } else if (kind === 'CalRGB') cs = { kind: 'rgb' }
      else if (kind === 'CalGray') cs = GRAY
      else if (kind === 'Lab') cs = { kind: 'lab' }
      else if (kind === 'Separation') {
        const name = nameOf(await this.doc.get(v[1])) ?? 'Spot'
        cs = { kind: 'separation', name, alt: await this.colourSpace(v[2], resources, depth + 1), fn: await readFunction(this.doc, v[3]) }
      } else if (kind === 'DeviceN') {
        const names = ((await this.doc.get(v[1])) as PObj[] | null ?? []).map((n) => nameOf(n) ?? '')
        cs = { kind: 'devicen', names, alt: await this.colourSpace(v[2], resources, depth + 1), fn: await readFunction(this.doc, v[3]) }
      } else if (kind === 'Indexed' || kind === 'I') {
        const base = await this.colourSpace(v[1], resources, depth + 1)
        const hival = Number(await this.doc.get(v[2]))
        const lk = await this.doc.get(v[3])
        const lookup = lk instanceof PStream ? await this.doc.decode(lk) : lk instanceof Uint8Array ? lk : new Uint8Array(0)
        cs = { kind: 'indexed', base, hival, lookup }
      } else if (kind === 'Pattern') cs = { kind: 'pattern' }
      else cs = await this.colourSpace(v[0], resources, depth + 1)
    }
    this.spaces.set(v, cs)
    return cs
  }

  async font(raw: PObj | undefined): Promise<FontInfo | null> {
    const dict = await this.doc.dict(raw)
    if (!dict.size) return null
    const hit = this.fonts.get(dict)
    if (hit) return hit
    const subtype = nameOf(dict.get('Subtype'))
    const base = nameOf(dict.get('BaseFont')) ?? 'Inter'
    const { family, weight, italic } = fontFromName(base)
    let toUnicode: { map: Map<number, string>; twoByte: boolean } | null = null
    const tu = await this.doc.get(dict.get('ToUnicode'))
    if (tu instanceof PStream) toUnicode = parseToUnicode(latin1(await this.doc.decode(tu)))
    let info: FontInfo
    if (subtype === 'Type0') {
      const kids = (await this.doc.get(dict.get('DescendantFonts'))) as PObj[] | null
      const cid = await this.doc.dict(kids?.[0])
      const dw = Number(await this.doc.get(cid.get('DW'))) || 1000
      const widths = new Map<number, number>()
      const w = (await this.doc.get(cid.get('W'))) as PObj[] | null
      if (Array.isArray(w)) {
        for (let i = 0; i < w.length; ) {
          const first = Number(await this.doc.get(w[i]))
          const next = await this.doc.get(w[i + 1])
          if (Array.isArray(next)) {
            for (let k = 0; k < next.length; k++) widths.set(first + k, Number(await this.doc.get(next[k])))
            i += 2
          } else {
            const last = Number(next)
            const width = Number(await this.doc.get(w[i + 2]))
            for (let c = first; c <= last && c - first < 65536; c++) widths.set(c, width)
            i += 3
          }
        }
      }
      info = { twoByte: true, type3: false, text: (c) => toUnicode?.map.get(c) ?? '', width: (c) => widths.get(c) ?? dw, family, weight, italic }
    } else {
      const first = Number(await this.doc.get(dict.get('FirstChar'))) || 0
      const widths = await this.doc.numbers(dict.get('Widths'))
      const enc = await this.doc.get(dict.get('Encoding'))
      const differences = new Map<number, string>()
      if (enc instanceof Map) {
        const diffs = (await this.doc.get(enc.get('Differences'))) as PObj[] | null
        let code = 0
        for (const d of Array.isArray(diffs) ? diffs : []) {
          if (typeof d === 'number') code = d
          else {
            const n = nameOf(d)
            if (n) differences.set(code++, glyphText(n))
          }
        }
      }
      const text = (c: number) => {
        const t = toUnicode?.map.get(c)
        if (t !== undefined) return t
        const d = differences.get(c)
        if (d !== undefined) return d
        if (c >= 128 && c < 160) return WIN_ANSI_HIGH[c] ?? ''
        return c >= 32 ? String.fromCharCode(c) : ''
      }
      info = { twoByte: false, type3: subtype === 'Type3', text, width: (c) => widths[c - first] ?? 500, family, weight, italic }
    }
    this.fonts.set(dict, info)
    return info
  }

  /* -------------------------------------------------------------- */
  /* Paint                                                          */
  /* -------------------------------------------------------------- */

  async paintOf(p: PaintState, resources: PDict, base: Matrix, geometry: PathGeometry): Promise<{ paint: Paint; spot?: SpotUse } | null> {
    if (p.cs.kind === 'pattern') {
      if (!p.pattern) return null
      const pat = await this.doc.get((await this.doc.dict(resources.get('Pattern'))).get(p.pattern))
      const dict = pat instanceof PStream ? pat.dict : pat instanceof Map ? pat : null
      if (!dict) return null
      const matrix = dict.has('Matrix') ? ((await this.doc.numbers(dict.get('Matrix'))) as unknown as Matrix) : IDENTITY
      const type = Number(await this.doc.get(dict.get('PatternType')))
      if (type === 2) {
        const g = await this.shadingPaint(await this.doc.get(dict.get('Shading')), resources, compose(base, matrix), geometry)
        return g ? { paint: g } : null
      }
      if (type === 1 && pat instanceof PStream) {
        const id = await this.tilingPattern(pat, resources)
        if (!id) return null
        return { paint: { type: 'pattern', patternId: id, transform: compose(base, matrix) } }
      }
      return null
    }
    const c = colourOf(p.cs, p.values, this.notes)
    if (!c) return null
    return { paint: c.spot ? { type: 'solid', color: c.color, spot: c.spot } : solid(c.color), spot: c.spot }
  }

  /** An axial or radial shading as a Trace gradient over `geometry`, its colours sampled along its function. */
  async shadingPaint(raw: PObj | undefined, resources: PDict, toDoc: Matrix, geometry: PathGeometry): Promise<Paint | null> {
    const dict = await this.doc.dict(raw)
    const type = Number(await this.doc.get(dict.get('ShadingType')))
    if (type !== 2 && type !== 3) {
      this.notes.add('shadings')
      return null
    }
    const cs = await this.colourSpace(dict.get('ColorSpace'), resources)
    const fn = await readFunction(this.doc, dict.get('Function'))
    if (!fn) {
      this.notes.add('shadings')
      return null
    }
    const coords = await this.doc.numbers(dict.get('Coords'))
    const domain = dict.has('Domain') ? await this.doc.numbers(dict.get('Domain')) : [0, 1]
    const extend = dict.has('Extend') ? ((await this.doc.get(dict.get('Extend'))) as boolean[]) : [false, false]
    if (!extend[0] || !extend[1]) this.notes.add('shadingExtend', 'degrades')
    const stops: GradientStop[] = []
    const N = 17
    for (let i = 0; i < N; i++) {
      const t = i / (N - 1)
      const c = colourOf(cs, fn([domain[0] + t * (domain[1] - domain[0])]), this.notes)
      if (c) stops.push({ offset: t, color: c.color })
    }
    if (stops.length < 2) return null
    const toUnit = invert(paintBox(geometry))
    if (!toUnit) return null
    const P = (x: number, y: number) => applyToPoint(compose(toUnit, toDoc), { x, y })
    if (type === 2) {
      const [x0, y0, x1, y1] = coords
      return { type: 'gradient', gradient: { kind: 'linear', stops, interpolation: 'srgb', angle: 0 }, origin: P(x0, y0), end: P(x1, y1), cross: P(x0 - (y1 - y0), y0 + (x1 - x0)) }
    }
    const [x0, y0, r0, x1, y1, r1] = coords
    if (r0 > 1e-6 || Math.hypot(x1 - x0, y1 - y0) > 1e-6) this.notes.add('shadingRadial', 'degrades')
    return { type: 'gradient', gradient: { kind: 'radial', stops, interpolation: 'srgb', angle: 0 }, origin: P(x1, y1), end: P(x1 + r1, y1), cross: P(x1, y1 + r1) }
  }

  /** A coloured tiling pattern as a Trace pattern: its cell's paths, painted in solid colours. */
  async tilingPattern(stream: PStream, resources: PDict): Promise<string | null> {
    const known = this.patternIds.get(stream)
    if (known) return known
    if (Number(await this.doc.get(stream.dict.get('PaintType'))) !== 1) {
      this.notes.add('patterns')
      return null
    }
    const xStep = Math.abs(Number(await this.doc.get(stream.dict.get('XStep'))))
    const yStep = Math.abs(Number(await this.doc.get(stream.dict.get('YStep'))))
    if (!(xStep > 0) || !(yStep > 0)) return null
    const cellResources = stream.dict.has('Resources') ? await this.doc.dict(stream.dict.get('Resources')) : resources
    // the cell's content, interpreted into a scratch reader: its paths become the pattern's art
    const scratch = new PdfReader(this.doc, this.images, this.engine)
    const root = scratch.group('', 'cell', { appearance: null })
    // pattern space is y-up like the page; the art is flipped into Trace's y-down pattern space
    await scratch.content(await this.doc.decode(stream), cellResources, [1, 0, 0, -1, 0, yStep], root, 0)
    const art: PatternArt[] = []
    for (const o of scratch.objects) {
      if (o.domain.type !== 'trace.path') continue
      const items = o.domain.appearance.items.filter((i) => i.paint.type === 'solid')
      if (items.length) art.push({ geometry: o.domain.geometry, fillRule: o.domain.fillRule, appearance: { items, opacity: 1, blend: 'normal' }, transform: IDENTITY })
    }
    if (!art.length) {
      this.notes.add('patterns')
      return null
    }
    const id = `pdf-pattern-${this.patterns.length + 1}-${Math.random().toString(36).slice(2, 7)}`
    this.patterns.push({ id, name: 'Pattern', width: xStep, height: yStep, tiling: 'grid', art })
    this.patternIds.set(stream, id)
    return id
  }

  /* -------------------------------------------------------------- */
  /* Images                                                         */
  /* -------------------------------------------------------------- */

  async image(source: PStream | { dict: PDict; data: Uint8Array }, resources: PDict, g: GState): Promise<void> {
    let stream: PStream
    if (source instanceof PStream) stream = source
    else {
      // an inline image's abbreviated keys and filter names, as a stream's
      const ABBR: Record<string, string> = { AHx: 'ASCIIHexDecode', A85: 'ASCII85Decode', Fl: 'FlateDecode', RL: 'RunLengthDecode', DCT: 'DCTDecode', CCF: 'CCITTFaxDecode', LZW: 'LZWDecode' }
      const dict: PDict = new Map(source.dict)
      const f = source.dict.get('Filter') ?? source.dict.get('F')
      const names = (Array.isArray(f) ? f : f ? [f] : []).map((x) => nameOf(x as PObj) ?? '')
      if (names.length) dict.set('Filter', names.map((n) => new PName(ABBR[n] ?? n)))
      const dp = source.dict.get('DecodeParms') ?? source.dict.get('DP')
      if (dp) dict.set('DecodeParms', dp)
      stream = new PStream(dict, source.data)
    }
    const d = stream.dict
    const get = async (k: string, short: string) => this.doc.get(d.get(k) ?? d.get(short))
    const width = Number(await get('Width', 'W'))
    const height = Number(await get('Height', 'H'))
    if (!(width > 0) || !(height > 0)) return
    const filters = await get('Filter', 'F')
    const list = (Array.isArray(filters) ? filters : filters ? [filters] : []).map((f) => nameOf(f as PObj) ?? '')
    const codec = list.find((f) => ['DCTDecode', 'DCT', 'JPXDecode', 'JBIG2Decode', 'CCITTFaxDecode', 'CCF'].includes(f))
    if (codec && codec !== 'DCTDecode' && codec !== 'DCT') {
      this.notes.add('imageCodecs')
      return
    }
    let data: Uint8Array
    try {
      data = await this.doc.decode(stream)
    } catch {
      this.notes.add('imageCodecs')
      return
    }
    const imageMask = (await get('ImageMask', 'IM')) === true
    const smaskRaw = d.get('SMask')
    const smask = smaskRaw ? await this.doc.get(smaskRaw) : null
    let stored: { blobId: string; mimeType: string; width: number; height: number } | null = null
    try {
      if (codec && !smask && !d.has('Decode') && !imageMask) {
        // a JPEG, as the JPEG it was
        stored = await this.images.put(data, 'image/jpeg')
      } else {
        const px = codec ? await decodeImage(data, 'image/jpeg') : await this.rawPixels(data, d, width, height, resources, imageMask, g)
        if (!px) return
        if (smask instanceof PStream) await this.applySoftMask(px, smask)
        stored = await this.images.put(await encodePng(new Uint8Array(px.data.buffer, px.data.byteOffset, px.data.byteLength), px.width, px.height, { srgb: true }), 'image/png')
      }
    } catch {
      this.notes.add('imageCodecs')
      return
    }
    // the image's unit square, row one at its top, into document space
    const transform = compose(g.ctm, [1 / stored.width, 0, 0, -1 / stored.height, 0, 1])
    const o = imageObject({ name: 'Image', parentId: g.target, order: this.order(g.target), source: { kind: 'embedded', blobId: stored.blobId }, fileName: 'image', mimeType: stored.mimeType, pixelWidth: stored.width, pixelHeight: stored.height, transform })
    if (o.domain.type === 'trace.image' && (g.fillAlpha < 1 || g.blend !== 'normal')) o.domain.appearance = { items: [], opacity: g.fillAlpha, blend: g.blend }
    this.push(o)
    const corners = [[0, 0], [stored.width, 0], [0, stored.height], [stored.width, stored.height]].map(([x, y]) => applyToPoint(transform, { x, y }))
    const xs = corners.map((c) => c.x)
    const ys = corners.map((c) => c.y)
    this.bounds = union(this.bounds, { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) })
  }

  /** Uncompressed samples to sRGB pixels, through the image's colour space and decode array. */
  async rawPixels(data: Uint8Array, d: PDict, width: number, height: number, resources: PDict, imageMask: boolean, g: GState): Promise<ImagePixels | null> {
    const bpc = imageMask ? 1 : Number(await this.doc.get(d.get('BitsPerComponent') ?? d.get('BPC'))) || 8
    const cs = imageMask ? GRAY : await this.colourSpace(d.get('ColorSpace') ?? d.get('CS'), resources)
    const n = components(cs) || 1
    const decode = d.has('Decode') || d.has('D') ? await this.doc.numbers(d.get('Decode') ?? d.get('D')) : null
    const max = Math.pow(2, bpc) - 1
    const rowBits = width * n * bpc
    const rowBytes = Math.ceil(rowBits / 8)
    const out = new Uint8ClampedArray(width * height * 4)
    const sample = (row: number, index: number) => {
      const bit = index * bpc
      if (bpc === 8) return data[row * rowBytes + index] ?? 0
      if (bpc === 16) return ((data[row * rowBytes + index * 2] ?? 0) << 8) | (data[row * rowBytes + index * 2 + 1] ?? 0)
      const byte = data[row * rowBytes + (bit >> 3)] ?? 0
      return (byte >> (8 - bpc - (bit & 7))) & max
    }
    const fill = imageMask ? colourOf(g.fill.cs, g.fill.values, this.notes) : null
    const fillRgb = fill ? this.engine.display(fill.color) : null
    const cmykGrid = cs.kind === 'cmyk' ? this.engine.cmykDisplayGrid() : null
    if (cs.kind === 'cmyk' && !cmykGrid) this.notes.add('cmykImages', 'degrades')
    else if (cs.kind === 'cmyk') this.notes.add('cmykImages', 'degrades')
    const cache = new Map<string, number[]>()
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const vals: number[] = []
        for (let k = 0; k < n; k++) {
          let v = sample(y, x * n + k) / max
          if (decode) v = (decode[2 * k] ?? 0) + v * ((decode[2 * k + 1] ?? 1) - (decode[2 * k] ?? 0))
          vals.push(v)
        }
        const o = (y * width + x) * 4
        if (imageMask) {
          // a stencil: 0 paints the fill colour (unless decoded the other way), 1 leaves the page
          const paints = vals[0] < 0.5
          out.set(paints && fillRgb ? [fillRgb.r * 255, fillRgb.g * 255, fillRgb.b * 255, 255] : [0, 0, 0, 0], o)
          continue
        }
        let rgb: number[]
        if (cs.kind === 'rgb') rgb = vals
        else if (cs.kind === 'gray') rgb = [vals[0], vals[0], vals[0]]
        else if (cs.kind === 'cmyk' && cmykGrid) rgb = gridAt(cmykGrid, vals)
        else {
          const key = vals.join(',')
          let hit = cache.get(key)
          if (!hit) {
            const c = colourOf(cs, cs.kind === 'indexed' ? [vals[0] * max] : vals, this.notes)
            const dc = c ? this.engine.display(c.color) : { r: 0, g: 0, b: 0 }
            hit = [dc.r, dc.g, dc.b]
            if (cache.size < 65536) cache.set(key, hit)
          }
          rgb = hit
        }
        out.set([rgb[0] * 255, rgb[1] * 255, rgb[2] * 255, 255], o)
      }
    }
    return { width, height, data: out }
  }

  async applySoftMask(px: ImagePixels, smask: PStream): Promise<void> {
    const w = Number(await this.doc.get(smask.dict.get('Width')))
    const h = Number(await this.doc.get(smask.dict.get('Height')))
    const bpc = Number(await this.doc.get(smask.dict.get('BitsPerComponent'))) || 8
    let data: Uint8Array
    try {
      data = await this.doc.decode(smask)
    } catch {
      return
    }
    if (bpc !== 8 || !(w > 0) || !(h > 0)) return
    const pd = px.data as Uint8ClampedArray
    for (let y = 0; y < px.height; y++) {
      for (let x = 0; x < px.width; x++) {
        const sx = Math.min(w - 1, Math.floor((x * w) / px.width))
        const sy = Math.min(h - 1, Math.floor((y * h) / px.height))
        pd[(y * px.width + x) * 4 + 3] = data[sy * w + sx] ?? 255
      }
    }
  }

  /* -------------------------------------------------------------- */
  /* Text                                                           */
  /* -------------------------------------------------------------- */

  /** A glyph shown: appended to the line being read, or the start of another. */
  glyph(g: GState, tm: Matrix, code: number, advance: number): void {
    const font = g.font!
    const trm = compose(g.ctm, compose(tm, [g.fontSize * g.hScale, 0, 0, g.fontSize, 0, g.rise]))
    const origin = applyToPoint(trm, { x: 0, y: 0 })
    const along = { x: trm[0], y: trm[1] }
    const len = Math.hypot(along.x, along.y) || 1
    const dir = { x: along.x / len, y: along.y / len }
    const size = Math.hypot(trm[2], trm[3])
    const end = applyToPoint(g.ctm, applyToPoint(tm, { x: advance, y: 0 }))
    const text = font.text(code)
    const fill = colourOf(g.fill.cs, g.fill.values, this.notes)
    const r = this.run
    const same =
      r &&
      r.font === font &&
      Math.abs(r.size - size) < 0.01 * size &&
      r.target === g.target &&
      JSON.stringify(r.fill) === JSON.stringify(fill) &&
      Math.abs(r.dir.x - dir.x) < 1e-3 &&
      Math.abs(r.dir.y - dir.y) < 1e-3
    if (same) {
      const gap = (origin.x - r!.end.x) * dir.x + (origin.y - r!.end.y) * dir.y
      const off = Math.abs((origin.x - r!.end.x) * -dir.y + (origin.y - r!.end.y) * dir.x)
      if (off < 0.2 * size && gap > -0.5 * size && gap < 1.5 * size) {
        if (gap > 0.2 * size && !r!.text.endsWith(' ') && text !== ' ') r!.text += ' '
        r!.text += text
        r!.end = end
        return
      }
    }
    this.flushText()
    this.run = { text, font, size, start: origin, dir, end, fill, alpha: g.fillAlpha, target: g.target }
  }

  flushText(): void {
    const r = this.run
    this.run = null
    if (!r || !r.text.trim()) return
    this.notes.add('textReset', 'degrades')
    const o = textObject({
      name: r.text.trim().slice(0, 32),
      parentId: r.target,
      order: this.order(r.target),
      kind: 'point',
      content: richFromPlain(r.text.replace(/\s+$/, ''), { family: r.font.family, size: r.size, weight: r.font.weight, italic: r.font.italic }),
      // the baseline's direction, as a rotation (no negative zeros in a stored transform)
      transform: [r.dir.x + 0, r.dir.y + 0, -r.dir.y + 0, r.dir.x + 0, r.start.x, r.start.y],
      appearance: { items: r.fill ? [fillItem(r.fill.spot ? { type: 'solid', color: r.fill.color, spot: r.fill.spot } : solid(r.fill.color))] : [], opacity: r.alpha, blend: 'normal' },
    })
    this.push(o)
    this.bounds = union(this.bounds, { x: r.start.x, y: r.start.y - r.size, width: Math.max(1, Math.hypot(r.end.x - r.start.x, r.end.y - r.start.y)), height: r.size * 1.2 })
  }

  /* -------------------------------------------------------------- */
  /* Content                                                        */
  /* -------------------------------------------------------------- */

  /** Interpret a content stream into objects under `target`. */
  async content(data: Uint8Array, resources: PDict, ctm: Matrix, target: string, depth: number, base?: Matrix, inherit?: GState): Promise<void> {
    if (depth > 12) return
    const ops = parseContent(data)
    const initial: GState = inherit ? { ...inherit, ctm, target } : {
      ctm,
      fill: { cs: GRAY, values: [0] },
      stroke: { cs: GRAY, values: [0] },
      lineWidth: 1,
      cap: 0,
      join: 0,
      miterLimit: 10,
      dash: [],
      dashPhase: 0,
      fillAlpha: 1,
      strokeAlpha: 1,
      blend: 'normal',
      overprintFill: false,
      overprintStroke: false,
      target,
      font: null,
      fontSize: 12,
      charSpacing: 0,
      wordSpacing: 0,
      hScale: 1,
      leading: 0,
      rise: 0,
      render: 0,
    }
    // the space a pattern's matrix is relative to: the page's default space
    const patternBase = base ?? ctm
    let g = initial
    const stack: GState[] = []
    const clips: Scope[] = []
    // a path is built in the CTM in force when it starts: PDF forbids changing it mid-path
    let current: PathBuilder | null = null
    const path = () => (current ??= new PathBuilder(g.ctm))
    let pendingClip: 'nonzero' | 'evenodd' | null = null
    let tm: Matrix = IDENTITY
    let tlm: Matrix = IDENTITY
    const num = (v: PObj | undefined) => Number(v ?? 0)
    const closeClips = async (toDepth: number) => {
      while (clips.length && clips[clips.length - 1].depth > toDepth) {
        const c = clips.pop()!
        this.flushText()
        if (!this.used.has(c.group)) {
          // a clip or a mask around nothing: its group goes
          const i = this.objects.findIndex((o) => o.id === c.group)
          if (i >= 0) this.objects.splice(i, 1)
          continue
        }
        if (c.clip) this.push(pathObject({ name: 'Clipping path', parentId: c.group, order: this.order(c.group), geometry: c.clip.geometry, fillRule: c.clip.rule, appearance: { items: [fillItem(NONE)], opacity: 1, blend: 'normal' } }))
        if (c.mask) {
          // the mask's artwork: its group's content, drawn where the mask was set
          const art = this.group(c.group, 'Mask', { appearance: null })
          const formMatrix = c.mask.form.dict.has('Matrix') ? ((await this.doc.numbers(c.mask.form.dict.get('Matrix'))) as unknown as Matrix) : IDENTITY
          const res = c.mask.form.dict.has('Resources') ? await this.doc.dict(c.mask.form.dict.get('Resources')) : c.mask.resources
          await this.content(await this.doc.decode(c.mask.form), res, compose(c.mask.ctm, formMatrix), art, depth + 1)
          this.used.add(c.group)
        }
      }
    }
    for (const op of ops) {
      const a = op.args
      switch (op.op) {
        case 'q':
          stack.push(g)
          g = { ...g }
          break
        case 'Q':
          if (stack.length) {
            await closeClips(stack.length - 1)
            g = stack.pop()!
          }
          break
        case 'cm':
          g = { ...g, ctm: compose(g.ctm, a.map(num) as unknown as Matrix) }
          break
        case 'w':
          g.lineWidth = num(a[0])
          break
        case 'J':
          g.cap = Math.max(0, Math.min(2, num(a[0]))) as 0 | 1 | 2
          break
        case 'j':
          g.join = Math.max(0, Math.min(2, num(a[0]))) as 0 | 1 | 2
          break
        case 'M':
          g.miterLimit = num(a[0])
          break
        case 'd':
          g.dash = Array.isArray(a[0]) ? (a[0] as PObj[]).map(num) : []
          g.dashPhase = num(a[1])
          break
        case 'gs': {
          const mask = await this.extGState(g, nameOf(a[0]), resources)
          if (mask === 'none') await closeClips(stack.length - 1)
          else if (mask) {
            // a soft mask: what follows goes into an opacity mask group, its artwork added when it ends
            this.flushText()
            const group = this.group(g.target, 'Opacity mask', { appearance: null, mask: { invert: mask.invert, clip: mask.clip, linked: true } })
            this.used.add(g.target)
            clips.push({ group, depth: stack.length, mask: { form: mask.form, ctm: g.ctm, resources } })
            g.target = group
          }
          break
        }
        // colour
        case 'g':
          g.fill = { cs: GRAY, values: [num(a[0])] }
          break
        case 'G':
          g.stroke = { cs: GRAY, values: [num(a[0])] }
          break
        case 'rg':
          g.fill = { cs: { kind: 'rgb' }, values: a.map(num) }
          break
        case 'RG':
          g.stroke = { cs: { kind: 'rgb' }, values: a.map(num) }
          break
        case 'k':
          g.fill = { cs: { kind: 'cmyk' }, values: a.map(num) }
          break
        case 'K':
          g.stroke = { cs: { kind: 'cmyk' }, values: a.map(num) }
          break
        case 'cs':
        case 'CS': {
          const cs = await this.colourSpace(a[0], resources)
          const initialValues = cs.kind === 'cmyk' ? [0, 0, 0, 1] : cs.kind === 'separation' ? [1] : cs.kind === 'devicen' ? cs.names.map(() => 1) : cs.kind === 'rgb' || cs.kind === 'lab' ? [0, 0, 0] : [0]
          if (op.op === 'cs') g.fill = { cs, values: initialValues }
          else g.stroke = { cs, values: initialValues }
          break
        }
        case 'sc':
        case 'scn':
        case 'SC':
        case 'SCN': {
          const p = op.op.startsWith('s') ? g.fill : g.stroke
          const patternName = nameOf(a[a.length - 1])
          const next: PaintState = { cs: p.cs, values: a.filter((x) => typeof x === 'number').map(num), ...(patternName ? { pattern: patternName } : {}) }
          if (op.op.startsWith('s')) g.fill = next
          else g.stroke = next
          break
        }
        // path construction
        case 'm':
          path().moveTo(num(a[0]), num(a[1]))
          break
        case 'l':
          path().lineTo(num(a[0]), num(a[1]))
          break
        case 'c':
          path().curveTo(num(a[0]), num(a[1]), num(a[2]), num(a[3]), num(a[4]), num(a[5]))
          break
        case 'v': {
          const p0 = path().position
          path().curveTo(p0.x, p0.y, num(a[0]), num(a[1]), num(a[2]), num(a[3]))
          break
        }
        case 'y':
          path().curveTo(num(a[0]), num(a[1]), num(a[2]), num(a[3]), num(a[2]), num(a[3]))
          break
        case 'h':
          path().close()
          break
        case 're':
          path().rect(num(a[0]), num(a[1]), num(a[2]), num(a[3]))
          break
        case 'W':
        case 'W*':
          pendingClip = op.op === 'W*' ? 'evenodd' : 'nonzero'
          break
        case 'f':
        case 'F':
        case 'f*':
        case 'S':
        case 's':
        case 'B':
        case 'B*':
        case 'b':
        case 'b*':
        case 'n': {
          if (op.op === 's' || op.op === 'b' || op.op === 'b*') path().close()
          const geometry = path().geometry()
          current = null
          if (geometry.subpaths.length && op.op !== 'n') {
            const fillRule = op.op.endsWith('*') ? 'evenodd' : 'nonzero'
            const fills = op.op !== 'S' && op.op !== 's'
            const strokes = op.op === 'S' || op.op === 's' || op.op.startsWith('B') || op.op.startsWith('b')
            await this.paintPath(geometry, fillRule, fills, strokes, g, resources, patternBase)
          }
          if (pendingClip && geometry.subpaths.length) {
            this.flushText()
            if (!this.coversPage(geometry)) {
              const group = this.group(g.target, 'Clip group', { appearance: null, clip: true })
              this.used.add(g.target)
              clips.push({ group, clip: { geometry, rule: pendingClip }, depth: stack.length })
              g.target = group
            }
          }
          pendingClip = null
          break
        }
        case 'sh': {
          const clip = [...clips].reverse().find((c) => c.clip)?.clip
          const geometry = clip?.geometry
          if (!clip || !geometry) {
            this.notes.add('shadings')
            break
          }
          const shading = (await this.doc.dict(resources.get('Shading'))).get(nameOf(a[0]) ?? '')
          const paint = await this.shadingPaint(shading, resources, g.ctm, geometry)
          if (paint) {
            this.push(pathObject({ name: 'Shading', parentId: g.target, order: this.order(g.target), geometry, fillRule: clip.rule, appearance: { items: [fillItem(paint)], opacity: g.fillAlpha, blend: g.blend } }))
            this.bounds = union(this.bounds, geometryBounds(geometry))
          }
          break
        }
        case 'Do': {
          this.flushText()
          const x = await this.doc.get((await this.doc.dict(resources.get('XObject'))).get(nameOf(a[0]) ?? ''))
          if (!(x instanceof PStream)) break
          const sub = nameOf(x.dict.get('Subtype'))
          if (sub === 'Image') await this.image(x, resources, g)
          else if (sub === 'Form') await this.form(x, resources, g, depth, patternBase)
          break
        }
        case 'BI': {
          const dict = a[0] instanceof Map ? (a[0] as PDict) : new Map()
          const bytes = a[1] instanceof Uint8Array ? a[1] : new Uint8Array(0)
          await this.image({ dict, data: bytes }, resources, g)
          break
        }
        // text
        case 'BT':
          tm = tlm = IDENTITY
          break
        case 'ET':
          break
        case 'Tf':
          g.font = await this.font((await this.doc.dict(resources.get('Font'))).get(nameOf(a[0]) ?? ''))
          g.fontSize = num(a[1])
          if (g.font?.type3) this.notes.add('type3Text')
          break
        case 'Tc':
          g.charSpacing = num(a[0])
          break
        case 'Tw':
          g.wordSpacing = num(a[0])
          break
        case 'Tz':
          g.hScale = num(a[0]) / 100
          break
        case 'TL':
          g.leading = num(a[0])
          break
        case 'Ts':
          g.rise = num(a[0])
          break
        case 'Tr':
          g.render = num(a[0])
          if (g.render >= 4) this.notes.add('textClip')
          break
        case 'Td':
        case 'TD':
          if (op.op === 'TD') g.leading = -num(a[1])
          tlm = compose(tlm, [1, 0, 0, 1, num(a[0]), num(a[1])])
          tm = tlm
          break
        case 'Tm':
          tlm = tm = a.map(num) as unknown as Matrix
          break
        case 'T*':
          tlm = compose(tlm, [1, 0, 0, 1, 0, -g.leading])
          tm = tlm
          break
        case "'":
        case '"':
        case 'Tj':
        case 'TJ': {
          if (op.op === "'" || op.op === '"') {
            if (op.op === '"') {
              g.wordSpacing = num(a[0])
              g.charSpacing = num(a[1])
            }
            tlm = compose(tlm, [1, 0, 0, 1, 0, -g.leading])
            tm = tlm
          }
          const font = g.font
          if (!font || font.type3 || g.render === 3 || g.render === 7) break
          const items: PObj[] = op.op === 'TJ' ? (Array.isArray(a[0]) ? (a[0] as PObj[]) : []) : [a[a.length - 1]]
          for (const item of items) {
            if (typeof item === 'number') {
              tm = compose(tm, [1, 0, 0, 1, (-item / 1000) * g.fontSize * g.hScale, 0])
              continue
            }
            if (!(item instanceof Uint8Array)) continue
            const step = font.twoByte ? 2 : 1
            for (let i = 0; i + step - 1 < item.length; i += step) {
              const code = font.twoByte ? (item[i] << 8) | item[i + 1] : item[i]
              const w = (font.width(code) / 1000) * g.fontSize
              const tx = (w + g.charSpacing + (!font.twoByte && code === 32 ? g.wordSpacing : 0)) * g.hScale
              this.glyph(g, tm, code, tx)
              tm = compose(tm, [1, 0, 0, 1, tx, 0])
            }
          }
          break
        }
        default:
          break
      }
    }
    this.flushText()
    await closeClips(-1)
  }

  /** A clip that holds the whole page clips nothing: a page's own box, as many files begin. */
  private coversPage(geometry: PathGeometry): boolean {
    if (geometry.subpaths.length !== 1) return false
    const b = geometryBounds(geometry)
    return this.pageBox !== null && b.x <= this.pageBox.x + 0.5 && b.y <= this.pageBox.y + 0.5 && b.x + b.width >= this.pageBox.x + this.pageBox.width - 0.5 && b.y + b.height >= this.pageBox.y + this.pageBox.height - 0.5 && geometry.subpaths[0].pts.length === 24
  }

  pageBox: Rect | null = null

  /** Apply an ExtGState; a soft mask it sets is returned — or 'none' when it ends one. */
  async extGState(g: GState, name: string | null, resources: PDict): Promise<SoftMask | 'none' | null> {
    if (!name) return null
    const gs = await this.doc.dict((await this.doc.dict(resources.get('ExtGState'))).get(name))
    if (gs.has('ca')) g.fillAlpha = Number(await this.doc.get(gs.get('ca')))
    if (gs.has('CA')) g.strokeAlpha = Number(await this.doc.get(gs.get('CA')))
    if (gs.has('BM')) {
      const bm = await this.doc.get(gs.get('BM'))
      const n = nameOf(Array.isArray(bm) ? bm[0] : bm)
      g.blend = (n && BLENDS[n]) || 'normal'
    }
    if (gs.has('op')) g.overprintFill = (await this.doc.get(gs.get('op'))) === true
    if (gs.has('OP')) {
      g.overprintStroke = (await this.doc.get(gs.get('OP'))) === true
      if (!gs.has('op')) g.overprintFill = g.overprintStroke
    }
    if (gs.has('LW')) g.lineWidth = Number(await this.doc.get(gs.get('LW')))
    if (!gs.has('SMask')) return null
    const smask = await this.doc.get(gs.get('SMask'))
    if (nameOf(smask) === 'None') return 'none'
    if (!(smask instanceof Map)) return null
    const form = await this.doc.get(smask.get('G'))
    if (!(form instanceof PStream)) {
      this.notes.add('softMasks')
      return null
    }
    // an alpha mask is read as a luminosity one: the shape of its artwork, as light
    if (nameOf(smask.get('S')) !== 'Luminosity') this.notes.add('alphaMasks', 'degrades')
    const bc = smask.has('BC') ? await this.doc.numbers(smask.get('BC')) : [0]
    const light = bc.length === 1 ? bc[0] : bc.length === 3 ? 0.2126 * bc[0] + 0.7152 * bc[1] + 0.0722 * bc[2] : bc.length === 4 ? 1 - Math.min(1, bc[3] + Math.max(bc[0], bc[1], bc[2])) : 0
    let invert = false
    if (smask.has('TR')) {
      const tr = await readFunction(this.doc, smask.get('TR'))
      if (tr && tr([0])[0] > 0.5 && tr([1])[0] < 0.5) invert = true
      else if (nameOf(await this.doc.get(smask.get('TR'))) !== 'Identity') this.notes.add('maskTransfer', 'degrades')
    }
    return { form, invert, clip: light < 0.5 }
  }

  async paintPath(geometry: PathGeometry, fillRule: 'nonzero' | 'evenodd', fills: boolean, strokes: boolean, g: GState, resources: PDict, patternBase: Matrix): Promise<void> {
    this.flushText()
    const items: AppearanceItem[] = []
    if (fills) {
      const p = await this.paintOf(g.fill, resources, patternBase, geometry)
      if (p) items.push({ ...fillItem(p.paint, { opacity: g.fillAlpha }), ...(g.overprintFill ? { overprint: true } : {}) })
    }
    if (strokes) {
      const p = await this.paintOf(g.stroke, resources, patternBase, geometry)
      const scale = Math.sqrt(Math.abs(g.ctm[0] * g.ctm[3] - g.ctm[1] * g.ctm[2]))
      // a zero width is the thinnest line the device can draw: a hairline
      const width = Math.max(g.lineWidth * scale, 0.25)
      if (p) {
        const stroke: Partial<StrokeProps> = {
          width,
          cap: g.cap === 1 ? 'round' : g.cap === 2 ? 'square' : 'butt',
          join: g.join === 1 ? 'round' : g.join === 2 ? 'bevel' : 'miter',
          miterLimit: g.miterLimit,
          dash: g.dash.map((v) => v * scale),
          dashOffset: g.dashPhase * scale,
        }
        items.push({ ...strokeItem(p.paint, stroke, { opacity: g.strokeAlpha }), ...(g.overprintStroke ? { overprint: true } : {}) })
      }
    }
    if (!items.length) return
    this.push(pathObject({ name: 'Path', parentId: g.target, order: this.order(g.target), geometry, fillRule, appearance: { items, opacity: 1, blend: g.blend } }))
    this.bounds = union(this.bounds, geometryBounds(geometry))
  }

  async form(x: PStream, resources: PDict, g: GState, depth: number, patternBase: Matrix): Promise<void> {
    const matrix = x.dict.has('Matrix') ? ((await this.doc.numbers(x.dict.get('Matrix'))) as unknown as Matrix) : IDENTITY
    const res = x.dict.has('Resources') ? await this.doc.dict(x.dict.get('Resources')) : resources
    const group = await this.doc.dict(x.dict.get('Group'))
    let target = g.target
    const transparency = nameOf(group.get('S')) === 'Transparency'
    if (transparency && (await this.doc.get(group.get('K'))) === true) this.notes.add('knockout')
    if (transparency && (g.fillAlpha < 1 || g.blend !== 'normal')) {
      // a transparency group: its content composed, then faded and blended as one
      target = this.group(g.target, 'Group', { appearance: { items: [], opacity: g.fillAlpha, blend: g.blend, ...((await this.doc.get(group.get('I'))) === true ? { isolate: true } : {}) } })
      this.used.add(g.target)
    }
    const inner = transparency && target !== g.target ? { ...g, fillAlpha: 1, strokeAlpha: 1, blend: 'normal' as BlendMode } : g
    await this.content(await this.doc.decode(x), res, compose(inner.ctm, matrix), target, depth + 1, compose(patternBase, matrix), inner)
  }
}

/** Read pages of a PDF (or an Illustrator file with PDF content) into a Trace drawing's objects. */
export async function importPdf(bytes: Uint8Array, options: PdfImportOptions): Promise<PdfImport> {
  const head = latin1(bytes.subarray(0, Math.min(1024, bytes.length)))
  if (!head.includes('%PDF-')) throw new PdfImportError(head.startsWith('%!PS-Adobe') ? 'ai-without-pdf' : 'not-pdf')
  let doc: PdfDocument
  try {
    doc = await PdfDocument.open(bytes)
  } catch (e) {
    throw new PdfImportError(e instanceof PdfReadError && e.reason === 'encrypted' ? 'encrypted' : 'damaged')
  }
  const pages = await doc.pages()
  if (!pages.length) throw new PdfImportError('no-pages')
  const wanted = (options.pages?.length ? options.pages : [1]).filter((p) => p >= 1 && p <= pages.length)
  const reader = new PdfReader(doc, options.images ?? creativeImages, options.engine ?? engineFor(undefined))
  const root = createObject({ name: options.name, parentId: options.parentId, order: options.order, domain: { type: 'trace.group' as const, appearance: null } }) as TraceObject
  reader.objects.push(root)
  const out: PdfImport['pages'] = []
  let x = options.at?.x ?? 0
  const y = options.at?.y ?? 0
  for (const n of wanted) {
    const page = pages[n - 1]
    const box = page.cropBox.length === 4 ? page.cropBox : page.mediaBox
    const [x0, y0, x1, y1] = [Math.min(box[0], box[2]), Math.min(box[1], box[3]), Math.max(box[0], box[2]), Math.max(box[1], box[3])]
    const rotate = (((page.rotate % 360) + 360) % 360) as 0 | 90 | 180 | 270
    const w = rotate % 180 ? y1 - y0 : x1 - x0
    const h = rotate % 180 ? x1 - x0 : y1 - y0
    // page space (y up, rotated as the page says) → document (y down), the box's corner at (x, y)
    const rot: Record<number, Matrix> = {
      0: [1, 0, 0, -1, -x0, y1],
      90: [0, 1, 1, 0, -y0, -x0],
      180: [-1, 0, 0, 1, x1, -y0],
      270: [0, -1, -1, 0, y1, x1],
    }
    const toDoc = compose([1, 0, 0, 1, x, y], rot[rotate])
    const pageName = options.pageName?.(n) ?? `Page ${n}`
    const pageGroup = reader.group(root.id, pageName, { appearance: null })
    reader.pageBox = { x, y, width: w, height: h }
    const annots = await doc.get(page.dict.get('Annots'))
    if (Array.isArray(annots) && annots.length) reader.notes.add('annotations')
    await reader.content(await doc.pageContent(page), page.resources, toDoc, pageGroup, 0)
    out.push({ page: n, box: { x, y, width: w, height: h }, name: pageName })
    x += w + PAGE_GAP
  }
  const notes = reader.notes.list()
  return { objects: reader.objects, rootId: root.id, patterns: reader.patterns, notes, fidelity: fidelityOf(notes), bounds: reader.bounds, pages: out }
}


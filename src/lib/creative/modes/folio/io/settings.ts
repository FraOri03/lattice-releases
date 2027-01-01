import { engineFor, iccProfiles } from '../../../services/colorManagement'
import { creativeFonts, fontBytes, SHAPING_FALLBACK, type FontFaceRecord } from '../../../services/fonts'
import { readFontTables } from '../../../services/pdf/pdfFonts'
import { PDFX } from '../../../services/pdf/pdfx'
import type { FidelityNote } from '../../../services/exportPipeline'
import { creativeImages } from '../../../services/images'
import { folioFiles } from '../editor/links'
import { familiesIn } from '../layout/fonts'
import { colorsOf } from '../model/print'
import { isFrame, type FolioPayload } from '../model/types'
import type { FolioPdfInput, FolioPdfStandard, PdfPublication } from './pdfExport'
import type { BookletKind, Imposition } from './sheets'

/**
 * How a publication is written as PDF, as a plain record (29.13): what the
 * dialogue asks, what a preset keeps for the project, what a job carries — and
 * what it changes, said before it runs. The writer itself is loaded when it does.
 */

export type PdfCompression = 'lossless' | 'max' | 'high' | 'medium'
const JPEG: Readonly<Record<PdfCompression, number | null>> = { lossless: null, max: 0.92, high: 0.8, medium: 0.6 }

export const PAPERS = { a5: [419.53, 595.28], a4: [595.28, 841.89], a3: [841.89, 1190.55], sra3: [907.09, 1275.59], letter: [612, 792], tabloid: [792, 1224] } as const
export type Paper = keyof typeof PAPERS

export interface PdfSettings {
  standard: FolioPdfStandard
  pages: string
  layout: Imposition['layout']
  booklet: BookletKind
  signature: number
  creep: number
  gap: number
  /** Per cent. */
  scale: number
  paper: Paper | 'own'
  tile: boolean
  overlap: number
  marks: boolean
  bleed: boolean
  text: FolioPdfInput['text']
  ppi: number
  over: number
  monoPpi: number
  compression: PdfCompression
  tagged: boolean
  bookmarks: boolean
  links: boolean
}

export const PDF_DEFAULTS: PdfSettings = {
  standard: 'x4',
  pages: '',
  layout: 'pages',
  booklet: 'saddle',
  signature: 16,
  creep: 0,
  gap: 0,
  scale: 100,
  paper: 'own',
  tile: false,
  overlap: 28,
  marks: true,
  bleed: true,
  text: 'subset',
  ppi: 300,
  over: 450,
  monoPpi: 1200,
  compression: 'lossless',
  tagged: false,
  bookmarks: false,
  links: false,
}

/** What the app offers without anybody having saved anything. */
export const PDF_PRESETS = {
  x4: {},
  x1a: { standard: 'x1a' },
  x3: { standard: 'x3' },
  reading: { standard: 'screen', marks: false, bleed: false, ppi: 150, over: 225, compression: 'high', tagged: true, bookmarks: true, links: true },
  proof: { standard: 'screen', layout: 'spreads', marks: false, bleed: false, ppi: 96, over: 144, compression: 'medium', bookmarks: true },
} as const satisfies Record<string, Partial<PdfSettings>>
export type PdfPreset = keyof typeof PDF_PRESETS

export const presetSettings = (id: PdfPreset): PdfSettings => ({ ...PDF_DEFAULTS, ...PDF_PRESETS[id] })
/** Which of the app's own a set of settings is, whatever pages and paper were chosen. */
export const presetIn = (s: PdfSettings): PdfPreset | null =>
  (Object.keys(PDF_PRESETS) as PdfPreset[]).find((id) => {
    const own = presetSettings(id)
    return (Object.keys(own) as (keyof PdfSettings)[]).every((k) => k === 'pages' || own[k] === s[k])
  }) ?? null

const CHOICES = { standard: ['screen', 'x4', 'x1a', 'x3'], layout: ['pages', 'spreads', 'booklet'], booklet: ['saddle', 'perfect'], paper: ['own', ...Object.keys(PAPERS)], text: ['subset', 'live', 'outline'], compression: Object.keys(JPEG) } as const
const RANGE: Partial<Record<keyof PdfSettings, readonly [number, number]>> = { signature: [4, 128], creep: [0, 72], gap: [0, 288], scale: [10, 1000], overlap: [0, 288], ppi: [36, 2400], over: [36, 4800], monoPpi: [72, 4800] }

/** Settings as they are kept, by this version or another: what cannot be read is as it is by default. */
export function readPdfSettings(v: Record<string, unknown>): PdfSettings {
  const out: Record<string, unknown> = { ...PDF_DEFAULTS }
  for (const k of Object.keys(PDF_DEFAULTS) as (keyof PdfSettings)[]) {
    const x = v[k]
    if (typeof x !== typeof PDF_DEFAULTS[k]) continue
    if (k in CHOICES && !(CHOICES[k as keyof typeof CHOICES] as readonly string[]).includes(x as string)) continue
    const range = RANGE[k]
    if (range && !Number.isFinite(x)) continue
    out[k] = range ? Math.min(range[1], Math.max(range[0], x as number)) : x
  }
  return out as unknown as PdfSettings
}

/** What a job is given: publications as they were, and nothing live. */
export interface FolioSource {
  documents: readonly PdfPublication[]
  title: string
  language: string
}

export function pdfInput(source: FolioSource, s: PdfSettings): Omit<FolioPdfInput, 'subsetWasm' | 'signal' | 'progress'> {
  const booklet = s.layout === 'booklet'
  const whole = !booklet && !s.tile
  const now = new Date()
  return {
    documents: source.documents,
    standard: s.standard,
    pages: s.pages,
    imposition: { layout: s.layout, booklet: s.booklet, signature: s.signature, creep: s.creep, gap: s.gap, rtl: source.documents[0]?.payload.setup.binding === 'right' },
    scale: s.scale / 100,
    paper: s.paper === 'own' ? null : { width: PAPERS[s.paper][0], height: PAPERS[s.paper][1] },
    tile: s.tile && s.paper !== 'own',
    overlap: s.overlap,
    marks: s.marks,
    bleed: s.bleed,
    text: s.text,
    images: { ppi: s.ppi, over: Math.max(s.ppi, s.over), monoPpi: s.monoPpi, jpeg: JPEG[s.compression] },
    tagged: s.tagged && whole,
    bookmarks: s.bookmarks && whole,
    links: s.links && s.standard === 'screen',
    title: source.title,
    language: source.documents[0]?.payload.structure.language || source.language,
    info: (pages) => [source.title, pages, now.toLocaleDateString(source.language, { dateStyle: 'medium' })].join('  ·  '),
    now,
  }
}

export interface FontState {
  family: string
  /** `embed`: goes in the file, cut to what is used; `whole`: in it whole, since its licence forbids cutting it; `outline`: may not go in, and is drawn as shapes; `missing`: not on this machine. */
  state: 'embed' | 'whole' | 'outline' | 'missing' | 'loading'
  /** Added to the project: whether it was bought for this is for a person to know. */
  check: boolean
}

function faceState(face: FontFaceRecord): FontState['state'] {
  const bytes = fontBytes.get(face)
  if (!bytes) return 'loading'
  try {
    const { embedding } = readFontTables(new Uint8Array(bytes))
    return !embedding.embeddable ? 'outline' : embedding.subsettable ? 'embed' : 'whole'
  } catch {
    return 'outline'
  }
}

const WORST: readonly FontState['state'][] = ['missing', 'outline', 'loading', 'whole', 'embed']

/** Every family a publication is set in, and how it goes into the file: as its own licence bits say. */
export function fontStates(p: FolioPayload): FontState[] {
  const families = familiesIn(p)
  if (Object.values(p.stories).some((s) => s.content.some((x) => x.insert.trim() && !x.attributes?.family))) families.add(SHAPING_FALLBACK)
  return [...families].sort().map((family) => {
    const faces = creativeFonts.available().filter((f) => f.family === family)
    const states = faces.map(faceState)
    return { family, state: faces.length ? WORST.find((s) => states.includes(s))! : 'missing', check: faces.some((f) => f.source !== 'bundled') }
  })
}

/** What this export changes, with these settings. `blocks`: it cannot be made at all. */
export function pdfFidelity(source: FolioSource, s: PdfSettings): FidelityNote[] {
  const out: FidelityNote[] = []
  const say = (key: string, severity: FidelityNote['severity'], more: Partial<FidelityNote> = {}) => out.push({ key: `folio.pdf.notes.${key}`, severity, ...more })
  const [main] = source.documents
  if (!main) return out
  const p = main.payload
  const print = s.standard !== 'screen'
  const engine = engineFor(p.color)
  const bytes = p.color.cmyk && iccProfiles.bytes(p.color.cmyk.id)
  const older = s.standard !== 'screen' && !PDFX[s.standard].transparency
  if (print && (!engine.cmykProfile || !bytes)) say('needsProfile', 'lost', { blocks: true })
  else if (older && bytes![8] > 2) say('profileVersion', 'lost', { blocks: true, values: { profile: engine.cmykProfile!.name } })
  if (print) {
    const rgb = source.documents.some((d) => [...colorsOf(d.payload)].some((c) => c.space !== 'cmyk' && !c.spot) || Object.values(d.payload.tree.objects).some((o) => isFrame(o) && !!o.domain.image && o.domain.image.source.kind !== 'document'))
    if (rgb && engine.cmykProfile) say('converted', 'degrades', { values: { profile: engine.cmykProfile.name } })
    if (older || p.print.flattener.mode === 'flat') say('flattened', 'degrades', { values: { line: p.print.flattener.linePpi, tone: p.print.flattener.tonePpi } })
    if (s.links) say('noLinks', 'lost')
  }
  if ((s.tagged || s.bookmarks) && (s.layout === 'booklet' || s.tile)) say('noStructure', 'lost')
  if (s.compression !== 'lossless' && print) say('noJpeg', 'degrades')
  const fonts = new Map(source.documents.flatMap((d) => fontStates(d.payload)).map((f) => [f.family, f]))
  const named = (state: FontState['state']) => [...fonts.values()].filter((f) => f.state === state).map((f) => f.family)
  if (s.text !== 'outline') {
    const outlined = named('outline')
    if (outlined.length) say('outlined', 'degrades', { count: outlined.length, values: { fonts: outlined.join(', ') } })
  }
  const missing = named('missing')
  if (missing.length) say('missingFonts', 'degrades', { count: missing.length, values: { fonts: missing.join(', ') } })
  // a file the library lists no more is printed all the same while its bytes are here
  const gone = [...new Set(source.documents.flatMap((d) => folioFiles(d.payload)).flatMap((l) => ((l.row.status === 'missing' || l.row.status === 'forbidden') && !creativeImages.info(l.blobId) ? [l.row.name ?? l.pictures[0].image.name] : [])))]
  if (gone.length) say('missingPictures', 'lost', { count: gone.length, values: { pictures: gone.slice(0, 5).join(', ') + (gone.length > 5 ? '…' : '') } })
  return out
}

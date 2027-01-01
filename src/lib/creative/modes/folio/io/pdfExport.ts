import { breathe } from '../../../services/breathe'
import { transformRect, union, type Rect } from '../../../object/bounds'
import { compose, invert, type Matrix } from '../../../object/transform'
import type { Bleed } from '../../../services/bleed'
import { engineFor, iccProfiles, type ColorEngine } from '../../../services/colorManagement'
import { dictionariesReady } from '../../../services/hyphenationDictionaries'
import { creativeFonts, fontBytes, registerBundledFaces, SHAPING_FALLBACK } from '../../../services/fonts'
import { loadHarfBuzz, shapeRun } from '../../../services/harfbuzz'
import { creativeImages, type ImagePixels } from '../../../services/images'
import { placeArtwork, readArtwork } from '../../../services/pdf/pdfPlace'
import { PdfContent, name, ref, text, type PdfValue } from '../../../services/pdf/pdfWriter'
import { pdfInfo, pdfx, PDFX, xmp, type PdfxStandard } from '../../../services/pdf/pdfx'
import { printMarks } from '../../../services/printMarks'
import type { PlacedGlyph } from '../../../services/richLayout'
import { REGISTRATION } from '../../../services/separations'
import { recordingResolver } from '../../trace/io/exportPrep'
import { pathCommands } from '../../trace/io/pathOut'
import { IDENTITY, PdfPainter, Resources, type PdfSource, type TextExport } from '../../trace/io/pdfPainter'
import type { DisplayNode, DrawOp } from '../../trace/render/displayList'
import { plateResolver, separateSteps } from '../../trace/render/separations'
import { outlineOf } from '../editor/generate'
import { documentPdf } from '../editor/live'
import { placedArtwork, placedInks, printColour } from '../editor/placedPlates'
import { familiesIn } from '../layout/fonts'
import { FolioLayout, runsOf } from '../layout/layout'
import type { SpeechFacts } from '../layout/speech'
import type { PageItem } from '../model/masters'
import { inkPlan, printBleed, spotsOf, type InkPlan } from '../model/print'
import { sidesFor, type PlacedPage } from '../model/spreads'
import { headingLevel } from '../model/structure'
import type { FolioPayload, FrameImage } from '../model/types'
import { pagePlate } from '../render/plates'
import { flatAreas, glyphsOf, itemNodes, lettersGeometry, pictureOf, printed, printResolver, type PrintContext } from '../render/printList'
import { lineTop, linksOf, pdfGlyphs } from './pdfText'
import { pagesNamed, scaled, sheetsOf, tiled, type Imposition, type Sheet, type SheetSource } from './sheets'
import { frameKey, frameTag, paragraphMark, Tags, type Mark } from './tags'

/**
 * A publication as PDF (29.13): the pages the canvas shows, as the printed list
 * says them, written by the painter the suite's drawings are written by.
 *
 * - **For print** (PDF/X-4, X-1a, X-3): inks through the document's profile, its
 *   spot inks as themselves, plain black overprinting, the profile inside as the
 *   condition the file was made for. X-1a and X-3 hold nothing see-through:
 *   what is, is drawn with all that lies under it into an opaque picture made of
 *   inks, over exactly the areas the flattener's preview shows; what lies over
 *   it stays text and lines.
 * - **For reading**: the screen's colours, links, bookmarks and structure.
 *
 * Drawings of the project are placed as artwork of their own PDF, so their lines
 * are lines. Text is text, in the faces it was set in, cut to what is used;
 * a face that may not be put in a file is drawn as shapes, and that is said.
 */

export type FolioPdfStandard = 'screen' | PdfxStandard

export interface PdfPublication {
  payload: FolioPayload
  title: string
  facts: SpeechFacts
}

export interface FolioPdfInput {
  /** One publication, or those of a book, in order. */
  documents: readonly PdfPublication[]
  standard: FolioPdfStandard
  /** The pages, by the numbers on them: "iv, 1–12"; empty for all. */
  pages: string
  imposition: Imposition
  /** 1 is the size it is. */
  scale: number
  /** The paper it goes on; null for one as large as it needs. */
  paper: { width: number; height: number } | null
  /** Pages larger than the paper go on several sheets of it. */
  tile: boolean
  overlap: number
  marks: boolean
  bleed: boolean
  text: TextExport
  images: { ppi: number; over: number; monoPpi: number; jpeg: number | null }
  tagged: boolean
  bookmarks: boolean
  links: boolean
  title: string
  language: string
  /** The line beside a sheet that says what it is. */
  info(pages: string): string
  subsetWasm?: () => Promise<ArrayBuffer>
  signal?: AbortSignal
  progress?: (fraction: number, step: 'layout' | 'pages' | 'fonts') => void
  now?: Date
}

export interface FolioPdfResult {
  bytes: Uint8Array
  sheets: number
  /** What was found as it was written. */
  report: {
    /** The coarsest that anything drawn as pixels came out at; null when nothing was. */
    lowestPpi: number | null
    /** Faces drawn as shapes, because they may not be embedded. */
    outlined: string[]
    missingPictures: string[]
    /** How many areas were made opaque. */
    flattened: number
  }
}

export type FolioPdfRefusal = 'needs-cmyk-profile' | 'profile-version' | 'no-pages' | 'nothing'
export class FolioPdfError extends Error {
  constructor(readonly reason: FolioPdfRefusal) {
    super(reason)
    this.name = 'FolioPdfError'
  }
}

/** A flattened area is drawn as finely as asked for, up to so many pixels; a whole page at 1,200 ppi would be more than a machine holds. */
const MOST_FLAT = 36_000_000
const BAND = 3_000_000


interface Doc extends PdfPublication {
  layout: FolioLayout
  plan: InkPlan
}

interface ExportedPage {
  doc: number
  placed: PlacedPage
}

/** Everything the texts are set in, here before a line is broken. */
export async function loadFaces(documents: readonly Pick<PdfPublication, 'payload'>[]): Promise<void> {
  registerBundledFaces()
  await loadHarfBuzz()
  const families = new Set(documents.flatMap((d) => [...familiesIn(d.payload)]))
  families.add(SHAPING_FALLBACK)
  await Promise.all(creativeFonts.available().filter((f) => families.has(f.family)).map((f) => fontBytes.load(f).catch(() => null)))
}

/** A publication laid out to its end, away from the one on screen, with the window's turn between one part and the next. */
export async function laidOut(d: PdfPublication, signal?: AbortSignal): Promise<FolioLayout> {
  const layout = new FolioLayout()
  layout.tell(d.facts)
  layout.update(d.payload)
  let since = performance.now()
  while (layout.settle(4)) {
    if (performance.now() - since < 12) continue
    stop(signal)
    await breathe()
    since = performance.now()
  }
  // a dictionary it was the first to need: set again, with the words divided as they are to be
  return (await dictionariesReady()) ? laidOut(d, signal) : layout
}

function stop(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('cancelled', 'AbortError')
}

export async function exportFolioPdf(input: FolioPdfInput): Promise<FolioPdfResult> {
  const print = input.standard !== 'screen'
  const [main] = input.documents
  if (!main) throw new FolioPdfError('nothing')
  const engine = engineFor(main.payload.color)
  const profile = main.payload.color.cmyk
  const icc = profile && iccProfiles.bytes(profile.id)
  if (print && (!engine.cmykProfile || !icc)) throw new FolioPdfError('needs-cmyk-profile')
  // the two older standards are read by software that knows profiles of version 2 alone
  if (print && !PDFX[input.standard as PdfxStandard].transparency && icc![8] > 2) throw new FolioPdfError('profile-version')
  await loadFaces(input.documents)
  const docs: Doc[] = []
  for (const d of input.documents) {
    stop(input.signal)
    docs.push({ ...d, layout: await laidOut(d, input.signal), plan: inkPlan(d.payload.print, spotsOf(d.payload, await placedInks(d.payload, input.signal))) })
    input.progress?.((docs.length / input.documents.length) * 0.1, 'layout')
  }
  return new FolioPdf(input, engine, docs).write(icc ?? null)
}

class FolioPdf {
  private readonly print: boolean
  private readonly flat: boolean
  private readonly painter: PdfPainter
  private readonly pages: ExportedPage[]
  private readonly outlined = new Set<string>()
  private readonly missing = new Set<string>()
  private flattened = 0
  private readonly tags: Tags | null
  /** Artwork written once, however often it is placed; null for what is drawn as pixels instead. */
  private readonly artwork = new Map<string, { form: number; transparent: boolean } | null>()
  private readonly pictures = new Map<string, ImagePixels | null>()
  private made: { page: ExportedPage; source: PdfSource; nodes: { item: PageItem; node: DisplayNode }[] } | null = null

  constructor(
    private readonly input: FolioPdfInput,
    private readonly engine: ColorEngine,
    private readonly docs: readonly Doc[],
  ) {
    const { standard } = input
    const { flattener } = docs[0].payload.print
    this.print = standard !== 'screen'
    this.flat = standard !== 'screen' && (!PDFX[standard].transparency || flattener.mode === 'flat')
    this.painter = new PdfPainter(
      {
        print: this.print,
        text: this.flat && flattener.outlineText ? 'outline' : input.text,
        rasterPpi: flattener.tonePpi,
        images: { ...input.images, jpeg: this.print ? null : input.images.jpeg },
        subsetWasm: input.subsetWasm,
        bareFonts: standard !== 'screen' && standard !== 'x4',
        outlineStrokes: this.flat && flattener.outlineStrokes,
        signal: input.signal,
      },
      engine,
    )
    const all = docs.flatMap((d, doc) => d.layout.pages.pages.map((placed): ExportedPage => ({ doc, placed })))
    const named = input.pages.trim() ? pagesNamed(input.pages, all.map((p) => p.placed.label)) : all.map((_, i) => i)
    if (!named) throw new FolioPdfError('no-pages')
    this.pages = named.map((i) => all[i])
    this.tags = input.tagged && input.imposition.layout !== 'booklet' && !input.tile ? new Tags() : null
  }

  private bleedOf({ doc, placed }: ExportedPage): Bleed {
    if (!this.input.bleed) return [0, 0, 0, 0]
    const s = sidesFor(printBleed(this.docs[doc].payload), placed.side)
    return [s.top, s.right, s.bottom, s.left]
  }

  private sheets(): Sheet[] {
    const { imposition, scale, paper, tile, overlap } = this.input
    const sources = this.pages.map((p, index): SheetSource => ({ index, width: p.placed.width, height: p.placed.height, bleed: this.bleedOf(p), side: p.placed.side, spread: p.placed.spread + p.doc * 1e6, x: p.placed.x }))
    const made = scaled(sheetsOf(sources, imposition), scale)
    return paper && tile ? tiled(made, paper, overlap) : made
  }

  async write(icc: Uint8Array | null): Promise<FolioPdfResult> {
    const { input, painter } = this
    const w = painter.writer
    const sheets = this.sheets()
    if (!sheets.length) throw new FolioPdfError('nothing')
    const parent = w.reserve()
    const ids = sheets.map(() => w.reserve())
    const places = this.places(sheets, ids)
    for (let i = 0; i < sheets.length; i++) {
      stop(input.signal)
      await this.sheet(sheets[i], ids[i], parent, places)
      input.progress?.(0.1 + ((i + 1) / sheets.length) * 0.85, 'pages')
      await breathe()
    }
    await painter.embedFonts()
    input.progress?.(0.98, 'fonts')
    w.add({ Type: name('Pages'), Kids: ids.map(ref), Count: ids.length }, parent)
    const now = input.now ?? new Date()
    const catalog: Record<string, PdfValue> = { Type: name('Catalog'), Pages: ref(parent) }
    const info = pdfInfo(input.title, 'Lattice Folio', now)
    if (input.standard !== 'screen') pdfx(w, { standard: input.standard, profile: { name: this.engine.cmykProfile!.name, bytes: icc! }, title: input.title, creator: 'Lattice Folio', now }, catalog, info)
    else catalog.Metadata = ref(w.stream({ Type: name('Metadata'), Subtype: name('XML') }, xmp(input.title, now, 'Lattice Folio'), { compress: false }))
    this.tags?.finish(w, this.docs.map((d, doc) => ({ ...d, pages: this.pages.filter((p) => p.doc === doc).map((p) => p.placed) })), catalog, input.language)
    if (input.bookmarks && input.imposition.layout !== 'booklet' && !input.tile) this.outline(catalog, places)
    const version = input.standard === 'screen' ? '1.7' : PDFX[input.standard].version
    const bytes = await w.finish(w.add(catalog), w.add(info), version)
    return { bytes, sheets: sheets.length, report: { lowestPpi: Number.isFinite(painter.lowestPpi) ? Math.floor(painter.lowestPpi) : null, outlined: [...this.outlined].sort(), missingPictures: [...this.missing], flattened: this.flattened } }
  }

  /* ------------------------------ a sheet ------------------------------ */

  /** The paper a sheet is on, in the sheet's own points: with its bleed, its marks and what is written beside it, or as large as was asked for. */
  private paper(s: Sheet): { first: Doc; marks: ReturnType<typeof printMarks> | null; slug: Rect | null; bled: Rect; media: Rect } {
    const { marks: wanted, paper, scale: k } = this.input
    const { doc, placed } = this.pages[s.pages[0].index]
    const first = this.docs[doc]
    const [t, r, b, l] = s.bleed
    const bled: Rect = { x: -l, y: -t, width: s.width + l + r, height: s.height + t + b }
    // a tile is as large as the paper: there is no room beside it
    if (s.tile) return { first, marks: null, slug: null, bled, media: bled }
    const { marks: chosen } = first.payload.print
    const marks = wanted ? printMarks({ x: 0, y: 0, width: s.width, height: s.height }, s.bleed, chosen, first.plan.inks.length) : null
    let slug: Rect | null = null
    if (wanted && chosen.slug && s.pages.length === 1) {
      const of = sidesFor(first.payload.setup.slug, placed.side)
      slug = { x: -of.left * k, y: -of.top * k, width: s.width + (of.left + of.right) * k, height: s.height + (of.top + of.bottom) * k }
    }
    let media = [bled, ...(marks ? [marks.box] : []), ...(slug ? [slug] : [])].reduce(union)
    if (paper) {
      const turn = s.width > s.height !== paper.width > paper.height
      const [pw, ph] = turn ? [paper.height, paper.width] : [paper.width, paper.height]
      media = union(media, { x: (s.width - pw) / 2, y: (s.height - ph) / 2, width: pw, height: ph })
    }
    return { first, marks, slug, bled, media }
  }

  private async sheet(s: Sheet, id: number, parent: number, places: Places): Promise<void> {
    const { input, painter } = this
    const w = painter.writer
    const trim: Rect = { x: 0, y: 0, width: s.width, height: s.height }
    const { first, marks, slug, bled, media } = this.paper(s)
    const toPage: Matrix = [1, 0, 0, -1, -media.x, media.y + media.height]
    const content = new PdfContent()
    const res = new Resources()
    content.transform(toPage)
    const structure = this.tags?.page(id)
    const links: number[] = []
    for (const p of s.pages) {
      const back = invert(p.matrix)!
      // of a tile, only the piece of the page that is on it
      const seen = overlap(slug ? union(p.clip, transformRect(back, slug)) : p.clip, transformRect(back, media))
      if (!seen) continue
      content.save().transform(p.matrix)
      content.rect(seen.x, seen.y, seen.width, seen.height).clip('nonzero')
      await this.page(this.pages[p.index], seen, content, res, compose(toPage, p.matrix), structure)
      content.restore()
      if (input.links && !this.print) links.push(...this.links(this.pages[p.index], compose(toPage, p.matrix), id, places))
    }
    if (marks) {
      if (this.tags) content.op(['/Artifact'], 'BMC')
      this.marks(marks, first, input.info(s.pages.map((p) => this.pages[p.index].placed.label).join(' · ')), s, content, res)
      if (this.tags) content.op([], 'EMC')
    }
    const boxed = (r: Rect) => [r.x - media.x, media.y + media.height - r.y - r.height, r.x - media.x + r.width, media.y + media.height - r.y]
    const live = !this.flat || !this.print
    w.add(
      {
        Type: name('Page'),
        Parent: ref(parent),
        MediaBox: [0, 0, media.width, media.height],
        TrimBox: boxed(trim),
        BleedBox: boxed(bled),
        Resources: res.dict(),
        Contents: ref(w.stream({}, content.toString())),
        ...(live ? { Group: { S: name('Transparency'), CS: name(this.print ? 'DeviceCMYK' : 'DeviceRGB'), I: true } } : {}),
        ...(structure !== undefined ? { StructParents: structure, Tabs: name('S') } : {}),
        ...(links.length ? { Annots: links.map(ref) } : {}),
      },
      id,
    )
  }

  /* ------------------------------ a page ------------------------------ */

  private async page(p: ExportedPage, seen: Rect, content: PdfContent, res: Resources, base: Matrix, structure: number | undefined): Promise<void> {
    const { painter } = this
    const d = this.docs[p.doc]
    if (this.made?.page !== p) this.made = { page: p, ...(await this.source(p)) }
    const { source, nodes } = this.made
    painter.begin(source)
    let open: string | null = null
    const mark = (m: Mark) => {
      if (structure === undefined) return
      const key = m?.key ?? ''
      if (open === key) return
      if (open !== null) content.op([], 'EMC')
      if (m) content.op([`/${m.tag}`, `<</MCID ${this.tags!.mark(structure, m)}>>`], 'BDC')
      else content.op(['/Artifact'], 'BMC')
      open = key
    }
    const list = nodes.map((n) => n.node)
    const areas = this.flat ? flatAreas(list, seen, (op) => this.seesThrough(op)) : []
    let at = 0
    for (let i = 0; i < nodes.length; i++) {
      stop(this.input.signal)
      const { item, node } = nodes[i]
      if (!overlap(node.bounds, seen)) continue
      mark(this.markOf(p.doc, d.payload, item, node))
      while (areas[at] && areas[at].upto < i) at++
      if (areas[at]?.upto === i) {
        await this.flatten(p, i, areas[at].area, areas[at].lines, content, res)
        continue
      }
      await painter.node(node, content, res, { base, space: painter.outputSpace, path: [i] })
    }
    if (open !== null) content.op([], 'EMC')
  }

  private seesThrough(op: DrawOp): boolean | undefined {
    const image = pictureOf(op)
    const art = image && this.artwork.get(this.artKey(this.made!.page.doc, image))
    return art ? art.transparent : undefined
  }

  private markOf(doc: number, p: FolioPayload, item: PageItem, node: DisplayNode): Mark {
    if (frameTag(p, item)) return { tag: 'Figure', key: frameKey(doc, item.frame.id) }
    const run = node.kind === 'draw' ? glyphsOf(node) : undefined
    if (run) return paragraphMark(doc, p, item, run.of, run.of.first + run.line.paragraph)
    // text that is faded or casts a shadow is drawn as one thing
    const inside = (n: DisplayNode): boolean => (n.kind === 'layer' ? n.children.some(inside) : !!glyphsOf(n))
    return item.origin !== 'master' && p.structure.roles[item.frame.id] !== 'artifact' && inside(node) ? { tag: 'Div', key: frameKey(doc, item.frame.id) } : null
  }

  private artKey = (doc: number, { source: s }: FrameImage): string => (s.kind === 'document' ? `${doc}|${s.documentKind}|${s.documentId}|${s.view}|${s.layers?.join(',')}` : '')

  /** What a page's drawing needs: its pictures here, its colours remembered. */
  private async source(p: ExportedPage): Promise<{ source: PdfSource; nodes: { item: PageItem; node: DisplayNode }[] }> {
    const d = this.docs[p.doc]
    const { layout, payload, plan } = d
    const items = printed(layout, p.placed)
    const wanted = new Map<FrameImage, number>()
    for (const { frame } of items) {
      const { image, content } = frame.domain
      if (image && content === 'image') wanted.set(image, Math.hypot(frame.transform[0], frame.transform[1]))
    }
    for (const [image, scale] of wanted) {
      stop(this.input.signal)
      await this.fetch(p.doc, image, scale)
    }
    const pixels = (image: FrameImage) => this.pictures.get(this.pictureKey(p.doc, image)) ?? null
    const recorder = recordingResolver(this.engine)
    const { pureBlack } = payload.print
    const context: PrintContext = { color: printResolver(recorder, plan, this.print && pureBlack), pixels }
    const compile = (ctx: PrintContext) => items.flatMap((item) => itemNodes(item, layout.textOf(p.placed, item), ctx).map((node) => ({ item, node })))
    const source: PdfSource = {
      sourceOf: (drawn) => recorder.sourceOf(drawn),
      plates: () => {
        const report = { guessed: false }
        return { inks: plan.inks, lists: plan.inks.map((ink, k) => compile({ color: pagePlate(plateResolver(this.engine, plan.inks, k, report), ink, plan, pureBlack), pixels }).map((x) => x.node)) }
      },
      glyphs: (op) => {
        const run = glyphsOf(op)
        const glyphs = run ? pdfGlyphs(run, op.world) : null
        if (run && !glyphs) for (const g of run.glyphs) this.outlined.add(g.face.family)
        return glyphs
      },
      original: async (op) => {
        const from = pictureOf(op)?.source
        return from && from.kind !== 'document' ? creativeImages.original(from.blobId) : null
      },
      artwork: (op) => {
        const image = pictureOf(op)
        return (image && this.artwork.get(this.artKey(p.doc, image))?.form) || null
      },
      images: (op) => {
        const from = pictureOf(op)?.source
        const { monoPpi } = this.input.images
        return from && from.kind !== 'document' && creativeImages.info(from.blobId)?.bitDepth === 1 ? { ppi: monoPpi, over: monoPpi * 1.5, jpeg: null } : undefined
      },
    }
    return { source, nodes: compile(context) }
  }

  private pictureKey = (doc: number, image: FrameImage): string => (image.source.kind === 'document' ? this.artKey(doc, image) : image.source.blobId)

  /** A picture's pixels, whole; a drawing's own page, or the pixels its environment makes of it for the size it is printed at. */
  private async fetch(doc: number, image: FrameImage, scale: number): Promise<void> {
    const key = this.pictureKey(doc, image)
    const { source } = image
    if (source.kind !== 'document') {
      const px = await creativeImages.load(source.blobId).catch(() => null)
      if (!px) this.missing.add(image.name)
      this.pictures.set(key, px)
      return
    }
    if (this.pictures.has(key)) return
    const { payload, plan } = this.docs[doc]
    const color = this.print ? printColour(payload) : undefined
    let art = this.artwork.get(key)
    if (art === undefined) {
      art = null
      try {
        const pdf = await documentPdf(source, { color, signal: this.input.signal, ppi: payload.print.flattener.tonePpi })
        const read = pdf && (await readArtwork(pdf.bytes))
        // an ink of it that is printed as four has no plate to be written on
        if (read && !(this.flat && read.transparent) && read.spots.every((s) => plan.plate(s) !== null)) art = await placeArtwork(this.painter.writer, read, (s) => plan.plate(s) ?? s)
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') throw e
      }
      this.artwork.set(key, art)
    }
    // in a file that holds nothing see-through it may be drawn into an area with the rest, and its pixels are needed too
    let px: ImagePixels | null = art ? { width: 1, height: 1, data: new Uint8ClampedArray(4) } : null
    if (!art) {
      const across = Math.max(Math.abs(image.scaleX), Math.abs(image.scaleY)) * scale
      const most = 8000 / Math.max(image.width, image.height)
      const vector = source.vector ? (this.input.images.ppi / 72) * across : Math.min(1, (this.input.images.over / 72) * across)
      px = await placedArtwork(source, Math.min(most, vector), color ?? printColour(payload), this.input.signal).catch(() => null)
      // not drawn any more by whoever made it: the picture it keeps of itself
      px ??= await creativeImages.load(source.blobId).catch(() => null)
    } else if (this.flat) px = (await placedArtwork(source, Math.min(8000 / Math.max(image.width, image.height), (payload.print.flattener.tonePpi / 72) * Math.abs(image.scaleX) * scale), color!, this.input.signal).catch(() => null)) ?? px
    if (!px) this.missing.add(image.name)
    this.pictures.set(key, px)
  }

  /** Everything up to a node, inside an area, as one opaque picture made of inks: a band at a time. */
  private async flatten(p: ExportedPage, upto: number, area: Rect, lines: boolean, content: PdfContent, res: Resources): Promise<void> {
    const { payload, plan, layout } = this.docs[p.doc]
    const { linePpi, tonePpi } = payload.print.flattener
    const scale = Math.min((lines ? linePpi : tonePpi) / 72, Math.sqrt(MOST_FLAT / (area.width * area.height)))
    const items = printed(layout, p.placed)
    const pixels = (image: FrameImage) => this.pictures.get(this.pictureKey(p.doc, image)) ?? null
    const rows = Math.max(1, Math.floor(BAND / Math.max(1, area.width * scale)))
    const height = Math.ceil(area.height * scale)
    this.flattened++
    for (let y = 0; y < height; y += rows) {
      stop(this.input.signal)
      const n = Math.min(rows, height - y)
      const band: Rect = { x: area.x, y: area.y + y / scale, width: area.width, height: n / scale }
      let k = 0
      const steps = separateSteps(
        (color) => {
          const context = { color: pagePlate(color, plan.inks[k++], plan, payload.print.pureBlack), pixels }
          return items.flatMap((item) => itemNodes(item, layout.textOf(p.placed, item), context)).slice(0, upto + 1).filter((x) => overlap(x.bounds, band))
        },
        { engine: this.engine, inks: plan.inks, region: band, pixelsPerUnit: scale, rasterScale: tonePpi / 72 },
      )
      let step = steps.next()
      while (!step.done) {
        await breathe()
        step = steps.next()
      }
      const { planes, width, height: made, inks } = step.value
      this.painter.inkImage(inks, planes, width, made, { ...band, width: width / scale, height: made / scale }, content, res)
    }
  }

  /* ------------------------------ marks ------------------------------ */

  private marks(m: ReturnType<typeof printMarks>, d: Doc, info: string, s: Sheet, content: PdfContent, res: Resources): void {
    const { painter, print } = this
    const { weight } = d.payload.print.marks
    const all = print ? res.use(res.cs, 'CS', painter.separation(REGISTRATION, { space: 'cmyk', components: [1, 1, 1, 1], alpha: 1 })) : null
    content.save().lineWidth(weight).lineCap(0)
    if (all) content.strokeSpace(all, [1])
    else content.strokeRgb(0, 0, 0)
    for (const l of m.lines) content.moveTo(l.x1, l.y1).lineTo(l.x2, l.y2)
    const K = 0.5523
    for (const { x, y, r } of m.circles) content.moveTo(x + r, y).curveTo(x + r, y + r * K, x + r * K, y + r, x, y + r).curveTo(x - r * K, y + r, x - r, y + r * K, x - r, y).curveTo(x - r, y - r * K, x - r * K, y - r, x, y - r).curveTo(x + r * K, y - r, x + r, y - r * K, x + r, y).close()
    content.strokePath()
    for (const q of m.patches) {
      const ink = d.plan.inks[q.ink]
      if (!print) {
        const { r, g, b } = this.engine.display(ink.appearance)
        content.fillRgb(1 - (1 - r) * q.tint, 1 - (1 - g) * q.tint, 1 - (1 - b) * q.tint)
      } else if (ink.kind === 'spot') content.fillSpace(res.use(res.cs, 'CS', painter.separation(ink.name, ink.appearance)), [q.tint])
      else content.fillCmyk(...([0, 1, 2, 3].map((i) => (i === q.ink ? q.tint : 0)) as [number, number, number, number]))
      content.rect(q.x, q.y, q.width, q.height).fill('nonzero')
    }
    if (m.info && info) {
      const letters = caption(info, m.info.size, Math.max(1, s.width / 2 - 20))
      if (letters) {
        if (all) content.fillSpace(all, [1])
        else content.fillRgb(0, 0, 0)
        painter.path(content, pathCommands(lettersGeometry(letters, m.info.x, m.info.y), IDENTITY))
        content.fill('nonzero')
      }
    }
    content.restore()
  }

  /* ------------------------------ links and bookmarks ------------------------------ */

  /** Where each page of each publication is in the file. */
  private places(sheets: readonly Sheet[], ids: readonly number[]): Places {
    const out: Places = new Map()
    sheets.forEach((s, i) => {
      for (const p of s.pages) {
        const { doc, placed } = this.pages[p.index]
        const key = `${doc}|${placed.page.id}`
        if (!out.has(key)) out.set(key, { id: ids[i], matrix: p.matrix, sheet: s })
      }
    })
    return out
  }

  private destination(doc: number, pageId: string, places: Places, top?: number | null): PdfValue | null {
    // contents of a book lead to pages of its other publications
    const at = places.get(`${doc}|${pageId}`) ?? this.docs.map((_, i) => places.get(`${i}|${pageId}`)).find((x) => x)
    if (!at) return null
    if (top === undefined || top === null) return [ref(at.id), name('Fit')]
    const { media } = this.paper(at.sheet)
    return [ref(at.id), name('FitH'), Math.max(0, media.y + media.height - (at.matrix[3] * top + at.matrix[5]))]
  }

  private links(p: ExportedPage, toPage: Matrix, page: number, places: Places): number[] {
    const { layout } = this.docs[p.doc]
    const w = this.painter.writer
    const out: number[] = []
    for (const item of printed(layout, p.placed)) {
      const t = layout.textOf(p.placed, item)
      if (!t) continue
      for (const run of runsOf(item.frame, t)) {
        for (const l of linksOf(run, item.frame.transform)) {
          const to = l.target.startsWith('page:') ? this.destination(p.doc, l.target.slice(5), places) : null
          const url = /^(?:https?:\/\/|mailto:)/i.test(l.target) ? l.target : null
          if (!to && !url) continue
          const r = transformRect(toPage, l.rect)
          const id = w.reserve()
          const parent = this.tags?.link(page, id, `${p.doc}|p|${run.of.id}|${l.paragraph}`) ?? null
          w.add({ Type: name('Annot'), Subtype: name('Link'), Rect: [r.x, r.y, r.x + r.width, r.y + r.height], Border: [0, 0, 0], F: 4, Contents: text(l.text || l.target), ...(to ? { Dest: to } : { A: { S: name('URI'), URI: url } }), ...(parent !== null ? { StructParent: parent } : {}) }, id)
          out.push(id)
        }
      }
    }
    return out
  }

  /** Bookmarks: the headings a table of contents gathers, or, without one, those there are. */
  private outline(catalog: Record<string, PdfValue>, places: Places): void {
    const w = this.painter.writer
    interface Mark {
      title: string
      level: number
      dest: PdfValue
      kids: Mark[]
    }
    const asked = this.docs.flatMap((d) => Object.values(d.payload.stories).flatMap((s) => (s.generated?.kind === 'toc' && s.generated.bookmarks ? [s.generated] : [])))[0]
    const top: Mark[] = []
    const path: Mark[] = []
    this.docs.forEach((d, doc) => {
      const level = (style: string): number | undefined => {
        const at = asked ? asked.levels.findIndex((l) => l.from === style) : headingLevel(d.payload, style) - 1
        return at >= 0 ? at : undefined
      }
      for (const { h, l, page, storyId } of outlineOf(d, level)) {
        const runs = d.layout.items(page).flatMap((i) => {
          const t = d.layout.textOf(page, i)
          return t?.storyId === storyId ? [{ runs: runsOf(i.frame, t), world: i.frame.transform }] : []
        })
        const y = runs.map((r) => lineTop(r.runs, r.world, storyId, d.layout.shownOffset(storyId, h.at))).find((v) => v !== null)
        const dest = this.destination(doc, page.page.id, places, y)
        if (!dest) continue
        const mark: Mark = { title: h.text, level: l, dest, kids: [] }
        while (path.length && path[path.length - 1].level >= l) path.pop()
        ;(path[path.length - 1]?.kids ?? top).push(mark)
        path.push(mark)
      }
    })
    if (!top.length) return
    const root = w.reserve()
    const count = (list: readonly Mark[]): number => list.reduce((n, m) => n + 1 + count(m.kids), 0)
    const write = (list: readonly Mark[], parent: number): { First: PdfValue; Last: PdfValue } => {
      const ids = list.map(() => w.reserve())
      list.forEach((m, i) => {
        const kids = m.kids.length ? { ...write(m.kids, ids[i]), Count: -count(m.kids) } : {}
        w.add({ Title: text(m.title), Parent: ref(parent), Dest: m.dest, ...(i ? { Prev: ref(ids[i - 1]) } : {}), ...(i < ids.length - 1 ? { Next: ref(ids[i + 1]) } : {}), ...kids }, ids[i])
      })
      return { First: ref(ids[0]), Last: ref(ids[ids.length - 1]) }
    }
    w.add({ Type: name('Outlines'), ...write(top, root), Count: top.length }, root)
    catalog.Outlines = ref(root)
    catalog.PageMode = name('UseOutlines')
  }
}

type Places = Map<string, { id: number; matrix: Matrix; sheet: Sheet }>

function overlap(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  const width = Math.min(a.x + a.width, b.x + b.width) - x
  const height = Math.min(a.y + a.height, b.y + b.height) - y
  return width > 0 && height > 0 ? { x, y, width, height } : null
}

/** A line of the app's own face, as shapes, no wider than there is room for. */
function caption(said: string, size: number, room: number): PlacedGlyph[] | null {
  const face = creativeFonts.available().find((f) => f.family === SHAPING_FALLBACK && !f.italic && fontBytes.get(f))
  const run = face && shapeRun({ text: said, start: 0, end: said.length, face, weight: 400, features: [], direction: 'ltr', language: 'en' })
  if (!face || !run) return null
  const wide = run.glyphs.reduce((n, g) => n + g.advance, 0) * (size / run.upem)
  const s = (size / run.upem) * Math.min(1, room / Math.max(wide, 1e-6))
  let x = 0
  return run.glyphs.map((g) => {
    const at: PlacedGlyph = { face, weight: 400, glyphId: g.glyphId, x, y: 0, sx: s, sy: s, advance: g.advance * s, cluster: g.cluster }
    x += g.advance * s
    return at
  })
}

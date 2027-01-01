import { isEmpty, type Rect } from '../../../object/bounds'
import { cropMarkMargin, cropMarks, CROP_MARKS_PT } from '../../../services/bleed'
import { compose, type Matrix } from '../../../object/transform'
import { engineFor, iccProfiles, type ColorEngine } from '../../../services/colorManagement'
import type { FidelityNote } from '../../../services/exportPipeline'
import { creativeImages } from '../../../services/images'
import { name, PdfContent, ref, type PdfValue } from '../../../services/pdf/pdfWriter'
import { pdfInfo, pdfx } from '../../../services/pdf/pdfx'
import type { Palette } from '../../../services/swatches'
import type { TracePayload } from '../model/types'
import { documentInks, plateResolver } from '../render/separations'
import { ensureImages, prepareTargets, type PreparedTarget } from './exportPrep'
import { notesForTargets } from './fidelity'
import { PdfPainter, Resources, type PdfSource, type TextExport } from './pdfPainter'
import { liveGlyphs, textObjectEmbeddable } from './textRuns'

/**
 * PDF from a Trace drawing (26.12): vector where PDF can say it, drawn as
 * pixels at a stated resolution where it cannot, and print-ready when asked —
 * one page per artboard, or one artboard's page.
 *
 * - **Profiles.** `print` is PDF/X-4: every colour CMYK through the
 *   document's profile, spot inks as Separation colour spaces, overprint
 *   kept, the profile embedded as the output intent, trim and bleed boxes,
 *   `Trapped` False (26.11's decision). `screen` is RGB, as the canvas shows it.
 * - **Native.** Paths and fill rules; strokes PDF's own stroke draws (centred,
 *   uniform, dashes from the start); solid paint; linear and radial
 *   gradients, transparency in them as a soft mask; patterns as tiling
 *   patterns; clipping groups; opacity and blend modes as transparency
 *   groups; opacity masks as luminosity soft masks; knockout and
 *   non-isolated groups as PDF's own; text, its fonts embedded.
 * - **Outlined.** Aligned strokes, width profiles and corner-aligned dashes,
 *   as the stroke's filled outline; text on request or when its font's
 *   licence forbids embedding.
 * - **Drawn as pixels** at `rasterPpi`, and said so before the export runs:
 *   raster effects, conic and freeform gradients. For print each is drawn ink
 *   by ink — plates of the same artwork — so a black stays black ink and a
 *   spot ink stays its own channel, instead of a round trip through RGB.
 *
 * What is decided where is `fidelity.ts`'s table; this module only follows it.
 */

export type PdfProfile = 'print' | 'screen'
export type { TextExport }
export { deviceNTint } from './pdfPainter'

export interface PdfExportInput {
  payload: TracePayload
  /** One artboard's id; absent or null, every artboard as a page. */
  target?: string | null
  profile: PdfProfile
  text: TextExport
  /** Include each artboard's bleed. */
  bleed: boolean
  /** Printer's crop marks outside the bleed, on the trim's lines (the Core's `cropMarks`). */
  cropMarks?: boolean
  /** Pixels per inch for what is drawn as pixels. */
  rasterPpi: number
  title: string
  palette?: Palette
  documentId?: string | null
  /** HarfBuzz's subsetter, for embedding fonts as static instances (variable faces pinned to the weight drawn). */
  subsetWasm?: () => Promise<ArrayBuffer>
  signal?: AbortSignal
  progress?: (fraction: number) => void
  now?: Date
}

export interface PdfExportResult {
  bytes: Uint8Array
  notes: FidelityNote[]
}

export class PdfExportError extends Error {
  constructor(readonly reason: 'needs-cmyk-profile' | 'nothing') {
    super(reason)
    this.name = 'PdfExportError'
  }
}

/** What the painter asks of a drawing's target. */
function sourceOf(input: PdfExportInput, engine: ColorEngine, prep: PreparedTarget): PdfSource {
  return {
    sourceOf: (drawn) => prep.resolver.sourceOf(drawn),
    plates() {
      const inks = documentInks(input.payload, { palette: input.palette, documentId: input.documentId })
      const report = { guessed: false }
      return { inks, lists: inks.map((_, k) => prep.compileWith(plateResolver(engine, inks, k, report))) }
    },
    glyphs(op) {
      const live = liveGlyphs(prep, op, true)
      return live && live.glyphs.map((g, i) => ({ face: g.face, weight: g.weight, glyphId: g.glyphId, matrix: compose(live.world, g.m), text: live.textOf(g, i) }))
    },
    async original(op) {
      const object = prep.scene.tree.objects[op.objectId]
      return object?.domain.type === 'trace.image' ? creativeImages.original(object.domain.source.blobId) : null
    },
  }
}

export { pdfNotes } from './notes'

/** Export a drawing — every artboard as a page, or one of them — as PDF. */
export async function exportPdf(input: PdfExportInput): Promise<PdfExportResult> {
  const engine = engineFor(input.payload.settings.color)
  const print = input.profile === 'print'
  if (print && (!engine.cmykProfile || !engine.settings.cmyk || !iccProfiles.bytes(engine.settings.cmyk.id))) throw new PdfExportError('needs-cmyk-profile')
  await ensureImages(input.payload)
  const ex = new PdfPainter({ print, text: input.text, rasterPpi: input.rasterPpi, subsetWasm: input.subsetWasm, signal: input.signal }, engine)
  const w = ex.writer
  const prepared = prepareTargets(input.payload, input.target, { palette: input.palette, documentId: input.documentId, bleed: input.bleed, forPrint: print, engine })
  const pagesId = w.reserve()
  const kids: number[] = []
  for (let i = 0; i < prepared.length; i++) {
    const prep = prepared[i]
    const bled = prep.bleed
    if (isEmpty(bled) || bled.width <= 0 || bled.height <= 0) continue
    // with crop marks the page reaches past the bleed far enough to hold them
    const margin = input.cropMarks ? cropMarkMargin(CROP_MARKS_PT) : 0
    const media = margin ? { x: bled.x - margin, y: bled.y - margin, width: bled.width + 2 * margin, height: bled.height + 2 * margin } : bled
    ex.begin(sourceOf(input, engine, prep))
    // document (y down) → page (y up), the media box's corner at the origin
    const toPage: Matrix = [1, 0, 0, -1, -media.x, media.y + media.height]
    const content = new PdfContent()
    const res = new Resources()
    content.transform(toPage)
    await ex.nodes(prep.nodes, content, res, { base: toPage, space: ex.outputSpace, path: [] })
    if (input.cropMarks) {
      // the marks in every ink (registration) for print, black on screen; a quarter-point hairline
      const trim = prep.trim
      const bleed: [number, number, number, number] = [trim.y - bled.y, bled.x + bled.width - (trim.x + trim.width), bled.y + bled.height - (trim.y + trim.height), trim.x - bled.x]
      content.save().lineWidth(0.25).lineCap(0)
      if (print) content.strokeCmyk(1, 1, 1, 1)
      else content.strokeRgb(0, 0, 0)
      for (const mark of cropMarks(trim, bleed, CROP_MARKS_PT)) content.moveTo(mark.x1, mark.y1).lineTo(mark.x2, mark.y2)
      content.strokePath().restore()
    }
    const contentId = w.stream({}, content.toString())
    const box = (r: Rect) => [r.x - media.x, media.y + media.height - (r.y + r.height), r.x - media.x + r.width, media.y + media.height - r.y]
    kids.push(
      w.add({
        Type: name('Page'),
        Parent: ref(pagesId),
        MediaBox: [0, 0, media.width, media.height],
        TrimBox: box(prep.trim),
        BleedBox: box(bled),
        Resources: res.dict(),
        Contents: ref(contentId),
        Group: { S: name('Transparency'), CS: name(print ? 'DeviceCMYK' : 'DeviceRGB'), I: true },
      }),
    )
    input.progress?.((i + 1) / prepared.length)
    await new Promise<void>((r) => setTimeout(r, 0))
  }
  if (!kids.length) throw new PdfExportError('nothing')
  await ex.embedFonts()
  w.add({ Type: name('Pages'), Kids: kids.map(ref), Count: kids.length }, pagesId)
  const now = input.now ?? new Date()
  const catalog: Record<string, PdfValue> = { Type: name('Catalog'), Pages: ref(pagesId) }
  const info = pdfInfo(input.title, 'Lattice Trace', now)
  if (print) {
    pdfx(w, { standard: 'x4', profile: { name: engine.cmykProfile!.name, bytes: iccProfiles.bytes(engine.settings.cmyk!.id)! }, title: input.title, creator: 'Lattice Trace', now }, catalog, info)
  }
  const catalogId = w.add(catalog)
  const infoId = w.add(info)
  const bytes = await w.finish(catalogId, infoId)
  const ppi = Number.isFinite(ex.lowestPpi) ? Math.floor(ex.lowestPpi) : input.rasterPpi
  const notes = notesForTargets(
    input.payload,
    prepared,
    { kind: ex.kind, ppi, text: input.text, profile: print ? engine.cmykProfile!.name : 'sRGB' },
    (id) => textObjectEmbeddable(input.payload, id),
  )
  return { bytes, notes }
}

import { detached } from '@/lib/async/detached'
import type { CreativeExportFormat } from '../../../core/capabilities'
import { creativeExports, type ExportDescriptor, type ExportOptionSchema } from '../../../services/exportPipeline'
import { iccProfiles } from '../../../services/colorManagement'
import { subsetWasm } from '../../../services/subsetWasm'
import { requestFonts, familiesIn } from '../layout/fonts'
import { paginate } from '../model/spreads'
import { folioRuntime } from '../model/runtime'
import { FOLIO_MODE_ID } from '../model/types'
import { PDF_DEFAULTS, pdfFidelity, pdfInput, readPdfSettings, type FolioSource } from './settings'

/**
 * Folio's formats, as the shared dialogue and the jobs take them (29.13): the
 * PDF, a page as a picture, and the publication itself. The PDF's own dialogue
 * asks more than this one lists; both start the same job with the same record.
 */

const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)
const blob = (bytes: Uint8Array, type: string) => new Blob([bytes as BlobPart], { type })

const choice = <K extends string>(id: string, label: string, values: readonly K[], fallback: K): ExportOptionSchema => ({ kind: 'select', id, labelKey: `folio.pdf.${label}.label`, default: fallback, options: values.map((value) => ({ value, labelKey: `folio.pdf.${label}.${value}` })) })
const toggle = (id: string, fallback: boolean): ExportOptionSchema => ({ kind: 'toggle', id, labelKey: `folio.pdf.options.${id}`, default: fallback })

/** A refusal of the writer's, in the reader's words. */
async function said(run: () => Promise<Blob>): Promise<Blob> {
  try {
    return await run()
  } catch (e) {
    const named = e as { name?: string; reason?: string; messageKey?: string }
    if (!named.messageKey && (named.name === 'FolioPdfError' || named.name === 'RasterEncodeError') && named.reason) throw Object.assign(new Error(named.reason), { messageKey: `folio.pdf.failed.${named.reason}` })
    throw e
  }
}

export const folioPdf: ExportDescriptor<FolioSource> = {
  modeId: FOLIO_MODE_ID,
  reportsProgress: true,
  options: [
    choice('standard', 'standard', ['x4', 'x1a', 'x3', 'screen'], PDF_DEFAULTS.standard),
    choice('layout', 'layout', ['pages', 'spreads', 'booklet'], PDF_DEFAULTS.layout),
    choice('text', 'text', ['subset', 'live', 'outline'], PDF_DEFAULTS.text),
    toggle('marks', PDF_DEFAULTS.marks),
    toggle('bleed', PDF_DEFAULTS.bleed),
    toggle('tagged', PDF_DEFAULTS.tagged),
    toggle('bookmarks', PDF_DEFAULTS.bookmarks),
    toggle('links', PDF_DEFAULTS.links),
    { kind: 'number', id: 'ppi', labelKey: 'folio.pdf.options.ppi', default: PDF_DEFAULTS.ppi, min: 36, max: 2400, step: 1, unitKey: 'folio.pdf.ppiUnit' },
  ],
  prepare: async (source) => {
    for (const d of source.documents) requestFonts(familiesIn(d.payload))
  },
  fidelity: (source, options) => pdfFidelity(source, readPdfSettings(options)),
  format: {
    id: 'folio.pdf',
    labelKey: 'folio.pdf.formats.pdf',
    extension: 'pdf',
    mimeType: 'application/pdf',
    run: (source, options, signal, progress) =>
      said(async () => {
        const { exportFolioPdf } = await import('./pdfExport')
        const settings = readPdfSettings(options)
        const { bytes } = await exportFolioPdf({ ...pdfInput(source, settings), subsetWasm, signal, progress: (f, step) => progress?.(f * 0.97, `folio.pdf.steps.${step}`) })
        if (settings.standard !== 'screen') {
          // read back as a printer's software would: a file that does not keep to its standard is not handed over as one that does
          progress?.(0.98, 'folio.pdf.steps.check')
          const { preflightPdfx } = await import('../../../services/pdf/preflight')
          const { cmyk } = source.documents[0].payload.color
          const { ok, findings } = await preflightPdfx(bytes, settings.standard, { profileBytes: cmyk ? (iccProfiles.bytes(cmyk.id) ?? undefined) : undefined, components: 4 })
          if (!ok) throw Object.assign(new Error(findings.map((f) => `${f.rule}${f.page ? ` (${f.page})` : ''}: ${f.detail ?? ''}`).join('; ')), { messageKey: 'folio.pdf.failed.preflight' })
        }
        return blob(bytes, 'application/pdf')
      }),
  },
}

const pageImage = (format: 'png' | 'jpeg'): ExportDescriptor<FolioSource> => ({
  modeId: FOLIO_MODE_ID,
  reportsProgress: true,
  words: { pages: 'folio.pdf.pageCount' },
  options: [
    { kind: 'number', id: 'ppi', labelKey: 'folio.pdf.options.ppi', default: 144, min: 18, max: 1200, step: 1, unitKey: 'folio.pdf.ppiUnit' },
    toggle('bleed', false),
    format === 'png' ? toggle('transparent', false) : { kind: 'number', id: 'quality', labelKey: 'folio.pdf.options.quality', default: 90, min: 1, max: 100, step: 1 },
  ],
  targets: (source) => (source.documents[0] ? paginate(source.documents[0].payload).pages.map((p) => ({ id: p.page.id, name: p.label, kind: 'page' as const })) : []),
  hold: () => () => void import('./pageImages').then((m) => m.forgetPages()).catch(detached('folio pageImages')),
  format: {
    id: `folio.${format}`,
    labelKey: `folio.pdf.formats.${format}`,
    extension: format === 'jpeg' ? 'jpg' : 'png',
    mimeType: `image/${format}`,
    run: (source, o, signal) =>
      said(async () => {
        const { exportPageImage } = await import('./pageImages')
        const [document] = source.documents
        const page = typeof o.target === 'string' ? o.target : paginate(document.payload).pages[0]?.page.id
        return blob(await exportPageImage({ document, page, format, ppi: num(o.ppi, 144), bleed: o.bleed === true, transparent: o.transparent === true, quality: num(o.quality, 90) / 100, signal }), `image/${format}`)
      }),
  },
})

const native = folioRuntime.exportFormats().find((f) => f.id === 'folio.native')!
const publication: ExportDescriptor<FolioSource> = {
  modeId: FOLIO_MODE_ID,
  reportsProgress: false,
  options: [],
  format: { ...(native as unknown as CreativeExportFormat<FolioSource>), labelKey: 'folio.pdf.formats.native', run: (source, o, signal) => native.run(source.documents[0].payload as never, o, signal) },
}

export function registerFolioExports(): void {
  for (const d of [folioPdf, pageImage('png'), pageImage('jpeg'), publication]) if (!creativeExports.get(d.format.id)) creativeExports.register(d as ExportDescriptor)
}

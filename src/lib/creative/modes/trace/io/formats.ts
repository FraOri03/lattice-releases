import type { CreativeExportFormat } from '../../../core/capabilities'
import { creativeExports, type ExportDescriptor, type ExportOptionSchema, type FidelityNote } from '../../../services/exportPipeline'
import { subsetWasm } from '../../../services/subsetWasm'
import { loadTextEngine } from '../model/text'
import { registerTraceExportFormat, traceRuntime } from '../model/runtime'
import { TRACE_MODE_ID, type TracePayload } from '../model/types'
import { ensureImages, exportTargets } from './exportPrep'
import { pdfNotes, rasterNotes, svgNotes } from './notes'
import type { PdfProfile, TextExport } from './pdfExport'
import type { RasterColorSpace, RasterFormat } from '../../../services/rasterEncode'

/**
 * Trace's export formats (26.12), as the shared dialogue (25.5) offers them:
 * each a format the runtime can run, the options the dialogue asks, the
 * targets it can make a file of (artboards, and selected objects as assets),
 * what it changes — said before it runs — and what must be ready first.
 *
 * Every option is a plain value, so a preset is a plain record and a job
 * holds everything it needs: the document, the options, nothing live. The
 * encoders are loaded when an export runs; what an export will change is said
 * without them (`notes.ts`).
 */

const str = (v: unknown, fallback: string) => (typeof v === 'string' ? v : fallback)
const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)
const target = (o: Record<string, unknown>) => (typeof o.target === 'string' ? o.target : null)
const title = (o: Record<string, unknown>) => str(o.documentName, 'Trace')
const documentId = (o: Record<string, unknown>) => (typeof o.documentId === 'string' ? o.documentId : null)
const blob = (bytes: Uint8Array | string, type: string) => new Blob([bytes as BlobPart], { type })

/** A refusal an encoder gives, as a failure the jobs tray can say in the reader's words. */
async function said(run: () => Promise<Blob>): Promise<Blob> {
  try {
    return await run()
  } catch (e) {
    // the encoders' refusals carry a reason; their modules are not loaded until an export runs
    const named = e as { name?: string; reason?: string }
    if ((named.name === 'RasterEncodeError' || named.name === 'PdfExportError') && named.reason) throw Object.assign(new Error(named.reason), { messageKey: `trace.export.error.${named.reason}` })
    throw e
  }
}

/** Fonts laid out and images loaded: what every Trace export needs before it can say or draw anything. */
async function prepare(payload: TracePayload): Promise<void> {
  await loadTextEngine()
  await ensureImages(payload)
}

const TEXT_OPTION = (fallback: TextExport): ExportOptionSchema => ({
  kind: 'select',
  id: 'text',
  labelKey: 'trace.export.option.text',
  default: fallback,
  options: [
    { value: 'subset', labelKey: 'trace.export.text.subset', hintKey: 'trace.export.text.subsetHint' },
    { value: 'live', labelKey: 'trace.export.text.live', hintKey: 'trace.export.text.liveHint' },
    { value: 'outline', labelKey: 'trace.export.text.outline', hintKey: 'trace.export.text.outlineHint' },
  ],
})

const pdf: ExportDescriptor<TracePayload> = {
  modeId: TRACE_MODE_ID,
  reportsProgress: true,
  options: [
    {
      kind: 'select',
      id: 'profile',
      labelKey: 'trace.export.option.profile',
      default: 'screen',
      options: [
        { value: 'screen', labelKey: 'trace.export.profile.screen', hintKey: 'trace.export.profile.screenHint' },
        { value: 'print', labelKey: 'trace.export.profile.print', hintKey: 'trace.export.profile.printHint' },
      ],
    },
    TEXT_OPTION('subset'),
    { kind: 'toggle', id: 'bleed', labelKey: 'trace.export.option.bleed', default: true },
    // the Core's crop marks (pagina al vivo), outside the bleed
    { kind: 'toggle', id: 'cropMarks', labelKey: 'trace.export.option.cropMarks', default: false },
    { kind: 'number', id: 'rasterPpi', labelKey: 'trace.export.option.rasterPpi', default: 300, min: 36, max: 2400, step: 1, unitKey: 'trace.export.unit.ppi' },
  ],
  targets: (payload, context) => exportTargets(payload, context),
  prepare,
  fidelity: (payload, o) =>
    pdfNotes({ payload, target: target(o), profile: str(o.profile, 'screen') as PdfProfile, text: str(o.text, 'subset') as TextExport, bleed: o.bleed !== false, rasterPpi: num(o.rasterPpi, 300), documentId: documentId(o) }),
  format: {
    id: 'trace.pdf',
    labelKey: 'trace.export.pdf',
    extension: 'pdf',
    mimeType: 'application/pdf',
    run: (payload, o, signal, progress) => said(async () => {
      const { exportPdf } = await import('./pdfExport')
      const { bytes } = await exportPdf({
        payload,
        target: target(o),
        profile: str(o.profile, 'screen') as PdfProfile,
        text: str(o.text, 'subset') as TextExport,
        bleed: o.bleed !== false,
        cropMarks: o.cropMarks === true,
        rasterPpi: num(o.rasterPpi, 300),
        title: title(o),
        documentId: documentId(o),
        subsetWasm,
        signal,
        progress: (f) => progress?.(f),
      })
      return blob(bytes, 'application/pdf')
    }),
  },
}

const svg: ExportDescriptor<TracePayload> = {
  modeId: TRACE_MODE_ID,
  reportsProgress: false,
  options: [TEXT_OPTION('subset'), { kind: 'number', id: 'rasterPpi', labelKey: 'trace.export.option.rasterPpi', default: 144, min: 36, max: 1200, step: 1, unitKey: 'trace.export.unit.ppi' }],
  targets: (payload, context) => exportTargets(payload, context),
  prepare,
  fidelity: (payload, o) => svgNotes({ payload, target: target(o), text: str(o.text, 'subset') as TextExport, rasterPpi: num(o.rasterPpi, 144), documentId: documentId(o) }),
  format: {
    id: 'trace.svg',
    labelKey: 'trace.export.svg',
    extension: 'svg',
    mimeType: 'image/svg+xml',
    async run(payload, o, signal) {
      const { exportSvg } = await import('./svgExport')
      const { svg: text } = await exportSvg({ payload, target: target(o), text: str(o.text, 'subset') as TextExport, rasterPpi: num(o.rasterPpi, 144), title: title(o), documentId: documentId(o), subsetWasm, signal })
      return blob(text, 'image/svg+xml')
    },
  },
}

function raster(format: RasterFormat): ExportDescriptor<TracePayload> {
  const mime = format === 'png' ? 'image/png' : format === 'jpeg' ? 'image/jpeg' : 'image/webp'
  return {
    modeId: TRACE_MODE_ID,
    reportsProgress: true,
    options: [
      { kind: 'number', id: 'ppi', labelKey: 'trace.export.option.ppi', default: 72, min: 9, max: 2400, step: 1, unitKey: 'trace.export.unit.ppi' },
      {
        kind: 'select',
        id: 'colorSpace',
        labelKey: 'trace.export.option.colorSpace',
        default: 'srgb',
        options: [
          { value: 'srgb', labelKey: 'trace.export.colorSpace.srgb' },
          { value: 'display-p3', labelKey: 'trace.export.colorSpace.p3', hintKey: 'trace.export.colorSpace.p3Hint' },
        ],
      },
      ...(format !== 'jpeg'
        ? [
            {
              kind: 'select' as const,
              id: 'background',
              labelKey: 'trace.export.option.background',
              default: 'transparent',
              options: [
                { value: 'transparent', labelKey: 'trace.export.background.transparent' },
                { value: 'white', labelKey: 'trace.export.background.white' },
              ],
            },
          ]
        : []),
      ...(format !== 'png' ? [{ kind: 'number' as const, id: 'quality', labelKey: 'trace.export.option.quality', default: 90, min: 1, max: 100, step: 1 }] : []),
    ],
    targets: (payload, context) => exportTargets(payload, context),
    prepare,
    fidelity: (payload, o) => rasterNotes({ payload, target: target(o), ppi: num(o.ppi, 72), colorSpace: str(o.colorSpace, 'srgb') as RasterColorSpace, documentId: documentId(o) }),
    format: {
      id: `trace.${format}`,
      labelKey: `trace.export.${format}`,
      extension: format === 'jpeg' ? 'jpg' : format,
      mimeType: mime,
      run: (payload, o, signal, progress) => said(async () => {
        const { exportRaster } = await import('./rasterExport')
        const { bytes } = await exportRaster({
          payload,
          target: target(o),
          format,
          ppi: num(o.ppi, 72),
          colorSpace: str(o.colorSpace, 'srgb') as RasterColorSpace,
          background: str(o.background, 'transparent') === 'white' ? 'white' : 'transparent',
          quality: num(o.quality, 90) / 100,
          documentId: documentId(o),
          signal,
          progress: (f) => progress?.(f),
        })
        return blob(bytes, mime)
      }),
    },
  }
}

/** The drawing itself, for another Lattice project or a backup: everything kept. */
const native: ExportDescriptor<TracePayload> = {
  modeId: TRACE_MODE_ID,
  reportsProgress: false,
  options: [],
  fidelity: (): FidelityNote[] => [],
  format: traceRuntime.exportFormats().find((f) => f.id === 'trace.native') as CreativeExportFormat<TracePayload>,
}

export const TRACE_EXPORTS: readonly ExportDescriptor<TracePayload>[] = [pdf, svg, raster('png'), raster('jpeg'), raster('webp'), native]

/** Offer Trace's formats to the dialogue and the runtime. Idempotent. */
export function registerTraceExports(): void {
  for (const d of TRACE_EXPORTS) {
    if (!creativeExports.get(d.format.id)) creativeExports.register(d as ExportDescriptor)
    registerTraceExportFormat(d.format)
  }
}

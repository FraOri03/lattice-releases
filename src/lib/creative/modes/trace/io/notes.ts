import { engineFor, iccProfiles } from '../../../services/colorManagement'
import type { FidelityNote } from '../../../services/exportPipeline'
import type { TracePayload } from '../model/types'
import { prepareTargets, type PreparedTarget } from './exportPrep'
import { notesForTargets } from './fidelity'
import type { PdfExportInput } from './pdfExport'
import type { RasterExportInput } from './rasterExport'
import type { SvgExportInput } from './svgExport'
import { textObjectEmbeddable } from './textRuns'

/**
 * What each Trace export will change, said before it runs (26.12) — kept
 * apart from the encoders, so the dialogue can say it without loading them:
 * the encoders are loaded when an export runs, not when the workbench opens.
 * The census behind every note is `fidelity.ts`'s, the one the encoders' own
 * notes come from.
 */

/** The most pixels one raster export makes: beyond it, a lower resolution. */
export const MAX_RASTER_PIXELS = 40_000_000

/** The pixel size an export at `ppi` makes. */
export function rasterSize(width: number, height: number, ppi: number): { width: number; height: number } {
  return { width: Math.max(1, Math.round((width * ppi) / 72)), height: Math.max(1, Math.round((height * ppi) / 72)) }
}

/** What a PDF export with these options will change — or, for print without a profile, that it cannot run. */
export function pdfNotes(input: Omit<PdfExportInput, 'title'>): FidelityNote[] {
  const engine = engineFor(input.payload.settings.color)
  // said before it runs: a print file needs the profile it is printed through
  if (input.profile === 'print' && (!engine.cmykProfile || !engine.settings.cmyk || !iccProfiles.bytes(engine.settings.cmyk.id))) {
    return [{ key: 'trace.export.fidelity.needsCmykProfile', severity: 'lost', count: 1, blocks: true }]
  }
  const targets = prepareTargets(input.payload, input.target, { palette: input.palette, documentId: input.documentId, bleed: input.bleed, forPrint: input.profile === 'print', engine })
  return notesForTargets(
    input.payload,
    targets,
    { kind: input.profile === 'print' ? 'pdfPrint' : 'pdfScreen', ppi: input.rasterPpi, text: input.text, profile: input.profile === 'print' ? (engine.cmykProfile?.name ?? '') : 'sRGB' },
    (id) => textObjectEmbeddable(input.payload, id),
  )
}

function firstArtboard(payload: TracePayload): string | null {
  return [...payload.artboards].sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0))[0]?.id ?? null
}

/** The one target an SVG file draws: the one asked for, or the first artboard — the whole drawing when there are none. */
export function svgTarget(input: Pick<SvgExportInput, 'payload' | 'target' | 'palette' | 'documentId'>): PreparedTarget {
  const engine = engineFor(input.payload.settings.color)
  const [first] = prepareTargets(input.payload, input.target ?? firstArtboard(input.payload), { palette: input.palette, documentId: input.documentId, engine })
  return first ?? prepareTargets(input.payload, null, { engine })[0]
}

/** What an SVG export with these options will change — said before it runs. */
export function svgNotes(input: Omit<SvgExportInput, 'title'>): FidelityNote[] {
  return notesForTargets(input.payload, [svgTarget(input)], { kind: 'svg', ppi: input.rasterPpi, text: input.text, profile: 'sRGB' }, (id) => textObjectEmbeddable(input.payload, id))
}

/** The one target a raster file draws: the one asked for, or the first artboard — the whole drawing when there are none. */
export function rasterTargets(input: Pick<RasterExportInput, 'payload' | 'target' | 'palette' | 'documentId'>): PreparedTarget[] {
  const engine = engineFor(input.payload.settings.color)
  return prepareTargets(input.payload, input.target, { palette: input.palette, documentId: input.documentId, engine }).slice(0, 1)
}

/** What a raster export will change — or, too large to make, that it cannot run. */
export function rasterNotes(input: Omit<RasterExportInput, 'format'>): FidelityNote[] {
  const targets = rasterTargets(input)
  const notes = notesForTargets(input.payload, targets, { kind: 'raster', profile: input.colorSpace === 'display-p3' ? 'Display P3' : 'sRGB' })
  // said before it runs: an image too large to make at this resolution is not started
  const size = targets[0] ? rasterSize(targets[0].trim.width, targets[0].trim.height, input.ppi) : null
  if (size && size.width * size.height > MAX_RASTER_PIXELS) notes.unshift({ key: 'trace.export.fidelity.tooLarge', severity: 'lost', count: 1, values: { width: size.width, height: size.height }, blocks: true })
  return notes
}

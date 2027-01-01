import type { Rect } from '../../../object/bounds'
import type { Matrix } from '../../../object/transform'
import { creativeDocuments, type CreativeDocumentStore } from '../../../core/persistence'
import { renderContract, type ColorConversionNotice, type ColorStatement, type RenderOutput, type RenderProvider } from '../../../interop/renderContract'
import { engineFor, iccProfiles, type DocumentColor } from '../../../services/colorManagement'
import { colorCensus, renderSeparations } from './separations'
import type { Palette } from '../../../services/swatches'
import { placedDrawing, traceDescriber } from '../interop/placed'
import { SceneIndex } from '../model/scene'
import { loadTrace } from '../model/serialize'
import { DEFAULT_RASTER_PPI, TRACE_DOCUMENT_KIND, type TracePayload } from '../model/types'
import { compileScene, type RGBA } from './displayList'
import { softRender, toRgba8, type SoftSurface } from './softRaster'

/**
 * Rendering a document for somebody else (26.6): an export, or a placement in
 * another environment through the render contract (25.6).
 *
 * Both render with the reference rasteriser, the artwork only — no paper, no
 * guides, hidden and non-exporting objects left out — and both compute raster
 * effects at **the document's raster resolution** (`settings.rasterPpi`), not
 * at the screen's: a shadow is the same pixels whichever machine exports it,
 * and whatever the export's own resolution, it is that rasterisation resampled.
 * On screen the GPU computes raster effects at the screen's resolution, which
 * is sharper when zoomed past the document's; the document's is what ships.
 */

/** Pixels per document unit raster effects are computed at: the document's ppi over 72 points an inch. */
export function rasterScaleOf(payload: TracePayload): number {
  return (payload.settings.rasterPpi ?? DEFAULT_RASTER_PPI) / 72
}

export interface RegionRenderOptions {
  palette?: Palette
  documentId?: string | null
  /** Straight-alpha colour under the artwork; transparent when absent. */
  background?: RGBA
}

/** Render `region` of a document at `pixelsPerUnit`. */
export function renderRegion(payload: TracePayload, region: Rect, pixelsPerUnit: number, options: RegionRenderOptions = {}): SoftSurface {
  const scene = SceneIndex.forPayload(payload)
  const nodes = compileScene(payload, scene, { cull: region, forExport: true, palette: options.palette, documentId: options.documentId })
  const width = Math.max(1, Math.ceil(region.width * pixelsPerUnit))
  const height = Math.max(1, Math.ceil(region.height * pixelsPerUnit))
  const view: Matrix = [pixelsPerUnit, 0, 0, pixelsPerUnit, -region.x * pixelsPerUnit, -region.y * pixelsPerUnit]
  return softRender(nodes, view, width, height, options.background, { rasterScale: rasterScaleOf(payload) })
}

/** A profile's name as a statement says it: the bytes' own, the reference's when they are not here. */
function profileName(ref: { id: string; name: string } | null | undefined, fallback: string): string {
  return ref ? (iccProfiles.get(ref.id)?.name ?? ref.name) : fallback
}

/**
 * What placing this drawing into `request.color` takes (26.11), in words: a
 * CMYK destination gets its RGB and grey colours converted into its profile
 * and its CMYK numbers kept, as print workflows keep them; a screen
 * destination gets CMYK converted through the drawing's own profile — or
 * approximated, and said to be, when it has none.
 */
function statementFor(payload: TracePayload, request: Parameters<RenderProvider>[0], documentId: string): ColorStatement {
  const source = engineFor(payload.settings.color).settings
  const census = colorCensus(payload, { documentId })
  const conversions: ColorConversionNotice[] = []
  const sourceRgb = source.rgb === 'display-p3' ? 'Display P3' : 'sRGB'
  if (request.color?.mode === 'cmyk') {
    const to = profileName(request.color.profile ?? source.cmyk, 'CMYK')
    const intent = request.color.intent ?? source.intent
    const approximate = !(request.color.profile ?? source.cmyk) || !iccProfiles.has((request.color.profile ?? source.cmyk)!.id)
    if (census.rgb) conversions.push({ from: sourceRgb, to, intent, count: census.rgb, ...(approximate ? { approximate } : {}) })
    if (census.gray) conversions.push({ from: 'Grey', to, intent: null, count: census.gray, kept: true })
    if (census.cmyk) conversions.push({ from: profileName(source.cmyk, 'CMYK'), to, intent: null, count: census.cmyk, kept: true })
    return { space: 'separations', conversions, spots: census.spots }
  }
  if (census.cmyk) {
    const managed = !!source.cmyk && iccProfiles.has(source.cmyk.id)
    conversions.push({ from: profileName(source.cmyk, 'CMYK'), to: 'sRGB', intent: 'relative', count: census.cmyk, ...(managed ? {} : { approximate: true }) })
  }
  if (census.spots.length) conversions.push({ from: 'Spot inks', to: 'sRGB', intent: 'relative', count: census.spots.length })
  return { space: 'srgb', conversions, spots: [] }
}

/**
 * The provider a placing environment reaches through the render contract: it
 * loads the stored document, renders the region asked for at the resolution
 * asked for, effects and all, and hands back pixels — or, for a CMYK
 * destination, its plates (26.11), spot inks included — with a statement of
 * every conversion it made. The placing environment never imports this engine.
 */
export function traceRenderProvider(store: CreativeDocumentStore = creativeDocuments): RenderProvider {
  return async (request) => {
    const stored = await store.payload(request.documentId)
    if (!stored) throw new Error(`no stored drawing ${request.documentId}`)
    const { payload, region: whole } = placedDrawing(loadTrace(stored.raw, stored.schema), request.view, request.layers)
    const region = request.region ?? whole
    const meta = await store.meta(request.documentId)
    if (request.format === 'pdf') return placedPdf(payload, region, request, meta?.title ?? '', meta?.modifiedAt ?? 0)
    const color = statementFor(payload, request, request.documentId)
    if (request.color?.mode === 'cmyk') {
      const source = engineFor(payload.settings.color).settings
      const destination: DocumentColor = { ...source, mode: 'cmyk', cmyk: request.color.profile ?? source.cmyk, intent: request.color.intent ?? source.intent }
      const sep = renderSeparations(payload, region, request.resolution, { documentId: request.documentId, engine: engineFor(destination) })
      if (request.signal?.aborted) throw new DOMException('the render was cancelled', 'AbortError')
      const output: RenderOutput = { kind: 'separations', width: sep.width, height: sep.height, inks: sep.inks, planes: sep.planes }
      return { output, renderedFrom: meta?.modifiedAt ?? 0, color }
    }
    const surface = renderRegion(payload, region, request.resolution, { documentId: request.documentId })
    if (request.signal?.aborted) throw new DOMException('the render was cancelled', 'AbortError')
    const pixels = toRgba8(surface)
    const bitmap =
      typeof createImageBitmap === 'function' && typeof ImageData !== 'undefined'
        ? await createImageBitmap(new ImageData(new Uint8ClampedArray(pixels), surface.width, surface.height))
        : new Blob([pixels], { type: 'application/octet-stream' })
    return { output: { kind: 'raster', bitmap, width: surface.width, height: surface.height }, renderedFrom: meta?.modifiedAt ?? 0, color }
  }
}

/**
 * A drawing as a page of PDF (29.9): lines as lines, its fonts in it, and — for
 * a CMYK destination — in that destination's profile with its spot inks as inks.
 * What PDF cannot say is drawn at the resolution asked for, as the drawing's own
 * export does.
 */
async function placedPdf(payload: TracePayload, region: Rect, request: Parameters<RenderProvider>[0], title: string, modifiedAt: number): ReturnType<RenderProvider> {
  // asked for by an export alone: it is not carried by every placement
  const { exportPdf } = await import('../io/pdfExport')
  const print = request.color?.mode === 'cmyk'
  const source = engineFor(payload.settings.color).settings
  const color: DocumentColor = print ? { ...source, mode: 'cmyk', cmyk: request.color?.profile ?? source.cmyk, intent: request.color?.intent ?? source.intent } : source
  const { bytes } = await exportPdf({ payload: { ...payload, settings: { ...payload.settings, color } }, profile: print ? 'print' : 'screen', text: 'outline', bleed: false, rasterPpi: request.resolution * 72, title, documentId: request.documentId, signal: request.signal })
  return { output: { kind: 'pdf', bytes, width: region.width, height: region.height }, renderedFrom: modifiedAt, color: { ...statementFor(payload, request, request.documentId), space: print ? 'separations' : 'srgb' } }
}

/** Register Trace's provider, once. */
export function registerTraceRenderProvider(): void {
  if (!renderContract.has(TRACE_DOCUMENT_KIND)) renderContract.register(TRACE_DOCUMENT_KIND, traceRenderProvider(), traceDescriber())
}

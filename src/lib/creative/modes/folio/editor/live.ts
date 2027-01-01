import { creativeModes } from '../../../core/modeRegistry'
import { creativeDocuments, type CreativeDocumentStore } from '../../../core/persistence'
import { ensureProvider } from '../../../interop/liveRenders'
import { renderContract, type RenderOutput, type SourceDescription } from '../../../interop/renderContract'
import { creativeImages } from '../../../services/images'
import { encodePng } from '../../../services/png'
import { FOLIO_DOCUMENT_KIND, type DocumentSource, type FrameImage } from '../model/types'

/**
 * Drawings and pictures of the project, placed live (29.9).
 *
 * A placement points at a document and at the part of it that is shown. It is
 * drawn by the environment that made it, through the render contract, and this
 * keeps one picture of it at a modest size: what a page shows from afar, what
 * the outline and the packager read, and what is still there when the document
 * is not. Nearer, it is drawn again (`interop/liveRenders.ts`); in print, it is
 * drawn for the printer.
 */

/** Longest side of the picture a placement keeps of itself. */
export const KEPT_PIXELS = 1024
/** A raster has nothing beyond its own pixels, and is kept closer to them. */
const KEPT_RASTER = 2048
/** The most pixels along a side anything is drawn at for print. */
const MOST_PIXELS = 10_000

export interface PlaceableDocument {
  id: string
  title: string
  kind: string
  modifiedAt: number
}

/** The documents of the project an environment can draw for this one. */
export async function placeableDocuments(projectId: string, selfId: string | null, store: Pick<CreativeDocumentStore, 'listProject'> = creativeDocuments): Promise<PlaceableDocument[]> {
  const metas = await store.listProject(projectId)
  return metas
    .filter((m) => m.id !== selfId && m.kind !== FOLIO_DOCUMENT_KIND && (renderContract.has(m.kind) || creativeModes.ownerOf(m.kind)?.kind === 'implemented'))
    .map(({ id, title, kind, modifiedAt }) => ({ id, title, kind, modifiedAt }))
    .sort((a, b) => b.modifiedAt - a.modifiedAt)
}

export async function describeDocument(kind: string, documentId: string): Promise<SourceDescription | null> {
  if (!(await ensureProvider(kind))) return null
  return renderContract.describe(kind, documentId)
}

export interface LiveChoice {
  documentId: string
  documentKind: string
  view?: string | null
  layers?: readonly string[] | null
}

/** Why a document could not be drawn. */
export type LiveFailure = 'missing' | 'viewGone' | 'empty' | 'failed'

/** A raster as a PNG file. */
async function pngOf({ bitmap, width, height }: Extract<RenderOutput, { kind: 'raster' }>): Promise<Uint8Array> {
  if (bitmap instanceof Blob) {
    const bytes = new Uint8Array(await bitmap.arrayBuffer())
    return bitmap.type === 'application/octet-stream' ? encodePng(new Uint8ClampedArray(bytes.buffer), width, height, { srgb: true }) : bytes
  }
  const canvas = new OffscreenCanvas(width, height)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
  bitmap.close()
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
}

/** The part of a document a view of it is, in its own units. */
export const viewBox = (d: SourceDescription, view: string | null) => (view ? d.views.find((v) => v.id === view)?.bounds : d.bounds)

/** A document as a picture to place: drawn once, and kept as it was. */
export async function documentPicture(choice: LiveChoice): Promise<{ image: FrameImage } | { failed: LiveFailure }> {
  const view = choice.view ?? null
  const layers = choice.layers ?? null
  try {
    const d = await describeDocument(choice.documentKind, choice.documentId)
    if (!d) return { failed: 'missing' }
    const box = viewBox(d, view)
    if (!box) return { failed: 'viewGone' }
    if (!(box.width > 0 && box.height > 0)) return { failed: 'empty' }
    const longest = Math.max(box.width, box.height)
    const resolution = d.vector ? KEPT_PIXELS / longest : Math.min(1, KEPT_RASTER / longest)
    // the box is the whole view's, whichever layers show: hiding one does not move the others
    const result = await renderContract.render(choice.documentKind, { documentId: choice.documentId, resolution, view, layers, region: box })
    if (result?.output.kind !== 'raster') return { failed: 'failed' }
    const stored = await creativeImages.put(await pngOf(result.output), 'image/png', { keepPixels: false })
    const viewName = view ? (d.views.find((v) => v.id === view)?.name ?? '') : ''
    const source: DocumentSource = { kind: 'document', documentId: choice.documentId, documentKind: choice.documentKind, seenAt: result.renderedFrom, blobId: stored.blobId, view, viewName, layers, vector: d.vector, spots: d.spots }
    return { image: { source, name: viewName ? `${d.title} — ${viewName}` : d.title, width: box.width, height: box.height, x: 0, y: 0, scaleX: d.points, scaleY: d.points, autoFit: 'none', alt: '', outline: null, clipped: false } }
  } catch {
    return { failed: 'failed' }
  }
}

/** A placement of a document as pixels at the resolution it is printed at: what embedding it keeps, and what a page of pixels takes. */
export async function documentPixels(image: FrameImage, ppi: number, printed: number): Promise<Uint8Array | null> {
  const { source } = image
  if (source.kind !== 'document') return null
  if (!(await ensureProvider(source.documentKind))) return null
  const d = await describeDocument(source.documentKind, source.documentId)
  const box = d && viewBox(d, source.view)
  if (!d || !box) return null
  // `printed` is points to a unit of the source where it is on the page
  const wanted = (ppi / 72) * printed
  const resolution = Math.min(d.vector ? wanted : Math.min(1, wanted), MOST_PIXELS / Math.max(box.width, box.height))
  const result = await renderContract.render(source.documentKind, { documentId: source.documentId, resolution, view: source.view, layers: source.layers, region: box })
  return result?.output.kind === 'raster' ? pngOf(result.output) : null
}

/** A drawing as a page of PDF, for a file that prints it as lines. Null for a source of pixels, or one that cannot. */
export async function documentPdf(source: DocumentSource, options: Pick<Parameters<typeof renderContract.render>[1], 'color' | 'signal'> & { ppi?: number } = {}): Promise<{ bytes: Uint8Array; width: number; height: number; renderedFrom: number } | null> {
  if (!source.vector || !(await ensureProvider(source.documentKind))) return null
  const result = await renderContract.render(source.documentKind, { documentId: source.documentId, resolution: (options.ppi ?? 300) / 72, view: source.view, layers: source.layers, format: 'pdf', color: options.color, signal: options.signal })
  return result?.output.kind === 'pdf' ? { ...result.output, renderedFrom: result.renderedFrom } : null
}

/* ------------------------------ edit original ------------------------------ */

/** How long after coming back a source that was opened from here is still followed: it is written a moment after it is left. */
const FOLLOW_MS = 15_000

/** The sources opened from a publication to be edited: publication and source → when it was come back to, or null while away. */
const opened = new Map<string, number | null>()
const keyOf = (publicationId: string, documentId: string) => `${publicationId}>${documentId}`

/** A source is being opened to be edited: when it is come back from, what it became is taken in without being asked for. */
export function originalOpened(publicationId: string, documentId: string): void {
  opened.set(keyOf(publicationId, documentId), null)
}

/** The publication is back in front. */
export function originalsReturned(publicationId: string, now: number): void {
  for (const [key, at] of opened) if (at === null && key.startsWith(`${publicationId}>`)) opened.set(key, now)
}

export function followsOriginal(publicationId: string, documentId: string, now: number): boolean {
  const key = keyOf(publicationId, documentId)
  const at = opened.get(key)
  if (at === undefined || at === null) return at === null
  if (now - at <= FOLLOW_MS) return true
  opened.delete(key)
  return false
}

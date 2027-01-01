import { creativeDocuments } from '../../../core/persistence'
import { renderContract, type RenderProvider, type SourceDescriber } from '../../../interop/renderContract'
import { readProductDocument } from '@/lib/product3d/document'
import { PRODUCT_DOCUMENT_KIND } from '@/lib/product3d/workspace'
import { frameOf } from '@/lib/product3d/frame'
import { VIEW_IDS, type ViewId } from '@/lib/product3d/model'

/**
 * A product as a picture for whoever places it (28.18): one of its views, seen
 * from where it was left, at the size asked for. A view is named with the
 * revision it is of, so that a publication's links say which mockup they hold.
 */

type ViewWords = Record<ViewId, string> & { revision: (n: number) => string }
const WORDS: Record<'en' | 'it', ViewWords> = {
  en: { perspective: 'Perspective', front: 'Front', back: 'Back', detail: 'Opening / inside', revision: (n) => `revision ${n}` },
  it: { perspective: 'Prospettiva', front: 'Fronte', back: 'Retro', detail: 'Apertura / interni', revision: (n) => `revisione ${n}` },
}
const words = (): ViewWords => WORDS[typeof document !== 'undefined' && document.documentElement.lang.startsWith('it') ? 'it' : 'en']

const isView = (v: string | null | undefined): v is ViewId => VIEW_IDS.includes(v as ViewId)

const describeProduct: SourceDescriber = async (id) => {
  const read = await readProductDocument(id, creativeDocuments)
  if (!read.ok) return null
  const w = words()
  const box = (view: ViewId) => ({ x: 0, y: 0, ...frameOf(read.doc, view) })
  return {
    title: read.meta.title,
    modifiedAt: read.meta.modifiedAt,
    bounds: box('perspective'),
    // 2,400 pixels are eight inches: sharp in print at the size it is placed
    points: 72 / 300,
    vector: false,
    views: VIEW_IDS.map((view) => ({ id: view, name: `${w[view]} · ${w.revision(read.doc.revision)}`, kind: 'state', bounds: box(view) })),
    layers: [],
    spots: [],
  }
}

const renderProduct: RenderProvider = async (request) => {
  const read = await readProductDocument(request.documentId, creativeDocuments)
  if (!read.ok) throw new Error(`no product ${request.documentId}`)
  const view: ViewId = isView(request.view) ? request.view : 'perspective'
  const { takeShot } = await import('@/lib/product3d/stage/shots')
  const frame = frameOf(read.doc, view)
  const longest = Math.max(frame.width, frame.height) * Math.min(1, request.resolution)
  const shot = await takeShot(read.doc, view, longest)
  if (request.signal?.aborted) throw new DOMException('the render was cancelled', 'AbortError')
  const k = shot.width / frame.width
  const box = request.region ?? { x: 0, y: 0, ...frame }
  const [x, y, w, h] = [box.x * k, box.y * k, box.width * k, box.height * k].map(Math.round)
  const bitmap = await createImageBitmap(shot, x, y, Math.max(1, w), Math.max(1, h))
  return { output: { kind: 'raster', bitmap, width: bitmap.width, height: bitmap.height }, renderedFrom: read.meta.modifiedAt, color: { space: 'srgb', conversions: [], spots: [] } }
}

export function registerProductProvider(): void {
  if (!renderContract.has(PRODUCT_DOCUMENT_KIND)) renderContract.register(PRODUCT_DOCUMENT_KIND, renderProduct, describeProduct)
}

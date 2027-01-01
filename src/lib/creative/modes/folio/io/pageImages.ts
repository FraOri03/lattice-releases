import { engineFor } from '../../../services/colorManagement'
import { creativeImages, type ImagePixels } from '../../../services/images'
import { encodeRaster } from '../../../services/rasterEncode'
import type { Rect } from '../../../object/bounds'
import type { Matrix } from '../../../object/transform'
import { displayResolver } from '../../trace/render/paint'
import { placedArtwork, placedInks, printColour } from '../editor/placedPlates'
import type { FolioLayout } from '../layout/layout'
import { inkPlan, printBleed, spotsOf } from '../model/print'
import { sidesFor } from '../model/spreads'
import type { FrameImage } from '../model/types'
import { itemNodes, printed, printResolver } from '../render/printList'
import { drawAway } from './drawPixels'
import { laidOut, loadFaces, type PdfPublication } from './pdfExport'

/** A page as a picture of itself (29.13): what the canvas shows of it, without guides, at a resolution of its own. */

/** The most pixels one page is made of: each is sixteen bytes while it is drawn. */
export const MOST_PIXELS = 24_000_000

export interface PageImageInput {
  document: PdfPublication
  /** A page, by its id. */
  page: string
  format: 'png' | 'jpeg'
  ppi: number
  bleed: boolean
  /** PNG alone: the paper left out. */
  transparent: boolean
  /** 0–1, for JPEG. */
  quality: number
  signal?: AbortSignal
}

export interface PagePixels extends Pick<PageImageInput, 'document' | 'page' | 'ppi' | 'bleed' | 'transparent' | 'signal'> {
  /** These things of the page alone, by their ids: what they lie on is not drawn (28.18). */
  only?: readonly string[] | null
  /** Everything but these. */
  without?: readonly string[] | null
  /** A part of the page, in its points. Absent: the page. */
  box?: Rect
}

/** Laid out once for all the pages of one job. */
let kept: { of: PdfPublication; layout: Promise<FolioLayout> } | null = null

export async function exportPageImage(o: PageImageInput): Promise<Uint8Array> {
  const { data, width, height } = await pagePixels({ ...o, transparent: o.transparent && o.format === 'png' })
  return encodeRaster(data, width, height, { format: o.format, colorSpace: 'srgb', quality: o.quality, ppi: o.ppi })
}

/** A page's pixels, or those of one thing on it. */
export async function pagePixels(o: PagePixels): Promise<ImagePixels> {
  const { payload } = o.document
  if (kept?.of !== o.document) {
    await loadFaces([o.document])
    kept = { of: o.document, layout: laidOut(o.document, o.signal) }
  }
  let layout: FolioLayout
  try {
    layout = await kept!.layout
  } catch (e) {
    kept = null
    throw e
  }
  const placed = layout.pages.byId.get(o.page)
  if (!placed) throw Object.assign(new Error('the page is not there'), { messageKey: 'folio.pdf.failed.no-pages' })
  const k = o.ppi / 72
  const box = o.box ?? { x: 0, y: 0, width: placed.width, height: placed.height }
  const shown = (id: string) => (!o.only || o.only.includes(id)) && !o.without?.includes(id)
  // what is asked for by its name is drawn though it is not for the press
  const items = o.only ? layout.items(placed).filter((i) => !i.frame.flags.hidden && shown(i.frame.id)) : printed(layout, placed).filter((i) => shown(i.frame.id))
  const bleed = o.bleed ? sidesFor(printBleed(payload), placed.side) : { top: 0, right: 0, bottom: 0, left: 0 }
  const width = Math.max(1, Math.round((box.width + bleed.left + bleed.right) * k))
  const height = Math.max(1, Math.round((box.height + bleed.top + bleed.bottom) * k))
  if (width * height > MOST_PIXELS) throw Object.assign(new Error('too large'), { messageKey: 'folio.pdf.failed.too-large' })
  const pictures = new Map<FrameImage, ImagePixels | null>()
  for (const { frame } of items) {
    const { image } = frame.domain
    if (!image || pictures.has(image)) continue
    if (o.signal?.aborted) throw new DOMException('cancelled', 'AbortError')
    const { source } = image
    const across = k * Math.max(Math.abs(image.scaleX), Math.abs(image.scaleY)) * Math.hypot(frame.transform[0], frame.transform[1])
    const drawn = source.kind === 'document' ? await placedArtwork(source, Math.min(across, 8000 / Math.max(image.width, image.height)), printColour(payload), o.signal).catch(() => null) : null
    pictures.set(image, drawn ?? (await creativeImages.load(source.blobId).catch(() => null)))
  }
  const plan = inkPlan(payload.print, spotsOf(payload, await placedInks(payload, o.signal)))
  const context = { color: printResolver(displayResolver(engineFor(payload.color)), plan, false), pixels: (i: FrameImage) => pictures.get(i) ?? null }
  const nodes = items.flatMap((i) => itemNodes(i, layout.textOf(placed, i), context))
  const view: Matrix = [k, 0, 0, k, (bleed.left - box.x) * k, (bleed.top - box.y) * k]
  const paper = o.transparent ? { r: 0, g: 0, b: 0, a: 0 } : { r: 1, g: 1, b: 1, a: 1 }
  return { data: await drawAway({ nodes, view, width, height, paper, scale: k }, o.signal), width, height }
}

/** A job ended: what it laid out is let go of. */
export const forgetPages = (): void => {
  kept = null
}

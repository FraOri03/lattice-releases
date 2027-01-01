import type { ProductDoc, ViewId } from '../model'
import { frameOf } from '../frame'
import { loadPictures, pictureEpoch, pictureOf } from './pictures'
import { productStage } from './stage'

/** The product from one of its views, at a size: for a file, or for a page of a publication. */
export async function takeShot(doc: ProductDoc, view: ViewId, longest?: number, background?: string | null): Promise<OffscreenCanvas | HTMLCanvasElement> {
  await loadPictures(doc)
  const stage = productStage()
  if (!stage) throw new Error('no WebGL to draw a product with')
  const frame = frameOf(doc, view)
  const k = longest ? longest / Math.max(frame.width, frame.height) : 1
  const canvas = typeof OffscreenCanvas === 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(8, 8)
  stage.draw(canvas, { doc, view, camera: doc.views[view], width: Math.round(frame.width * k), height: Math.round(frame.height * k), background }, pictureOf, pictureEpoch())
  return canvas
}

export async function blobOf(canvas: OffscreenCanvas | HTMLCanvasElement): Promise<Blob> {
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type: 'image/png' })
  return new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error('no picture'))), 'image/png'))
}

/** Several views on one sheet, two by two. */
export async function takeSheet(doc: ProductDoc, views: readonly ViewId[], longest: number, background: string | null): Promise<OffscreenCanvas | HTMLCanvasElement> {
  const columns = views.length > 1 ? 2 : 1
  const rows = Math.ceil(views.length / columns)
  const cell = Math.round(longest / Math.max(columns, rows))
  const sheet = typeof OffscreenCanvas === 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(8, 8)
  sheet.width = cell * columns
  sheet.height = cell * rows
  const ctx = sheet.getContext('2d') as CanvasRenderingContext2D
  if (background) {
    ctx.fillStyle = background
    ctx.fillRect(0, 0, sheet.width, sheet.height)
  }
  for (const [i, view] of views.entries()) {
    const shot = await takeShot(doc, view, cell, null)
    ctx.drawImage(shot, (i % columns) * cell + (cell - shot.width) / 2, Math.floor(i / columns) * cell + (cell - shot.height) / 2)
  }
  return sheet
}

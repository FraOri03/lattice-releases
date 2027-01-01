import { compose, type Matrix } from '../../../object/transform'
import { contentBounds } from '../raster/region'
import type { PixelRect } from '../raster/tiles'
import { IDENTITY_H, multiplyH, type Homography } from '../raster/transform'
import type { Resampling } from '../raster/resample'
import { smartBounds } from '../computed/smartTile'
import { shapeBounds } from '../computed/vectorLayers'
import { placeSmart, scaleH, translateH } from '../model/geometry'
import { isPixelLayer, isShapeLayer, isSmartLayer, type ForgeLayer } from '../model/types'
import type { ForgeEditor } from './editor'
import { computedExtent } from './layerKinds'
import { beginTransform, commitTransform, setTransformMatrix } from './transformSession'
import { setShape, type VectorWords } from './vectorLayers'

/**
 * Align and transform, from the Properties panel (2026-12-31): what the handles on
 * the canvas do, asked for by name — an edge to align to, a flip, a size, an
 * angle, the canvas to fill.
 *
 * Nothing here moves pixels by itself. A layer aligned is `moveLayerBy`; a
 * pixel layer or a smart object transformed is the same session Free transform
 * opens (`transformSession.ts`), begun and let go at once; a shape is its
 * matrix. So what the panel does and what a drag does are the same step.
 */

export type AlignEdge = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom'
export const ALIGN_EDGES: readonly AlignEdge[] = ['left', 'centerX', 'right', 'top', 'centerY', 'bottom']

/** A shape's ink, exact: its tiles' bounds would be whole pixels round it. */
const inkOf = (b: readonly number[] | null): PixelRect | null => (b ? { x: b[0], y: b[1], width: b[2] - b[0], height: b[3] - b[1] } : null)

/** Where a layer's content is on the canvas; null for a group, a fill, an adjustment, an empty layer. */
export function placedBounds(editor: ForgeEditor, layer: ForgeLayer): PixelRect | null {
  const p = editor.payload
  if (!p) return null
  const b = isPixelLayer(layer)
    ? contentBounds(layer.domain.tiles, p.depth, editor.store)
    : isSmartLayer(layer)
      ? smartBounds(layer.domain.smart)
      : isShapeLayer(layer)
        ? inkOf(shapeBounds(layer.domain.shape))
        : layer.domain.type === 'forge.text'
          ? computedExtent(editor, layer)
          : null
  return b && b.width > 0 && b.height > 0 ? b : null
}

/** How far a rectangle is from an edge of the canvas. */
export function alignOffset(bounds: PixelRect, canvas: { width: number; height: number }, edge: AlignEdge): { dx: number; dy: number } {
  switch (edge) {
    case 'left':
      return { dx: -bounds.x, dy: 0 }
    case 'centerX':
      return { dx: Math.round((canvas.width - bounds.width) / 2 - bounds.x), dy: 0 }
    case 'right':
      return { dx: canvas.width - bounds.x - bounds.width, dy: 0 }
    case 'top':
      return { dx: 0, dy: -bounds.y }
    case 'centerY':
      return { dx: 0, dy: Math.round((canvas.height - bounds.height) / 2 - bounds.y) }
    case 'bottom':
      return { dx: 0, dy: canvas.height - bounds.y - bounds.height }
  }
}

/** Align a layer's content to an edge, or the middle, of the canvas. */
export async function alignLayer(editor: ForgeEditor, layerId: string, edge: AlignEdge): Promise<boolean> {
  const p = editor.payload
  const layer = p?.tree.objects[layerId]
  const bounds = layer && placedBounds(editor, layer)
  if (!p || !bounds) return false
  const { dx, dy } = alignOffset(bounds, p.canvas, edge)
  return dx || dy ? editor.moveLayerBy(layerId, dx, dy) : false
}

/** Can the layer be flipped, sized and turned by name: its pixels, its matrix, its path. */
export function canArrange(editor: ForgeEditor, layer: ForgeLayer): boolean {
  if (!editor.canEdit || layer.flags.locked || layer.domain.locks.position) return false
  return isPixelLayer(layer) ? editor.canPaint(layer.id) : isSmartLayer(layer) || isShapeLayer(layer)
}

const around = (m: Homography, r: PixelRect): Homography => {
  const cx = r.x + r.width / 2
  const cy = r.y + r.height / 2
  return multiplyH(translateH(cx, cy), multiplyH(m, translateH(-cx, -cy)))
}

/** A turn about a rectangle's centre, in degrees, clockwise as the canvas is read. */
export function turnAbout(degrees: number, r: PixelRect): Homography {
  const a = (degrees * Math.PI) / 180
  return around([Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1], r)
}

/** A mirror about a rectangle's centre. */
export function flipAbout(axis: 'horizontal' | 'vertical', r: PixelRect): Homography {
  return around(axis === 'horizontal' ? scaleH(-1, 1) : scaleH(1, -1), r)
}

/** The scale that takes a rectangle to a size, from its top left corner. */
export function sizeTo(width: number, height: number, r: PixelRect): Homography {
  return multiplyH(translateH(r.x, r.y), multiplyH(scaleH(width / r.width, height / r.height), translateH(-r.x, -r.y)))
}

/** The scale and the move that put a rectangle inside the canvas, whole, in the middle, its proportions kept. */
export function fitInto(canvas: { width: number; height: number }, r: PixelRect): Homography {
  const k = Math.min(canvas.width / r.width, canvas.height / r.height)
  return multiplyH(translateH((canvas.width - r.width * k) / 2, (canvas.height - r.height * k) / 2), multiplyH(scaleH(k, k), translateH(-r.x, -r.y)))
}

const affine = (h: Homography): Matrix => [h[0], h[3], h[1], h[4], h[2], h[5]]
const still = (h: Homography) => h.every((v, i) => Math.abs(v - IDENTITY_H[i]) < 1e-9)

export interface ArrangeWords {
  transform: string
  vector: VectorWords
}

/** Put a layer through a matrix, as one undoable step. */
export async function transformLayer(editor: ForgeEditor, layerId: string, by: Homography, words: ArrangeWords, method?: Resampling): Promise<boolean> {
  const layer = editor.payload?.tree.objects[layerId]
  if (!layer || !canArrange(editor, layer) || still(by) || editor.transform) return false
  if (isShapeLayer(layer)) return setShape(editor, layerId, { matrix: compose(affine(by), layer.domain.shape.matrix) }, { ...words.vector, editShape: words.transform }, false)
  if (editor.activeLayerId !== layerId) editor.selectLayers([layerId])
  if (!(await beginTransform(editor))) return false
  setTransformMatrix(editor, by)
  return commitTransform(editor, words.transform, method)
}

/** The angle a matrix turns the horizontal by, in tenths of a degree, −180..180. A mirror is not a turn. */
export function angleOf(m: Matrix | Homography): number {
  // a homography is written row by row, a Matrix column by column
  const [a, b, c, d] = m.length === 9 ? [m[0], m[3], m[1], m[4]] : [m[0], m[1], m[2], m[3]]
  const mirrored = a * d - b * c < 0
  const deg = (Math.atan2(mirrored ? -b : b, mirrored ? -a : a) * 180) / Math.PI
  return Math.round(deg * 10) / 10 || 0
}

/** The angle a layer is at, where it keeps one: a smart object and a shape do, pixels do not. */
export function layerAngle(layer: ForgeLayer): number | null {
  return isSmartLayer(layer) ? angleOf(layer.domain.smart.matrix) : isShapeLayer(layer) ? angleOf(layer.domain.shape.matrix) : null
}

/**
 * Turn a smart object or a shape to an angle, about its middle, as one step
 * however far the slider is dragged: only its matrix changes, so nothing is
 * resampled on the way. The mask that is linked stays with it when let go of
 * by a transform; a mask here means the turn goes through the session instead.
 */
export function turnTo(editor: ForgeEditor, layer: ForgeLayer, degrees: number, words: ArrangeWords): boolean {
  const bounds = placedBounds(editor, layer)
  const now = layerAngle(layer)
  if (!bounds || now === null || !canArrange(editor, layer) || editor.transform) return false
  const by = turnAbout(degrees - now, bounds)
  if (still(by)) return false
  if (isShapeLayer(layer)) return setShape(editor, layer.id, { matrix: compose(affine(by), layer.domain.shape.matrix) }, { ...words.vector, editShape: words.transform })
  if (!isSmartLayer(layer)) return false
  const after = { ...layer, domain: { ...layer.domain, smart: placeSmart(layer.domain.smart, by) } }
  return editor.applyMerging({ op: 'update', before: [layer], after: [after] }, words.transform, `turn:${layer.id}`)
}

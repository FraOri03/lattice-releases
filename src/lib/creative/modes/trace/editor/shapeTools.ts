import { applyToPoint, invert } from '../../../object/transform'
import { nextOrderIn, worldTransform } from '../../../object/tree'
import { srgb } from '../../../services/color'
import { DEFAULT_SIZE, defaultShape, degenerate, fittedRadii, shapeFromDrag, shapeGeometry, type ShapeKind, type ShapeParams } from '../geometry/shapes'
import type { Vec } from '../geometry/vec'
import { basicAppearance } from '../model/appearance'
import { pathObject } from '../model/document'
import { objectSelection, type TraceSelection } from '../model/selection'
import type { Appearance, TracePayload } from '../model/types'
import { drawingParent, type Edit } from './pathOps'

/**
 * Drawing live shapes (26.4), and editing their parameters — by number in the
 * Properties panel, by handle on the canvas, with the same values: both end in
 * {@link setShapeParams}, one undoable step each.
 */

export type ShapeToolId = 'trace.rect' | 'trace.ellipse' | 'trace.polygon' | 'trace.star' | 'trace.line' | 'trace.spiral'

export const SHAPE_TOOLS: readonly ShapeToolId[] = ['trace.rect', 'trace.ellipse', 'trace.polygon', 'trace.star', 'trace.line', 'trace.spiral']

export function isShapeTool(id: string): id is ShapeToolId {
  return (SHAPE_TOOLS as readonly string[]).includes(id)
}

export const SHAPE_OF: Readonly<Record<ShapeToolId, ShapeKind>> = {
  'trace.rect': 'rect',
  'trace.ellipse': 'ellipse',
  'trace.polygon': 'polygon',
  'trace.star': 'star',
  'trace.line': 'line',
  'trace.spiral': 'spiral',
}

export { DEFAULT_SIZE, defaultShape, degenerate, shapeFromDrag }

/** A new live shape from document-space drag ends, in the drawing layer. */
export function createShape(
  payload: TracePayload,
  selection: TraceSelection,
  kind: ShapeKind,
  aDoc: Vec,
  bDoc: Vec | null,
  mods: { shift?: boolean; alt?: boolean },
  name: string,
  appearance?: Appearance,
): Edit {
  const parent = drawingParent(payload, selection)
  if (!parent) return { patch: null }
  const inverse = invert(worldTransform(payload.tree, parent))
  const toLocal = (p: Vec) => (inverse ? applyToPoint(inverse, p) : p)
  const a = toLocal(aDoc)
  let params = bDoc ? shapeFromDrag(kind, a, toLocal(bDoc), mods) : defaultShape(kind, a)
  if (degenerate(params)) params = defaultShape(kind, a)
  const open = kind === 'line' || kind === 'spiral'
  const object = pathObject({
    parentId: parent,
    order: nextOrderIn(payload.tree, parent),
    geometry: shapeGeometry(params),
    appearance: appearance ?? (open ? basicAppearance(null, srgb(0, 0, 0)) : basicAppearance()),
    name,
  })
  const withShape = object.domain.type === 'trace.path' ? { ...object, domain: { ...object.domain, shape: params } } : object
  return { patch: { op: 'insert', objects: [withShape] }, selection: objectSelection([withShape.id]) }
}

/** Replace a live shape's parameters; the geometry follows (`model/patch.ts`'s rule). */
export function setShapeParams(payload: TracePayload, id: string, params: ShapeParams): Edit {
  const o = payload.tree.objects[id]
  if (!o || o.domain.type !== 'trace.path' || !o.domain.shape) return { patch: null }
  if (params.kind === 'rect') params = { ...params, radii: fittedRadii(params.width, params.height, params.radii) }
  return { patch: { op: 'setDomain', entries: [{ id, domain: { ...o.domain, shape: params } }] } }
}

/* ------------------------------------------------------------------ */
/* Handles                                                             */
/* ------------------------------------------------------------------ */

export interface ShapeHandle {
  /** What it changes, for its accessible description and the cursor. */
  role: 'radius' | 'sweep' | 'inner'
  /** Which corner, for a radius handle. */
  corner?: number
  /** In document space. */
  point: Vec
}

/**
 * The handles a live shape offers on the canvas: a rectangle's four corner
 * radii, an ellipse's arc end, a star's inner radius. Each is placed where
 * dragging it along its own line changes that one number.
 */
export function shapeHandles(payload: TracePayload, id: string, scale: number): ShapeHandle[] {
  const o = payload.tree.objects[id]
  if (!o || o.domain.type !== 'trace.path' || !o.domain.shape) return []
  const p = o.domain.shape
  const world = worldTransform(payload.tree, id)
  const at = (v: Vec) => applyToPoint(world, v)
  // a handle never sits on the corner itself, where the frame handle is
  const inset = 12 / Math.max(scale, 1e-9)
  switch (p.kind) {
    case 'rect': {
      const r = fittedRadii(p.width, p.height, p.radii)
      const corners: [number, number, number, number][] = [
        [p.x, p.y, 1, 1],
        [p.x + p.width, p.y, -1, 1],
        [p.x + p.width, p.y + p.height, -1, -1],
        [p.x, p.y + p.height, 1, -1],
      ]
      return corners.map(([x, y, sx, sy], corner) => {
        const d = Math.max(r[corner], Math.min(inset, p.width / 4, p.height / 4))
        return { role: 'radius', corner, point: at({ x: x + sx * d, y: y + sy * d }) }
      })
    }
    case 'ellipse': {
      const a = ((p.start + Math.min(p.sweep, 359.999)) * Math.PI) / 180
      return [{ role: 'sweep', point: at({ x: p.cx + Math.cos(a) * p.rx, y: p.cy + Math.sin(a) * p.ry }) }]
    }
    case 'star': {
      const a = -Math.PI / 2 + Math.PI / Math.max(2, Math.round(p.points))
      return [{ role: 'inner', point: at({ x: p.cx + Math.cos(a) * p.inner, y: p.cy + Math.sin(a) * p.inner }) }]
    }
    default:
      return []
  }
}

/**
 * The parameters a handle dragged to `pointerDoc` gives. `only` changes just
 * the one corner a radius handle belongs to (alt); otherwise all four corners
 * move together, the common case.
 */
export function dragShapeHandle(payload: TracePayload, id: string, handle: ShapeHandle, pointerDoc: Vec, only: boolean): ShapeParams | null {
  const o = payload.tree.objects[id]
  if (!o || o.domain.type !== 'trace.path' || !o.domain.shape) return null
  const inverse = invert(worldTransform(payload.tree, id))
  if (!inverse) return null
  const u = applyToPoint(inverse, pointerDoc)
  const p = o.domain.shape
  switch (p.kind) {
    case 'rect': {
      const c = handle.corner ?? 0
      const [x, y, sx, sy] = [
        [p.x, p.y, 1, 1],
        [p.x + p.width, p.y, -1, 1],
        [p.x + p.width, p.y + p.height, -1, -1],
        [p.x, p.y + p.height, 1, -1],
      ][c]
      // how far along the corner's inward diagonal the pointer is
      const r = Math.max(0, Math.min(Math.min(p.width, p.height) / 2, ((u.x - x) * sx + (u.y - y) * sy) / 2))
      const radii: [number, number, number, number] = only ? [...p.radii] as [number, number, number, number] : [r, r, r, r]
      if (only) radii[c] = r
      return { ...p, radii }
    }
    case 'ellipse': {
      let sweep = (Math.atan2((u.y - p.cy) / (p.ry || 1), (u.x - p.cx) / (p.rx || 1)) * 180) / Math.PI - p.start
      while (sweep <= 0) sweep += 360
      while (sweep > 360) sweep -= 360
      return { ...p, sweep: sweep > 359.5 ? 360 : sweep }
    }
    case 'star':
      return { ...p, inner: Math.max(0, Math.hypot(u.x - p.cx, u.y - p.cy)) }
    default:
      return null
  }
}

import { applyToPoint, compose, invert, translation, type Point } from '../../../object/transform'
import { insertAnchor, moveAnchorTo, nearestOnSubpath, removeAnchor, setHandle, convertAnchor } from '../../trace/geometry/edit'
import { anchorAt, anchorCount, anchorsOf, geometryBounds, subpathFrom, type Anchor, type PathGeometry, type Subpath } from '../../trace/geometry/path'
import { editFrames } from '../model/overrides'
import type { FolioPatch } from '../model/patch'
import { asPath, fitPath, frameGeometry, readyShape, type ReadyShape } from '../model/shape'
import { isFrame, type FolioFrame, type FolioObject, type FolioPayload, type FrameDomain, type FrameShape } from '../model/types'
import type { FolioEditor } from './editor'
import { addFrame, setFrames } from './frames'

/**
 * Free shapes (29.3): drawn with the pen, and edited point by point. The
 * geometry is the suite's (`trace/geometry`). The outline of a picture (29.8) is
 * edited the same way: corners only, kept as fractions of the picture.
 */

/** A point of a frame's edge, or one of the two handles that bend it there. */
export interface ShapePoint {
  sub: number
  index: number
  part: 'anchor' | 'in' | 'out'
}

/** Which edge is up to be edited: a frame's own, or what its picture shows. */
export interface EdgeEdit {
  id: string
  point: ShapePoint | null
  of?: 'outline'
}

/** The edge is there to be edited: a picture may lose its outline, a frame its picture. */
export const hasEdge = (o: FolioObject | undefined, { of }: EdgeEdit): boolean => !!o && (!of || (isFrame(o) && !!o.domain.image?.outline))

export type ReadyOrPlain = FrameShape | ReadyShape

/** Give a frame another shape. */
export function setShape(editor: FolioEditor, shape: ReadyOrPlain): boolean {
  if (shape === 'rect' || shape === 'ellipse') return setFrames(editor, { shape, path: null }, editor.text.shape)
  if (shape === 'path') return setFrames(editor, (d) => (d.shape === 'path' ? {} : { shape, path: asPath(d) }), editor.text.shape)
  return setFrames(editor, { shape: 'path', path: readyShape(shape) }, editor.text.shape)
}

/** Put the points of a frame's edge up to be moved. */
export function editShape(editor: FolioEditor, id: string): boolean {
  const l = editor.locate(id)
  if (!l || l.frame.flags.locked) return false
  if (l.frame.domain.shape !== 'path') {
    editor.select([id])
    if (!setShape(editor, 'path')) return false
  }
  editor.select([id])
  editor.shapeOf = { id, point: null }
  editor.touch()
  return true
}

/** Put the points of what a frame's picture shows up to be moved. */
export function editOutline(editor: FolioEditor, id: string): boolean {
  const l = editor.locate(id)
  if (!l?.frame.domain.image?.outline || l.frame.flags.locked) return false
  editor.select([id])
  editor.shapeOf = { id, point: null, of: 'outline' }
  editor.touch()
  return true
}

/** The edge being edited, in the frame's space. */
export function edgeOf(d: FrameDomain, of?: 'outline'): PathGeometry {
  const { image } = d
  if (!of) return frameGeometry(d)
  const corner = (x: number, y: number): Anchor => ({ x: image!.x + x * image!.width * image!.scaleX, y: image!.y + y * image!.height * image!.scaleY, inX: 0, inY: 0, outX: 0, outY: 0, kind: 'c' })
  return { subpaths: (image?.outline?.rings ?? []).map((r) => subpathFrom(Array.from({ length: r.length / 2 }, (_, i) => corner(r[i * 2], r[i * 2 + 1])), true)) }
}

/** A frame whose picture shows what is inside a geometry. */
function withOutline(f: FolioFrame, g: PathGeometry): FolioFrame {
  const { image } = f.domain
  if (!image?.outline) return f
  const [w, h] = [image.width * image.scaleX, image.height * image.scaleY]
  const rings = g.subpaths.map((sp) => anchorsOf(sp).flatMap((a) => [(a.x - image.x) / w, (a.y - image.y) / h]))
  return { ...f, domain: { ...f.domain, image: { ...image, outline: { ...image.outline, edited: true, rings } } } }
}

/** The points of the edge being edited, on the pasteboard. */
export function shapePoints(editor: FolioEditor): { point: ShapePoint; at: Point; from: Point | null }[] {
  const l = editor.shapeOf && editor.locate(editor.shapeOf.id)
  if (!l) return []
  const chosen = editor.shapeOf!.point
  return edgeOf(l.frame.domain, editor.shapeOf!.of).subpaths.flatMap((sp, sub) =>
    Array.from({ length: anchorCount(sp) }, (_, index) => {
      const a = anchorAt(sp, index)
      const on = (x: number, y: number) => applyToPoint(l.matrix, { x, y })
      const at = on(a.x, a.y)
      const out: { point: ShapePoint; at: Point; from: Point | null }[] = [{ point: { sub, index, part: 'anchor' }, at, from: null }]
      // the handles of the point being worked on, and of no other
      if (chosen?.sub === sub && chosen.index === index) {
        if (a.inX || a.inY) out.push({ point: { sub, index, part: 'in' }, at: on(a.x + a.inX, a.y + a.inY), from: at })
        if (a.outX || a.outY) out.push({ point: { sub, index, part: 'out' }, at: on(a.x + a.outX, a.y + a.outY), from: at })
      }
      return out
    }).flat(),
  )
}

/** A frame whose edge is a geometry in its own space, wherever that leaves its box. */
function withGeometry(f: FolioFrame, g: PathGeometry): FolioFrame {
  const fit = fitPath(g)
  if (!fit) return f
  const { image } = f.domain
  return {
    ...f,
    transform: compose(f.transform, translation(fit.x, fit.y)),
    // the picture stays where it was on the page: it is the window that changed
    domain: { ...f.domain, shape: 'path', path: fit.path, width: fit.width, height: fit.height, image: image && { ...image, x: image.x - fit.x, y: image.y - fit.y, autoFit: 'none' } },
  }
}

const change = (g: PathGeometry, sub: number, next: Subpath | null): PathGeometry => ({ subpaths: g.subpaths.flatMap((s, i) => (i === sub ? (next ? [next] : []) : [s])) })

const edited = (p: FolioPayload, { id, of }: Pick<EdgeEdit, 'id' | 'of'>, edit: (g: PathGeometry) => PathGeometry): FolioPatch | null => editFrames(p, [id], (f) => (of ? withOutline : withGeometry)(f, edit(edgeOf(f.domain, of))))

const named = (editor: FolioEditor, s: EdgeEdit) => (s.of ? editor.text.outline : editor.text.shape)

/** A point dragged to a place of the pasteboard. */
export function pointMoved(editor: FolioEditor, p: FolioPayload, edge: EdgeEdit, { sub, index, part }: ShapePoint, to: Point, breakHandles = false): FolioPatch | null {
  const l = editor.locate(edge.id)
  const back = l && invert(l.matrix)
  if (!back) return null
  const q = applyToPoint(back, to)
  return edited(p, edge, (g) => {
    const sp = g.subpaths[sub]
    if (part === 'anchor') return change(g, sub, moveAnchorTo(sp, index, q))
    const a = anchorAt(sp, index)
    return change(g, sub, setHandle(sp, index, part, { x: q.x - a.x, y: q.y - a.y }, breakHandles))
  })
}

/** Add a point on the edge nearest a place, or with `null` at the middle of the side after the point chosen. */
export function addPoint(editor: FolioEditor, at: Point | null): boolean {
  const s = editor.shapeOf
  const l = s && editor.locate(s.id)
  const back = l && invert(l.matrix)
  if (!s || !l || !back || !editor.payload) return false
  const q = at && applyToPoint(back, at)
  let made: ShapePoint | null = null
  const patch = edited(editor.payload, s, (g) => {
    let best = { sub: s.point?.sub ?? 0, seg: s.point?.index ?? 0, t: 0.5, distance: Infinity }
    if (q) g.subpaths.forEach((sp, sub) => {
      const near = nearestOnSubpath(sp, q)
      if (near && near.distance < best.distance) best = { sub, seg: near.seg, t: near.t, distance: near.distance }
    })
    const { subpath, index } = insertAnchor(g.subpaths[best.sub], best.seg, best.t)
    made = { sub: best.sub, index, part: 'anchor' }
    return change(g, best.sub, subpath)
  })
  if (!editor.apply(patch, named(editor, s))) return false
  editor.shapeOf = { ...s, point: made }
  editor.touch()
  return true
}

/** Take the chosen point away; a shape keeps at least three corners' worth. */
export function deletePoint(editor: FolioEditor): boolean {
  const s = editor.shapeOf
  const l = s && editor.locate(s.id)
  const pt = s?.point
  if (!s || !l || !pt || !editor.payload) return false
  const g = edgeOf(l.frame.domain, s.of)
  const sp = g.subpaths[pt.sub]
  if (anchorCount(sp) <= 3 && g.subpaths.length === 1) return false
  const ok = editor.apply(edited(editor.payload, s, (h) => change(h, pt.sub, anchorCount(sp) <= 3 ? null : removeAnchor(h.subpaths[pt.sub], pt.index))), named(editor, s))
  if (ok) {
    editor.shapeOf = { ...s, point: null }
    editor.touch()
  }
  return ok
}

/** Make the chosen point a corner, or a smooth one. */
export function togglePoint(editor: FolioEditor): boolean {
  const s = editor.shapeOf
  const pt = s?.point
  if (!s || s.of || !pt || !editor.payload) return false
  return editor.apply(edited(editor.payload, s, (g) => change(g, pt.sub, convertAnchor(g.subpaths[pt.sub], pt.index, anchorAt(g.subpaths[pt.sub], pt.index).kind === 'c' ? 's' : 'c'))), editor.text.shape)
}

/** The next or previous point, for whoever has no pointer. */
export function stepPoint(editor: FolioEditor, by: 1 | -1): void {
  const s = editor.shapeOf
  const anchors = shapePoints(editor).filter((p) => p.point.part === 'anchor')
  if (!s || !anchors.length) return
  const i = anchors.findIndex((p) => p.point.sub === s.point?.sub && p.point.index === s.point.index)
  editor.shapeOf = { ...s, point: anchors[(i < 0 ? (by > 0 ? 0 : anchors.length - 1) : i + by + anchors.length) % anchors.length].point }
  editor.touch()
}

export function nudgePoint(editor: FolioEditor, dx: number, dy: number): boolean {
  const s = editor.shapeOf
  const at = s?.point && shapePoints(editor).find((p) => p.point.sub === s.point!.sub && p.point.index === s.point!.index && p.point.part === 'anchor')
  if (!s || !at || !editor.payload) return false
  return editor.apply(pointMoved(editor, editor.payload, s, at.point, { x: at.at.x + dx, y: at.at.y + dy }), named(editor, s), 'nudge-point')
}

/* ------------------------------ the pen ------------------------------ */

/** Close what the pen has drawn and make a frame of it. */
export function finishPen(editor: FolioEditor): boolean {
  const { pen } = editor
  editor.pen = []
  editor.touch()
  const fit = pen.length > 1 ? fitPath({ subpaths: [subpathFrom([...pen], true)] }) : null
  return !!fit && !!addFrame(editor, { content: 'graphic', shape: 'path', path: fit.path, rect: fit })
}

/** Where the pen's first point is close enough to close on. */
export const closesPen = (pen: readonly Anchor[], at: Point, reach: number): boolean => pen.length > 1 && Math.hypot(pen[0].x - at.x, pen[0].y - at.y) <= reach

export const penBounds = (pen: readonly Anchor[]) => geometryBounds({ subpaths: [subpathFrom([...pen], false)] })

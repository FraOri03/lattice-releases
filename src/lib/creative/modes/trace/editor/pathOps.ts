import { newObjectId, orderBetween } from '../../../object/node'
import { ancestorsOf, childrenOf, effectiveFlags, nextOrderIn, worldTransform } from '../../../object/tree'
import { applyToPoint, applyToVector, compose, invert, type Matrix } from '../../../object/transform'
import { srgb } from '../../../services/color'
import {
  appendAnchor,
  closeSubpath,
  convertAnchor,
  insertAnchor,
  joinSubpaths,
  removeAnchor,
  retractHandles,
  splitAtAnchor,
  splitAtPoint,
  type End,
} from '../geometry/edit'
import { fitPoints, simplifySubpath } from '../geometry/fit'
import { cubicSegment } from '../geometry/intersect'
import { booleanOp } from '../geometry/boolean'
import { signedArea } from '../geometry/cubic'
import {
  anchorAt,
  anchorCount,
  anchorsOf,
  containsPoint,
  fillSegments,
  geometryBounds,
  type FillRule,
  type PathGeometry,
  reverseSubpath,
  segmentAt,
  segmentCount,
  subpathFrom,
  transformGeometry,
  type Anchor,
  type AnchorKind,
  type Subpath,
} from '../geometry/path'
import type { Vec } from '../geometry/vec'
import { basicAppearance } from '../model/appearance'
import { layersOf, pathObject } from '../model/document'
import { batch, type TracePatch } from '../model/patch'
import { objectSelection, partSelection, type PartRef, type TraceSelection } from '../model/selection'
import type { Appearance, TraceObject, TracePayload } from '../model/types'

/**
 * What the Pen, the Curvature pen, the Pencil, the Scissors, the Knife and the
 * path commands do to a document (26.3), as patches.
 *
 * Each operation returns the patch it would commit and the selection it
 * leaves, without committing: the pointer shows the result as a preview while
 * a drag is still deciding it, and commits once, on release; the keyboard
 * commits at once. One user action, one patch, one undo step — an anchor
 * placed is one step, a path closed is one step, a join is one step however
 * many objects it touched.
 *
 * Positions arrive in document space and are converted into the path's own
 * space here, so a path inside a rotated group is drawn where the pointer is.
 */


export interface Edit {
  patch: TracePatch | null
  selection?: TraceSelection
}

/** The appearance a drawn path starts with until 26.5 gives the document a current fill and stroke. */
export function drawnAppearance() {
  return basicAppearance(null, srgb(0, 0, 0), { width: 1 })
}

export function worldOf(payload: TracePayload, id: string): Matrix {
  return worldTransform(payload.tree, id)
}

export function toLocal(payload: TracePayload, id: string, p: Vec): Vec {
  const inverse = invert(worldOf(payload, id))
  return inverse ? applyToPoint(inverse, p) : p
}

export function vectorToLocal(payload: TracePayload, id: string, v: Vec): Vec {
  const inverse = invert(worldOf(payload, id))
  return inverse ? applyToVector(inverse, v) : v
}

export function pathSubpath(payload: TracePayload, id: string, subpath: number): Subpath | null {
  const o = payload.tree.objects[id]
  if (!o || o.domain.type !== 'trace.path') return null
  return o.domain.geometry.subpaths[subpath] ?? null
}

function withSubpath(object: TraceObject, subpath: number, next: Subpath | null): TraceObject['domain'] {
  if (object.domain.type !== 'trace.path') return object.domain
  const subpaths = [...object.domain.geometry.subpaths]
  if (next) subpaths[subpath] = next
  else subpaths.splice(subpath, 1)
  return { ...object.domain, geometry: { subpaths } }
}

/**
 * Where a new path goes: into the entered group, else into the layer the
 * selection is in, else the topmost layer that can be drawn into — never a
 * hidden or locked one, where the path would vanish or be stuck.
 */
export function drawingParent(payload: TracePayload, selection: TraceSelection): string | null {
  const tree = payload.tree
  if (selection.scope && tree.objects[selection.scope] && !effectiveFlags(tree, selection.scope).locked) return selection.scope
  const first = selection.objects[0] ?? Object.keys(selection.parts)[0]
  if (first && tree.objects[first]) {
    // the innermost layer: a sublayer (26.7) is drawn into, not its parent
    const layer =
      tree.objects[first].domain.type === 'trace.layer' ? tree.objects[first] : [...ancestorsOf(tree, first)].reverse().find((a) => a.domain.type === 'trace.layer')
    if (layer && !effectiveFlags(tree, layer.id).locked && !effectiveFlags(tree, layer.id).hidden) return layer.id
  }
  const layers = layersOf(tree).filter((l) => {
    const f = effectiveFlags(tree, l.id)
    return !f.locked && !f.hidden
  })
  return layers.length ? layers[layers.length - 1].id : null
}

/* ------------------------------------------------------------------ */
/* Drawing                                                             */
/* ------------------------------------------------------------------ */

/** A pen or pencil path in progress: which subpath, of which path, grows at its end. */
export interface PenState {
  pathId: string
  subpath: number
  /** The end being continued. `start` is reversed on the first anchor placed. */
  end: End
}

/** A new path with one anchor, at `p` (document space), with `out` as its outgoing handle. */
export function startPath(
  payload: TracePayload,
  selection: TraceSelection,
  p: Vec,
  name: string,
  outDoc: Vec | null = null,
  kind?: AnchorKind,
  appearance: Appearance = drawnAppearance(),
): Edit & { pen: PenState | null } {
  const parent = drawingParent(payload, selection)
  if (!parent) return { patch: null, pen: null }
  const inverse = invert(worldOf(payload, parent))
  const local = inverse ? applyToPoint(inverse, p) : p
  const out = outDoc && inverse ? applyToVector(inverse, outDoc) : { x: 0, y: 0 }
  const anchor: Anchor = { x: local.x, y: local.y, inX: -out.x, inY: -out.y, outX: out.x, outY: out.y, kind: kind ?? (outDoc ? 'm' : 'c') }
  const object = pathObject({
    parentId: parent,
    order: nextOrderIn(payload.tree, parent),
    geometry: { subpaths: [subpathFrom([anchor], false)] },
    appearance,
    name,
  })
  return {
    patch: { op: 'insert', objects: [object] },
    selection: partSelection(object.id, [{ kind: 'anchor', subpath: 0, index: 0 }]),
    pen: { pathId: object.id, subpath: 0, end: 'end' },
  }
}

/** The subpath being drawn, oriented so it grows at its end. */
function activeSubpath(payload: TracePayload, pen: PenState): Subpath | null {
  const sp = pathSubpath(payload, pen.pathId, pen.subpath)
  if (!sp) return null
  return pen.end === 'start' ? reverseSubpath(sp) : sp
}

/**
 * Place the next anchor at `p`. `out` is the handle pulled out by a drag
 * (document space); `inFrozen` keeps the incoming handle where it was when
 * the symmetry was broken (alt), which makes the anchor a corner.
 */
export function placeAnchor(
  payload: TracePayload,
  pen: PenState,
  p: Vec,
  options: { out?: Vec | null; inFrozen?: Vec | null; kind?: AnchorKind } = {},
): Edit & { pen: PenState } {
  const object = payload.tree.objects[pen.pathId]
  const sp = activeSubpath(payload, pen)
  if (!object || !sp) return { patch: null, pen }
  const local = toLocal(payload, pen.pathId, p)
  const out = options.out ? vectorToLocal(payload, pen.pathId, options.out) : { x: 0, y: 0 }
  const frozen = options.inFrozen ? vectorToLocal(payload, pen.pathId, options.inFrozen) : null
  const kind: AnchorKind = options.kind ?? (options.out ? (frozen ? 'c' : 'm') : 'c')
  const inV = frozen ?? { x: -out.x, y: -out.y }
  const next = appendAnchor(sp, { x: local.x, y: local.y, inX: options.out ? inV.x : 0, inY: options.out ? inV.y : 0, outX: out.x, outY: out.y, kind })
  const index = anchorCount(next) - 1
  return {
    patch: { op: 'setDomain', entries: [{ id: object.id, domain: withSubpath(object, pen.subpath, next) }] },
    selection: partSelection(object.id, [{ kind: 'anchor', subpath: pen.subpath, index }]),
    pen: { ...pen, end: 'end' },
  }
}

/**
 * The last anchor of the path being drawn gets a new outgoing handle — or
 * none (`outDoc` null): a click, alt-click or drag on that anchor with the Pen,
 * as in the vector editors. Its incoming handle stays where it is, so the
 * anchor becomes a corner and the next segment leaves it in its own direction:
 * the curve is broken there, and drawing goes on from it.
 */
export function setPenOutHandle(payload: TracePayload, pen: PenState, outDoc: Vec | null): Edit & { pen: PenState } {
  const object = payload.tree.objects[pen.pathId]
  const sp = activeSubpath(payload, pen)
  if (!object || !sp || !anchorCount(sp)) return { patch: null, pen }
  const anchors = anchorsOf(sp)
  const index = anchors.length - 1
  const last = anchors[index]
  const out = outDoc ? vectorToLocal(payload, pen.pathId, outDoc) : { x: 0, y: 0 }
  if (!outDoc && last.outX === 0 && last.outY === 0) return { patch: null, pen }
  anchors[index] = { ...last, outX: out.x, outY: out.y, kind: 'c' }
  return {
    patch: { op: 'setDomain', entries: [{ id: object.id, domain: withSubpath(object, pen.subpath, subpathFrom(anchors, false)) }] },
    selection: partSelection(object.id, [{ kind: 'anchor', subpath: pen.subpath, index }]),
    pen: { ...pen, end: 'end' },
  }
}

/** Replace the handles of the anchor just placed — the drag that follows a click. */
export function setLastHandles(payload: TracePayload, pen: PenState, outDoc: Vec, inFrozenDoc: Vec | null): Edit {
  const object = payload.tree.objects[pen.pathId]
  const sp = pathSubpath(payload, pen.pathId, pen.subpath)
  if (!object || !sp) return { patch: null }
  const anchors = anchorsOf(sp)
  const last = anchors[anchors.length - 1]
  const out = vectorToLocal(payload, pen.pathId, outDoc)
  const frozen = inFrozenDoc ? vectorToLocal(payload, pen.pathId, inFrozenDoc) : null
  anchors[anchors.length - 1] = {
    ...last,
    outX: out.x,
    outY: out.y,
    inX: frozen ? frozen.x : -out.x,
    inY: frozen ? frozen.y : -out.y,
    kind: frozen ? 'c' : 'm',
  }
  return { patch: { op: 'setDomain', entries: [{ id: object.id, domain: withSubpath(object, pen.subpath, subpathFrom(anchors, false)) }] } }
}

/**
 * Close the path being drawn at its first anchor. A drag while closing pulls
 * the first anchor's handles out, mirrored; with alt, only the incoming one.
 */
export function closePath(payload: TracePayload, pen: PenState, dragDoc: Vec | null = null, breakSymmetry = false): Edit {
  const object = payload.tree.objects[pen.pathId]
  const sp = activeSubpath(payload, pen)
  if (!object || !sp || anchorCount(sp) < 2) return { patch: null }
  const anchors = anchorsOf(sp)
  if (dragDoc) {
    const d = vectorToLocal(payload, pen.pathId, dragDoc)
    const first = anchors[0]
    anchors[0] = breakSymmetry
      ? { ...first, inX: -d.x, inY: -d.y, kind: 'c' }
      : { ...first, inX: -d.x, inY: -d.y, outX: d.x, outY: d.y, kind: 'm' }
  }
  const closed = subpathFrom(anchors, true)
  return {
    patch: { op: 'setDomain', entries: [{ id: object.id, domain: withSubpath(object, pen.subpath, closed) }] },
    selection: objectSelection([object.id]),
  }
}

/**
 * Join the path being drawn to an open end of another path, and stop
 * drawing: the other path's anchors are carried into this one's space, the
 * two ends meet, and the other path is removed — one step.
 */
export function joinPath(payload: TracePayload, pen: PenState, otherId: string, otherSubpath: number, otherEnd: End): Edit {
  const object = payload.tree.objects[pen.pathId]
  const other = payload.tree.objects[otherId]
  const sp = activeSubpath(payload, pen)
  if (!object || !other || other.domain.type !== 'trace.path' || !sp) return { patch: null }
  if (otherId === pen.pathId) return closePath(payload, pen)
  const into = invert(worldOf(payload, pen.pathId))
  if (!into) return { patch: null }
  const carried = transformGeometry(other.domain.geometry, compose(into, worldOf(payload, otherId)))
  const theirs = carried.subpaths[otherSubpath]
  if (!theirs) return { patch: null }
  const joined = joinSubpaths(sp, 'end', theirs, otherEnd, 'merge', 1e-6)
  const rest = carried.subpaths.filter((_, i) => i !== otherSubpath)
  const domain = withSubpath(object, pen.subpath, joined)
  const patches: TracePatch[] = [{ op: 'setDomain', entries: [{ id: object.id, domain }] }]
  if (rest.length && other.domain.type === 'trace.path') {
    // the other path keeps its other subpaths; only the joined one moves
    patches.push({
      op: 'setDomain',
      entries: [{ id: otherId, domain: { ...other.domain, geometry: { subpaths: other.domain.geometry.subpaths.filter((_, i) => i !== otherSubpath) } } }],
    })
  } else patches.push({ op: 'remove', ids: [otherId] })
  return { patch: batch(patches), selection: objectSelection([object.id]) }
}

/** Continue an existing open path from one of its ends, pulling that end's handle when dragged. */
export function continuePath(payload: TracePayload, id: string, subpath: number, end: End, dragDoc: Vec | null): Edit & { pen: PenState } {
  const pen: PenState = { pathId: id, subpath, end }
  const object = payload.tree.objects[id]
  const sp = pathSubpath(payload, id, subpath)
  if (!object || !sp) return { patch: null, pen }
  const index = end === 'end' ? anchorCount(sp) - 1 : 0
  if (!dragDoc) return { patch: null, pen, selection: partSelection(id, [{ kind: 'anchor', subpath, index }]) }
  const d = vectorToLocal(payload, id, dragDoc)
  const anchors = anchorsOf(sp)
  const a = anchors[index]
  // the handle that leads on from the end: `out` at the end, `in` at the start
  anchors[index] = end === 'end' ? { ...a, outX: d.x, outY: d.y, kind: 'c' } : { ...a, inX: d.x, inY: d.y, kind: 'c' }
  return {
    patch: { op: 'setDomain', entries: [{ id, domain: withSubpath(object, subpath, subpathFrom(anchors, false)) }] },
    selection: partSelection(id, [{ kind: 'anchor', subpath, index }]),
    pen,
  }
}

/* ------------------------------------------------------------------ */
/* Curvature                                                           */
/* ------------------------------------------------------------------ */

/**
 * The Curvature pen's rule: every smooth anchor's handles lie along the line
 * through its two neighbours, a sixth of the way between them — a uniform
 * Catmull-Rom spline, which is the curve that passes through the points a
 * person clicked and is as round as they are. Corners (alt-click) keep no
 * handles; the open ends of a path have none.
 */
export function curvatureHandles(sp: Subpath): Subpath {
  const n = anchorCount(sp)
  const anchors = anchorsOf(sp)
  for (let i = 0; i < n; i++) {
    const a = anchors[i]
    if (a.kind === 'c') {
      anchors[i] = { ...a, inX: 0, inY: 0, outX: 0, outY: 0 }
      continue
    }
    const hasPrev = sp.closed || i > 0
    const hasNext = sp.closed || i < n - 1
    if (!hasPrev || !hasNext) {
      anchors[i] = { ...a, inX: 0, inY: 0, outX: 0, outY: 0 }
      continue
    }
    const prev = anchors[(i - 1 + n) % n]
    const next = anchors[(i + 1) % n]
    const tx = (next.x - prev.x) / 6
    const ty = (next.y - prev.y) / 6
    anchors[i] = { ...a, inX: -tx, inY: -ty, outX: tx, outY: ty, kind: 's' }
  }
  return subpathFrom(anchors, sp.closed)
}

/** Place a Curvature point: the path is recomputed to pass smoothly through it. */
export function placeCurvePoint(payload: TracePayload, pen: PenState, p: Vec, cornerPoint: boolean): Edit & { pen: PenState } {
  const placed = placeAnchor(payload, pen, p, { kind: cornerPoint ? 'c' : 's' })
  if (!placed.patch || placed.patch.op !== 'setDomain') return placed
  const domain = placed.patch.entries[0].domain
  if (domain.type !== 'trace.path') return placed
  const subpaths = [...domain.geometry.subpaths]
  subpaths[pen.subpath] = curvatureHandles(subpaths[pen.subpath])
  return {
    ...placed,
    patch: { op: 'setDomain', entries: [{ id: pen.pathId, domain: { ...domain, geometry: { subpaths } } }] },
  }
}

export function closeCurve(payload: TracePayload, pen: PenState): Edit {
  const closed = closePath(payload, pen)
  if (!closed.patch || closed.patch.op !== 'setDomain') return closed
  const domain = closed.patch.entries[0].domain
  if (domain.type !== 'trace.path') return closed
  const subpaths = [...domain.geometry.subpaths]
  subpaths[pen.subpath] = curvatureHandles(subpaths[pen.subpath])
  return { ...closed, patch: { op: 'setDomain', entries: [{ id: pen.pathId, domain: { ...domain, geometry: { subpaths } } }] } }
}

/* ------------------------------------------------------------------ */
/* The Pencil                                                          */
/* ------------------------------------------------------------------ */

/**
 * A freehand stroke, fitted: no further than `toleranceDoc` from any point the
 * pointer passed through, closed when it ends where it began.
 */
export function pencilPath(
  payload: TracePayload,
  selection: TraceSelection,
  pointsDoc: readonly Vec[],
  toleranceDoc: number,
  closeWithin: number,
  name: string,
  appearance: Appearance = drawnAppearance(),
): Edit {
  if (pointsDoc.length < 2) return { patch: null }
  const parent = drawingParent(payload, selection)
  if (!parent) return { patch: null }
  const inverse = invert(worldOf(payload, parent))
  const local = inverse ? pointsDoc.map((p) => applyToPoint(inverse, p)) : [...pointsDoc]
  const scale = inverse ? Math.sqrt(Math.abs(inverse[0] * inverse[3] - inverse[1] * inverse[2])) : 1
  const first = pointsDoc[0]
  const last = pointsDoc[pointsDoc.length - 1]
  const closed = pointsDoc.length > 3 && Math.hypot(first.x - last.x, first.y - last.y) <= closeWithin
  if (closed) local[local.length - 1] = local[0]
  const anchors = fitPoints(local, toleranceDoc * scale, { closed })
  if (anchors.length < 2) return { patch: null }
  const object = pathObject({
    parentId: parent,
    order: nextOrderIn(payload.tree, parent),
    geometry: { subpaths: [subpathFrom(anchors, closed)] },
    appearance,
    name,
  })
  return { patch: { op: 'insert', objects: [object] }, selection: objectSelection([object.id]) }
}

/* ------------------------------------------------------------------ */
/* Anchors                                                             */
/* ------------------------------------------------------------------ */

export function addAnchor(payload: TracePayload, id: string, subpath: number, seg: number, t: number): Edit {
  const object = payload.tree.objects[id]
  const sp = pathSubpath(payload, id, subpath)
  if (!object || !sp) return { patch: null }
  const { subpath: next, index } = insertAnchor(sp, seg, t)
  return {
    patch: { op: 'setDomain', entries: [{ id, domain: withSubpath(object, subpath, next) }] },
    selection: partSelection(id, [{ kind: 'anchor', subpath, index }]),
  }
}

/**
 * Delete anchors, keeping each path's shape as far as the remaining anchors
 * can. A subpath left with fewer than two anchors goes; a path left with no
 * subpaths goes.
 */
export function deleteAnchors(payload: TracePayload, parts: Readonly<Record<string, readonly PartRef[]>>): Edit {
  const patches: TracePatch[] = []
  const removed: string[] = []
  for (const id of Object.keys(parts)) {
    const object = payload.tree.objects[id]
    if (!object || object.domain.type !== 'trace.path') continue
    const bySubpath = new Map<number, number[]>()
    for (const p of parts[id]) {
      if (p.kind !== 'anchor') continue
      bySubpath.set(p.subpath, [...(bySubpath.get(p.subpath) ?? []), p.index])
    }
    if (!bySubpath.size) continue
    const subpaths: (Subpath | null)[] = [...object.domain.geometry.subpaths]
    for (const [si, indices] of bySubpath) {
      let sp: Subpath | null = subpaths[si]
      // highest index first, so the others stay where they are
      for (const i of [...new Set(indices)].sort((a, b) => b - a)) {
        if (!sp) break
        sp = removeAnchor(sp, i, true)
      }
      subpaths[si] = sp
    }
    const kept = subpaths.filter((s): s is Subpath => !!s)
    if (!kept.length) removed.push(id)
    else patches.push({ op: 'setDomain', entries: [{ id, domain: { ...object.domain, geometry: { subpaths: kept } } }] })
  }
  if (removed.length) patches.push({ op: 'remove', ids: removed })
  return { patch: batch(patches), selection: objectSelection([]) }
}

export function convertAnchors(payload: TracePayload, parts: Readonly<Record<string, readonly PartRef[]>>, kind: AnchorKind): Edit {
  return mapAnchors(payload, parts, (sp, i) => convertAnchor(sp, i, kind))
}

export function retractAnchors(payload: TracePayload, parts: Readonly<Record<string, readonly PartRef[]>>): Edit {
  return mapAnchors(payload, parts, (sp, i) => retractHandles(sp, i, 'both'))
}

function mapAnchors(
  payload: TracePayload,
  parts: Readonly<Record<string, readonly PartRef[]>>,
  fn: (sp: Subpath, index: number) => Subpath,
): Edit {
  const entries: { id: string; domain: TraceObject['domain'] }[] = []
  for (const id of Object.keys(parts)) {
    const object = payload.tree.objects[id]
    if (!object || object.domain.type !== 'trace.path') continue
    const subpaths = [...object.domain.geometry.subpaths]
    for (const p of parts[id]) {
      if (p.kind !== 'anchor' || !subpaths[p.subpath]) continue
      subpaths[p.subpath] = fn(subpaths[p.subpath], p.index)
    }
    entries.push({ id, domain: { ...object.domain, geometry: { subpaths } } })
  }
  return { patch: entries.length ? { op: 'setDomain', entries } : null }
}

/** Add an anchor at the middle of every selected segment — adding anchors from the keyboard. */
export function addAnchorsAtSegments(payload: TracePayload, parts: Readonly<Record<string, readonly PartRef[]>>): Edit {
  const entries: { id: string; domain: TraceObject['domain'] }[] = []
  const selected: Record<string, PartRef[]> = {}
  for (const id of Object.keys(parts)) {
    const object = payload.tree.objects[id]
    if (!object || object.domain.type !== 'trace.path') continue
    const subpaths = [...object.domain.geometry.subpaths]
    const segs = parts[id].filter((p) => p.kind === 'segment').sort((a, b) => b.subpath - a.subpath || b.index - a.index)
    if (!segs.length) continue
    for (const s of segs) {
      const sp = subpaths[s.subpath]
      if (!sp || s.index >= segmentCount(sp)) continue
      const { subpath, index } = insertAnchor(sp, s.index, 0.5)
      subpaths[s.subpath] = subpath
      selected[id] = [...(selected[id] ?? []), { kind: 'anchor', subpath: s.subpath, index }]
    }
    entries.push({ id, domain: { ...object.domain, geometry: { subpaths } } })
  }
  return { patch: entries.length ? { op: 'setDomain', entries } : null, selection: { objects: [], parts: selected, scope: null } }
}

/* ------------------------------------------------------------------ */
/* Cutting                                                             */
/* ------------------------------------------------------------------ */

/**
 * The Scissors: cut a path at a point on a segment. A closed subpath opens
 * there; an open one becomes two — two paths, when it was the path's only
 * subpath, each keeping the appearance.
 */
export function cutAt(payload: TracePayload, id: string, subpath: number, seg: number, t: number, newName: string): Edit {
  const object = payload.tree.objects[id]
  const sp = pathSubpath(payload, id, subpath)
  if (!object || object.domain.type !== 'trace.path' || !sp) return { patch: null }
  const pieces = splitAtPoint(sp, seg, t)
  if (pieces.length === 1) {
    return {
      patch: { op: 'setDomain', entries: [{ id, domain: withSubpath(object, subpath, pieces[0]) }] },
      selection: objectSelection([id]),
    }
  }
  const [head, tail] = pieces
  const subpaths = object.domain.geometry.subpaths
  if (subpaths.length > 1) {
    const next = [...subpaths]
    next.splice(subpath, 1, head, tail)
    return {
      patch: { op: 'setDomain', entries: [{ id, domain: { ...object.domain, geometry: { subpaths: next } } }] },
      selection: objectSelection([id]),
    }
  }
  const siblings = childrenOf(payload.tree, object.parentId)
  const at = siblings.findIndex((s) => s.id === id)
  const copy: TraceObject = {
    ...object,
    id: newObjectId(),
    name: newName,
    order: orderBetween(object.order, siblings[at + 1]?.order ?? null),
    domain: { ...object.domain, geometry: { subpaths: [tail] } },
  }
  return {
    patch: batch([
      { op: 'setDomain', entries: [{ id, domain: { ...object.domain, geometry: { subpaths: [head] } } }] },
      { op: 'insert', objects: [copy] },
    ]),
    selection: objectSelection([id, copy.id]),
  }
}

/** Split at a selected anchor — the Scissors from the keyboard. */
export function splitAtAnchors(payload: TracePayload, parts: Readonly<Record<string, readonly PartRef[]>>, newName: string): Edit {
  for (const id of Object.keys(parts)) {
    const anchor = parts[id].find((p) => p.kind === 'anchor')
    if (!anchor) continue
    const sp = pathSubpath(payload, id, anchor.subpath)
    if (!sp) continue
    const n = anchorCount(sp)
    if (sp.closed) {
      const object = payload.tree.objects[id]
      const [open] = splitAtAnchor(sp, anchor.index)
      return { patch: { op: 'setDomain', entries: [{ id, domain: withSubpath(object, anchor.subpath, open) }] }, selection: objectSelection([id]) }
    }
    if (anchor.index === 0 || anchor.index === n - 1) continue
    return cutAt(payload, id, anchor.subpath, anchor.index, 0, newName)
  }
  return { patch: null }
}

/**
 * The Knife: cut filled closed shapes along a freehand line. Every stretch of
 * the line that runs inside a shape — between one crossing and the next —
 * divides it in two, along the line. Each piece is a path of its own with the
 * original's appearance.
 *
 * A shape of one outline is cut loop by loop. A compound path — a shape with
 * a hole — is cut with the boolean engine (26.4): the line, extended past the
 * shape at both ends and closed far off to its left, bounds a region; what of
 * the shape is inside that region and what is outside it are the two sides,
 * and they meet exactly along the line, hole and all. The line must run from
 * outside the shape to outside it; one that ends in a hole cuts nothing.
 */
export function knifeCut(payload: TracePayload, knifeDoc: readonly Vec[], candidates: readonly string[], newName: string): Edit {
  const patches: TracePatch[] = []
  const selection: string[] = []
  for (const id of candidates) {
    const object = payload.tree.objects[id]
    if (!object || object.domain.type !== 'trace.path') continue
    const domain = object.domain
    const subpaths = domain.geometry.subpaths
    if (!subpaths.length || subpaths.some((s) => !s.closed)) continue
    if (effectiveFlags(payload.tree, id).locked) continue
    const knife = knifeDoc.map((p) => toLocal(payload, id, p))
    const pieces = subpaths.length === 1 ? cutLoop(subpaths[0], knife, object.domain.fillRule) : cutCompound(domain.geometry, knife, domain.fillRule)
    if (pieces.length < 2) continue
    const asGeometry = (piece: Subpath | PathGeometry): PathGeometry => ('subpaths' in piece ? piece : { subpaths: [piece] })
    patches.push({ op: 'setDomain', entries: [{ id, domain: { ...object.domain, geometry: asGeometry(pieces[0]) } }] })
    selection.push(id)
    let after = object.order
    const siblings = childrenOf(payload.tree, object.parentId)
    const next = siblings[siblings.findIndex((s) => s.id === id) + 1]?.order ?? null
    const copies: TraceObject[] = pieces.slice(1).map((sp) => {
      after = orderBetween(after, next)
      const copy: TraceObject = { ...object, id: newObjectId(), name: newName, order: after, domain: { ...domain, geometry: asGeometry(sp) } }
      selection.push(copy.id)
      return copy
    })
    patches.push({ op: 'insert', objects: copies })
  }
  return { patch: batch(patches), selection: objectSelection(selection) }
}

/**
 * Cut a compound shape along a polyline whose ends lie outside it. Returns the
 * pieces, each an outline with the holes inside it — or nothing, when the line
 * does not cross the shape from outside to outside.
 */
export function cutCompound(geometry: PathGeometry, knife: readonly Vec[], rule: FillRule): PathGeometry[] {
  if (knife.length < 2) return []
  const first = knife[0]
  const last = knife[knife.length - 1]
  // both ends outside the shape's silhouette — its outermost outlines. An end in
  // a hole is outside the fill but inside the shape: the line would have to be
  // continued through the far side to close the cut, which is a cut nobody drew
  const outermost = geometry.subpaths.filter((sp, i) => {
    const probe = anchorAt(sp, 0)
    return !geometry.subpaths.some((other, j) => j !== i && containsPoint({ subpaths: [other] }, probe, 'nonzero'))
  })
  const silhouette = { subpaths: outermost }
  if (containsPoint(silhouette, first, 'nonzero') || containsPoint(silhouette, last, 'nonzero')) return []
  const b = geometryBounds(geometry)
  const far = Math.max(b.width, b.height, 1) * 10
  const unit = (v: Vec) => {
    const l = Math.hypot(v.x, v.y) || 1
    return { x: v.x / l, y: v.y / l }
  }
  const startDir = unit({ x: knife[0].x - knife[1].x, y: knife[0].y - knife[1].y })
  const endDir = unit({ x: last.x - knife[knife.length - 2].x, y: last.y - knife[knife.length - 2].y })
  const start = { x: first.x + startDir.x * far, y: first.y + startDir.y * far }
  const end = { x: last.x + endDir.x * far, y: last.y + endDir.y * far }
  // closed far off to the line's left, where nothing of the shape can be
  const chord = unit({ x: end.x - start.x, y: end.y - start.y })
  const left = { x: -chord.y * far * 3, y: chord.x * far * 3 }
  const region = subpathFrom(
    [start, ...knife, end, { x: end.x + left.x, y: end.y + left.y }, { x: start.x + left.x, y: start.y + left.y }].map(
      (p) => ({ x: p.x, y: p.y, inX: 0, inY: 0, outX: 0, outY: 0, kind: 'c' as const }),
    ),
    true,
  )
  const shape = { geometry, rule }
  const cutter = { geometry: { subpaths: [region] }, rule: 'nonzero' as const }
  const sides = [booleanOp([shape, cutter], 'intersect'), booleanOp([shape, cutter], 'subtract')]
  const pieces = sides.flatMap(components)
  return pieces.length >= 2 ? pieces : []
}

/** A geometry split into its separate outlines, each with the holes that lie inside it. */
export function components(geometry: PathGeometry): PathGeometry[] {
  const loops = geometry.subpaths.map((sp) => ({ sp, area: loopSigned(sp) }))
  const outers = loops.filter((l) => l.area > 0).map((l) => ({ ...l, holes: [] as Subpath[] }))
  for (const hole of loops.filter((l) => l.area <= 0)) {
    const probe = anchorAt(hole.sp, 0)
    let owner: (typeof outers)[number] | null = null
    for (const o of outers) {
      if (!containsPoint({ subpaths: [o.sp] }, probe, 'nonzero')) continue
      if (!owner || o.area < owner.area) owner = o
    }
    owner?.holes.push(hole.sp)
  }
  return outers.map((o) => ({ subpaths: [o.sp, ...o.holes] }))
}

function loopSigned(sp: Subpath): number {
  let a = 0
  for (const c of fillSegments(sp)) a += signedArea(c)
  return a
}

interface Crossing {
  /** Position along the knife: segment index plus the fraction along it. */
  k: number
  seg: number
  t: number
  point: Vec
}

function crossings(sp: Subpath, knife: readonly Vec[]): Crossing[] {
  const out: Crossing[] = []
  for (let k = 0; k + 1 < knife.length; k++) {
    for (let s = 0; s < segmentCount(sp); s++) {
      for (const h of cubicSegment(segmentAt(sp, s), knife[k], knife[k + 1])) {
        out.push({ k: k + Math.min(1, Math.max(0, h.s)), seg: s, t: h.t, point: h.point })
      }
    }
  }
  out.sort((a, b) => a.k - b.k)
  // a crossing at an anchor is found on both segments that meet there
  return out.filter((c, i) => i === 0 || Math.hypot(c.point.x - out[i - 1].point.x, c.point.y - out[i - 1].point.y) > 1e-7)
}

function knifeBetween(knife: readonly Vec[], a: number, b: number): Vec[] {
  // the knife's own vertices strictly between two crossing positions
  const pts: Vec[] = []
  for (let i = Math.floor(a) + 1; i <= Math.floor(b) && i < knife.length; i++) if (i > a && i < b) pts.push(knife[i])
  return pts
}

/** Cut one closed loop along a polyline into the loops it divides it into. */
export function cutLoop(loop: Subpath, knife: readonly Vec[], rule: 'nonzero' | 'evenodd' = 'nonzero'): Subpath[] {
  let loops = [loop]
  const all = crossings(loop, knife)
  // the stretches of the knife inside the shape, as chords between crossings
  const chords: { a: Crossing; b: Crossing; path: Vec[] }[] = []
  for (let i = 0; i + 1 < all.length; i++) {
    const a = all[i]
    const b = all[i + 1]
    const inner = knifeBetween(knife, a.k, b.k)
    const probe = inner.length
      ? inner[Math.floor(inner.length / 2)]
      : { x: (a.point.x + b.point.x) / 2, y: (a.point.y + b.point.y) / 2 }
    if (containsPoint({ subpaths: [loop] }, probe, rule)) chords.push({ a, b, path: inner })
  }
  for (const chord of chords) {
    const next: Subpath[] = []
    let used = false
    for (const l of loops) {
      if (used) {
        next.push(l)
        continue
      }
      const split = splitLoopByChord(l, chord.a.point, chord.b.point, chord.path)
      if (split) {
        next.push(...split)
        used = true
      } else next.push(l)
    }
    loops = next
  }
  return loops
}

/** Where on a loop a point lies, if it lies on it. */
function locate(loop: Subpath, p: Vec): { seg: number; t: number } | null {
  let best: { seg: number; t: number; d: number } | null = null
  for (let s = 0; s < segmentCount(loop); s++) {
    const c = segmentAt(loop, s)
    // straight-line crossings were found exactly; curves by the same solver, so a
    // point on the loop is within a hair of it
    for (let i = 0; i <= 64; i++) {
      const t = i / 64
      const x = (1 - t) ** 3 * c.x0 + 3 * (1 - t) ** 2 * t * c.x1 + 3 * (1 - t) * t * t * c.x2 + t ** 3 * c.x3
      const y = (1 - t) ** 3 * c.y0 + 3 * (1 - t) ** 2 * t * c.y1 + 3 * (1 - t) * t * t * c.y2 + t ** 3 * c.y3
      const d = Math.hypot(x - p.x, y - p.y)
      if (!best || d < best.d) best = { seg: s, t, d }
    }
  }
  if (!best) return null
  // refine by bisection on the chosen segment
  const c = segmentAt(loop, best.seg)
  let lo = Math.max(0, best.t - 1 / 64)
  let hi = Math.min(1, best.t + 1 / 64)
  const dist = (t: number) => {
    const x = (1 - t) ** 3 * c.x0 + 3 * (1 - t) ** 2 * t * c.x1 + 3 * (1 - t) * t * t * c.x2 + t ** 3 * c.x3
    const y = (1 - t) ** 3 * c.y0 + 3 * (1 - t) ** 2 * t * c.y1 + 3 * (1 - t) * t * t * c.y2 + t ** 3 * c.y3
    return Math.hypot(x - p.x, y - p.y)
  }
  for (let i = 0; i < 60; i++) {
    const m1 = lo + (hi - lo) / 3
    const m2 = hi - (hi - lo) / 3
    if (dist(m1) < dist(m2)) hi = m2
    else lo = m1
  }
  const t = (lo + hi) / 2
  return dist(t) < 1e-5 ? { seg: best.seg, t } : null
}

function splitLoopByChord(loop: Subpath, a: Vec, b: Vec, through: readonly Vec[]): Subpath[] | null {
  const la = locate(loop, a)
  if (!la) return null
  // put an anchor at the first crossing, then at the second
  let current = insertAt(loop, la.seg, la.t)
  const ia = current.index
  const lb = locate(current.subpath, b)
  if (!lb) return null
  const second = insertAt(current.subpath, lb.seg, lb.t)
  let aIndex = ia
  if (second.index <= aIndex) aIndex++
  const bIndex = second.index
  current = second
  const anchors = anchorsOf(current.subpath)
  const n = anchors.length
  const chordPoint = (p: Vec): Anchor => ({ x: p.x, y: p.y, inX: 0, inY: 0, outX: 0, outY: 0, kind: 'c' })
  // loop one: a → … → b along the loop, then back along the chord b → a
  const one: Anchor[] = []
  for (let i = aIndex; ; i = (i + 1) % n) {
    one.push(anchors[i])
    if (i === bIndex) break
  }
  one[0] = { ...one[0], inX: 0, inY: 0, kind: 'c' }
  one[one.length - 1] = { ...one[one.length - 1], outX: 0, outY: 0, kind: 'c' }
  one.push(...[...through].reverse().map(chordPoint))
  // loop two: b → … → a along the loop, then along the chord a → b
  const two: Anchor[] = []
  for (let i = bIndex; ; i = (i + 1) % n) {
    two.push(anchors[i])
    if (i === aIndex) break
  }
  two[0] = { ...two[0], inX: 0, inY: 0, kind: 'c' }
  two[two.length - 1] = { ...two[two.length - 1], outX: 0, outY: 0, kind: 'c' }
  two.push(...through.map(chordPoint))
  if (one.length < 2 || two.length < 2) return null
  return [subpathFrom(one, true), subpathFrom(two, true)]
}

function insertAt(sp: Subpath, seg: number, t: number): { subpath: Subpath; index: number } {
  const n = anchorCount(sp)
  if (t <= 1e-7) return { subpath: sp, index: seg }
  if (t >= 1 - 1e-7) return { subpath: sp, index: (seg + 1) % n }
  return insertAnchor(sp, seg, t)
}

/* ------------------------------------------------------------------ */
/* Path commands                                                       */
/* ------------------------------------------------------------------ */

/** The open ends among the selection, in document space: what Join and Average act on. */
export interface OpenEnd {
  id: string
  subpath: number
  end: End
  point: Vec
}

export function openEnds(payload: TracePayload, selection: TraceSelection): OpenEnd[] {
  const out: OpenEnd[] = []
  const add = (id: string, si: number, end: End) => {
    const sp = pathSubpath(payload, id, si)
    if (!sp || sp.closed) return
    const a = anchorAt(sp, end === 'start' ? 0 : anchorCount(sp) - 1)
    out.push({ id, subpath: si, end, point: applyToPoint(worldOf(payload, id), { x: a.x, y: a.y }) })
  }
  for (const id of Object.keys(selection.parts)) {
    for (const p of selection.parts[id]) {
      if (p.kind !== 'anchor') continue
      const sp = pathSubpath(payload, id, p.subpath)
      if (!sp || sp.closed) continue
      if (p.index === 0) add(id, p.subpath, 'start')
      else if (p.index === anchorCount(sp) - 1) add(id, p.subpath, 'end')
    }
  }
  if (!out.length) {
    for (const id of selection.objects) {
      const o = payload.tree.objects[id]
      if (!o || o.domain.type !== 'trace.path') continue
      o.domain.geometry.subpaths.forEach((sp, si) => {
        if (sp.closed || anchorCount(sp) < 1) return
        add(id, si, 'start')
        add(id, si, 'end')
      })
    }
  }
  return out
}

/**
 * Join (mod+J): two open ends become one path — merged where they meet,
 * joined by a straight segment where they do not, averaged first with
 * `average`. With one open path selected and no second end, it closes it.
 */
export function joinSelection(payload: TracePayload, selection: TraceSelection, average = false): Edit {
  const ends = openEnds(payload, selection)
  const ids = [...new Set(ends.map((e) => e.id))]
  if (ends.length === 2 && ends[0].id === ends[1].id && ends[0].subpath === ends[1].subpath) {
    return closeSelected(payload, ends[0].id, ends[0].subpath, average)
  }
  if (ids.length === 1 && ends.length === 2 && ends[0].subpath !== ends[1].subpath) {
    return joinEnds(payload, ends[0], ends[1], average)
  }
  if (ends.length < 2) return { patch: null }
  // the two nearest ends of two different subpaths
  let best: [OpenEnd, OpenEnd] | null = null
  let bestD = Infinity
  for (let i = 0; i < ends.length; i++) {
    for (let j = i + 1; j < ends.length; j++) {
      if (ends[i].id === ends[j].id && ends[i].subpath === ends[j].subpath) continue
      const d = Math.hypot(ends[i].point.x - ends[j].point.x, ends[i].point.y - ends[j].point.y)
      if (d < bestD) {
        bestD = d
        best = [ends[i], ends[j]]
      }
    }
  }
  return best ? joinEnds(payload, best[0], best[1], average) : { patch: null }
}

function closeSelected(payload: TracePayload, id: string, subpath: number, average: boolean): Edit {
  const object = payload.tree.objects[id]
  const sp = pathSubpath(payload, id, subpath)
  if (!object || !sp) return { patch: null }
  let open = sp
  if (average) {
    const n = anchorCount(sp)
    const a = anchorAt(sp, 0)
    const b = anchorAt(sp, n - 1)
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const anchors = anchorsOf(sp)
    anchors[0] = { ...a, x: mid.x, y: mid.y }
    anchors[n - 1] = { ...b, x: mid.x, y: mid.y }
    open = subpathFrom(anchors, false)
  }
  return {
    patch: { op: 'setDomain', entries: [{ id, domain: withSubpath(object, subpath, closeSubpath(open, 'straight', 1e-6)) }] },
    selection: objectSelection([id]),
  }
}

function joinEnds(payload: TracePayload, a: OpenEnd, b: OpenEnd, average: boolean): Edit {
  const pen: PenState = { pathId: a.id, subpath: a.subpath, end: a.end }
  if (a.id === b.id) {
    // two subpaths of one path: join them inside it
    const object = payload.tree.objects[a.id]
    const spA = pathSubpath(payload, a.id, a.subpath)
    const spB = pathSubpath(payload, b.id, b.subpath)
    if (!object || object.domain.type !== 'trace.path' || !spA || !spB) return { patch: null }
    const joined = joinSubpaths(spA, a.end, spB, b.end, average ? 'average' : 'merge', 1e-6)
    const subpaths = object.domain.geometry.subpaths.map((s, i) => (i === a.subpath ? joined : s)).filter((_, i) => i !== b.subpath)
    return { patch: { op: 'setDomain', entries: [{ id: a.id, domain: { ...object.domain, geometry: { subpaths } } }] }, selection: objectSelection([a.id]) }
  }
  if (average) {
    const object = payload.tree.objects[a.id]
    const other = payload.tree.objects[b.id]
    const into = invert(worldOf(payload, a.id))
    if (!object || !other || other.domain.type !== 'trace.path' || object.domain.type !== 'trace.path' || !into) return { patch: null }
    const carried = transformGeometry(other.domain.geometry, compose(into, worldOf(payload, b.id)))
    const spA = activeSubpath(payload, pen)
    if (!spA) return { patch: null }
    const joined = joinSubpaths(spA, 'end', carried.subpaths[b.subpath], b.end, 'average', 1e-6)
    return {
      patch: batch([
        { op: 'setDomain', entries: [{ id: a.id, domain: withSubpath(object, a.subpath, joined) }] },
        other.domain.geometry.subpaths.length > 1
          ? {
              op: 'setDomain',
              entries: [{ id: b.id, domain: { ...other.domain, geometry: { subpaths: other.domain.geometry.subpaths.filter((_, i) => i !== b.subpath) } } }],
            }
          : { op: 'remove', ids: [b.id] },
      ]),
      selection: objectSelection([a.id]),
    }
  }
  return joinPath(payload, pen, b.id, b.subpath, b.end)
}

/** Average the selected anchors to their centroid, on one axis or both (mod+alt+J). */
export function averageAnchors(payload: TracePayload, selection: TraceSelection, axis: 'x' | 'y' | 'both'): Edit {
  const points: { id: string; subpath: number; index: number; world: Vec }[] = []
  for (const id of Object.keys(selection.parts)) {
    for (const p of selection.parts[id]) {
      if (p.kind !== 'anchor') continue
      const sp = pathSubpath(payload, id, p.subpath)
      if (!sp || p.index >= anchorCount(sp)) continue
      const a = anchorAt(sp, p.index)
      points.push({ id, subpath: p.subpath, index: p.index, world: applyToPoint(worldOf(payload, id), { x: a.x, y: a.y }) })
    }
  }
  if (points.length < 2) return { patch: null }
  const cx = points.reduce((s, p) => s + p.world.x, 0) / points.length
  const cy = points.reduce((s, p) => s + p.world.y, 0) / points.length
  const byPath = new Map<string, TraceObject['domain']>()
  for (const pt of points) {
    const object = payload.tree.objects[pt.id]
    const current = byPath.get(pt.id) ?? object.domain
    if (current.type !== 'trace.path') continue
    const target = { x: axis === 'y' ? pt.world.x : cx, y: axis === 'x' ? pt.world.y : cy }
    const local = toLocal(payload, pt.id, target)
    const subpaths = [...current.geometry.subpaths]
    const anchors = anchorsOf(subpaths[pt.subpath])
    anchors[pt.index] = { ...anchors[pt.index], x: local.x, y: local.y }
    subpaths[pt.subpath] = subpathFrom(anchors, subpaths[pt.subpath].closed)
    byPath.set(pt.id, { ...current, geometry: { subpaths } })
  }
  return { patch: { op: 'setDomain', entries: [...byPath].map(([id, domain]) => ({ id, domain })) } }
}

/** Reverse the direction of the selected paths — which end is the start. */
export function reversePaths(payload: TracePayload, ids: readonly string[]): Edit {
  const entries: { id: string; domain: TraceObject['domain'] }[] = []
  for (const id of ids) {
    const o = payload.tree.objects[id]
    if (!o || o.domain.type !== 'trace.path') continue
    entries.push({ id, domain: { ...o.domain, geometry: { subpaths: o.domain.geometry.subpaths.map(reverseSubpath) } } })
  }
  return { patch: entries.length ? { op: 'setDomain', entries } : null }
}

/** Simplify the selected paths within `toleranceDoc` of their shape. */
export function simplifyPaths(payload: TracePayload, ids: readonly string[], toleranceDoc: number): Edit {
  const entries: { id: string; domain: TraceObject['domain'] }[] = []
  for (const id of ids) {
    const o = payload.tree.objects[id]
    if (!o || o.domain.type !== 'trace.path') continue
    const w = worldOf(payload, id)
    const local = toleranceDoc / Math.max(Math.sqrt(Math.abs(w[0] * w[3] - w[1] * w[2])), 1e-12)
    const d = o.domain
    const subpaths = d.geometry.subpaths.map((sp) => simplifySubpath(sp, local))
    if (subpaths.every((sub, i) => sub === d.geometry.subpaths[i])) continue
    entries.push({ id, domain: { ...d, geometry: { subpaths } } })
  }
  return { patch: entries.length ? { op: 'setDomain', entries } : null }
}

/** Close the selected open paths, straight or smooth. */
export function closePaths(payload: TracePayload, ids: readonly string[], mode: 'straight' | 'smooth'): Edit {
  const entries: { id: string; domain: TraceObject['domain'] }[] = []
  for (const id of ids) {
    const o = payload.tree.objects[id]
    if (!o || o.domain.type !== 'trace.path') continue
    if (o.domain.geometry.subpaths.every((s) => s.closed)) continue
    entries.push({ id, domain: { ...o.domain, geometry: { subpaths: o.domain.geometry.subpaths.map((s) => closeSubpath(s, mode, 1e-6)) } } })
  }
  return { patch: entries.length ? { op: 'setDomain', entries } : null }
}

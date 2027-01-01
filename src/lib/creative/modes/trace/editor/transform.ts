import { nid } from '@/lib/id'
import { newObjectId, orderBetween } from '../../../object/node'
import { EMPTY_RECT, type Rect } from '../../../object/bounds'
import { ancestorsOf, childrenOf, effectiveFlags, worldTransform } from '../../../object/tree'
import {
  about,
  applyToPoint,
  compose,
  decompose,
  determinant,
  IDENTITY,
  invert,
  recompose,
  rotation,
  scaling,
  shearing,
  translation,
  type Matrix,
  type Point,
} from '../../../object/transform'
import { ANCHOR_STRIDE, anchorCount, anchorPoint, segmentCount, type PathGeometry } from '../geometry/path'
import { applyTracePatchStep, batch, subtree, touchedIds, type TracePatch } from '../model/patch'
import { transformSelectionPatch } from '../model/runtime'
import type { SceneIndex } from '../model/scene'
import { partOwners, type PartRef, type TraceSelection } from '../model/selection'
import type { Appearance, TraceObject, TracePayload } from '../model/types'
import { mainSymbolOf } from '../model/components'
import { instanceObject } from '../model/document'
import { scaleShape } from '../geometry/shapes'
import { join, localGeometricBounds, visualBounds } from '../render/bounds'

/**
 * Transforming a selection (26.2).
 *
 * ## Compose, never bake
 *
 * An object's placement is its transform matrix, and a move, scale, rotation,
 * shear or reflection is one more matrix composed onto it — the geometry is
 * not rewritten. Rewriting geometry on every drag frame is how a path picks up
 * a rounding error per frame and ends a long session visibly crooked; a
 * matrix composed from the gesture's *start* on every frame picks up one
 * rounding per commit. (The one exception is a sub-object selection: moving
 * two anchors of a path *is* an edit of its geometry. It too is computed from
 * the gesture's start, never from the previous frame.)
 *
 * ## The frame
 *
 * Every transform is described against the selection's **frame**: the unit
 * square mapped onto the selection's box. A single object's frame is its own
 * box carried by its own transform — so a rotated rectangle keeps a rotated
 * frame, and its width is still its width. Several objects share an
 * axis-aligned frame, the box around all of them. Handles are frame points
 * (`(0,0)` top-left, `(1,1)` bottom-right), the reference point is a frame
 * point, and a scale "from the opposite corner" is a scale about a frame
 * point: one formula for all of them.
 *
 * ## Geometric or visual
 *
 * The frame is drawn from geometric or visual bounds (see `render/bounds.ts`),
 * the person's choice. Numbers typed into the panel mean the box they are
 * looking at.
 */

export type BoundsMode = 'geometric' | 'visual'

export interface SelectionFrame {
  /** Maps the unit square onto the selection's box, in document space. */
  matrix: Matrix
  /** The box's own width and height, in document units. */
  width: number
  height: number
  /** Rotation of the frame's x axis, radians. */
  rotation: number
  /** Lean of the frame's y axis from perpendicular, radians. */
  shear: number
  /** A single object's own frame, or the axis-aligned box of several things. */
  kind: 'object' | 'box'
  /** The object whose frame this is, for a single-object frame. */
  objectId: string | null
  /** An axis with no extent: a horizontal line has no height to scale. */
  flat: { x: boolean; y: boolean }
}

const FLAT = 1e-9

function boxFrame(r: Rect): SelectionFrame {
  const flatX = r.width < FLAT
  const flatY = r.height < FLAT
  return {
    matrix: [flatX ? 1 : r.width, 0, 0, flatY ? 1 : r.height, r.x - (flatX ? 0.5 : 0), r.y - (flatY ? 0.5 : 0)],
    width: Math.max(0, r.width),
    height: Math.max(0, r.height),
    rotation: 0,
    shear: 0,
    kind: 'box',
    objectId: null,
    flat: { x: flatX, y: flatY },
  }
}

/** Objects a transform acts on: a selected layer stands for its contents. */
export function transformTargets(payload: TracePayload, selection: TraceSelection): string[] {
  const out: string[] = []
  for (const id of selection.objects) {
    const o = payload.tree.objects[id]
    if (!o) continue
    if (o.domain.type === 'trace.layer') out.push(...childrenOf(payload.tree, id).map((c) => c.id))
    else out.push(id)
  }
  return [...new Set(out)]
}

function worldAnchor(scene: SceneIndex, pathId: string, subpath: number, index: number): Point | null {
  const entry = scene.get(pathId)
  if (!entry || entry.object.domain.type !== 'trace.path') return null
  const sp = entry.object.domain.geometry.subpaths[subpath]
  if (!sp || index >= anchorCount(sp)) return null
  return applyToPoint(entry.world, anchorPoint(sp, index))
}

/**
 * What a transform of these objects moves (26.7). A masked group whose mask is
 * unlinked moves its content and leaves the mask where it is — which is what
 * unlinking is for: sliding artwork behind a fixed vignette.
 */
export function maskAwareTargets(tree: TracePayload['tree'], ids: readonly string[]): string[] {
  const out: string[] = []
  for (const id of ids) {
    const o = tree.objects[id]
    if (o && o.domain.type === 'trace.group' && o.domain.mask && !o.domain.mask.linked && !o.domain.clip) {
      out.push(...childrenOf(tree, id).slice(0, -1).map((c) => c.id))
    } else out.push(id)
  }
  return out
}

/** The anchors a part selection moves: anchors, and both ends of each segment. */
export function movedAnchors(object: TraceObject, parts: readonly PartRef[]): Map<number, Set<number>> {
  const out = new Map<number, Set<number>>()
  const d = object.domain
  if (d.type !== 'trace.path') return out
  const add = (s: number, i: number) => {
    if (!out.has(s)) out.set(s, new Set())
    out.get(s)!.add(i)
  }
  for (const p of parts) {
    const sp = d.geometry.subpaths[p.subpath]
    if (!sp) continue
    const n = anchorCount(sp)
    if (p.kind === 'anchor') {
      if (p.index < n) add(p.subpath, p.index)
    } else if (p.index < segmentCount(sp)) {
      add(p.subpath, p.index)
      add(p.subpath, (p.index + 1) % n)
    }
  }
  return out
}

/**
 * The selection's frame, or null for an empty selection.
 *
 * One object (not a layer) gets its own frame; anything else — several
 * objects, anchors, a mix — gets the axis-aligned box around all of it.
 */
export function selectionFrame(
  payload: TracePayload,
  scene: SceneIndex,
  selection: TraceSelection,
  mode: BoundsMode,
): SelectionFrame | null {
  const targets = transformTargets(payload, selection)
  const owners = partOwners(selection)
  if (targets.length === 1 && !owners.length && selection.objects.length === 1) {
    const frame = objectFrame(payload, scene, targets[0], mode)
    if (frame) return frame
  }
  let acc: Rect | null = null
  const add = (r: Rect) => {
    acc = acc ? join(acc, r) : r
  }
  for (const id of targets) {
    const entry = scene.get(id)
    if (!entry || entry.hidden) continue
    const r = mode === 'visual' ? visualBounds(scene, id) : entry.geometric
    if (r === EMPTY_RECT) continue
    add(r)
  }
  for (const id of owners) {
    const entry = scene.get(id)
    if (!entry) continue
    for (const [s, set] of movedAnchors(entry.object, selection.parts[id])) {
      for (const i of set) {
        const p = worldAnchor(scene, id, s, i)
        if (p) add({ x: p.x, y: p.y, width: 0, height: 0 })
      }
    }
  }
  return acc ? boxFrame(acc) : null
}

/** A single object's own frame: its local box carried by its world transform. */
export function objectFrame(
  payload: TracePayload,
  scene: SceneIndex,
  id: string,
  mode: BoundsMode,
): SelectionFrame | null {
  const entry = scene.get(id)
  if (!entry) return null
  const local = localGeometricBounds(payload.tree, id)
  if (!local) return null
  const w = entry.world
  const det = determinant(w)
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null
  let box = local
  if (mode === 'visual') {
    // the visual box, in the object's frame: how far past the geometric box
    // the paint reaches, measured in document space and divided by the scale
    // along each axis. Exact for an object that is not rotated or sheared;
    // for one that is, the reach is the largest side's, which is what a
    // round cap or a round join does, and at most a miter's spike off
    const geo = entry.geometric
    const vis = visualBounds(scene, id)
    const reach = Math.max(geo.x - vis.x, vis.x + vis.width - (geo.x + geo.width), geo.y - vis.y, vis.y + vis.height - (geo.y + geo.height), 0)
    const axisAligned = Math.abs(w[1]) < 1e-12 && Math.abs(w[2]) < 1e-12
    if (axisAligned) {
      const sx = Math.abs(w[0])
      const sy = Math.abs(w[3])
      const left = (w[0] >= 0 ? geo.x - vis.x : vis.x + vis.width - (geo.x + geo.width)) / sx
      const right = (w[0] >= 0 ? vis.x + vis.width - (geo.x + geo.width) : geo.x - vis.x) / sx
      const top = (w[3] >= 0 ? geo.y - vis.y : vis.y + vis.height - (geo.y + geo.height)) / sy
      const bottom = (w[3] >= 0 ? vis.y + vis.height - (geo.y + geo.height) : geo.y - vis.y) / sy
      box = { x: local.x - left, y: local.y - top, width: local.width + left + right, height: local.height + top + bottom }
    } else {
      const r = decompose(w)
      const rx = reach / Math.max(Math.abs(r.scaleX), 1e-12)
      const ry = reach / Math.max(Math.abs(r.scaleY), 1e-12)
      box = { x: local.x - rx, y: local.y - ry, width: local.width + 2 * rx, height: local.height + 2 * ry }
    }
  }
  const flatX = box.width < FLAT
  const flatY = box.height < FLAT
  const unit: Matrix = [
    flatX ? 1 : box.width,
    0,
    0,
    flatY ? 1 : box.height,
    box.x - (flatX ? 0.5 : 0),
    box.y - (flatY ? 0.5 : 0),
  ]
  const r = decompose(w)
  const sx = Math.abs(r.scaleX)
  const sy = Math.abs(r.scaleY)
  return {
    matrix: compose(w, unit),
    width: box.width * sx,
    height: box.height * sy,
    rotation: r.rotation,
    shear: Math.atan2(r.skewX * r.scaleX, Math.max(sy, 1e-12)),
    kind: 'object',
    objectId: id,
    flat: { x: flatX, y: flatY },
  }
}

/** A frame point in document space. */
export function framePoint(frame: SelectionFrame, u: Point): Point {
  return applyToPoint(frame.matrix, u)
}

/** A document point in frame coordinates. */
export function toFrame(frame: SelectionFrame, p: Point): Point {
  const inverse = invert(frame.matrix)
  return inverse ? applyToPoint(inverse, p) : { x: 0.5, y: 0.5 }
}

export type HandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

export const HANDLES: readonly { id: HandleId; u: Point }[] = [
  { id: 'nw', u: { x: 0, y: 0 } },
  { id: 'n', u: { x: 0.5, y: 0 } },
  { id: 'ne', u: { x: 1, y: 0 } },
  { id: 'e', u: { x: 1, y: 0.5 } },
  { id: 'se', u: { x: 1, y: 1 } },
  { id: 's', u: { x: 0.5, y: 1 } },
  { id: 'sw', u: { x: 0, y: 1 } },
  { id: 'w', u: { x: 0, y: 0.5 } },
]

/** The handles a frame offers: none along an axis with no extent. */
export function frameHandles(frame: SelectionFrame): { id: HandleId; u: Point }[] {
  return HANDLES.filter((h) => {
    const movesX = h.u.x !== 0.5
    const movesY = h.u.y !== 0.5
    if (frame.flat.x && movesX && !movesY) return false
    if (frame.flat.y && movesY && !movesX) return false
    if (frame.flat.x && frame.flat.y) return false
    if ((frame.flat.x || frame.flat.y) && movesX && movesY) return false
    return true
  })
}

/** `m`, written in frame coordinates, as a document-space transform. */
export function inFrame(frame: SelectionFrame, m: Matrix): Matrix {
  const inverse = invert(frame.matrix)
  if (!inverse) return IDENTITY
  return compose(frame.matrix, compose(m, inverse))
}

/** Scale by `sx`, `sy` along the frame's axes, about frame point `pivot`. */
export function scaleInFrame(frame: SelectionFrame, pivot: Point, sx: number, sy: number): Matrix {
  return inFrame(frame, about(scaling(frame.flat.x ? 1 : sx, frame.flat.y ? 1 : sy), pivot))
}

/** Shear along the frame's x axis (`axis: 'x'`) or y axis, about frame point `pivot`. */
export function shearInFrame(frame: SelectionFrame, pivot: Point, k: number, axis: 'x' | 'y'): Matrix {
  return inFrame(frame, about(axis === 'x' ? shearing(k, 0) : shearing(0, k), pivot))
}

/** Rotate by `radians` about a document point. */
export function rotateAbout(p: Point, radians: number): Matrix {
  return about(rotation(radians), p)
}

/** Reflect across the frame's vertical (`'x'`) or horizontal axis through frame point `pivot`. */
export function reflectInFrame(frame: SelectionFrame, pivot: Point, axis: 'x' | 'y'): Matrix {
  return inFrame(frame, about(axis === 'x' ? scaling(-1, 1) : scaling(1, -1), pivot))
}

/* ------------------------------------------------------------------ */
/* Applying a transform                                                */
/* ------------------------------------------------------------------ */

export interface ApplyOptions {
  /** Scale stroke widths with the objects (the "scale strokes" preference). */
  scaleStrokes?: boolean
}

function scaledAppearance(appearance: Appearance, factor: number): Appearance {
  return {
    ...appearance,
    items: appearance.items.map((i) =>
      i.kind === 'stroke'
        ? {
            ...i,
            stroke: {
              ...i.stroke,
              width: i.stroke.width * factor,
              dash: i.stroke.dash.map((d) => d * factor),
              dashOffset: i.stroke.dashOffset * factor,
            },
          }
        : i,
    ),
  }
}

/**
 * Resizing a live shape keeps it the shape it is (26.4). Where a transform
 * leaves a live shape's axes where they were — a move, a resize, a flip — the
 * scale is folded into its parameters and the transform keeps only the move,
 * so a rounded rectangle made wider has the same round corners, not
 * stretched ones. A rotation or a shear is kept in the transform as for any
 * object: the parameters describe the shape in its own upright space.
 *
 * Returns a batch of the transforms and the parameter changes, or the patch
 * unchanged when nothing folds.
 */
function foldShapeScales(payload: TracePayload, patch: TracePatch): TracePatch {
  if (patch.op !== 'setTransform') return patch
  const transforms: { id: string; transform: Matrix }[] = []
  const domains: { id: string; domain: TraceObject['domain'] }[] = []
  for (const e of patch.entries) {
    const o = payload.tree.objects[e.id]
    const t = e.transform
    const upright = Math.abs(t[1]) < 1e-12 && Math.abs(t[2]) < 1e-12
    if (!o || o.domain.type !== 'trace.path' || !o.domain.shape || !upright || (t[0] === 1 && t[3] === 1)) {
      transforms.push(e)
      continue
    }
    const shape = scaleShape(o.domain.shape, t[0], t[3])
    if (!shape) {
      transforms.push(e)
      continue
    }
    transforms.push({ id: e.id, transform: translation(t[4], t[5]) })
    domains.push({ id: e.id, domain: { ...o.domain, shape } })
  }
  if (!domains.length) return patch
  return { op: 'batch', patches: [{ op: 'setTransform', entries: transforms }, { op: 'setDomain', entries: domains }] }
}

/** The geometry of a path with some anchors moved by the local transform `n`. */
export function transformAnchors(geometry: PathGeometry, moved: Map<number, Set<number>>, n: Matrix): PathGeometry {
  return {
    subpaths: geometry.subpaths.map((sp, si) => {
      const set = moved.get(si)
      if (!set || !set.size) return sp
      const pts = sp.pts.slice()
      for (const i of set) {
        const o = i * ANCHOR_STRIDE
        const x = pts[o]
        const y = pts[o + 1]
        pts[o] = n[0] * x + n[2] * y + n[4]
        pts[o + 1] = n[1] * x + n[3] * y + n[5]
        for (const h of [o + 2, o + 4]) {
          const hx = pts[h]
          const hy = pts[h + 1]
          pts[h] = n[0] * hx + n[2] * hy
          pts[h + 1] = n[1] * hx + n[3] * hy
        }
      }
      return { closed: sp.closed, pts, kinds: sp.kinds }
    }),
  }
}

/**
 * The patch that applies the document-space transform `m` to a selection:
 * whole objects compose it onto their transform, parts of paths move their
 * anchors (and those anchors' handles with them). Locked objects do not move.
 */
export function transformPatch(
  payload: TracePayload,
  selection: TraceSelection,
  m: Matrix,
  options: ApplyOptions = {},
): TracePatch | null {
  const tree = payload.tree
  const targets = maskAwareTargets(tree, transformTargets(payload, selection))
  const objectPatch = foldShapeScales(payload, transformSelectionPatch(payload, targets, m))
  const steps: (TracePatch | null)[] = [objectPatch]

  if (options.scaleStrokes) {
    const factor = Math.sqrt(Math.abs(determinant(m)))
    if (Number.isFinite(factor) && Math.abs(factor - 1) > 1e-12) {
      const moved = new Set(touchedIds(objectPatch))
      // read the domains as the move left them: a live shape may have folded its scale in
      const movedTree = applyTracePatchStep(payload, objectPatch).tree
      const entries: { id: string; domain: TraceObject['domain'] }[] = []
      for (const id of moved) {
        for (const o of subtree(movedTree, id)) {
          if (o.domain.type === 'trace.path') {
            entries.push({ id: o.id, domain: { ...o.domain, appearance: scaledAppearance(o.domain.appearance, factor) } })
          }
        }
      }
      steps.push({ op: 'setDomain', entries })
    }
  }

  const partEntries: { id: string; domain: TraceObject['domain'] }[] = []
  const wholeSet = new Set(targets)
  for (const id of partOwners(selection)) {
    const o = tree.objects[id]
    if (!o || o.domain.type !== 'trace.path') continue
    if (wholeSet.has(id) || ancestorsOf(tree, id).some((a) => wholeSet.has(a.id))) continue
    if (effectiveFlags(tree, id).locked) continue
    // the anchors are in the path's own space; `m` is in the document's
    const world = worldTransform(tree, id)
    const inverse = invert(world)
    if (!inverse) continue
    const local = compose(inverse, compose(m, world))
    const moved = movedAnchors(o, selection.parts[id])
    partEntries.push({ id, domain: { ...o.domain, geometry: transformAnchors(o.domain.geometry, moved, local) } })
  }
  steps.push({ op: 'setDomain', entries: partEntries })
  return batch(steps)
}

/* ------------------------------------------------------------------ */
/* Duplicating                                                         */
/* ------------------------------------------------------------------ */

/**
 * Copies of the selection's objects, each placed directly above its original
 * with new ids throughout its subtree — what duplicate-on-drag moves. Returns
 * the insert and the new ids of the copied roots, in the selection's order.
 */
export function duplicateObjects(
  payload: TracePayload,
  ids: readonly string[],
): { patch: TracePatch | null; roots: string[] } {
  const tree = payload.tree
  const chosen = new Set(ids.filter((id) => tree.objects[id] && tree.objects[id].domain.type !== 'trace.layer'))
  // an object inside a selected group is copied with the group, once
  const roots = [...chosen].filter((id) => !ancestorsOf(tree, id).some((a) => chosen.has(a.id)))
  const objects: TraceObject[] = []
  const newRoots: string[] = []
  for (const rootId of roots) {
    const root = tree.objects[rootId]
    const siblings = childrenOf(tree, root.parentId)
    const at = siblings.findIndex((s) => s.id === rootId)
    const above = siblings[at + 1]?.order ?? null
    const copy = copySubtree(subtree(tree, rootId), rootId, { parentId: root.parentId, order: orderBetween(root.order, above) })
    objects.push(...copy.objects)
    newRoots.push(copy.rootId)
  }
  return { patch: objects.length ? { op: 'insert', objects } : null, roots: newRoots }
}

/**
 * A subtree as a copy with ids of its own throughout — what a duplicate inserts
 * beside the original and what a paste inserts wherever it lands. `objects` is
 * the subtree, its root included, every parent before its children; the copy's
 * root goes where `place` says, and keeps its transform unless one is given.
 *
 * A copy of a main component is an instance of it, as in Figma (37.10) — and so
 * is a main inside what is copied: one component has one main.
 */
export function copySubtree(
  objects: readonly TraceObject[],
  rootId: string,
  place: { parentId: string | null; order: string; transform?: Matrix },
): { objects: TraceObject[]; rootId: string } {
  const map = new Map<string, string>()
  for (const o of objects) map.set(o.id, newObjectId())
  const out: TraceObject[] = []
  const inMain = new Set<string>()
  for (const o of objects) {
    if (o.parentId && inMain.has(o.parentId)) {
      inMain.add(o.id)
      continue
    }
    const isRoot = o.id === rootId
    const parentId = isRoot ? place.parentId : map.get(o.parentId!)!
    const order = isRoot ? place.order : o.order
    const transform = isRoot && place.transform ? place.transform : o.transform
    const component = mainSymbolOf(o)
    if (component) {
      inMain.add(o.id)
      out.push({ ...instanceObject(o.name, parentId!, order, component, transform), id: map.get(o.id)! })
      continue
    }
    out.push({ ...o, id: map.get(o.id)!, parentId, order, transform, domain: cloneDomain(o.domain) })
  }
  return { objects: out, rootId: map.get(rootId)! }
}

/** A domain for a copy: its appearance items get ids of their own (also Construction's geometrized copies, 26.17). */
export function cloneDomain(domain: TraceObject['domain']): TraceObject['domain'] {
  // appearance items carry ids; a copy's items are its own
  if (domain.type === 'trace.path') {
    return {
      ...domain,
      appearance: { ...domain.appearance, items: domain.appearance.items.map((i) => ({ ...i, id: nid('ap') })) },
    }
  }
  if (domain.type === 'trace.group' && domain.appearance) {
    return {
      ...domain,
      appearance: { ...domain.appearance, items: domain.appearance.items.map((i) => ({ ...i, id: nid('ap') })) },
    }
  }
  return domain
}

/* ------------------------------------------------------------------ */
/* Numeric entry                                                       */
/* ------------------------------------------------------------------ */

export type FrameField = 'x' | 'y' | 'width' | 'height' | 'rotation' | 'shear'

/** What the transform panel shows: the reference point's position, the box's size, its angles. */
export interface FrameReadout {
  x: number
  y: number
  width: number
  height: number
  /** Degrees. */
  rotation: number
  /** Degrees. */
  shear: number
}

export function readout(frame: SelectionFrame, reference: Point): FrameReadout {
  const p = framePoint(frame, reference)
  return {
    x: p.x,
    y: p.y,
    width: frame.width,
    height: frame.height,
    rotation: (frame.rotation * 180) / Math.PI,
    shear: (frame.shear * 180) / Math.PI,
  }
}

/**
 * The document-space transform that sets one field of the frame to `value`,
 * holding the reference point still. `proportional` scales the other side with
 * a width or height. Returns null when the field cannot take the value — a
 * size of zero, a shear of ±90°.
 *
 * A multiple selection has no angle of its own: its rotation and shear fields
 * read 0 and a value typed into them is *applied*, after which they read 0
 * again.
 */
export function fieldTransform(
  frame: SelectionFrame,
  reference: Point,
  field: FrameField,
  value: number,
  proportional = false,
): Matrix | null {
  if (!Number.isFinite(value)) return null
  const ref = framePoint(frame, reference)
  switch (field) {
    case 'x':
      return translation(value - ref.x, 0)
    case 'y':
      return translation(0, value - ref.y)
    case 'width': {
      if (frame.flat.x || frame.width === 0 || value <= 0) return null
      const s = value / frame.width
      return scaleInFrame(frame, reference, s, proportional && !frame.flat.y ? s : 1)
    }
    case 'height': {
      if (frame.flat.y || frame.height === 0 || value <= 0) return null
      const s = value / frame.height
      return scaleInFrame(frame, reference, proportional && !frame.flat.x ? s : 1, s)
    }
    case 'rotation': {
      const target = (value * Math.PI) / 180
      return rotateAbout(ref, frame.kind === 'object' ? target - frame.rotation : target)
    }
    case 'shear': {
      if (Math.abs(value) >= 89.99) return null
      const target = (value * Math.PI) / 180
      if (frame.kind === 'box') {
        return about(shearing(Math.tan(target), 0), ref)
      }
      // a single object: rebuild its matrix with the new lean and the same
      // rotation and scale, and hold the reference point still
      return reshear(frame, reference, target)
    }
  }
}

function reshear(frame: SelectionFrame, reference: Point, target: number): Matrix | null {
  // the frame matrix is world × unit; work on its linear part directly
  const m = frame.matrix
  const r = decompose(m)
  if (r.scaleX === 0 || r.scaleY === 0) return null
  // shear angle φ = atan(skewX · scaleX / |scaleY|)  ⇒  skewX = tan φ · |scaleY| / scaleX
  const skewX = (Math.tan(target) * Math.abs(r.scaleY)) / r.scaleX
  const rebuilt = recompose({ ...r, skewX })
  const inverse = invert(m)
  if (!inverse) return null
  const delta = compose(rebuilt, inverse)
  // hold the reference point still
  const before = framePoint(frame, reference)
  const after = applyToPoint(delta, before)
  return compose(translation(before.x - after.x, before.y - after.y), delta)
}

/* ------------------------------------------------------------------ */
/* Transform again                                                     */
/* ------------------------------------------------------------------ */

/**
 * A transform as it can be repeated: the matrix relative to its pivot, and
 * where on the frame the pivot was, so repeating it on a different selection
 * pivots about the same place on *that* selection's frame. A move has no
 * pivot. `duplicate` is set when the transform moved a copy, which is what
 * makes transform-again a step-and-repeat.
 */
export interface TransformRecord {
  relative: Matrix
  pivot: Point | null
  duplicate: boolean
  label: string
}

export function recordOf(m: Matrix, pivotDoc: Point | null, frame: SelectionFrame | null, duplicate: boolean, label: string): TransformRecord {
  if (!pivotDoc || !frame) return { relative: m, pivot: null, duplicate, label }
  const relative = compose(translation(-pivotDoc.x, -pivotDoc.y), compose(m, translation(pivotDoc.x, pivotDoc.y)))
  return { relative, pivot: toFrame(frame, pivotDoc), duplicate, label }
}

/** The document-space matrix a record means for a selection with this frame. */
export function replay(record: TransformRecord, frame: SelectionFrame | null): Matrix {
  if (!record.pivot || !frame) return record.relative
  return about(record.relative, framePoint(frame, record.pivot))
}

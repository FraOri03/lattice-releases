import { nid } from '@/lib/id'
import { newObjectId, orderBetween } from '../../../object/node'
import { ancestorsOf, childrenOf, effectiveFlags, worldTransform } from '../../../object/tree'
import { compose, IDENTITY, invert, type Matrix } from '../../../object/transform'
import { arrangement, booleanOp, type BooleanOp, type Operand } from '../geometry/boolean'
import { offsetGeometry, outlineStroke } from '../geometry/offset'
import {
  anchorAt,
  containsPoint,
  fillSegments,
  reverseSubpath,
  transformGeometry,
  type FillRule,
  type PathGeometry,
  type Subpath,
} from '../geometry/path'
import { signedArea } from '../geometry/cubic'
import type { LineJoin } from '../geometry/stroke'
import { fillItem, NONE, solid, strokeItem } from '../model/appearance'
import { compoundResult, isCompoundShape, painted } from '../model/compound'
import { groupObject, pathObject } from '../model/document'
import { batch, type TracePatch } from '../model/patch'
import { objectSelection, type TraceSelection } from '../model/selection'
import type { Appearance, TraceObject, TracePayload } from '../model/types'
import type { Edit } from './pathOps'
import { transformTargets } from './transform'

/**
 * The Pathfinder, compound paths and compound shapes (26.4), as patches.
 *
 * Every operation works in document space: each operand's geometry is carried
 * through its own transform into the document, combined there, and the result
 * is written into the parent of the operand it takes its place from, in that
 * parent's space, with an identity transform. So operands in differently
 * rotated groups combine where they are seen.
 *
 * Which paint a result takes follows the convention designers already know:
 * **Unite, Intersect and Exclude** take the topmost operand's; **Minus Front**
 * the backmost's (it is what is left of it); **Minus Back** the frontmost's;
 * **Divide, Trim, Merge and Crop** keep each piece's own; **Make Compound
 * Path** takes the backmost's. A compound *shape* — the non-destructive form —
 * paints with its topmost operand's (`model/compound.ts`).
 */

export type PathfinderOp =
  | 'union'
  | 'subtract'
  | 'intersect'
  | 'exclude'
  | 'divide'
  | 'trim'
  | 'merge'
  | 'crop'
  | 'outline'
  | 'minusBack'

export const PATHFINDER_OPS: readonly PathfinderOp[] = [
  'union',
  'subtract',
  'intersect',
  'exclude',
  'divide',
  'trim',
  'merge',
  'crop',
  'outline',
  'minusBack',
]

interface Source {
  object: TraceObject
  /** Document-space geometry. */
  world: PathGeometry
  rule: FillRule
  appearance: Appearance
}

/**
 * The operands a selection gives, backmost first: paths and compound shapes;
 * a plain group or a layer stands for what it contains.
 */
export function sources(payload: TracePayload, selection: TraceSelection): Source[] {
  const tree = payload.tree
  const out: Source[] = []
  const seen = new Set<string>()
  const visit = (o: TraceObject) => {
    if (seen.has(o.id) || effectiveFlags(tree, o.id).hidden || effectiveFlags(tree, o.id).locked) return
    seen.add(o.id)
    const p = o.domain.type === 'trace.path' || isCompoundShape(o) ? painted(tree, o) : null
    if (p) {
      if (!p.geometry.subpaths.length) return
      out.push({ object: o, world: transformGeometry(p.geometry, worldTransform(tree, o.id)), rule: p.fillRule, appearance: p.appearance })
      return
    }
    for (const child of childrenOf(tree, o.id)) visit(child)
  }
  for (const id of transformTargets(payload, selection)) if (tree.objects[id]) visit(tree.objects[id])
  const order = paintOrder(payload)
  return out.sort((a, b) => (order.get(a.object.id) ?? 0) - (order.get(b.object.id) ?? 0))
}

function paintOrder(payload: TracePayload): Map<string, number> {
  const order = new Map<string, number>()
  let i = 0
  const walk = (parent: string | null) => {
    for (const c of childrenOf(payload.tree, parent)) {
      order.set(c.id, i++)
      walk(c.id)
    }
  }
  walk(null)
  return order
}

function operand(s: Source): Operand {
  return { geometry: s.world, rule: s.rule }
}

/** Document-space geometry, written into `parentId`'s space. */
function intoParent(payload: TracePayload, parentId: string | null, world: PathGeometry): PathGeometry {
  if (!parentId) return world
  const inverse = invert(worldTransform(payload.tree, parentId))
  return inverse ? transformGeometry(world, inverse) : world
}

/** A new path in the place of `anchor` (just above it), painted `appearance`. */
function resultPath(
  payload: TracePayload,
  anchor: TraceObject,
  world: PathGeometry,
  appearance: Appearance,
  name: string,
  after?: string,
): TraceObject {
  const siblings = childrenOf(payload.tree, anchor.parentId)
  const at = siblings.findIndex((s) => s.id === anchor.id)
  const order = orderBetween(after ?? anchor.order, siblings[at + 1]?.order ?? null)
  const copy = pathObject({
    parentId: anchor.parentId!,
    order,
    geometry: intoParent(payload, anchor.parentId, world),
    appearance: cloneAppearance(appearance),
    name,
  })
  return copy
}

function cloneAppearance(a: Appearance): Appearance {
  return { ...a, items: a.items.map((i) => ({ ...i, id: nid('app') })) }
}

/** An appearance with its strokes taken off — what Trim, Merge and Crop leave, as every editor does. */
function withoutStrokes(a: Appearance): Appearance {
  const fills = a.items.filter((i) => i.kind === 'fill')
  return { ...a, items: fills.length ? fills.map((i) => ({ ...i, id: nid('app') })) : [fillItem(NONE)] }
}

function fillSignature(a: Appearance): string {
  const fill = [...a.items].reverse().find((i) => i.kind === 'fill' && i.visible)
  return JSON.stringify(fill?.paint ?? null)
}

function remove(sources: readonly Source[]): TracePatch {
  return { op: 'remove', ids: sources.map((s) => s.object.id) }
}

/** A group in the place of the topmost source, holding pieces. */
function resultGroup(payload: TracePayload, top: TraceObject, name: string): TraceObject {
  const siblings = childrenOf(payload.tree, top.parentId)
  const at = siblings.findIndex((s) => s.id === top.id)
  return groupObject(name, top.parentId!, orderBetween(top.order, siblings[at + 1]?.order ?? null))
}

function piecesInto(payload: TracePayload, group: TraceObject, pieces: { world: PathGeometry; appearance: Appearance }[], name: string): TraceObject[] {
  const groupWorld = worldTransform({ objects: { ...payload.tree.objects, [group.id]: group } }, group.id)
  const inverse = invert(groupWorld) ?? IDENTITY
  let order: string | null = null
  return pieces.map((p) => {
    order = orderBetween(order, null)
    return pathObject({
      parentId: group.id,
      order,
      geometry: transformGeometry(p.world, inverse),
      appearance: cloneAppearance(p.appearance),
      name,
    })
  })
}

/**
 * Apply a Pathfinder operation to the selection. Needs two operands, except
 * Outline and Divide, which also mean something for one self-crossing path.
 */
export function pathfinder(payload: TracePayload, selection: TraceSelection, op: PathfinderOp, names: { path: string; group: string }): Edit {
  const src = sources(payload, selection)
  const need = op === 'outline' || op === 'divide' ? 1 : 2
  if (src.length < need) return { patch: null }
  const back = src[0]
  const top = src[src.length - 1]
  const ops = src.map(operand)
  switch (op) {
    case 'union':
    case 'intersect':
    case 'exclude': {
      const world = booleanOp(ops, op)
      const result = resultPath(payload, top.object, world, top.appearance, names.path)
      return finish([remove(src), world.subpaths.length ? { op: 'insert', objects: [result] } : null], world.subpaths.length ? [result.id] : [])
    }
    case 'subtract': {
      const world = booleanOp(ops, 'subtract')
      const result = resultPath(payload, back.object, world, back.appearance, names.path)
      return finish([remove(src), world.subpaths.length ? { op: 'insert', objects: [result] } : null], world.subpaths.length ? [result.id] : [])
    }
    case 'minusBack': {
      const world = booleanOp([operand(top), ...src.slice(0, -1).map(operand)], 'subtract')
      const result = resultPath(payload, top.object, world, top.appearance, names.path)
      return finish([remove(src), world.subpaths.length ? { op: 'insert', objects: [result] } : null], world.subpaths.length ? [result.id] : [])
    }
    case 'divide':
    case 'outline': {
      const faces = arrangement(ops)
      const group = resultGroup(payload, top.object, names.group)
      const pieces = faces.map((f) => {
        // the topmost operand containing the face gives it its paint
        let owner = 0
        f.inside.forEach((inside, i) => {
          if (inside) owner = i
        })
        if (op === 'divide') return { world: f.geometry, appearance: src[owner].appearance }
        // Outline: the pieces' edges, stroked in their fill colour, unfilled
        const fill = [...src[owner].appearance.items].reverse().find((i) => i.kind === 'fill')
        const paint = fill?.paint.type === 'solid' ? fill.paint : solid({ space: 'srgb', components: [0, 0, 0], alpha: 1 })
        return {
          world: f.geometry,
          appearance: { items: [fillItem(NONE), strokeItem(paint, { width: 1 })], opacity: 1, blend: 'normal' as const },
        }
      })
      const objects = piecesInto(payload, group, pieces, names.path)
      return finish([remove(src), { op: 'insert', objects: [group, ...objects] }], [group.id])
    }
    case 'trim':
    case 'merge': {
      // each operand keeps what is not covered by any operand above it
      const pieces: { world: PathGeometry; appearance: Appearance }[] = []
      for (let i = 0; i < src.length; i++) {
        const visible = i === src.length - 1 ? src[i].world : booleanOp([operand(src[i]), ...src.slice(i + 1).map(operand)], 'subtract')
        if (visible.subpaths.length) pieces.push({ world: visible, appearance: withoutStrokes(src[i].appearance) })
      }
      let result = pieces
      if (op === 'merge') {
        // pieces of one fill become one shape
        const byFill = new Map<string, { world: PathGeometry; appearance: Appearance }[]>()
        for (const p of pieces) byFill.set(fillSignature(p.appearance), [...(byFill.get(fillSignature(p.appearance)) ?? []), p])
        result = [...byFill.values()].map((list) => ({
          world: list.length > 1 ? booleanOp(list.map((p) => ({ geometry: p.world, rule: 'nonzero' as const })), 'union') : list[0].world,
          appearance: list[list.length - 1].appearance,
        }))
      }
      const group = resultGroup(payload, top.object, names.group)
      return finish([remove(src), { op: 'insert', objects: [group, ...piecesInto(payload, group, result, names.path)] }], [group.id])
    }
    case 'crop': {
      // the topmost shape is the crop; what lies inside it of each other operand stays
      const pieces: { world: PathGeometry; appearance: Appearance }[] = []
      for (const s of src.slice(0, -1)) {
        const kept = booleanOp([operand(s), operand(top)], 'intersect')
        if (kept.subpaths.length) pieces.push({ world: kept, appearance: withoutStrokes(s.appearance) })
      }
      const group = resultGroup(payload, top.object, names.group)
      return finish([remove(src), { op: 'insert', objects: [group, ...piecesInto(payload, group, pieces, names.path)] }], [group.id])
    }
  }
}

/**
 * What a Pathfinder operation would produce, in document space, for the
 * preview the panel shows while a button is hovered — computed, never
 * committed. Pieces are outlined together.
 */
export function pathfinderPreview(payload: TracePayload, selection: TraceSelection, op: PathfinderOp): PathGeometry | null {
  const src = sources(payload, selection)
  if (src.length < (op === 'outline' || op === 'divide' ? 1 : 2)) return null
  const ops = src.map(operand)
  const top = src[src.length - 1]
  let subpaths: Subpath[] = []
  switch (op) {
    case 'union':
    case 'intersect':
    case 'exclude':
    case 'subtract':
      subpaths = booleanOp(ops, op).subpaths
      break
    case 'minusBack':
      subpaths = booleanOp([operand(top), ...src.slice(0, -1).map(operand)], 'subtract').subpaths
      break
    case 'divide':
    case 'outline':
      subpaths = arrangement(ops).flatMap((f) => f.geometry.subpaths)
      break
    case 'trim':
    case 'merge':
      for (let i = 0; i < src.length; i++) {
        const g = i === src.length - 1 ? src[i].world : booleanOp([operand(src[i]), ...src.slice(i + 1).map(operand)], 'subtract')
        subpaths.push(...g.subpaths)
      }
      break
    case 'crop':
      for (const s of src.slice(0, -1)) subpaths.push(...booleanOp([operand(s), operand(top)], 'intersect').subpaths)
      break
  }
  return subpaths.length ? { subpaths } : null
}

function finish(steps: (TracePatch | null)[], selected: string[]): Edit {
  return { patch: batch(steps), selection: objectSelection(selected) }
}

/* ------------------------------------------------------------------ */
/* Compound paths                                                      */
/* ------------------------------------------------------------------ */

/** Depth of each subpath: how many of the others contain it. Holes are the odd ones. */
function depths(subpaths: readonly Subpath[]): number[] {
  return subpaths.map((sp, i) => {
    const probe = anchorAt(sp, 0)
    let depth = 0
    subpaths.forEach((other, j) => {
      if (i !== j && containsPoint({ subpaths: [other] }, probe, 'nonzero')) depth++
    })
    return depth
  })
}

function area(sp: Subpath): number {
  let a = 0
  for (const c of fillSegments(sp)) a += signedArea(c)
  return a
}

/**
 * Make Compound Path (mod+8): the selected paths become one path of several
 * subpaths, in the backmost's paint and space. Subpaths nested an odd number
 * of times are wound against the outer ones, so they are holes under the
 * non-zero rule as well as the even-odd one — "hole behaviour is predictable"
 * whichever rule the inspector shows.
 */
export function makeCompoundPath(payload: TracePayload, selection: TraceSelection, name: string): Edit {
  const src = sources(payload, selection).filter((s) => s.object.domain.type === 'trace.path')
  if (src.length < 2) return { patch: null }
  const back = src[0]
  const world = src.flatMap((s) => s.world.subpaths)
  const nest = depths(world)
  const wound = world.map((sp, i) => {
    const ccw = area(sp) >= 0
    const wantCcw = nest[i] % 2 === 0
    return ccw === wantCcw ? sp : reverseSubpath(sp)
  })
  const d = back.object.domain
  if (d.type !== 'trace.path') return { patch: null }
  const result = resultPath(payload, back.object, { subpaths: wound }, back.appearance, name)
  const withRule: TraceObject = { ...result, domain: { ...(result.domain as typeof d), fillRule: d.fillRule } }
  return finish([remove(src), { op: 'insert', objects: [withRule] }], [withRule.id])
}

/** Release Compound Path: each subpath its own path, same paint, same place. */
export function releaseCompoundPath(payload: TracePayload, selection: TraceSelection, name: string): Edit {
  const steps: TracePatch[] = []
  const selected: string[] = []
  for (const id of transformTargets(payload, selection)) {
    const o = payload.tree.objects[id]
    if (!o || o.domain.type !== 'trace.path' || o.domain.geometry.subpaths.length < 2) continue
    const d = o.domain
    const siblings = childrenOf(payload.tree, o.parentId)
    const next = siblings[siblings.findIndex((s) => s.id === id) + 1]?.order ?? null
    let order = o.order
    const pieces: TraceObject[] = d.geometry.subpaths.map((sp, i) => {
      if (i > 0) order = orderBetween(order, next)
      // a released hole winds like an outline again, or it would fill nothing under non-zero
      const alone = area(sp) < 0 ? reverseSubpath(sp) : sp
      return {
        ...o,
        id: i === 0 ? o.id : newObjectId(),
        name: i === 0 ? o.name : name,
        order,
        domain: { ...d, geometry: { subpaths: [alone] }, appearance: i === 0 ? d.appearance : cloneAppearance(d.appearance) },
      }
    })
    steps.push({ op: 'setDomain', entries: [{ id, domain: pieces[0].domain }] })
    steps.push({ op: 'insert', objects: pieces.slice(1) })
    selected.push(...pieces.map((p) => p.id))
  }
  return finish(steps, selected)
}

/* ------------------------------------------------------------------ */
/* Compound shapes: the non-destructive form                           */
/* ------------------------------------------------------------------ */

/**
 * Make a compound shape: the selected objects move into a new group that
 * paints their boolean `op` and keeps them — each still selectable, movable
 * and editable inside it. Their world positions do not change.
 */
export function makeCompoundShape(payload: TracePayload, selection: TraceSelection, op: BooleanOp, name: string): Edit {
  const tree = payload.tree
  const ids = transformTargets(payload, selection).filter((id) => {
    const o = tree.objects[id]
    return o && (o.domain.type === 'trace.path' || o.domain.type === 'trace.group') && !effectiveFlags(tree, id).locked
  })
  // an object inside another selected object moves with it
  const roots = ids.filter((id) => !ancestorsOf(tree, id).some((a) => ids.includes(a.id)))
  if (roots.length < 2) return { patch: null }
  const order = paintOrder(payload)
  roots.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))
  const top = tree.objects[roots[roots.length - 1]]
  const group: TraceObject = { ...resultGroup(payload, top, name), domain: { type: 'trace.group', appearance: null, boolean: op } }
  const groupWorld = worldTransform({ objects: { ...tree.objects, [group.id]: group } }, group.id)
  const inverse = invert(groupWorld) ?? IDENTITY
  let childOrder: string | null = null
  const moves = roots.map((id) => {
    childOrder = orderBetween(childOrder, null)
    return { id, parentId: group.id, order: childOrder }
  })
  const transforms = roots.map((id) => ({ id, transform: compose(inverse, worldTransform(tree, id)) as Matrix }))
  return finish(
    [{ op: 'insert', objects: [group] }, { op: 'reparent', entries: moves }, { op: 'setTransform', entries: transforms }],
    [group.id],
  )
}

/**
 * Expand a compound shape into the path it paints, or a live shape into a
 * plain path — the step where what was editable is fixed, and undoable.
 */
export function expand(payload: TracePayload, selection: TraceSelection): Edit {
  const tree = payload.tree
  const steps: TracePatch[] = []
  const selected: string[] = []
  for (const id of transformTargets(payload, selection)) {
    const o = tree.objects[id]
    if (!o) continue
    if (o.domain.type === 'trace.path' && o.domain.shape) {
      const { shape: _gone, ...rest } = o.domain
      steps.push({ op: 'setDomain', entries: [{ id, domain: rest }] })
      selected.push(id)
      continue
    }
    if (isCompoundShape(o)) {
      const result = compoundResult(tree, o)
      if (!result) continue
      const path = pathObject({
        parentId: o.parentId!,
        order: o.order,
        geometry: transformGeometry(result.geometry, o.transform),
        appearance: cloneAppearance(result.appearance),
        fillRule: result.fillRule,
        name: o.name,
      })
      steps.push({ op: 'remove', ids: [id] })
      steps.push({ op: 'insert', objects: [path] })
      selected.push(path.id)
    }
  }
  return finish(steps, selected)
}

/** Change the operation a compound shape paints. */
export function setCompoundOp(payload: TracePayload, id: string, op: BooleanOp): Edit {
  const o = payload.tree.objects[id]
  if (!o || o.domain.type !== 'trace.group' || !o.domain.boolean || o.domain.boolean === op) return { patch: null }
  return { patch: { op: 'setDomain', entries: [{ id, domain: { ...o.domain, boolean: op } }] } }
}

/* ------------------------------------------------------------------ */
/* Offset path and outline stroke                                      */
/* ------------------------------------------------------------------ */

/**
 * Offset Path: a new path beside each selected one, grown by `distance`
 * (negative shrinks), in the original's paint. The original stays, as every
 * editor leaves it.
 */
export function offsetPaths(
  payload: TracePayload,
  selection: TraceSelection,
  distance: number,
  join: LineJoin,
  miterLimit: number,
  name: string,
): Edit {
  const objects: TraceObject[] = []
  for (const s of sources(payload, selection)) {
    const world = offsetGeometry(s.world, distance, { join, miterLimit })
    if (!world.subpaths.length) continue
    // below the original when it grows, so the original is not hidden
    const siblings = childrenOf(payload.tree, s.object.parentId)
    const at = siblings.findIndex((x) => x.id === s.object.id)
    const order = distance > 0 ? orderBetween(siblings[at - 1]?.order ?? null, s.object.order) : undefined
    objects.push({ ...resultPath(payload, s.object, world, s.appearance, name), ...(order ? { order } : {}) })
  }
  return finish([objects.length ? { op: 'insert', objects } : null], objects.map((o) => o.id))
}

/**
 * Outline Stroke: each selected path's stroke becomes a filled shape in the
 * stroke's paint; the path keeps its fill, without the stroke. A path with no
 * stroke is left alone.
 */
export function outlineStrokes(payload: TracePayload, selection: TraceSelection, name: string): Edit {
  const steps: TracePatch[] = []
  const selected: string[] = []
  for (const s of sources(payload, selection)) {
    const d = s.object.domain
    if (d.type !== 'trace.path') continue
    const stroke = [...d.appearance.items].reverse().find((i) => i.kind === 'stroke' && i.visible && i.paint.type !== 'none')
    if (!stroke || stroke.kind !== 'stroke') continue
    const world = outlineStroke(s.world, { width: stroke.stroke.width, cap: stroke.stroke.cap, join: stroke.stroke.join, miterLimit: stroke.stroke.miterLimit })
    if (!world.subpaths.length) continue
    const outline = resultPath(payload, s.object, world, { items: [fillItem(stroke.paint)], opacity: 1, blend: 'normal' }, name)
    const rest = d.appearance.items.filter((i) => i.kind === 'fill')
    const hasFill = rest.some((i) => i.paint.type !== 'none' && i.visible)
    if (hasFill) steps.push({ op: 'setDomain', entries: [{ id: s.object.id, domain: { ...d, appearance: { ...d.appearance, items: rest } } }] })
    else steps.push({ op: 'remove', ids: [s.object.id] })
    steps.push({ op: 'insert', objects: [outline] })
    selected.push(outline.id)
  }
  return finish(steps, selected)
}

/* ------------------------------------------------------------------ */
/* The Shape Builder                                                   */
/* ------------------------------------------------------------------ */

export interface BuilderFace {
  world: PathGeometry
  inside: boolean[]
  appearance: Appearance
}

/** The regions the selection's outlines divide the page into — what the Shape Builder shows. */
export function builderFaces(payload: TracePayload, selection: TraceSelection): { faces: BuilderFace[]; sources: Source[] } {
  const src = sources(payload, selection)
  if (src.length < 1) return { faces: [], sources: src }
  const faces = arrangement(src.map(operand)).map((f) => {
    let owner = 0
    f.inside.forEach((inside, i) => {
      if (inside) owner = i
    })
    return { world: f.geometry, inside: f.inside, appearance: src[owner].appearance }
  })
  return { faces, sources: src }
}

/**
 * Commit a Shape Builder gesture: the chosen faces are merged into one shape
 * (or, with `erase`, removed), every other face stays a shape of its own, and
 * the originals go.
 */
export function buildShapes(
  payload: TracePayload,
  selection: TraceSelection,
  chosen: readonly number[],
  erase: boolean,
  names: { path: string },
): Edit {
  const { faces, sources: src } = builderFaces(payload, selection)
  if (!faces.length || !chosen.length) return { patch: null }
  const top = src[src.length - 1].object
  const picked = new Set(chosen)
  const rest = faces.filter((_, i) => !picked.has(i))
  const objects: TraceObject[] = []
  let after: string | undefined
  const place = (world: PathGeometry, appearance: Appearance) => {
    const o = resultPath(payload, top, world, appearance, names.path, after)
    after = o.order
    objects.push(o)
  }
  for (const f of rest) place(f.world, f.appearance)
  if (!erase) {
    const merged = faces.filter((_, i) => picked.has(i))
    const world = merged.length > 1 ? booleanOp(merged.map((f) => ({ geometry: f.world, rule: 'nonzero' as const })), 'union') : merged[0].world
    // the merged shape takes the paint of the face the gesture started on
    place(world, faces[chosen[0]].appearance)
  }
  return finish([remove(src), objects.length ? { op: 'insert', objects } : null], erase ? [] : [objects[objects.length - 1].id])
}

/** Is a document point inside a face? For hover. */
export function faceAt(faces: readonly BuilderFace[], p: { x: number; y: number }): number {
  // the smallest face containing the point: a face with a hole contains its hole's inside on no rule
  let best = -1
  let bestArea = Infinity
  faces.forEach((f, i) => {
    if (!containsPoint(f.world, p, 'nonzero')) return
    let a = 0
    for (const sp of f.world.subpaths) a += Math.abs(area(sp))
    if (a < bestArea) {
      bestArea = a
      best = i
    }
  })
  return best
}


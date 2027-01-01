import { EMPTY_RECT, type Rect } from '../../../object/bounds'
import { childrenOf } from '../../../object/tree'
import { compose, IDENTITY, type Matrix } from '../../../object/transform'
import { geometryBounds, rectGeometry } from '../geometry/path'
import { trianglesBounds } from '../geometry/stroke'
import { paints } from '../model/appearance'
import { isCompoundShape, painted } from '../model/compound'
import { expandByRaster, hasGeometricEffects, itemGeometry, NO_SCOPES, rasterEffects, type EffectScope } from '../model/effects'
import type { SceneIndex } from '../model/scene'
import type { TraceObject, TraceTree } from '../model/types'
import { tessellation, toleranceForScale } from './tessellate'

/**
 * Bounds, both kinds, exactly (26.2).
 *
 * The scene index keeps a *conservative* rendered box — the geometric box
 * grown by the furthest a stroke can reach — because culling needs a box that
 * is never too small and needs it for every object on every edit. Selection
 * needs something else: the box a person sees, to the unit, because they type
 * it into a field and align things to it.
 *
 *  - **Geometric bounds** are the curves' own tight box (`geometryBounds`, on
 *    the curves, after the transform). Strokes and effects do not count.
 *  - **Visual bounds** are what paints: a fill's box is the geometric box, a
 *    stroke's is the box of the triangles the renderer fills — the same
 *    tessellation, so a miter spike, a square cap and an outside-aligned
 *    stroke are all measured as drawn. Effects join this in 26.6, through the
 *    same function.
 *
 * The stroke is tessellated at a tolerance finer than any zoom a field is read
 * at (`VISUAL_TOLERANCE_SCALE`), so the number in the transform panel does not
 * change when the view zooms.
 */

/**
 * The union of two boxes, keeping a zero-height or zero-width one. The Core's
 * `union` absorbs those as empty, which is right for a group's damage box and
 * wrong here: a horizontal line has no height and is still where it is, and a
 * selection of it and a square must reach from one to the other.
 */
export function join(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  }
}

function meet(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  return { x, y, width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x), height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y) }
}

/** Pixels per unit the visual bounds are measured at: finer than 6400% needs. */
const VISUAL_TOLERANCE_SCALE = 256

function pathVisual(tree: TraceTree, object: TraceObject, world: Matrix, scopes: readonly EffectScope[] = NO_SCOPES): Rect {
  const d = painted(tree, object)
  if (!d || !d.geometry.subpaths.length) return EMPTY_RECT
  let acc: Rect = EMPTY_RECT
  let has = false
  const effected = hasGeometricEffects(d.appearance, scopes)
  for (const item of d.appearance.items) {
    if (!paints(item)) continue
    let r: Rect
    // effects (26.6): measure what each item draws, then how far its raster effects spread
    const g = effected ? itemGeometry({ geometry: d.geometry, fillRule: d.fillRule, world }, d.appearance, item, scopes) : null
    if (g && item.kind === 'fill' && g.scribble) {
      const tris = tessellation.stroke(g.geometry, g.world, { width: g.scribble.width, align: 'center', cap: 'round', join: 'round', miterLimit: 4, dash: [], dashOffset: 0 }, toleranceForScale(VISUAL_TOLERANCE_SCALE))
      const b = trianglesBounds(tris)
      if (!b) continue
      r = { x: b[0], y: b[1], width: b[2] - b[0], height: b[3] - b[1] }
    } else if (item.kind === 'fill') {
      r = g ? geometryBounds(g.geometry, g.world) : geometryBounds(d.geometry, world)
    } else if (g) {
      const tris = tessellation.stroke(g.geometry, g.world, item.stroke, toleranceForScale(VISUAL_TOLERANCE_SCALE))
      const b = trianglesBounds(tris)
      if (!b) continue
      r = { x: b[0], y: b[1], width: b[2] - b[0], height: b[3] - b[1] }
      if (item.stroke.align === 'inside') r = meet(r, geometryBounds(g.geometry, g.world))
    } else {
      const tris = tessellation.stroke(d.geometry, world, item.stroke, toleranceForScale(VISUAL_TOLERANCE_SCALE))
      const b = trianglesBounds(tris)
      if (!b) continue
      r = { x: b[0], y: b[1], width: b[2] - b[0], height: b[3] - b[1] }
      // an inside stroke is clipped by its fill, so it ends where the fill does
      if (item.stroke.align === 'inside') r = meet(r, geometryBounds(d.geometry, world))
    }
    r = expandByRaster(r, rasterEffects(item.effects))
    acc = has ? join(acc, r) : r
    has = true
  }
  // a path that paints nothing is still somewhere: its outline is what a
  // person selected, and a zero-size answer would put its handles at the origin
  return has ? expandByRaster(acc, rasterEffects(d.appearance.effects)) : geometryBounds(d.geometry, world)
}

/** Exact visual bounds of an object and everything under it, in document space. */
export function visualBounds(scene: SceneIndex, id: string): Rect {
  const entry = scene.get(id)
  if (!entry || entry.hidden) return EMPTY_RECT
  if (entry.object.domain.type === 'trace.path' || isCompoundShape(entry.object)) return pathVisual(scene.tree, entry.object, entry.world, entry.scopes)
  // an image paints its rectangle, and its raster effects past it (26.12)
  if (entry.object.domain.type === 'trace.image') return expandByRaster(entry.geometric, rasterEffects(entry.object.domain.appearance.effects))
  let acc: Rect = EMPTY_RECT
  let has = false
  for (const child of childrenOf(scene.tree, id)) {
    const r = visualBounds(scene, child.id)
    if (r === EMPTY_RECT) continue
    acc = has ? join(acc, r) : r
    has = true
  }
  // a group's own raster effects spread past its children (26.6)
  const d = entry.object.domain
  return has && d.type === 'trace.group' ? expandByRaster(acc, rasterEffects(d.appearance?.effects)) : acc
}

/**
 * Geometric bounds of an object in its **own** space — before its transform —
 * which is the box a single selected object's frame is drawn from. For a
 * group, its children are measured through their own transforms into the
 * group's space, exactly, not by transforming their boxes.
 */
export function localGeometricBounds(tree: TraceTree, id: string): Rect | null {
  const object = tree.objects[id]
  if (!object) return null
  const acc = { rect: EMPTY_RECT, has: false }
  collect(tree, object, IDENTITY, acc)
  return acc.has ? acc.rect : null
}

function collect(tree: TraceTree, object: TraceObject, m: Matrix, acc: { rect: Rect; has: boolean }): void {
  if (object.flags.hidden) return
  const d = object.domain
  if (d.type === 'trace.path' || d.type === 'trace.image') {
    const geometry = d.type === 'trace.path' ? d.geometry : rectGeometry(0, 0, d.width, d.height)
    if (!geometry.subpaths.length) return
    const r = geometryBounds(geometry, m)
    acc.rect = acc.has ? join(acc.rect, r) : r
    acc.has = true
    return
  }
  for (const child of childrenOf(tree, object.id)) collect(tree, child, compose(m, child.transform), acc)
}

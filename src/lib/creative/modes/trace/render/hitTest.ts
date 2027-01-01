import { applyToPoint, invert } from '../../../object/transform'
import { containsPoint, nearestOnGeometry } from '../geometry/path'
import { trianglesContain } from '../geometry/stroke'
import type { Vec } from '../geometry/vec'
import { paints } from '../model/appearance'
import { painted } from '../model/compound'
import { textShapeIn } from '../model/text'
import { childrenOf } from '../../../object/tree'
import { hasGeometricEffects, itemGeometry } from '../model/effects'
import type { StrokeProps } from '../model/types'
import type { SceneEntry, SceneIndex } from '../model/scene'
import type { TracePayload } from '../model/types'
import { tessellation } from './tessellate'
import { instanceOwner } from '../model/symbols'

/**
 * Hit testing (26.1): which objects are under a point, topmost first.
 *
 * "Accurate at 10% and at 6400%" is met by doing two different things at the
 * two scales that matter:
 *
 *  - **inside a fill** is answered on the curves themselves, in the path's own
 *    space (`windingNumber`), so it has no zoom-dependent error at all;
 *  - **on a stroke** is answered against the very triangles the renderer
 *    paints, tessellated at the current zoom, so "the pointer is on the
 *    stroke" means exactly "that pixel is painted".
 *
 * The pointer tolerance is in **screen pixels** and converted to document
 * units by the zoom, the rule every direct-manipulation service in the suite
 * follows (25.5): a hairline must be clickable at 10% and a precise click at
 * 6400% must not pick the neighbour.
 *
 * A path that paints nothing — no fill, no stroke — is still found by its
 * outline, because a designer has to be able to select the construction line
 * they just made invisible.
 */

export interface HitOptions {
  /** Device pixels per document unit. */
  scale: number
  /** Pointer tolerance, in screen pixels. */
  tolerancePx?: number
  /** Include objects that are not hit-testable (hidden ones never are). */
  includeUnpickable?: boolean
  /** An outline is hit near its edge only, not inside it — a clipping path's (26.7). */
  edgeOnly?: boolean
}

export type HitPart = 'fill' | 'stroke' | 'outline'

export interface Hit {
  /** The stored object hit — for a symbol instance's content, the instance (26.9). */
  id: string
  part: HitPart
  /** The object actually under the pointer, when it is an instance's content. */
  contentId?: string
}

const DEFAULT_TOLERANCE_PX = 3

function hitEntry(scene: SceneIndex, entry: SceneEntry, p: Vec, tolDoc: number, scale: number): HitPart | null {
  const o = entry.object
  if (o.domain.type === 'trace.image') {
    // an image is picked anywhere on its rectangle, transparent pixels too, as in every editor
    const inverse = invert(entry.world)
    if (!inverse) return null
    const local = applyToPoint(inverse, p)
    const t = tolDoc / Math.max(1e-9, Math.sqrt(Math.abs(entry.world[0] * entry.world[3] - entry.world[1] * entry.world[2])))
    return local.x >= -t && local.x <= o.domain.width + t && local.y >= -t && local.y <= o.domain.height + t ? 'fill' : null
  }
  if (o.domain.type === 'trace.text') {
    // text is picked by its box — its frame, or its lines — as in every editor
    // (26.8): aiming at the ink of a comma is not a way to select a paragraph
    const inverse = invert(entry.world)
    if (!inverse) return null
    const shape = textShapeIn(scene.tree, o.domain)
    const local = applyToPoint(inverse, p)
    const t = tolDoc / Math.max(1e-9, Math.sqrt(Math.abs(entry.world[0] * entry.world[3] - entry.world[1] * entry.world[2])))
    if (o.domain.kind === 'path' && o.domain.path) {
      const near = nearestOnGeometry(o.domain.path.geometry, local)
      if (near && Math.hypot(near.point.x - local.x, near.point.y - local.y) <= t) return 'outline'
      return shape.geometry.subpaths.length && containsPoint(shape.geometry, local, 'nonzero') ? 'fill' : null
    }
    const b = shape.box
    return local.x >= b.x - t && local.x <= b.x + b.width + t && local.y >= b.y - t && local.y <= b.y + b.height + t ? 'fill' : null
  }
  // a path, or a compound shape as the one object it paints (26.4)
  const d = painted(scene.tree, entry.object)
  if (!d) return null
  const inverse = invert(entry.world)
  if (!inverse) return null // a collapsed object has no inside
  const tolerance = 0.25 / Math.max(scale, 1e-9)
  // strokes are on top of fills in the default stack; test in reverse paint order
  const items = [...d.appearance.items].reverse()
  let paintsAnything = false
  // with effects (26.6) each item is where its effected outline is drawn
  const effected = hasGeometricEffects(d.appearance, entry.scopes)
  for (const item of items) {
    if (!paints(item)) continue
    paintsAnything = true
    if (effected) {
      const g = itemGeometry({ geometry: d.geometry, fillRule: d.fillRule, world: entry.world }, d.appearance, item, entry.scopes)
      const stroke: StrokeProps | null =
        item.kind === 'stroke'
          ? item.stroke
          : g.scribble
            ? { width: g.scribble.width, align: 'center', cap: 'round', join: 'round', miterLimit: 4, dash: [], dashOffset: 0 }
            : null
      if (stroke) {
        if (trianglesContain(tessellation.stroke(g.geometry, g.world, stroke, tolerance), p.x, p.y, tolDoc)) return 'stroke'
        continue
      }
      const back = invert(g.world)
      if (back && containsPoint(g.geometry, applyToPoint(back, p), g.fillRule)) return 'fill'
      continue
    }
    if (item.kind === 'stroke') {
      const tris = tessellation.stroke(d.geometry, entry.world, item.stroke, tolerance)
      if (!trianglesContain(tris, p.x, p.y, tolDoc)) continue
      if (item.stroke.align === 'center') return 'stroke'
      // an aligned stroke is the doubled stroke clipped by the fill (26.5):
      // on the fill's side of the path for inside, off it for outside — and
      // the path itself, within the pointer's tolerance, is its edge
      const local = applyToPoint(inverse, p)
      const inFill = containsPoint(d.geometry, local, d.fillRule)
      if (item.stroke.align === 'inside' ? inFill : !inFill) return 'stroke'
      const near = nearestOnGeometry(d.geometry, local)
      if (near) {
        const onEdge = applyToPoint(entry.world, near.point)
        if (Math.hypot(onEdge.x - p.x, onEdge.y - p.y) <= tolDoc) return 'stroke'
      }
    } else {
      const local = applyToPoint(inverse, p)
      if (containsPoint(d.geometry, local, d.fillRule)) return 'fill'
      // the pointer tolerance applies at a fill's edge too
      const near = nearestOnGeometry(d.geometry, local)
      if (near) {
        const onEdge = applyToPoint(entry.world, near.point)
        if (Math.hypot(onEdge.x - p.x, onEdge.y - p.y) <= tolDoc) return 'fill'
      }
    }
  }
  if (!paintsAnything) {
    const local = applyToPoint(inverse, p)
    const near = nearestOnGeometry(d.geometry, local)
    if (near) {
      const onEdge = applyToPoint(entry.world, near.point)
      if (Math.hypot(onEdge.x - p.x, onEdge.y - p.y) <= tolDoc) return 'outline'
    }
  }
  return null
}

/** Every path under `p`, topmost first — the list behind-object cycling walks. */
export function hitTestAll(
  _payload: TracePayload,
  scene: SceneIndex,
  p: Vec,
  options: HitOptions,
): Hit[] {
  const tolDoc = (options.tolerancePx ?? DEFAULT_TOLERANCE_PX) / Math.max(options.scale, 1e-9)
  const candidates = scene.queryRendered({ x: p.x - tolDoc, y: p.y - tolDoc, width: tolDoc * 2, height: tolDoc * 2 })
  const hits: Hit[] = []
  for (let i = candidates.length - 1; i >= 0; i--) {
    const entry = candidates[i]
    if (entry.hidden) continue
    if (!entry.hitTestable && !options.includeUnpickable) continue
    const part = hitEntry(scene, entry, p, tolDoc, options.scale)
    if (!part || !insideClips(_payload, scene, entry, p)) continue
    // an instance's content is not an object of the document: the instance is what is hit
    const id = entry.object.id
    const owner = instanceOwner(id)
    hits.push(owner === id ? { id, part } : { id: owner, part, contentId: id })
  }
  return hits
}

/**
 * Is a point inside every clipping path above an object (26.7)? What a clip
 * hides is not there to click: the pointer finds what is visible, which may
 * be something beneath the clipped artwork.
 */
export function insideClips(_payload: TracePayload, scene: SceneIndex, entry: SceneEntry, p: Vec): boolean {
  // the expanded tree: a clip inside a symbol's definition clips its instances' content too (26.9)
  const tree = scene.tree
  let child = entry.object.id
  let cur = entry.object.parentId
  while (cur) {
    const parent = tree.objects[cur]
    if (!parent) break
    if (parent.domain.type === 'trace.group' && parent.domain.clip) {
      const special = childrenOf(tree, parent.id).at(-1)
      if (special && special.id !== child) {
        const clip = painted(tree, special)
        const e = scene.get(special.id)
        const inverse = e ? invert(e.world) : null
        if (clip && inverse && clip.geometry.subpaths.length && !containsPoint(clip.geometry, applyToPoint(inverse, p), clip.fillRule)) return false
      }
    }
    child = cur
    cur = parent.parentId
  }
  return true
}

/** The topmost path under `p`, or null. */
export function hitTestTop(payload: TracePayload, scene: SceneIndex, p: Vec, options: HitOptions): Hit | null {
  return hitTestAll(payload, scene, p, options)[0] ?? null
}

/**
 * Is `p` on or inside an object's outline, whatever it paints? What selects
 * an operand inside an entered compound shape (26.4), whose own paint is the
 * shape's: its outline is still where a person points.
 */
export function hitOutline(scene: SceneIndex, entry: SceneEntry, p: Vec, options: HitOptions): boolean {
  const d = entry.object.domain
  if (d.type !== 'trace.path') return false
  const inverse = invert(entry.world)
  if (!inverse) return false
  const local = applyToPoint(inverse, p)
  if (!options.edgeOnly && containsPoint(d.geometry, local, d.fillRule)) return true
  const tolDoc = (options.tolerancePx ?? DEFAULT_TOLERANCE_PX) / Math.max(options.scale, 1e-9)
  const near = nearestOnGeometry(d.geometry, local)
  if (!near) return false
  const onEdge = applyToPoint(entry.world, near.point)
  void scene
  return Math.hypot(onEdge.x - p.x, onEdge.y - p.y) <= tolDoc
}

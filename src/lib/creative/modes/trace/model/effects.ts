import { EMPTY_RECT, union, type Rect } from '../../../object/bounds'
import { walk, worldTransform } from '../../../object/tree'
import { compose, invert, type Matrix } from '../../../object/transform'
import { applyGeometricEffects, isGeometric } from '../geometry/effects'
import { geometryBounds, transformGeometry, type FillRule, type PathGeometry } from '../geometry/path'
import { painted } from './compound'
import {
  isRasterEffect,
  type Appearance,
  type AppearanceItem,
  type Effect,
  type GeometricEffect,
  type RasterEffect,
  type TraceObject,
  type TraceTree,
} from './types'

/**
 * Effects, applied to objects (26.6).
 *
 * `geometry/effects.ts` turns an outline into an outline. This is where an
 * object's effects meet its place in the tree: an item's own effects, then
 * its object's, in the object's space and box; then, for every group above it
 * with geometric effects, the group's — in the **group's** space and box, so
 * a warp on a group bends the group as one thing rather than each child on
 * its own. The renderer, the hit test and the bounds all ask this one module,
 * so what is drawn, what is clicked and what is framed cannot disagree.
 */

/** A group's geometric effects and the space they run in. */
export interface EffectScope {
  effects: GeometricEffect[]
  /** The group's world transform: the space the effects are applied in. */
  world: Matrix
  /** The group's box in that space: the frame the effects are measured against. */
  box: Rect
}

export const NO_SCOPES: readonly EffectScope[] = []

export function visibleEffects(effects: readonly Effect[] | undefined): Effect[] {
  return (effects ?? []).filter((e) => e.visible)
}

export function geometricEffects(effects: readonly Effect[] | undefined): GeometricEffect[] {
  return visibleEffects(effects).filter(isGeometric)
}

export function rasterEffects(effects: readonly Effect[] | undefined): RasterEffect[] {
  return visibleEffects(effects).filter(isRasterEffect)
}

/**
 * A group's box in its own space: every painting descendant's outline, taken
 * into the group's space. Rotated children make it an axis-aligned bound of
 * their rotated outlines, which is the frame a person sees the group in.
 */
export function groupBox(tree: TraceTree, group: TraceObject, groupWorld: Matrix): Rect {
  const toGroup = invert(groupWorld)
  if (!toGroup) return EMPTY_RECT
  let acc: Rect = EMPTY_RECT
  let has = false
  walk(
    tree,
    (o) => {
    if (o.domain.type !== 'trace.path') return
    const p = painted(tree, o)
    if (!p || !p.geometry.subpaths.length) return
    const b = geometryBounds(p.geometry, compose(toGroup, worldTransform(tree, o.id)))
    acc = has ? union(acc, b) : b
    has = true
    },
    group.id,
  )
  return acc
}

/** The scopes below a group: its parent's, plus its own when it has geometric effects. */
export function scopesBelow(tree: TraceTree, group: TraceObject, world: Matrix, above: readonly EffectScope[]): readonly EffectScope[] {
  if (group.domain.type !== 'trace.group' || group.domain.boolean) return above
  const effects = geometricEffects(group.domain.appearance?.effects)
  if (!effects.length) return above
  return [{ effects, world, box: groupBox(tree, group, world) }, ...above]
}

const MOVED = new WeakMap<PathGeometry, Map<string, PathGeometry>>()

function moved(geometry: PathGeometry, m: Matrix): PathGeometry {
  const key = m.join(',')
  let byKey = MOVED.get(geometry)
  if (!byKey) {
    byKey = new Map()
    MOVED.set(geometry, byKey)
  }
  let g = byKey.get(key)
  if (!g) {
    g = transformGeometry(geometry, m)
    if (byKey.size > 8) byKey.clear()
    byKey.set(key, g)
  }
  return g
}

export interface ItemGeometry {
  geometry: PathGeometry
  fillRule: FillRule
  /** The transform to draw it with: the object's, or the outermost effect-bearing group's. */
  world: Matrix
  /** Scribble turned a fill into lines this wide. */
  scribble?: { width: number }
}

interface ItemEntry {
  geometry: PathGeometry
  fillRule: FillRule
  appearance: Appearance
  scopes: readonly EffectScope[]
  world: Matrix
  result: ItemGeometry
}

/**
 * The last answer per item (or per appearance, for the object as a whole).
 * Payloads are immutable, so an object nobody edited brings the same item,
 * outline, appearance and scopes to the next compile, and its effected
 * outline is one lookup — which is what keeps a document of thousands of
 * effected objects inside a frame when one of them changes.
 */
const ITEMS = new WeakMap<object, ItemEntry>()

function sameWorld(a: Matrix, b: Matrix): boolean {
  return a === b || (a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3] && a[4] === b[4] && a[5] === b[5])
}

/**
 * What one appearance item draws: the base outline through the item's
 * effects and the object's, then through every enclosing group's.
 */
export function itemGeometry(
  base: { geometry: PathGeometry; fillRule: FillRule; world: Matrix },
  appearance: Appearance,
  item: AppearanceItem | null,
  scopes: readonly EffectScope[],
): ItemGeometry {
  const holder: object = item ?? appearance
  const hit = ITEMS.get(holder)
  if (
    hit &&
    hit.geometry === base.geometry &&
    hit.fillRule === base.fillRule &&
    hit.appearance === appearance &&
    hit.scopes === scopes &&
    sameWorld(hit.world, base.world)
  ) {
    return hit.result
  }
  const result = computeItemGeometry(base, appearance, item, scopes)
  ITEMS.set(holder, { geometry: base.geometry, fillRule: base.fillRule, appearance, scopes, world: base.world, result })
  return result
}

function computeItemGeometry(
  base: { geometry: PathGeometry; fillRule: FillRule; world: Matrix },
  appearance: Appearance,
  item: AppearanceItem | null,
  scopes: readonly EffectScope[],
): ItemGeometry {
  const forStroke = item?.kind === 'stroke'
  const own = [...geometricEffects(item?.effects), ...geometricEffects(appearance.effects)]
  let r = applyGeometricEffects(base.geometry, base.fillRule, own, { forStroke })
  let world = base.world
  let scribble = r.scribble
  for (const scope of scopes) {
    const toScope = invert(scope.world)
    if (!toScope) continue
    const g = moved(r.geometry, compose(toScope, world))
    r = applyGeometricEffects(g, r.fillRule, scope.effects, { forStroke, box: scope.box })
    scribble = scribble ?? r.scribble
    world = scope.world
  }
  return { geometry: r.geometry, fillRule: r.fillRule, world, ...(scribble ? { scribble } : {}) }
}

const HAS_GEOMETRIC = new WeakMap<Appearance, boolean>()

/** Does anything change the base outline — the object's, its items', or a group's effects? */
export function hasGeometricEffects(appearance: Appearance, scopes: readonly EffectScope[]): boolean {
  if (scopes.length > 0) return true
  let own = HAS_GEOMETRIC.get(appearance)
  if (own === undefined) {
    // most appearances have no effects at all: answered without a list made per item (26.14)
    const any = (effects: readonly Effect[] | undefined) => !!effects && effects.length > 0 && geometricEffects(effects).length > 0
    own = any(appearance.effects) || appearance.items.some((i) => any(i.effects))
    HAS_GEOMETRIC.set(appearance, own)
  }
  return own
}

/**
 * How far raster effects reach past what they filter, in document units: a
 * drop shadow's offset and blur, a glow's blur, a blur's spread (three
 * standard deviations — the standard deviation is half the radius). Inner
 * effects stay inside.
 */
export function rasterOutset(effects: readonly RasterEffect[]): { left: number; top: number; right: number; bottom: number } {
  const out = { left: 0, top: 0, right: 0, bottom: 0 }
  for (const e of effects) {
    if (e.type === 'dropShadow') {
      const s = Math.max(0, e.blur) * 1.5
      out.left = Math.max(out.left, s - e.dx)
      out.right = Math.max(out.right, s + e.dx)
      out.top = Math.max(out.top, s - e.dy)
      out.bottom = Math.max(out.bottom, s + e.dy)
    } else if (e.type === 'outerGlow' || e.type === 'blur') {
      const s = Math.max(0, e.type === 'blur' ? e.radius : e.blur) * 1.5
      out.left = Math.max(out.left, s)
      out.right = Math.max(out.right, s)
      out.top = Math.max(out.top, s)
      out.bottom = Math.max(out.bottom, s)
    }
  }
  return out
}

export function expandByRaster(r: Rect, effects: readonly RasterEffect[]): Rect {
  if (!effects.length || (r.width === 0 && r.height === 0 && r === EMPTY_RECT)) return r
  const o = rasterOutset(effects)
  return { x: r.x - o.left, y: r.y - o.top, width: r.width + o.left + o.right, height: r.height + o.top + o.bottom }
}

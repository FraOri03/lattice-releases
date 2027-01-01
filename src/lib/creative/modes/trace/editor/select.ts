import type { Rect } from '../../../object/bounds'
import { ancestorsOf, childrenOf } from '../../../object/tree'
import { applyToPoint, invert } from '../../../object/transform'
import type { CreativeColor } from '../../../services/color'
import { anchorCount, anchorPoint, containsPoint, flattenGeometry, segmentAt, segmentCount } from '../geometry/path'
import { flattenInto } from '../geometry/cubic'
import type { Vec } from '../geometry/vec'
import { layersOf } from '../model/document'
import type { SceneEntry, SceneIndex } from '../model/scene'
import {
  EMPTY_SELECTION,
  objectSelection,
  type PartRef,
  type TraceSelection,
} from '../model/selection'
import type { AppearanceItem, Paint, TraceObject, TracePayload } from '../model/types'
import { hitOutline, hitTestAll } from '../render/hitTest'
import { isCompoundShape } from '../model/compound'
import { instanceOwner } from '../model/symbols'

/**
 * Selection queries (26.2): which objects a click, a marquee or a lasso
 * means, and the menu of structured selections — all, inverse, in a layer,
 * the same fill, the next object behind.
 *
 * ## A click selects at the level you are working at
 *
 * Artwork is nested — a layer holds groups that hold groups that hold paths —
 * and a click lands on a path. What it *selects* depends on the scope: at the
 * top level, the outermost object under the layer (so clicking a logo selects
 * the logo, not one letter of it); inside an entered group, that group's
 * child. Double-clicking enters a group, Escape leaves it. Clicking something
 * outside the entered group leaves the group too, rather than doing nothing:
 * a click that is silently ignored is the one people report as broken.
 *
 * ## Locked and hidden
 *
 * Hidden objects cannot be picked — there is nothing to point at. Locked
 * objects cannot be picked on the canvas either, which is what locking is
 * for; they stay selectable from the Layers panel, where they can be unlocked.
 */

/** The object a click on `pathId` selects, in `scope`, and the scope that results. */
export function selectableFor(
  payload: TracePayload,
  pathId: string,
  scope: string | null,
): { id: string; scope: string | null } | null {
  const tree = payload.tree
  if (!tree.objects[pathId]) return null
  // outermost first: [layer, g1, g2, path] (`ancestorsOf` is root-first)
  const chain = [...ancestorsOf(tree, pathId), tree.objects[pathId]]
  // layers are never what a click selects — a sublayer (26.7) is walked
  // through like its parent layer, to the first object inside
  const firstObject = (from: number) => {
    for (let i = from; i < chain.length; i++) if (chain[i].domain.type !== 'trace.layer') return i
    return -1
  }
  if (scope) {
    const at = chain.findIndex((o) => o.id === scope)
    const i = at >= 0 ? firstObject(at + 1) : -1
    if (i >= 0) return { id: chain[i].id, scope }
  }
  // outside any scope (or outside the one entered): the outermost object under the layers
  if (chain[0].domain.type === 'trace.layer') {
    const i = firstObject(1)
    if (i >= 0) return { id: chain[i].id, scope: null }
  }
  return { id: chain[chain.length - 1].id, scope: null }
}

function pickable(entry: SceneEntry | undefined): boolean {
  return !!entry && !entry.hidden && !entry.locked && entry.hitTestable
}

export interface PickOptions {
  scale: number
  scope: string | null
  tolerancePx?: number
}

/**
 * Everything a click at `p` could select, topmost first, each mapped to the
 * object the scope says it selects and deduplicated — the list select-behind
 * steps through.
 */
export function pickStack(payload: TracePayload, scene: SceneIndex, p: Vec, options: PickOptions) {
  const out: { id: string; scope: string | null; pathId: string }[] = []
  const scopeObject = options.scope ? payload.tree.objects[options.scope] : undefined
  if (scopeObject && scopeObject.domain.type === 'trace.group' && (scopeObject.domain.clip || scopeObject.domain.mask)) {
    // inside a clipping or masked group, its clipping path or mask paints
    // nothing, so it is found by its outline — before the artwork (26.7)
    const special = childrenOf(payload.tree, scopeObject.id).at(-1)
    const entry = special ? scene.get(special.id) : undefined
    if (special && entry && !entry.hidden && !entry.locked && hitOutline(scene, entry, p, { scale: options.scale, tolerancePx: options.tolerancePx, edgeOnly: true })) {
      out.push({ id: special.id, scope: scopeObject.id, pathId: special.id })
    }
  }
  if (scopeObject && isCompoundShape(scopeObject)) {
    // inside a compound shape its operands paint nothing of their own, so they
    // are found by their outlines, topmost first (26.4)
    const operands = childrenOf(payload.tree, scopeObject.id)
    for (let i = operands.length - 1; i >= 0; i--) {
      const entry = scene.get(operands[i].id)
      if (!entry || entry.hidden || entry.locked) continue
      if (hitOutline(scene, entry, p, { scale: options.scale, tolerancePx: options.tolerancePx })) {
        out.push({ id: operands[i].id, scope: scopeObject.id, pathId: operands[i].id })
      }
    }
    if (out.length) return out
  }
  const hits = hitTestAll(payload, scene, p, { scale: options.scale, tolerancePx: options.tolerancePx })
  const seen = new Set<string>()
  for (const hit of hits) {
    if (!pickable(scene.get(hit.id))) continue
    const target = selectableFor(payload, hit.id, options.scope)
    if (!target || seen.has(target.id)) continue
    if (!pickable(scene.get(target.id))) continue
    seen.add(target.id)
    out.push({ ...target, pathId: hit.id })
  }
  return out
}

/** The object a click at `p` selects, or null for empty canvas. */
export function pick(payload: TracePayload, scene: SceneIndex, p: Vec, options: PickOptions) {
  return pickStack(payload, scene, p, options)[0] ?? null
}

/**
 * Select behind: the next object down the stack at `p`, after whichever of
 * the stack is selected now. Wraps to the top, so repeating it cycles.
 */
export function pickBehind(
  payload: TracePayload,
  scene: SceneIndex,
  p: Vec,
  selection: TraceSelection,
  options: PickOptions,
) {
  const stack = pickStack(payload, scene, p, options)
  if (!stack.length) return null
  const selected = new Set(selection.objects)
  let deepest = -1
  stack.forEach((s, i) => {
    if (selected.has(s.id)) deepest = i
  })
  return stack[(deepest + 1) % stack.length]
}

/* ------------------------------------------------------------------ */
/* Regions                                                             */
/* ------------------------------------------------------------------ */

/** A closed polygon as `x, y` pairs. A marquee is a four-point one. */
export type Region = number[]

export function rectRegion(r: Rect): Region {
  return [r.x, r.y, r.x + r.width, r.y, r.x + r.width, r.y + r.height, r.x, r.y + r.height]
}

function regionBounds(region: Region): Rect {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i < region.length; i += 2) {
    minX = Math.min(minX, region[i])
    maxX = Math.max(maxX, region[i])
    minY = Math.min(minY, region[i + 1])
    maxY = Math.max(maxY, region[i + 1])
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

/** Even-odd point in polygon — a lasso that crosses itself selects what a person sees inside it. */
export function regionContains(region: Region, x: number, y: number): boolean {
  let inside = false
  const n = region.length / 2
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = region[i * 2]
    const yi = region[i * 2 + 1]
    const xj = region[j * 2]
    const yj = region[j * 2 + 1]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

function segmentsCross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const d1 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx)
  const d2 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx)
  const d3 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
  const d4 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax)
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
}

function edgeCrossesRegion(region: Region, ax: number, ay: number, bx: number, by: number): boolean {
  const n = region.length / 2
  for (let i = 0, j = n - 1; i < n; j = i++) {
    if (segmentsCross(ax, ay, bx, by, region[j * 2], region[j * 2 + 1], region[i * 2], region[i * 2 + 1])) return true
  }
  return false
}

/**
 * Does the path's painted outline touch the region? True when any part of the
 * outline is inside it or crosses its edge, or when the region lies entirely
 * inside a filled path — a marquee dragged inside a big rectangle touches it.
 * Measured on the curves flattened at the view's tolerance, in document space.
 */
function pathTouches(entry: SceneEntry, region: Region, tolerance: number): boolean {
  const d = entry.object.domain
  if (d.type !== 'trace.path') return false
  const lines = flattenGeometry(d.geometry, tolerance, entry.world)
  for (const line of lines) {
    const pts = line.pts
    const n = pts.length / 2
    for (let i = 0; i < n; i++) if (regionContains(region, pts[i * 2], pts[i * 2 + 1])) return true
    const edges = line.closed ? n : n - 1
    for (let i = 0; i < edges; i++) {
      const j = (i + 1) % n
      if (edgeCrossesRegion(region, pts[i * 2], pts[i * 2 + 1], pts[j * 2], pts[j * 2 + 1])) return true
    }
  }
  const filled = d.appearance.items.some((i) => i.kind === 'fill' && i.visible && i.paint.type !== 'none')
  if (filled) {
    const inverse = invert(entry.world)
    if (inverse && containsPoint(d.geometry, applyToPoint(inverse, { x: region[0], y: region[1] }), d.fillRule)) return true
  }
  return false
}

/**
 * The objects a marquee or lasso selects: every pickable path the region
 * touches, each mapped to what the scope selects for it.
 */
export function objectsInRegion(
  payload: TracePayload,
  scene: SceneIndex,
  region: Region,
  options: { scope: string | null; scale: number },
): string[] {
  const bounds = regionBounds(region)
  const tolerance = 0.5 / Math.max(options.scale, 1e-9)
  const out: string[] = []
  const seen = new Set<string>()
  for (const entry of scene.queryRendered(bounds)) {
    if (!pickable(entry)) continue
    // an instance's content selects its instance (26.9)
    const target = selectableFor(payload, instanceOwner(entry.object.id), options.scope)
    if (!target || seen.has(target.id) || !pickable(scene.get(target.id))) continue
    if (!pathTouches(entry, region, tolerance)) continue
    seen.add(target.id)
    out.push(target.id)
  }
  return out
}

/**
 * Anchors inside the region, per path — the Direct Selection marquee. A
 * segment whose two ends are both inside is selected with them.
 */
export function anchorsInRegion(
  scene: SceneIndex,
  region: Region,
  options: { scale: number },
): Record<string, PartRef[]> {
  const out: Record<string, PartRef[]> = {}
  for (const entry of scene.queryRendered(regionBounds(region))) {
    if (!pickable(entry)) continue
    const d = entry.object.domain
    if (d.type !== 'trace.path') continue
    const parts: PartRef[] = []
    d.geometry.subpaths.forEach((sp, si) => {
      const inside: boolean[] = []
      for (let i = 0; i < anchorCount(sp); i++) {
        const w = applyToPoint(entry.world, anchorPoint(sp, i))
        inside.push(regionContains(region, w.x, w.y))
        if (inside[i]) parts.push({ kind: 'anchor', subpath: si, index: i })
      }
      for (let i = 0; i < segmentCount(sp); i++) {
        if (inside[i] && inside[(i + 1) % inside.length]) parts.push({ kind: 'segment', subpath: si, index: i })
      }
    })
    if (parts.length) out[entry.object.id] = parts
  }
  void options
  return out
}

/** What a direct-selection click at `p` lands on: an anchor, else a segment. */
export function pickPart(
  scene: SceneIndex,
  entry: SceneEntry,
  p: Vec,
  options: { scale: number; tolerancePx?: number },
): PartRef | null {
  const d = entry.object.domain
  if (d.type !== 'trace.path') return null
  const tol = (options.tolerancePx ?? 5) / Math.max(options.scale, 1e-9)
  let best: PartRef | null = null
  let bestDistance = Infinity
  d.geometry.subpaths.forEach((sp, si) => {
    for (let i = 0; i < anchorCount(sp); i++) {
      const w = applyToPoint(entry.world, anchorPoint(sp, i))
      const dist = Math.hypot(w.x - p.x, w.y - p.y)
      if (dist <= tol && dist < bestDistance) {
        best = { kind: 'anchor', subpath: si, index: i }
        bestDistance = dist
      }
    }
  })
  if (best) return best
  const flatTol = 0.25 / Math.max(options.scale, 1e-9)
  d.geometry.subpaths.forEach((sp, si) => {
    for (let i = 0; i < segmentCount(sp); i++) {
      const seg = segmentAt(sp, i)
      const w0 = applyToPoint(entry.world, { x: seg.x0, y: seg.y0 })
      const pts: number[] = [w0.x, w0.y]
      const m = entry.world
      flattenInto(
        {
          x0: w0.x,
          y0: w0.y,
          x1: m[0] * seg.x1 + m[2] * seg.y1 + m[4],
          y1: m[1] * seg.x1 + m[3] * seg.y1 + m[5],
          x2: m[0] * seg.x2 + m[2] * seg.y2 + m[4],
          y2: m[1] * seg.x2 + m[3] * seg.y2 + m[5],
          x3: m[0] * seg.x3 + m[2] * seg.y3 + m[4],
          y3: m[1] * seg.x3 + m[3] * seg.y3 + m[5],
        },
        flatTol,
        pts,
      )
      for (let k = 0; k + 3 < pts.length; k += 2) {
        const dist = distanceToSegment(p.x, p.y, pts[k], pts[k + 1], pts[k + 2], pts[k + 3])
        if (dist <= tol && dist < bestDistance) {
          best = { kind: 'segment', subpath: si, index: i }
          bestDistance = dist
        }
      }
    }
  })
  void scene
  return best
}

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax
  const dy = by - ay
  const len = dx * dx + dy * dy
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

/** Every part of a path: the selection a click on its body makes with Direct Selection. */
export function allParts(object: TraceObject): PartRef[] {
  const d = object.domain
  if (d.type !== 'trace.path') return []
  const out: PartRef[] = []
  d.geometry.subpaths.forEach((sp, si) => {
    for (let i = 0; i < anchorCount(sp); i++) out.push({ kind: 'anchor', subpath: si, index: i })
    for (let i = 0; i < segmentCount(sp); i++) out.push({ kind: 'segment', subpath: si, index: i })
  })
  return out
}

/* ------------------------------------------------------------------ */
/* Structured selections                                               */
/* ------------------------------------------------------------------ */

/** The objects a "select all" means in `scope`: every pickable child of it, or of every layer. */
export function selectableInScope(payload: TracePayload, scene: SceneIndex, scope: string | null): string[] {
  const parents = scope ? [scope] : layersOf(payload.tree).filter((l) => pickable(scene.get(l.id))).map((l) => l.id)
  const out: string[] = []
  for (const parent of parents) {
    for (const child of childrenOf(payload.tree, parent)) if (pickable(scene.get(child.id))) out.push(child.id)
  }
  return out
}

export function selectAll(payload: TracePayload, scene: SceneIndex, scope: string | null): TraceSelection {
  return objectSelection(selectableInScope(payload, scene, scope), scope)
}

export function selectInverse(payload: TracePayload, scene: SceneIndex, selection: TraceSelection): TraceSelection {
  const selected = new Set(selection.objects)
  return objectSelection(
    selectableInScope(payload, scene, selection.scope).filter((id) => !selected.has(id)),
    selection.scope,
  )
}

/** The layer a selection is "in": its first object's, else the topmost layer. */
export function activeLayer(payload: TracePayload, selection: TraceSelection): string | null {
  const tree = payload.tree
  const first = selection.objects[0] ?? Object.keys(selection.parts)[0]
  if (first && tree.objects[first]) {
    if (tree.objects[first].domain.type === 'trace.layer') return first
    // the innermost: "all in this layer" in a sublayer means the sublayer (26.7)
    const layer = [...ancestorsOf(tree, first)].reverse().find((a) => a.domain.type === 'trace.layer')
    if (layer) return layer.id
  }
  const layers = layersOf(tree)
  return layers.length ? layers[layers.length - 1].id : null
}

export function selectAllInLayer(payload: TracePayload, scene: SceneIndex, selection: TraceSelection): TraceSelection {
  const layer = activeLayer(payload, selection)
  if (!layer) return EMPTY_SELECTION
  return objectSelection(
    childrenOf(payload.tree, layer)
      .filter((c) => pickable(scene.get(c.id)))
      .map((c) => c.id),
  )
}

/** Select the object above or below the current one in paint order, within the scope. */
export function selectAdjacent(
  payload: TracePayload,
  scene: SceneIndex,
  selection: TraceSelection,
  direction: 'above' | 'below',
): TraceSelection {
  const candidates = selectableInScope(payload, scene, selection.scope).sort(
    (a, b) => scene.paintIndex(a) - scene.paintIndex(b),
  )
  if (!candidates.length) return selection
  const current = selection.objects[selection.objects.length - 1]
  const at = current ? candidates.indexOf(current) : -1
  let next: string
  if (at < 0) next = direction === 'above' ? candidates[candidates.length - 1] : candidates[0]
  else next = candidates[Math.max(0, Math.min(candidates.length - 1, at + (direction === 'above' ? 1 : -1)))]
  return objectSelection([next], selection.scope)
}

/* ------------------------------------------------------------------ */
/* Select same                                                         */
/* ------------------------------------------------------------------ */

export type SameKey = 'fill' | 'stroke' | 'strokeWeight' | 'fillAndStroke' | 'opacity' | 'blend' | 'appearance'

export const SAME_KEYS: readonly SameKey[] = [
  'fill',
  'stroke',
  'strokeWeight',
  'fillAndStroke',
  'opacity',
  'blend',
  'appearance',
]

function colorKey(c: CreativeColor): string {
  return JSON.stringify(c)
}

function paintKey(paint: Paint | undefined): string {
  if (!paint || paint.type === 'none') return 'none'
  if (paint.type === 'solid') return paint.swatchId ? `swatch:${paint.swatchId}` : `solid:${colorKey(paint.color)}`
  return JSON.stringify(paint)
}

function topItem(items: readonly AppearanceItem[], kind: 'fill' | 'stroke'): AppearanceItem | undefined {
  for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === kind && items[i].visible) return items[i]
  return undefined
}

/**
 * The property a select-same compares, as a string, or null when the object
 * has none to compare. Paths only: a group has no fill of its own.
 *
 * Effects are 26.6's, and their predicate joins this list there; until an
 * object can carry an effect, "same effect" would select everything.
 */
export function sameSignature(object: TraceObject, key: SameKey): string | null {
  const d = object.domain
  if (d.type !== 'trace.path') return null
  const a = d.appearance
  const fill = topItem(a.items, 'fill')
  const stroke = topItem(a.items, 'stroke')
  switch (key) {
    case 'fill':
      return paintKey(fill?.paint)
    case 'stroke':
      return paintKey(stroke?.paint)
    case 'strokeWeight':
      return stroke && stroke.kind === 'stroke' && stroke.paint.type !== 'none' ? String(stroke.stroke.width) : null
    case 'fillAndStroke':
      return `${paintKey(fill?.paint)}|${paintKey(stroke?.paint)}`
    case 'opacity':
      return String(a.opacity)
    case 'blend':
      return a.blend
    case 'appearance':
      return JSON.stringify(a.items.map((i) => ({ ...i, id: undefined })))
  }
}

/** The first path in a selection, looking inside groups: what "same as this" refers to. */
function referencePath(payload: TracePayload, selection: TraceSelection): TraceObject | null {
  const tree = payload.tree
  const queue = [...selection.objects, ...Object.keys(selection.parts)]
  while (queue.length) {
    const o = tree.objects[queue.shift()!]
    if (!o) continue
    if (o.domain.type === 'trace.path') return o
    queue.unshift(...childrenOf(tree, o.id).map((c) => c.id))
  }
  return null
}

/**
 * Select every pickable path with the same property as the selection's first
 * path. The result is at the path level — "everything red" includes red paths
 * inside groups — which is what the command means and why it can mix levels.
 */
export function selectSame(
  payload: TracePayload,
  scene: SceneIndex,
  selection: TraceSelection,
  key: SameKey,
): TraceSelection {
  const reference = referencePath(payload, selection)
  if (!reference) return selection
  const want = sameSignature(reference, key)
  if (want === null) return selection
  const out: string[] = []
  for (const id of scene.order) {
    const entry = scene.get(id)
    if (!entry || entry.object.domain.type !== 'trace.path' || !pickable(entry)) continue
    if (sameSignature(entry.object, key) === want) out.push(id)
  }
  return objectSelection(out)
}

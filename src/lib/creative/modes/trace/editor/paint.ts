import { nid } from '@/lib/id'
import { EMPTY_RECT, union, type Rect } from '../../../object/bounds'
import { childrenOf, effectiveFlags, walk, worldTransform } from '../../../object/tree'
import { compose, translation, type Matrix } from '../../../object/transform'
import { srgb, type CreativeColor } from '../../../services/color'
import type { Vec } from '../geometry/vec'
import { geometryBounds } from '../geometry/path'
import { basicAppearance, DEFAULT_STROKE, fillItem, patternPaint, solid, strokeItem } from '../model/appearance'
import { isCompoundShape, painted } from '../model/compound'
import type { SceneIndex } from '../model/scene'
import { touchedObjects, type TraceSelection } from '../model/selection'
import type {
  Appearance,
  AppearanceItem,
  BlendMode,
  Paint,
  PatternTiling,
  StrokeProps,
  TraceObject,
  TracePattern,
  TracePayload,
} from '../model/types'
import { artboardUnderlay } from '../render/frame'
import { compileScene, type PaintContext } from '../render/displayList'
import { createSoftSurface, softRender } from '../render/softRaster'
import type { TracePatch } from '../model/patch'
import type { Edit } from './pathOps'

/**
 * Paint edits (26.5): what the Colors, Swatches and Gradient panels, the
 * appearance list, the Gradient tool and the Eyedropper do to a document.
 *
 * Every function here computes one edit — one undoable step — and changes
 * nothing itself; the editor commits it. They share one idea of *what* a paint
 * edit applies to (`paintTargets`), so a panel and a tool can never disagree
 * about it.
 *
 * ## The focused slot
 *
 * The Colors panel, a swatch click and the Eyedropper put paint into the
 * **fill** or the **stroke** — whichever has the focus, as in every vector
 * editor. That means the topmost fill (or stroke) item of each target; an
 * object that has none gets one, so choosing a stroke colour for a shape with
 * no stroke gives it one rather than doing nothing. The appearance list edits
 * items by position instead, for the stacks 26.5 makes possible.
 */

export type PaintSlot = 'fill' | 'stroke'

/**
 * The objects a paint edit changes: selected paths and texts, the paths and
 * texts inside selected groups, and a compound shape's topmost operand — the
 * one whose paint it shows. Locked objects are left alone.
 *
 * A text is painted like a path: its glyphs carry the text's own appearance
 * (26.8), so a fill chosen with a text selected colours the text. Leaving
 * texts out made the Colors panel fall through to "nothing selected" and
 * change the next object's paint instead, with the text selected.
 */
export function paintTargets(payload: TracePayload, selection: TraceSelection): string[] {
  const tree = payload.tree
  const out: string[] = []
  const seen = new Set<string>()
  const add = (id: string) => {
    if (seen.has(id)) return
    seen.add(id)
    out.push(id)
  }
  const visit = (o: TraceObject | undefined) => {
    if (!o || effectiveFlags(tree, o.id).locked) return
    if (o.domain.type === 'trace.path' || o.domain.type === 'trace.text') add(o.id)
    else if (isCompoundShape(o)) {
      const top = [...childrenOf(tree, o.id)].reverse().find((c) => c.domain.type === 'trace.path' || isCompoundShape(c))
      visit(top)
    } else {
      for (const child of childrenOf(tree, o.id)) visit(child)
    }
  }
  for (const id of touchedObjects(selection)) visit(tree.objects[id])
  return out
}

/** The objects an opacity, blend or isolation change applies to: the selected paths, texts and groups themselves. */
export function appearanceTargets(payload: TracePayload, selection: TraceSelection): string[] {
  return touchedObjects(selection).filter((id) => {
    const o = payload.tree.objects[id]
    const type = o?.domain.type
    return (type === 'trace.path' || type === 'trace.text' || type === 'trace.group') && !effectiveFlags(payload.tree, id).locked
  })
}

export function appearanceOf(o: TraceObject | undefined): Appearance | null {
  if (!o) return null
  if (o.domain.type === 'trace.path') return o.domain.appearance
  if (o.domain.type === 'trace.text') return o.domain.appearance
  if (o.domain.type === 'trace.group') return o.domain.appearance
  return null
}

export function withAppearance(o: TraceObject, appearance: Appearance): TraceObject['domain'] {
  if (o.domain.type === 'trace.path') return { ...o.domain, appearance }
  if (o.domain.type === 'trace.text') return { ...o.domain, appearance }
  if (o.domain.type === 'trace.group') return { ...o.domain, appearance }
  return o.domain
}

/**
 * One `setDomain` step over every object whose appearance `change` returns
 * anew. Any edit to an appearance **detaches** it from its graphic style
 * (26.6) — the object no longer looks like the style, so it must not follow
 * the style's next redefinition — unless the edit is the style's own.
 */
export function mapAppearances(
  payload: TracePayload,
  ids: readonly string[],
  change: (appearance: Appearance, o: TraceObject) => Appearance | null,
  options: { keepStyle?: boolean } = {},
): Edit {
  const entries: { id: string; domain: TraceObject['domain'] }[] = []
  for (const id of ids) {
    const o = payload.tree.objects[id]
    if (!o) continue
    const before = appearanceOf(o) ?? (o.domain.type === 'trace.group' ? { items: [], opacity: 1, blend: 'normal' as const } : null)
    if (!before) continue
    let after = change(before, o)
    if (!after || after === before) continue
    if (!options.keepStyle && after.styleId) {
      after = { ...after }
      delete after.styleId
    }
    entries.push({ id, domain: withAppearance(o, after) })
  }
  return { patch: entries.length ? { op: 'setDomain', entries } : null }
}

/** The index of the topmost item of a kind — the one the focused slot means. */
export function slotIndex(appearance: Appearance, slot: PaintSlot): number {
  for (let i = appearance.items.length - 1; i >= 0; i--) if (appearance.items[i].kind === slot) return i
  return -1
}

function newItem(slot: PaintSlot, paint: Paint, like?: AppearanceItem): AppearanceItem {
  if (slot === 'fill') return fillItem(paint, like ? { opacity: like.opacity, blend: like.blend } : {})
  const stroke = like?.kind === 'stroke' ? like.stroke : DEFAULT_STROKE
  return strokeItem(paint, stroke, like ? { opacity: like.opacity, blend: like.blend } : {})
}

/**
 * Put paint into the focused slot of every target: the topmost fill or stroke,
 * added when there is none. `paint` may be a function of what the slot held,
 * for edits that keep part of it — a gradient's handles, a pattern's transform.
 */
export function setSlotPaint(
  payload: TracePayload,
  ids: readonly string[],
  slot: PaintSlot,
  paint: Paint | ((current: Paint | null, o: TraceObject) => Paint | null),
): Edit {
  return mapAppearances(payload, ids, (a, o) => {
    const i = slotIndex(a, slot)
    const current = i >= 0 ? a.items[i].paint : null
    const next = typeof paint === 'function' ? paint(current, o) : paint
    if (!next) return null
    if (i >= 0) {
      if (a.items[i].paint === next) return null
      const items = [...a.items]
      items[i] = { ...items[i], paint: next }
      return { ...a, items }
    }
    if (next.type === 'none') return null
    const items = [...a.items]
    if (slot === 'fill') {
      // a new fill goes under the strokes, where fills are painted
      const firstStroke = items.findIndex((it) => it.kind === 'stroke')
      items.splice(firstStroke < 0 ? items.length : firstStroke, 0, newItem('fill', next))
    } else items.push(newItem('stroke', next))
    return { ...a, items }
  })
}

/** Change the stroke properties of the focused stroke of every target. */
export function setSlotStroke(payload: TracePayload, ids: readonly string[], change: Partial<StrokeProps>): Edit {
  return mapAppearances(payload, ids, (a) => {
    const i = slotIndex(a, 'stroke')
    if (i < 0) return null
    const items = [...a.items]
    const item = items[i]
    if (item.kind !== 'stroke') return null
    items[i] = { ...item, stroke: { ...item.stroke, ...change } }
    return { ...a, items }
  })
}

/**
 * Do the targets' stacks have the same shape — the same kinds in the same
 * order? The appearance list edits items by position when they do, and only
 * the first target's when they do not.
 */
export function sameStacks(payload: TracePayload, ids: readonly string[]): boolean {
  const kinds = ids.map((id) => appearanceOf(payload.tree.objects[id])?.items.map((i) => i.kind).join() ?? '')
  return kinds.every((k) => k === kinds[0])
}

function stackTargets(payload: TracePayload, ids: readonly string[]): readonly string[] {
  return sameStacks(payload, ids) ? ids : ids.slice(0, 1)
}

/** Change the item at `index` of each target's stack; returning null removes it. */
export function updateItem(
  payload: TracePayload,
  ids: readonly string[],
  index: number,
  change: (item: AppearanceItem) => AppearanceItem | null,
): Edit {
  return mapAppearances(payload, stackTargets(payload, ids), (a) => {
    const item = a.items[index]
    if (!item) return null
    const next = change(item)
    if (next === item) return null
    const items = [...a.items]
    if (next) items[index] = next
    else items.splice(index, 1)
    return { ...a, items }
  })
}

/**
 * Add a fill or a stroke above the topmost of its kind, as a copy of it — the
 * new one is visible at once as "another of these", and the person changes it
 * from there — or the default when there is none.
 */
export function addItem(payload: TracePayload, ids: readonly string[], kind: PaintSlot): Edit {
  return mapAppearances(payload, stackTargets(payload, ids), (a) => {
    const i = slotIndex(a, kind)
    const like = i >= 0 ? a.items[i] : undefined
    const paint = like?.paint ?? (kind === 'fill' ? solid(srgb(1, 1, 1)) : solid(srgb(0, 0, 0)))
    const items = [...a.items]
    items.splice(i >= 0 ? i + 1 : kind === 'fill' ? 0 : items.length, 0, newItem(kind, paint, like))
    return { ...a, items }
  })
}

/** Move the item at `index` one place up (towards the front, `1`) or down (`-1`) in paint order. */
export function moveItem(payload: TracePayload, ids: readonly string[], index: number, direction: 1 | -1): Edit {
  return mapAppearances(payload, stackTargets(payload, ids), (a) => {
    const j = index + direction
    if (!a.items[index] || !a.items[j]) return null
    const items = [...a.items]
    ;[items[index], items[j]] = [items[j], items[index]]
    return { ...a, items }
  })
}

export interface AppearanceChange {
  opacity?: number
  blend?: BlendMode
  isolate?: boolean
  knockout?: boolean
}

/** Object- or group-level opacity, blend mode, isolation and knockout. */
export function setAppearanceProps(payload: TracePayload, ids: readonly string[], change: AppearanceChange): Edit {
  return mapAppearances(payload, ids, (a, o) => {
    const next: Appearance = { ...a, ...change }
    // isolation and knockout are group properties; a path's stack is its own
    if (o.domain.type !== 'trace.group') {
      delete next.isolate
      delete next.knockout
    }
    if (next.opacity === a.opacity && next.blend === a.blend && next.isolate === a.isolate && next.knockout === a.knockout) return null
    return next
  })
}

/** Exchange the focused fill's and stroke's paint (shift+X). */
export function swapFillStroke(payload: TracePayload, ids: readonly string[]): Edit {
  return mapAppearances(payload, ids, (a) => {
    const f = slotIndex(a, 'fill')
    const s = slotIndex(a, 'stroke')
    if (f < 0 && s < 0) return null
    const items = [...a.items]
    const fillPaint = f >= 0 ? items[f].paint : ({ type: 'none' } as Paint)
    const strokePaint = s >= 0 ? items[s].paint : ({ type: 'none' } as Paint)
    if (f >= 0) items[f] = { ...items[f], paint: strokePaint }
    else items.unshift(newItem('fill', strokePaint))
    const si = s >= 0 ? s + (f < 0 ? 1 : 0) : -1
    if (si >= 0) items[si] = { ...items[si], paint: fillPaint }
    else items.push(newItem('stroke', fillPaint))
    return { ...a, items }
  })
}

/** The default appearance — a white fill under a black 1-unit stroke (D). */
export function defaultAppearanceFor(payload: TracePayload, ids: readonly string[]): Edit {
  return mapAppearances(payload, ids, (a) => ({ ...basicAppearance(), opacity: a.opacity, blend: a.blend }))
}

/** A copy of an appearance with fresh item ids, for pasting it onto other objects. */
export function copyAppearance(appearance: Appearance): Appearance {
  return { ...appearance, items: appearance.items.map((i) => ({ ...i, id: nid('app') })) }
}

/** Replace the targets' appearance with a copy of `appearance` (the Eyedropper's appearance mode). */
export function applyAppearance(payload: TracePayload, ids: readonly string[], appearance: Appearance): Edit {
  return mapAppearances(payload, ids, () => copyAppearance(appearance))
}

/* ------------------------------------------------------------------ */
/* Patterns                                                            */
/* ------------------------------------------------------------------ */

function withoutPatterns(appearance: Appearance): Appearance {
  // a pattern's artwork cannot paint with a pattern: that is how one contains itself
  return {
    ...appearance,
    items: appearance.items.map((i) => (i.paint.type === 'pattern' ? { ...i, paint: { type: 'none' } as Paint } : i)),
  }
}

/**
 * Make a pattern from the selected artwork (26.5): what each selected object
 * paints, copied into pattern space with the selection's top-left at the
 * origin, and a tile the size of the selection's geometric bounds. The
 * artwork stays where it is.
 */
export function makePattern(payload: TracePayload, selection: TraceSelection, name: string): Edit & { patternId: string | null } {
  const ids = paintTargets(payload, selection)
  const art: TracePattern['art'] = []
  let box: Rect = EMPTY_RECT
  let has = false
  const collect = (o: TraceObject) => {
    if (effectiveFlags(payload.tree, o.id).hidden) return
    const p = painted(payload.tree, o)
    if (!p || !p.geometry.subpaths.length) return
    const world = worldTransform(payload.tree, o.id)
    const b = geometryBounds(p.geometry, world)
    box = has ? union(box, b) : b
    has = true
    art.push({ geometry: p.geometry, fillRule: p.fillRule, appearance: withoutPatterns(p.appearance), transform: world })
  }
  // compound shapes are taken whole, as the one object they paint
  const wholes = touchedObjects(selection)
    .map((id) => payload.tree.objects[id])
    .filter((o): o is TraceObject => !!o && isCompoundShape(o))
  for (const o of wholes) collect(o)
  for (const id of ids) {
    const o = payload.tree.objects[id]
    if (o && !wholes.some((w) => isInside(payload, id, w.id))) collect(o)
  }
  if (!has || !(box.width > 0) || !(box.height > 0)) return { patch: null, patternId: null }
  const shift: Matrix = translation(-box.x, -box.y)
  const pattern: TracePattern = {
    id: nid('pat'),
    name,
    width: box.width,
    height: box.height,
    tiling: 'grid',
    art: art.map((a) => ({ ...a, transform: compose(shift, a.transform) })),
  }
  return { patch: { op: 'setPatterns', patterns: [...(payload.patterns ?? []), pattern] }, patternId: pattern.id }
}

function isInside(payload: TracePayload, id: string, ancestor: string): boolean {
  let cur = payload.tree.objects[id]?.parentId ?? null
  while (cur) {
    if (cur === ancestor) return true
    cur = payload.tree.objects[cur]?.parentId ?? null
  }
  return false
}

export function applyPattern(payload: TracePayload, ids: readonly string[], slot: PaintSlot, patternId: string): Edit {
  return setSlotPaint(payload, ids, slot, (current) =>
    current?.type === 'pattern' && current.patternId === patternId ? current : { ...patternPaint(patternId), ...(current?.type === 'pattern' ? { transform: current.transform } : {}) },
  )
}

/** The pattern's own transform, as the inspector shows it: scale, rotation, offset. */
export interface PatternPlacement {
  scale: number
  rotation: number
  x: number
  y: number
}

export function placementOf(m: Matrix): PatternPlacement {
  return { scale: Math.hypot(m[0], m[1]), rotation: (Math.atan2(m[1], m[0]) * 180) / Math.PI, x: m[4], y: m[5] }
}

export function placementMatrix(p: PatternPlacement): Matrix {
  const r = (p.rotation * Math.PI) / 180
  const c = Math.cos(r) * p.scale
  const s = Math.sin(r) * p.scale
  return [c, s, -s, c, p.x, p.y]
}

/** Set the pattern transform of the focused slot — the pattern moves, the object does not. */
export function setPatternTransform(payload: TracePayload, ids: readonly string[], slot: PaintSlot, transform: Matrix): Edit {
  return setSlotPaint(payload, ids, slot, (current) => (current?.type === 'pattern' ? { ...current, transform } : null))
}

export function updatePattern(payload: TracePayload, patternId: string, change: { name?: string; tiling?: PatternTiling }): Edit {
  const patterns = payload.patterns ?? []
  if (!patterns.some((p) => p.id === patternId)) return { patch: null }
  return { patch: { op: 'setPatterns', patterns: patterns.map((p) => (p.id === patternId ? { ...p, ...change } : p)) } }
}

/**
 * Remove a pattern from the library. Whatever painted with it paints nothing
 * instead, in the same step — nothing is left pointing at a pattern that is
 * not there, and undo brings both back.
 */
export function removePattern(payload: TracePayload, patternId: string): Edit {
  const patterns = payload.patterns ?? []
  if (!patterns.some((p) => p.id === patternId)) return { patch: null }
  const users: string[] = []
  walk(payload.tree, (o) => {
    if (appearanceOf(o)?.items.some((i) => i.paint.type === 'pattern' && i.paint.patternId === patternId)) users.push(o.id)
  })
  const cleared = mapAppearances(payload, users, (a) => ({
    ...a,
    items: a.items.map((i) => (i.paint.type === 'pattern' && i.paint.patternId === patternId ? { ...i, paint: { type: 'none' } as Paint } : i)),
  }))
  const steps: TracePatch[] = [{ op: 'setPatterns', patterns: patterns.filter((p) => p.id !== patternId) }]
  if (cleared.patch) steps.push(cleared.patch)
  return { patch: steps.length === 1 ? steps[0] : { op: 'batch', patches: steps } }
}

/* ------------------------------------------------------------------ */
/* The Eyedropper                                                      */
/* ------------------------------------------------------------------ */

/**
 * The colour a person sees at document point `p` — the paper, the artwork,
 * gradients, patterns and blend modes composited, exactly as the renderer
 * composites them — measured over one device pixel at `scale`. This is the
 * shared Eyedropper's "sample the colour under the pointer" (25.3): a sample
 * of what is shown, not of some object's stored colour. Null off the paper
 * with nothing under the pointer.
 */
export function sampleColorAt(payload: TracePayload, scene: SceneIndex, p: Vec, scale: number, ctx: PaintContext = {}): CreativeColor | null {
  const s = Math.max(scale, 1e-6)
  const half = 1 / s
  const cull = { x: p.x - half, y: p.y - half, width: half * 2, height: half * 2 }
  const nodes = [...artboardUnderlay(payload), ...compileScene(payload, scene, { cull, palette: ctx.palette, documentId: ctx.documentId })]
  const view: Matrix = [s, 0, 0, s, 0.5 - s * p.x, 0.5 - s * p.y]
  const surface = nodes.length ? softRender(nodes, view, 1, 1) : createSoftSurface(1, 1)
  const [r, g, b, a] = surface.data
  if (a <= 1e-6) return null
  return srgb(r / a, g / a, b / a, 1)
}

/** The appearance of the topmost object painting at `p` — the Eyedropper's appearance mode. */
export function appearanceAt(payload: TracePayload, topmostId: string | null): Appearance | null {
  if (!topmostId) return null
  const o = payload.tree.objects[topmostId]
  if (!o) return null
  return painted(payload.tree, o)?.appearance ?? null
}

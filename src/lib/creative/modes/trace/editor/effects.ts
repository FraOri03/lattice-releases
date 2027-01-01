import { nid } from '@/lib/id'
import { orderBetween } from '../../../object/node'
import { childrenOf, effectiveFlags, walk, worldTransform } from '../../../object/tree'
import { applyToPoint, compose, IDENTITY, invert, type Matrix } from '../../../object/transform'
import { srgb } from '../../../services/color'
import { ProjectRecords } from '../../../services/projectPalette'
import { booleanOp } from '../geometry/boolean'
import { isGeometric } from '../geometry/effects'
import { outlineStroke } from '../geometry/offset'
import {
  flattenGeometry,
  polygonGeometry,
  transformGeometry,
  type PathGeometry,
} from '../geometry/path'
import { dashPieces, strokePolylines } from '../geometry/stroke'
import { fillItem, paints } from '../model/appearance'
import { isCompoundShape, painted } from '../model/compound'
import { itemGeometry, rasterEffects } from '../model/effects'
import { groupObject, pathObject } from '../model/document'
import type { TracePatch } from '../model/patch'
import { SceneIndex } from '../model/scene'
import { objectSelection, touchedObjects, type TraceSelection } from '../model/selection'
import type {
  Appearance,
  AppearanceItem,
  Effect,
  EffectType,
  GraphicStyle,
  Paint,
  StrokeProps,
  TraceObject,
  TracePayload,
} from '../model/types'
import { paintBox } from '../render/paint'
import { tessellatedStroke } from '../render/tessellate'
import { appearanceOf, appearanceTargets, copyAppearance, mapAppearances, paintTargets } from './paint'
import type { Edit } from './pathOps'

/**
 * The appearance stack's effects, graphic styles and Expand Appearance (26.6).
 *
 * Like `paint.ts`, every function computes one edit and changes nothing; the
 * editor commits it.
 */

/* ------------------------------------------------------------------ */
/* Effects                                                             */
/* ------------------------------------------------------------------ */

/** A new effect of a kind, with parameters a person would start from. */
export function newEffect(type: EffectType, seed = Math.floor(Math.random() * 2 ** 31)): Effect {
  const base = { id: nid('fx'), visible: true }
  const black = srgb(0, 0, 0)
  switch (type) {
    case 'transform':
      return { ...base, type, scaleX: 1, scaleY: 1, moveX: 10, moveY: 10, rotate: 0, copies: 1 }
    case 'offset':
      return { ...base, type, distance: 5, join: 'round', miterLimit: 4 }
    case 'warp':
      return { ...base, type, style: 'arc', bend: 0.5, horizontal: 0, vertical: 0, axis: 'horizontal' }
    case 'distort':
      return { ...base, type, corners: [{ x: 0.1, y: 0 }, { x: 0.9, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] }
    case 'roughen':
      return { ...base, type, size: 3, detail: 10, smooth: false, seed }
    case 'zigzag':
      return { ...base, type, size: 4, ridges: 4, smooth: false }
    case 'roundCorners':
      return { ...base, type, radius: 10 }
    case 'scribble':
      return { ...base, type, angle: 30, spacing: 4, width: 1.5, overlap: 1, variation: 0.2, seed }
    case 'dropShadow':
      return { ...base, type, dx: 4, dy: 4, blur: 6, color: black, opacity: 0.5, blend: 'multiply' }
    case 'innerShadow':
      return { ...base, type, dx: 3, dy: 3, blur: 4, color: black, opacity: 0.5, blend: 'multiply' }
    case 'outerGlow':
      return { ...base, type, blur: 8, color: srgb(1, 0.85, 0.2), opacity: 0.75, blend: 'screen' }
    case 'innerGlow':
      return { ...base, type, blur: 6, color: srgb(1, 1, 1), opacity: 0.75, blend: 'screen' }
    case 'blur':
      return { ...base, type, radius: 4 }
  }
}

/** Which stack an effect edit is on: the object's, or one item's. */
export interface EffectPlace {
  /** An item's index; absent for the object's own effects. */
  item?: number
}

function effectsAt(a: Appearance, place: EffectPlace): Effect[] | null {
  if (place.item === undefined) return a.effects ?? []
  return a.items[place.item]?.effects ?? (a.items[place.item] ? [] : null)
}

function withEffects(a: Appearance, place: EffectPlace, effects: Effect[]): Appearance {
  if (place.item === undefined) return { ...a, effects }
  const items = [...a.items]
  items[place.item] = { ...items[place.item], effects } as AppearanceItem
  return { ...a, items }
}

/** Object-level effects go on the selected objects and groups; item effects on paths. */
function effectTargets(payload: TracePayload, selection: TraceSelection, place: EffectPlace): string[] {
  return place.item === undefined ? appearanceTargets(payload, selection) : paintTargets(payload, selection)
}

export function addEffect(payload: TracePayload, selection: TraceSelection, place: EffectPlace, effect: Effect): Edit {
  return mapAppearances(payload, effectTargets(payload, selection, place), (a) => {
    const list = effectsAt(a, place)
    if (!list) return null
    // each object gets an effect of its own: same parameters, its own id
    return withEffects(a, place, [...list, { ...effect, id: nid('fx') }])
  })
}

/** Change, reorder or remove the effect at `index` of every target's stack at `place`. */
export function editEffect(
  payload: TracePayload,
  selection: TraceSelection,
  place: EffectPlace,
  index: number,
  change: (e: Effect) => Effect | null,
): Edit {
  return mapAppearances(payload, effectTargets(payload, selection, place), (a) => {
    const list = effectsAt(a, place)
    const e = list?.[index]
    if (!list || !e) return null
    const next = change(e)
    if (next === e) return null
    const out = [...list]
    if (next) out[index] = next
    else out.splice(index, 1)
    return withEffects(a, place, out)
  })
}

export function moveEffect(payload: TracePayload, selection: TraceSelection, place: EffectPlace, index: number, direction: 1 | -1): Edit {
  return mapAppearances(payload, effectTargets(payload, selection, place), (a) => {
    const list = effectsAt(a, place)
    const j = index + direction
    if (!list || !list[index] || !list[j]) return null
    const out = [...list]
    ;[out[index], out[j]] = [out[j], out[index]]
    return withEffects(a, place, out)
  })
}

/* ------------------------------------------------------------------ */
/* Graphic styles                                                      */
/* ------------------------------------------------------------------ */

function withoutStyle(a: Appearance): Appearance {
  const { styleId: _gone, ...rest } = a
  void _gone
  return rest
}

/** Objects linked to a style. */
export function styleUsers(payload: TracePayload, styleId: string): string[] {
  const out: string[] = []
  walk(payload.tree, (o) => {
    if (appearanceOf(o)?.styleId === styleId) out.push(o.id)
  })
  return out
}

/**
 * A new style from the first selected path's appearance, added to the
 * document's library, and that path linked to it.
 */
export function createStyle(payload: TracePayload, selection: TraceSelection, name: string): Edit & { styleId: string | null } {
  const first = paintTargets(payload, selection)[0]
  const source = first ? appearanceOf(payload.tree.objects[first]) : null
  if (!source) return { patch: null, styleId: null }
  const style: GraphicStyle = { id: nid('gs'), name, appearance: copyAppearance(withoutStyle(source)) }
  const link = mapAppearances(payload, [first], (a) => ({ ...a, styleId: style.id }), { keepStyle: true })
  const steps: TracePatch[] = [{ op: 'setStyles', styles: [...(payload.styles ?? []), style] }]
  if (link.patch) steps.push(link.patch)
  return { patch: { op: 'batch', patches: steps }, styleId: style.id }
}

/** Apply a style: each target's appearance becomes a copy of it, linked. */
export function applyStyle(payload: TracePayload, ids: readonly string[], styleId: string): Edit {
  const style = payload.styles?.find((s) => s.id === styleId)
  if (!style) return { patch: null }
  return mapAppearances(payload, ids, () => ({ ...copyAppearance(style.appearance), styleId }), { keepStyle: true })
}

/**
 * Redefine a style from an object's appearance: the library entry and every
 * object linked to it change, in one step.
 */
export function redefineStyle(payload: TracePayload, styleId: string, fromId: string): Edit {
  const styles = payload.styles ?? []
  const source = appearanceOf(payload.tree.objects[fromId])
  if (!source || !styles.some((s) => s.id === styleId)) return { patch: null }
  const appearance = copyAppearance(withoutStyle(source))
  const users = [...new Set([...styleUsers(payload, styleId), fromId])]
  const relink = mapAppearances(payload, users, () => ({ ...copyAppearance(appearance), styleId }), { keepStyle: true })
  const steps: TracePatch[] = [{ op: 'setStyles', styles: styles.map((s) => (s.id === styleId ? { ...s, appearance } : s)) }]
  if (relink.patch) steps.push(relink.patch)
  return { patch: { op: 'batch', patches: steps } }
}

/** Break the link, keeping the appearance as it is. */
export function detachStyle(payload: TracePayload, ids: readonly string[]): Edit {
  return mapAppearances(payload, ids, (a) => (a.styleId ? withoutStyle(a) : null), { keepStyle: true })
}

export function renameStyle(payload: TracePayload, styleId: string, name: string): Edit {
  const styles = payload.styles ?? []
  if (!styles.some((s) => s.id === styleId)) return { patch: null }
  return { patch: { op: 'setStyles', styles: styles.map((s) => (s.id === styleId ? { ...s, name } : s)) } }
}

/** Delete a style; the objects that used it keep how they look, unlinked. */
export function deleteStyle(payload: TracePayload, styleId: string): Edit {
  const styles = payload.styles ?? []
  if (!styles.some((s) => s.id === styleId)) return { patch: null }
  const detach = detachStyle(payload, styleUsers(payload, styleId))
  const steps: TracePatch[] = [{ op: 'setStyles', styles: styles.filter((s) => s.id !== styleId) }]
  if (detach.patch) steps.push(detach.patch)
  return { patch: steps.length === 1 ? steps[0] : { op: 'batch', patches: steps } }
}

/**
 * The project's shelf of graphic styles (26.6): styles saved from one document
 * for every document of the project. A document places a copy into its own
 * library — keeping the id, so placing it again after the shelf's copy was
 * redefined updates the document's.
 */
function isStyleList(v: unknown): v is GraphicStyle[] {
  return Array.isArray(v) && v.every((s) => !!s && typeof s === 'object' && typeof (s as GraphicStyle).id === 'string')
}

export const projectStyles = new ProjectRecords<GraphicStyle[]>('creative:trace:styles:', [], isStyleList, undefined, 'lattice.creative.trace.styles')

export function placeStyle(payload: TracePayload, style: GraphicStyle): Edit {
  const styles = payload.styles ?? []
  const exists = styles.some((s) => s.id === style.id)
  const next = exists ? styles.map((s) => (s.id === style.id ? style : s)) : [...styles, style]
  // placing a newer version of a style updates what uses it, as a redefinition does
  if (!exists) return { patch: { op: 'setStyles', styles: next } }
  const relink = mapAppearances(payload, styleUsers(payload, style.id), () => ({ ...copyAppearance(style.appearance), styleId: style.id }), { keepStyle: true })
  const steps: TracePatch[] = [{ op: 'setStyles', styles: next }]
  if (relink.patch) steps.push(relink.patch)
  return { patch: { op: 'batch', patches: steps } }
}

/* ------------------------------------------------------------------ */
/* Expand Appearance                                                   */
/* ------------------------------------------------------------------ */

export interface ExpandSummary {
  objects: number
  fills: number
  strokes: number
  /** Geometric effects that become geometry. */
  geometric: number
  /** Raster effects, which stay live on what expanding makes. */
  raster: number
  /** Stroke options — dashes, alignment, width profiles — that become outlines. */
  strokeOptions: number
}

/** What Expand Appearance would do to the selection — for the sentence before it does it. */
export function expandSummary(payload: TracePayload, selection: TraceSelection): ExpandSummary {
  const s: ExpandSummary = { objects: 0, fills: 0, strokes: 0, geometric: 0, raster: 0, strokeOptions: 0 }
  for (const id of expandTargets(payload, selection)) {
    const o = payload.tree.objects[id]
    const p = o ? painted(payload.tree, o) : null
    if (!p) continue
    s.objects++
    const count = (effects: readonly Effect[] | undefined) => {
      for (const e of effects ?? []) {
        if (!e.visible) continue
        if (isGeometric(e)) s.geometric++
        else s.raster++
      }
    }
    count(p.appearance.effects)
    for (const item of p.appearance.items) {
      if (!paints(item)) continue
      count(item.effects)
      if (item.kind === 'fill') s.fills++
      else {
        s.strokes++
        if (item.stroke.dash.length || item.stroke.align !== 'center' || item.stroke.profile?.length) s.strokeOptions++
      }
    }
  }
  return s
}

/** Paths and compound shapes selected, and the ones inside selected groups. */
function expandTargets(payload: TracePayload, selection: TraceSelection): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const visit = (o: TraceObject | undefined) => {
    if (!o || seen.has(o.id) || effectiveFlags(payload.tree, o.id).locked || effectiveFlags(payload.tree, o.id).hidden) return
    seen.add(o.id)
    if (o.domain.type === 'trace.path' || isCompoundShape(o)) out.push(o.id)
    else for (const c of childrenOf(payload.tree, o.id)) visit(c)
  }
  for (const id of touchedObjects(selection)) visit(payload.tree.objects[id])
  return out
}

/** A document-space outline of what a stroke item paints, dashes, alignment and profile included. */
export function strokeOutline(geometry: PathGeometry, world: Matrix, fillRule: 'nonzero' | 'evenodd', stroke: StrokeProps): PathGeometry {
  const doc = transformGeometry(geometry, world)
  const drawn = tessellatedStroke(stroke)
  let outline: PathGeometry
  if (drawn.profile?.length) {
    // a variable width is outlined from the triangles the renderer draws, united
    const tris = strokePolylines(flattenGeometry(doc, 0.05), drawn, 0.05)
    const subpaths = []
    for (let i = 0; i < tris.length; i += 6) {
      const pts = [
        { x: tris[i], y: tris[i + 1] },
        { x: tris[i + 2], y: tris[i + 3] },
        { x: tris[i + 4], y: tris[i + 5] },
      ]
      const area = (pts[1].x - pts[0].x) * (pts[2].y - pts[0].y) - (pts[1].y - pts[0].y) * (pts[2].x - pts[0].x)
      if (Math.abs(area) < 1e-12) continue
      if (area < 0) pts.reverse()
      subpaths.push(...polygonGeometry(pts, true).subpaths)
    }
    outline = booleanOp([{ geometry: { subpaths }, rule: 'nonzero' }], 'union')
  } else if (drawn.dash.length) {
    // each dash outlined on its own; their union is what the dashes cover
    const pieces = dashPieces(flattenGeometry(doc, 0.05), drawn)
    const subpaths = pieces.flatMap((p) => {
      const pts = p.xs.map((x, i) => ({ x, y: p.ys[i] }))
      if (pts.length < 2) return []
      return outlineStroke(polygonGeometry(pts, p.closed), { width: drawn.width, cap: drawn.cap, join: drawn.join, miterLimit: drawn.miterLimit }).subpaths
    })
    outline = booleanOp([{ geometry: { subpaths }, rule: 'nonzero' }], 'union')
  } else {
    outline = outlineStroke(doc, { width: drawn.width, cap: drawn.cap, join: drawn.join, miterLimit: drawn.miterLimit })
  }
  if (stroke.align === 'center') return outline
  // an aligned stroke is the doubled one, clipped by the fill
  const fill = { geometry: doc, rule: fillRule }
  return booleanOp([{ geometry: outline, rule: 'nonzero' }, fill], stroke.align === 'inside' ? 'intersect' : 'subtract')
}

/**
 * Paint laid out in one box and world, moved to another without moving on
 * the page: a gradient's handles and a pattern's transform are re-expressed
 * for the new outline, so expanding changes no pixel of a gradient.
 */
function rehome(paint: Paint, fromGeometry: PathGeometry, fromWorld: Matrix, toGeometry: PathGeometry, toWorld: Matrix): Paint {
  if (paint.type === 'gradient') {
    const fromBox = paintBox(fromGeometry)
    const toBox = paintBox(toGeometry)
    const back = invert(compose(toWorld, toBox))
    if (!back) return paint
    const move = (u: { x: number; y: number }) => applyToPoint(back, applyToPoint(compose(fromWorld, fromBox), u))
    const o = paint.origin
    const e = paint.end
    // the cross axis, made explicit so it survives a box of other proportions
    const oL = applyToPoint(fromBox, o)
    const eL = applyToPoint(fromBox, e)
    const crossLocal = paint.cross ? applyToPoint(fromBox, paint.cross) : { x: oL.x - (eL.y - oL.y), y: oL.y + (eL.x - oL.x) }
    const crossUnit = invert(fromBox) ? applyToPoint(invert(fromBox)!, crossLocal) : paint.cross
    return { ...paint, origin: move(o), end: move(e), cross: crossUnit ? move(crossUnit) : undefined }
  }
  if (paint.type === 'pattern') {
    const back = invert(toWorld)
    return back ? { ...paint, transform: compose(back, compose(fromWorld, paint.transform)) } : paint
  }
  return paint
}

/**
 * Expand Appearance: every selected path becomes a group of plain paths —
 * one per fill and stroke, each the outline it painted, effects and stroke
 * options turned into geometry. Raster effects cannot be geometry: they stay
 * live, on the path they belonged to or on the group. One step; undo restores
 * the live appearance.
 */
export function expandAppearance(payload: TracePayload, selection: TraceSelection, names: { group: string; fill: string; stroke: string }): Edit {
  const scene = SceneIndex.forPayload(payload)
  const steps: TracePatch[] = []
  const made: string[] = []
  for (const id of expandTargets(payload, selection)) {
    const o = payload.tree.objects[id]
    const entry = scene.get(id)
    const p = o && entry ? painted(payload.tree, o) : null
    if (!o || !entry || !p || !p.geometry.subpaths.length || o.parentId === null) continue
    const parentWorld = worldTransform(payload.tree, o.parentId)
    const intoParent = invert(parentWorld) ?? IDENTITY
    const siblings = childrenOf(payload.tree, o.parentId)
    const next = siblings[siblings.findIndex((s) => s.id === o.id) + 1]?.order ?? null
    const group = groupObject(o.name || names.group, o.parentId, orderBetween(o.order, next), IDENTITY, {
      items: [],
      opacity: p.appearance.opacity,
      blend: p.appearance.blend,
      ...(rasterEffects(p.appearance.effects).length ? { effects: rasterEffects(p.appearance.effects) } : {}),
    })
    const children: TraceObject[] = []
    let order: string | null = null
    for (const item of p.appearance.items) {
      if (!paints(item)) continue
      const g = itemGeometry({ geometry: p.geometry, fillRule: p.fillRule, world: entry.world }, p.appearance, item, entry.scopes)
      if (!g.geometry.subpaths.length) continue
      const scribble = item.kind === 'fill' && g.scribble ? g.scribble : null
      const docGeometry =
        item.kind === 'stroke'
          ? strokeOutline(g.geometry, g.world, g.fillRule, item.stroke)
          : scribble
            ? strokeOutline(g.geometry, g.world, 'nonzero', { width: scribble.width, align: 'center', cap: 'round', join: 'round', miterLimit: 4, dash: [], dashOffset: 0 })
            : transformGeometry(g.geometry, g.world)
      if (!docGeometry.subpaths.length) continue
      const geometry = transformGeometry(docGeometry, intoParent)
      order = orderBetween(order, null)
      const raster = rasterEffects(item.effects)
      const appearance: Appearance = {
        items: [fillItem(rehome(item.paint, p.geometry, entry.world, geometry, parentWorld), { opacity: item.opacity, blend: item.blend })],
        opacity: 1,
        blend: 'normal',
        ...(raster.length ? { effects: raster } : {}),
      }
      const child = pathObject({
        parentId: group.id,
        order,
        geometry,
        appearance,
        fillRule: item.kind === 'fill' && !scribble ? g.fillRule : 'nonzero',
        name: item.kind === 'fill' ? names.fill : names.stroke,
      })
      children.push(child)
    }
    if (!children.length) continue
    // a compound shape takes its operands with it
    steps.push({ op: 'remove', ids: [o.id] })
    steps.push({ op: 'insert', objects: [group, ...children] })
    made.push(group.id)
  }
  if (!steps.length) return { patch: null }
  return { patch: { op: 'batch', patches: steps }, selection: objectSelection(made) }
}


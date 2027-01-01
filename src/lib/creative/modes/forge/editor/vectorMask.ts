import { appendAnchor, closeSubpath, convertAnchor, insertAnchor, moveAnchorTo, nearestOnSubpath, removeAnchor, setHandle } from '../../trace/geometry/edit'
import {
  anchorAt,
  anchorCount,
  anchorPoint,
  corner,
  EMPTY_GEOMETRY,
  subpathFrom,
  transformGeometry,
  type AnchorKind,
  type FillRule,
  type PathGeometry,
  type Subpath,
} from '../../trace/geometry/path'
import { IDENTITY, type Matrix } from '../../../object/transform'
import { hasShape, rasterizeVectorMask as drawVectorMask } from '../raster/vectorMask'
import { isShapeLayer, type ForgeLayer, ForgeLayerDomain, LayerMask, VectorMaskSource } from '../model/types'
import type { ForgeEditor } from './editor'

/**
 * Vector masks (28.4): a path as the source of a layer's mask, drawn and edited
 * with the pen.
 *
 * The geometry, and every operation on it — adding an anchor, bending a handle,
 * closing, inserting, deleting, converting between corner and smooth — is the
 * Core's (`trace/geometry/path.ts`, `edit.ts`), the code Trace's pen is made of:
 * nothing here knows what a Bézier is. What this file adds is the part that is
 * Forge's — the path belongs to a mask, the mask is tiles, and tiles are made
 * again in the same undo step as the path changes — and the pen's gestures, as
 * a state machine the canvas feeds pointer events to.
 */

export interface VectorMaskWords {
  add: string
  edit: string
  props: string
  rasterize: string
  remove: string
  /** A shape layer's outline reshaped with the pen (28.11). */
  editShape?: string
}

export const ENGLISH_VECTOR_WORDS: VectorMaskWords = {
  add: 'Add vector mask',
  edit: 'Edit vector mask',
  props: 'Vector mask options',
  rasterize: 'Rasterize vector mask',
  remove: 'Delete vector mask',
}

const ENGLISH_PATH = 'Reshape path'

/** A layer's vector mask source, or null if its mask is not one. */
export function vectorOf(layer: ForgeLayer | undefined | null): VectorMaskSource | null {
  return layer?.domain.mask?.vector ?? null
}

function withMask(layer: ForgeLayer, mask: LayerMask): ForgeLayer {
  return { ...layer, domain: { ...layer.domain, mask } as ForgeLayerDomain }
}

/** The mask a source draws, with the properties the old one had. */
function remask(editor: ForgeEditor, old: LayerMask | null, vector: VectorMaskSource): LayerMask {
  const p = editor.payload as NonNullable<typeof editor.payload>
  const drawn = drawVectorMask(vector, p.canvas, p.depth, (px, d, c) => editor.store.intern(px, d, c), editor.store)
  return { tiles: drawn.tiles, background: drawn.background, enabled: old?.enabled ?? true, density: old?.density ?? 1, feather: old?.feather ?? 0, linked: old?.linked ?? true, vector }
}

/** Give a layer a vector mask with no path yet: it reveals everything until the first path is drawn. */
export function addVectorMask(editor: ForgeEditor, layerId: string, geometry: PathGeometry = EMPTY_GEOMETRY, words: VectorMaskWords = ENGLISH_VECTOR_WORDS): boolean {
  const p = editor.payload
  const layer = p?.tree.objects[layerId]
  if (!p || !layer || layer.domain.mask || !editor.canEdit || layer.flags.locked) return false
  const mask = remask(editor, null, { geometry, rule: 'nonzero', invert: false })
  const ok = editor.apply({ op: 'update', before: [layer], after: [withMask(layer, mask)] }, words.add)
  if (ok) editor.setEditTarget('mask', layerId)
  return ok
}

/**
 * Change the path, and make the mask's tiles from it again, as one step. A
 * drag of an anchor passes `merge`: its hundred changes are one undo.
 */
export function setVectorGeometry(editor: ForgeEditor, layerId: string, geometry: PathGeometry, words: VectorMaskWords = ENGLISH_VECTOR_WORDS, merge = false): boolean {
  const layer = editor.payload?.tree.objects[layerId]
  const vector = vectorOf(layer)
  if (!layer || !vector || !editor.canEdit || layer.flags.locked) return false
  const mask = remask(editor, layer.domain.mask, { ...vector, geometry })
  const patch = { op: 'update' as const, before: [layer], after: [withMask(layer, mask)] }
  return merge ? editor.applyMerging(patch, words.edit, `vmask:${layerId}`) : editor.apply(patch, words.edit)
}

/** The fill rule and whether the outside is shown. */
export function setVectorOptions(editor: ForgeEditor, layerId: string, change: Partial<{ rule: FillRule; invert: boolean }>, words: VectorMaskWords = ENGLISH_VECTOR_WORDS): boolean {
  const layer = editor.payload?.tree.objects[layerId]
  const vector = vectorOf(layer)
  if (!layer || !vector || !editor.canEdit || layer.flags.locked) return false
  const next: VectorMaskSource = { ...vector, ...(change.rule ? { rule: change.rule } : {}), ...(change.invert !== undefined ? { invert: change.invert } : {}) }
  if (next.rule === vector.rule && next.invert === vector.invert) return false
  return editor.apply({ op: 'update', before: [layer], after: [withMask(layer, remask(editor, layer.domain.mask, next))] }, words.props)
}

/**
 * Keep what the path draws as a plain mask and let the path go: the step that
 * makes it paintable. The picture does not change.
 */
export function rasterizeMaskPath(editor: ForgeEditor, layerId: string, words: VectorMaskWords = ENGLISH_VECTOR_WORDS): boolean {
  const layer = editor.payload?.tree.objects[layerId]
  const mask = layer?.domain.mask
  if (!layer || !mask?.vector || !editor.canEdit || layer.flags.locked) return false
  const { vector: _gone, ...plain } = mask
  return editor.apply({ op: 'update', before: [layer], after: [withMask(layer, plain)] }, words.rasterize)
}

/**
 * The mask of a layer that moved, resized or was transformed, with its path
 * following by the same matrix and its tiles drawn from the moved path — so a
 * vector mask stays sharp at its new place, where moving its tiles would not.
 * Null when the mask is not a vector one.
 */
export function vectorFollows(editor: ForgeEditor, mask: LayerMask, by: Matrix): LayerMask | null {
  if (!mask.vector) return null
  return remask(editor, mask, { ...mask.vector, geometry: transformGeometry(mask.vector.geometry, by) })
}

/* ------------------------------------------------------------------ */
/* The pen                                                             */
/* ------------------------------------------------------------------ */

/** How the pen's pointer is held at the moment: what a drag would move. */
type Hold =
  | { kind: 'draw'; subpath: number; anchor: number }
  | { kind: 'anchor'; subpath: number; anchor: number }
  | { kind: 'handle'; subpath: number; anchor: number; which: 'in' | 'out' }

/**
 * The path the pen draws on a layer: a shape layer's own outline, in document
 * pixels (28.11) — unless its mask is what is being edited — or the path of a
 * layer's vector mask.
 */
export function penGeometry(editor: ForgeEditor, layer: ForgeLayer | undefined | null): PathGeometry | null {
  if (!layer) return null
  if (penEditsShape(editor, layer) && isShapeLayer(layer)) return transformGeometry(layer.domain.shape.geometry, layer.domain.shape.matrix)
  return vectorOf(layer)?.geometry ?? null
}

function penEditsShape(editor: ForgeEditor, layer: ForgeLayer): boolean {
  return isShapeLayer(layer) && !(layer.domain.mask?.vector && editor.activeTarget(layer.id) === 'mask')
}

/** Change what the pen draws: a shape's outline, which is in document pixels from now on, or the mask's path. */
function setPenGeometry(editor: ForgeEditor, layerId: string, geometry: PathGeometry, words: VectorMaskWords, merge = false): boolean {
  const layer = editor.payload?.tree.objects[layerId]
  if (!layer || !penEditsShape(editor, layer) || !isShapeLayer(layer)) return setVectorGeometry(editor, layerId, geometry, words, merge)
  if (!editor.canEdit || layer.flags.locked || layer.domain.locks.pixels) return false
  const after = { ...layer, domain: { ...layer.domain, shape: { ...layer.domain.shape, geometry, matrix: IDENTITY } } }
  const patch = { op: 'update' as const, before: [layer], after: [after] }
  return merge ? editor.applyMerging(patch, words.editShape ?? ENGLISH_PATH, `shapepath:${layerId}`) : editor.apply(patch, words.editShape ?? ENGLISH_PATH)
}

export interface PenState {
  layerId: string
  /** The subpath being drawn, if the last click began or continued one. */
  drawing: number | null
  hold: Hold | null
  /** The geometry as it was when the gesture began: a cancelled drag goes back to it. */
  start: PathGeometry
}

export interface PenOptions {
  /** Pixels of reach, in document pixels: how close a click must be to an anchor, a handle or the first anchor to mean it. */
  reach: number
  alt: boolean
}

const sub = (g: PathGeometry, i: number, sp: Subpath): PathGeometry => ({ subpaths: g.subpaths.map((s, k) => (k === i ? sp : s)) })

function near(a: { x: number; y: number }, b: { x: number; y: number }, r: number): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) <= r
}

/** What is at a point of the path: an anchor, one of its handles, nothing. */
function hit(geometry: PathGeometry, at: { x: number; y: number }, reach: number): Hold | null {
  for (let s = geometry.subpaths.length - 1; s >= 0; s--) {
    const sp = geometry.subpaths[s]
    for (let i = anchorCount(sp) - 1; i >= 0; i--) {
      const a = anchorAt(sp, i)
      if (near(a, at, reach)) return { kind: 'anchor', subpath: s, anchor: i }
      if ((a.outX || a.outY) && near({ x: a.x + a.outX, y: a.y + a.outY }, at, reach)) return { kind: 'handle', subpath: s, anchor: i, which: 'out' }
      if ((a.inX || a.inY) && near({ x: a.x + a.inX, y: a.y + a.inY }, at, reach)) return { kind: 'handle', subpath: s, anchor: i, which: 'in' }
    }
  }
  return null
}

/**
 * The pen goes down at a document point.
 *
 * Drawing a path: the first click on a layer with a vector mask starts a
 * subpath; each next adds an anchor; a click on the first anchor closes it.
 * Not drawing: a click on an anchor or a handle takes hold of it; Alt-click on
 * an anchor deletes it; a click on a segment inserts an anchor and takes hold
 * of it; a click on nothing starts a new subpath. Dragging out of a new anchor
 * pulls its handles out smoothly, as the pen does everywhere.
 */
export function penDown(editor: ForgeEditor, state: PenState | null, layerId: string, at: { x: number; y: number }, options: PenOptions, words: VectorMaskWords = ENGLISH_VECTOR_WORDS): PenState | null {
  const layer = editor.payload?.tree.objects[layerId]
  if (!layer || !editor.canEdit || layer.flags.locked) return null
  // a layer with no mask is given one — a vector one — by the first click
  if (!penEditsShape(editor, layer) && !layer.domain.mask && !addVectorMask(editor, layerId, EMPTY_GEOMETRY, words)) return null
  const g = penGeometry(editor, editor.payload?.tree.objects[layerId])
  if (!g) return null
  const base: PenState = { layerId, drawing: state && state.layerId === layerId ? state.drawing : null, hold: null, start: g }
  // continuing the subpath being drawn
  if (base.drawing !== null && g.subpaths[base.drawing] && !g.subpaths[base.drawing].closed) {
    const sp = g.subpaths[base.drawing]
    const n = anchorCount(sp)
    if (n >= 2 && near(anchorPoint(sp, 0), at, options.reach)) {
      setPenGeometry(editor, layerId, sub(g, base.drawing, closeSubpath(sp)), words)
      return { ...base, drawing: null }
    }
    const next = appendAnchor(sp, corner(at.x, at.y))
    setPenGeometry(editor, layerId, sub(g, base.drawing, next), words)
    return { ...base, hold: { kind: 'draw', subpath: base.drawing, anchor: n } }
  }
  const found = hit(g, at, options.reach)
  if (found && found.kind === 'anchor' && options.alt) {
    const removed = removeAnchor(g.subpaths[found.subpath], found.anchor)
    const subpaths = removed ? g.subpaths.map((s, k) => (k === found.subpath ? removed : s)) : g.subpaths.filter((_, k) => k !== found.subpath)
    setPenGeometry(editor, layerId, { subpaths }, words)
    return { ...base, drawing: null }
  }
  if (found) return { ...base, hold: found }
  // on a segment: an anchor is put there and held
  for (let s = g.subpaths.length - 1; s >= 0; s--) {
    const onSeg = nearestOnSubpath(g.subpaths[s], at)
    if (onSeg && onSeg.distance <= options.reach) {
      const { subpath, index } = insertAnchor(g.subpaths[s], onSeg.seg, onSeg.t)
      setPenGeometry(editor, layerId, sub(g, s, subpath), words)
      return { ...base, hold: { kind: 'anchor', subpath: s, anchor: index } }
    }
  }
  // nothing there: a new subpath begins
  const sp = subpathFrom([corner(at.x, at.y)], false)
  const subpaths = [...g.subpaths, sp]
  setPenGeometry(editor, layerId, { subpaths }, words)
  return { ...base, drawing: subpaths.length - 1, hold: { kind: 'draw', subpath: subpaths.length - 1, anchor: 0 } }
}

/**
 * The pen moves with the button down: a new anchor's handles are pulled out
 * (smooth, mirrored), an anchor is carried, a handle is bent by the rule of its
 * anchor's kind. One undo step for the whole drag.
 */
export function penMove(editor: ForgeEditor, state: PenState | null, at: { x: number; y: number }, words: VectorMaskWords = ENGLISH_VECTOR_WORDS): void {
  if (!state?.hold) return
  const layer = editor.payload?.tree.objects[state.layerId]
  const g = penGeometry(editor, layer)
  if (!layer || !g) return
  const h = state.hold
  const sp = g.subpaths[h.subpath]
  if (!sp) return
  let next: Subpath
  if (h.kind === 'draw') {
    // pulling out of a fresh anchor makes it a mirrored one: the out-handle follows the pointer, the in-handle opposes it
    const a = anchorAt(sp, h.anchor)
    const rel = { x: at.x - a.x, y: at.y - a.y }
    next = setHandle(convertAnchor(sp, h.anchor, 'm'), h.anchor, 'out', rel)
  } else if (h.kind === 'anchor') {
    next = moveAnchorTo(sp, h.anchor, at)
  } else {
    const a = anchorAt(sp, h.anchor)
    next = setHandle(sp, h.anchor, h.which, { x: at.x - a.x, y: at.y - a.y })
  }
  setPenGeometry(editor, state.layerId, sub(g, h.subpath, next), words, true)
}

/** The pen lets go: the drag is over. */
export function penUp(state: PenState | null): PenState | null {
  return state ? { ...state, hold: null } : null
}

/** Enter or Escape: the subpath being drawn is left open, and the next click begins another. */
export function penFinish(state: PenState | null): PenState | null {
  return state ? { ...state, drawing: null, hold: null } : null
}

/** Switch an anchor between corner and smooth (a double-click on it, in every pen). */
export function toggleAnchorKind(editor: ForgeEditor, layerId: string, subpath: number, anchor: number, words: VectorMaskWords = ENGLISH_VECTOR_WORDS): boolean {
  const g = penGeometry(editor, editor.payload?.tree.objects[layerId])
  const sp = g?.subpaths[subpath]
  if (!g || !sp || anchor < 0 || anchor >= anchorCount(sp)) return false
  const kind: AnchorKind = anchorAt(sp, anchor).kind === 'c' ? 's' : 'c'
  return setPenGeometry(editor, layerId, sub(g, subpath, convertAnchor(sp, anchor, kind)), words)
}

/** Does the mask's path have anything to cut yet. */
export function vectorHasShape(layer: ForgeLayer | undefined | null): boolean {
  const v = vectorOf(layer)
  return !!v && hasShape(v.geometry)
}

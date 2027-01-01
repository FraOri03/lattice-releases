import { applyToPoint } from '../../../object/transform'
import { effectiveFlags } from '../../../object/tree'
import { toScreen } from '../../../shell/viewport'
import { cubic, type Cubic } from '../geometry/cubic'
import { nearestOnSubpath, type End } from '../geometry/edit'
import { anchorAt, anchorCount } from '../geometry/path'
import type { Vec } from '../geometry/vec'
import { applyTracePatchStep } from '../model/patch'
import { partOwners } from '../model/selection'
import { isInstanceContent } from '../model/symbols'
import type { Appearance, TracePayload } from '../model/types'
import type { TraceEditor } from './editor'
import type { PointerInput } from './gestures'
import {
  addAnchor,
  closeCurve,
  closePath,
  continuePath,
  convertAnchors,
  cutAt,
  deleteAnchors,
  drawnAppearance,
  joinPath,
  knifeCut,
  pencilPath,
  placeAnchor,
  placeCurvePoint,
  setPenOutHandle,
  startPath,
  toLocal,
  worldOf,
  type Edit,
  type PenState,
} from './pathOps'
import { snapDrawingPoint, type PointSnap } from './vectorSnap'
import { snapSuspended } from '../../../tools/shortcuts'
import { createShape, isShapeTool, SHAPE_OF, SHAPE_TOOLS, type ShapeToolId } from './shapeTools'
import { builderFaces, buildShapes, faceAt, type BuilderFace } from './pathfinder'

/**
 * The drawing tools (26.3): Pen, Curvature pen, Pencil, Scissors, Knife.
 *
 * ## What the next click will do is known before it
 *
 * Every pointer move computes the Pen's **intent** — start a path, place an
 * anchor, close, continue an open end, join another path, add an anchor to a
 * segment, delete one, convert one — from what is under the pointer. The
 * canvas shows it in the cursor *and* in words in the context bar, so the
 * state is never discovered after the click and never carried by a cursor
 * alone.
 *
 * | Intent | When | Click | Drag |
 * |---|---|---|---|
 * | new | not drawing, empty canvas | a path with one corner | pull out mirrored handles |
 * | place | drawing | a corner | a smooth anchor; alt breaks the handles, space moves the anchor, shift constrains |
 * | close | drawing, over the first anchor | close | pull the first anchor's handles |
 * | continue | over an open end | draw on from it | pull that end's handle |
 * | join | drawing, over another path's open end | join and stop | — |
 * | add | over a selected path's segment | an anchor there | — |
 * | delete | over a selected path's anchor | remove it, keeping the shape | — |
 * | convert | alt, over a selected path's anchor | smooth ↔ corner | pull new handles |
 * | retract | drawing, over the last anchor placed | drop its outgoing handle | pull a new outgoing handle on its own |
 *
 * One anchor placed is one undo step; a close, a join or a continuation with
 * a drag is one step. Every drag previews and commits once, on release.
 *
 * Points snap (see `vectorSnap.ts`) unless the modifier key is held.
 */

export type DrawToolId =
  | 'trace.pen'
  | 'trace.addAnchor'
  | 'trace.deleteAnchor'
  | 'trace.anchorPoint'
  | 'trace.curvature'
  | 'trace.pencil'
  | 'trace.scissors'
  | 'trace.knife'
  | ShapeToolId
  | 'trace.shapeBuilder'

export const DRAW_TOOLS: readonly DrawToolId[] = [
  'trace.pen',
  'trace.addAnchor',
  'trace.deleteAnchor',
  'trace.anchorPoint',
  'trace.curvature',
  'trace.pencil',
  'trace.scissors',
  'trace.knife',
  ...SHAPE_TOOLS,
  'trace.shapeBuilder',
]

export function isDrawTool(id: string): id is DrawToolId {
  return (DRAW_TOOLS as readonly string[]).includes(id)
}

export type PenIntent = 'new' | 'place' | 'close' | 'continue' | 'join' | 'add' | 'delete' | 'convert' | 'retract' | 'cut' | 'draw' | 'none'

interface AnchorRef {
  pathId: string
  subpath: number
  index: number
  point: Vec
}

interface Target {
  intent: PenIntent
  anchor?: AnchorRef
  end?: End
  segment?: { pathId: string; subpath: number; seg: number; t: number; point: Vec }
}

export interface DrawOverlay {
  /** The segment the next click would draw, in document space. */
  rubber: Cubic | null
  snap: PointSnap | null
  /** A Pencil or Knife stroke in progress, document `x, y` pairs. */
  stroke: number[] | null
  /** What a click here would do. */
  intent: PenIntent
  /** The Shape Builder's regions, the one under the pointer, and those a drag has gathered (26.4). */
  faces: BuilderFace[] | null
  hoverFace: number
  chosenFaces: number[]
}

const HIT_PX = 6
const DRAG_PX = 3

type Gesture =
  | { kind: 'handles'; target: Target; tool: DrawToolId; start: Vec; startScreen: Vec; base: TracePayload; pen: PenState | null; frozen: Vec | null; last: Vec; at: Vec; dragged: boolean }
  | { kind: 'stroke'; tool: DrawToolId; points: Vec[] }
  | { kind: 'shape'; tool: ShapeToolId; start: Vec; startScreen: Vec; base: TracePayload; dragged: boolean; appearance: Appearance | undefined }
  | { kind: 'build'; erase: boolean }
  | { kind: 'click'; target: Target; tool: DrawToolId }

export class DrawGestures {
  overlay: DrawOverlay = { rubber: null, snap: null, stroke: null, intent: 'none', faces: null, hoverFace: -1, chosenFaces: [] }
  /** The Shape Builder's regions, computed once per selection and content. */
  private facesKey = ''
  readOnly = false
  private gesture: Gesture | null = null

  constructor(readonly editor: TraceEditor) {}

  get active(): boolean {
    return this.gesture !== null
  }

  cancel(): void {
    if (this.gesture?.kind === 'handles' || this.gesture?.kind === 'shape') this.editor.setPreview(null)
    this.gesture = null
    this.overlay = { ...this.overlay, rubber: null, stroke: null, snap: null }
  }

  /* -------------------------------------------------------------- */
  /* What is under the pointer                                      */
  /* -------------------------------------------------------------- */

  private tolerance(): number {
    return HIT_PX / Math.max(this.editor.viewport.scale, 1e-9)
  }

  private editable(id: string): boolean {
    const payload = this.editor.payload
    const entry = this.editor.scene?.get(id)
    // a symbol instance's content is its definition's: it is edited there (26.9)
    if (isInstanceContent(id)) return false
    return !!payload && !!entry && !entry.hidden && !entry.locked && !effectiveFlags(payload.tree, id).locked
  }

  /** Anchors within reach of `p`, nearest first, of the paths `accept` lets through. */
  private anchorsNear(p: Vec, accept: (id: string) => boolean): AnchorRef[] {
    const scene = this.editor.scene
    if (!scene) return []
    const tol = this.tolerance()
    const out: (AnchorRef & { d: number })[] = []
    for (const entry of scene.queryRendered({ x: p.x - tol, y: p.y - tol, width: tol * 2, height: tol * 2 })) {
      const d = entry.object.domain
      if (d.type !== 'trace.path' || !accept(entry.object.id) || !this.editable(entry.object.id)) continue
      d.geometry.subpaths.forEach((sp, si) => {
        for (let i = 0; i < anchorCount(sp); i++) {
          const a = anchorAt(sp, i)
          const w = applyToPoint(entry.world, { x: a.x, y: a.y })
          const dist = Math.hypot(w.x - p.x, w.y - p.y)
          if (dist <= tol) out.push({ pathId: entry.object.id, subpath: si, index: i, point: w, d: dist })
        }
      })
    }
    return out.sort((a, b) => a.d - b.d)
  }

  private openEnd(a: AnchorRef): End | null {
    const payload = this.editor.payload
    const o = payload?.tree.objects[a.pathId]
    if (!o || o.domain.type !== 'trace.path') return null
    const sp = o.domain.geometry.subpaths[a.subpath]
    if (!sp || sp.closed) return null
    if (a.index === 0) return 'start'
    if (a.index === anchorCount(sp) - 1) return 'end'
    return null
  }

  private segmentNear(p: Vec, ids: readonly string[]): Target['segment'] | null {
    const payload = this.editor.payload
    if (!payload) return null
    const tol = this.tolerance()
    let best: (NonNullable<Target['segment']> & { d: number }) | null = null
    for (const id of ids) {
      const o = payload.tree.objects[id]
      if (!o || o.domain.type !== 'trace.path' || !this.editable(id)) continue
      const local = toLocal(payload, id, p)
      const world = worldOf(payload, id)
      o.domain.geometry.subpaths.forEach((sp, si) => {
        const near = nearestOnSubpath(sp, local)
        if (!near) return
        const w = applyToPoint(world, near.point)
        const d = Math.hypot(w.x - p.x, w.y - p.y)
        if (d <= tol && (!best || d < best.d)) best = { pathId: id, subpath: si, seg: near.seg, t: near.t, point: w, d }
      })
    }
    return best
  }

  /** The paths whose drawn area is within reach of `p`. */
  private pathsNear(p: Vec): string[] {
    const scene = this.editor.scene
    if (!scene) return []
    const tol = this.tolerance()
    return scene
      .queryRendered({ x: p.x - tol, y: p.y - tol, width: tol * 2, height: tol * 2 })
      .filter((e) => e.object.domain.type === 'trace.path')
      .map((e) => e.object.id)
  }

  private selectedPaths(): string[] {
    const sel = this.editor.selection
    const payload = this.editor.payload
    if (!payload) return []
    return [...new Set([...sel.objects, ...partOwners(sel)])].filter((id) => payload.tree.objects[id]?.domain.type === 'trace.path')
  }

  /** The first anchor of the path being drawn, in document space. */
  private penFirst(pen: PenState): AnchorRef | null {
    const payload = this.editor.payload
    const o = payload?.tree.objects[pen.pathId]
    if (!payload || !o || o.domain.type !== 'trace.path') return null
    const sp = o.domain.geometry.subpaths[pen.subpath]
    if (!sp || anchorCount(sp) < 2) return null
    const index = pen.end === 'end' ? 0 : anchorCount(sp) - 1
    const a = anchorAt(sp, index)
    return { pathId: pen.pathId, subpath: pen.subpath, index, point: applyToPoint(worldOf(payload, pen.pathId), { x: a.x, y: a.y }) }
  }

  /** The last anchor of the path being drawn — where the next segment starts. */
  penLast(): { point: Vec; out: Vec } | null {
    const pen = this.editor.pen
    const payload = this.editor.shown
    if (!pen || !payload) return null
    const o = payload.tree.objects[pen.pathId]
    if (!o || o.domain.type !== 'trace.path') return null
    const sp = o.domain.geometry.subpaths[pen.subpath]
    if (!sp || !anchorCount(sp)) return null
    const index = pen.end === 'end' ? anchorCount(sp) - 1 : 0
    const a = anchorAt(sp, index)
    const world = worldOf(payload, pen.pathId)
    const rel = pen.end === 'end' ? { x: a.outX, y: a.outY } : { x: a.inX, y: a.inY }
    return {
      point: applyToPoint(world, { x: a.x, y: a.y }),
      out: applyToPoint(world, { x: a.x + rel.x, y: a.y + rel.y }),
    }
  }

  /** What a click at `p` would do with `tool`. */
  target(tool: DrawToolId, p: Vec, input: Pick<PointerInput, 'alt'>): Target {
    if (this.readOnly) return { intent: 'none' }
    const pen = this.editor.pen
    if (tool === 'trace.pencil' || tool === 'trace.knife' || isShapeTool(tool) || tool === 'trace.shapeBuilder') return { intent: 'draw' }
    // Illustrator's Pen family: one thing each, on any path under the pointer
    if (tool === 'trace.addAnchor' || tool === 'trace.deleteAnchor' || tool === 'trace.anchorPoint') {
      if (tool === 'trace.addAnchor') {
        const near = this.pathsNear(p)
        // an anchor already there is not added twice
        if (this.anchorsNear(p, (id) => near.includes(id)).length) return { intent: 'none' }
        const segment = this.segmentNear(p, near)
        return segment ? { intent: 'add', segment } : { intent: 'none' }
      }
      const anchor = this.anchorsNear(p, () => true)[0]
      if (!anchor) return { intent: 'none' }
      return { intent: tool === 'trace.deleteAnchor' ? 'delete' : 'convert', anchor }
    }
    if (tool === 'trace.scissors') {
      const scene = this.editor.scene
      const ids = scene
        ? scene
            .queryRendered({ x: p.x - this.tolerance(), y: p.y - this.tolerance(), width: this.tolerance() * 2, height: this.tolerance() * 2 })
            .map((e) => e.object.id)
        : []
      const segment = this.segmentNear(p, ids)
      return segment ? { intent: 'cut', segment } : { intent: 'none' }
    }
    if (pen) {
      const first = this.penFirst(pen)
      if (first && Math.hypot(first.point.x - p.x, first.point.y - p.y) <= this.tolerance()) return { intent: 'close', anchor: first }
      // the anchor just placed (alt or not, as in the vector editors): a click drops its
      // outgoing handle, a drag pulls a new one — the curve breaks there and drawing goes on
      const last = tool === 'trace.pen' ? this.penLast() : null
      if (last && Math.hypot(last.point.x - p.x, last.point.y - p.y) <= this.tolerance()) {
        return { intent: 'retract', anchor: { pathId: pen.pathId, subpath: pen.subpath, index: -1, point: last.point } }
      }
      if (tool === 'trace.pen') {
        for (const a of this.anchorsNear(p, () => true)) {
          const end = this.openEnd(a)
          if (!end) continue
          const isOwnEnd = a.pathId === pen.pathId && a.subpath === pen.subpath
          if (isOwnEnd) continue
          return { intent: 'join', anchor: a, end }
        }
      }
      return { intent: 'place' }
    }
    const selected = new Set(this.selectedPaths())
    if (tool === 'trace.pen') {
      const mine = this.anchorsNear(p, (id) => selected.has(id))
      if (input.alt && mine.length) return { intent: 'convert', anchor: mine[0] }
      if (mine.length) {
        const end = this.openEnd(mine[0])
        return end ? { intent: 'continue', anchor: mine[0], end } : { intent: 'delete', anchor: mine[0] }
      }
    }
    for (const a of this.anchorsNear(p, () => true)) {
      const end = this.openEnd(a)
      if (end) return { intent: 'continue', anchor: a, end }
    }
    if (tool === 'trace.pen') {
      const segment = this.segmentNear(p, [...selected])
      if (segment) return { intent: 'add', segment }
    }
    return { intent: 'new' }
  }

  /** The Shape Builder's regions for the current selection, recomputed only when it or the document changes. */
  builderFaces(): BuilderFace[] {
    const editor = this.editor
    const key = `${editor.contentVersion}:${editor.selectionVersion}`
    if (key !== this.facesKey || !this.overlay.faces) {
      this.facesKey = key
      this.overlay = { ...this.overlay, faces: editor.payload ? builderFaces(editor.payload, editor.selection).faces : [] }
    }
    return this.overlay.faces!
  }

  /** Update the intent and the rubber band as the pointer moves with no button down. */
  hover(tool: DrawToolId, input: PointerInput): boolean {
    if (this.gesture) return false
    if (tool === 'trace.shapeBuilder') {
      const face = faceAt(this.builderFaces(), this.editor.toDocument(input.x, input.y))
      const changed = face !== this.overlay.hoverFace
      this.overlay = { ...this.overlay, hoverFace: face, intent: 'draw' }
      return changed
    }
    const raw = this.editor.toDocument(input.x, input.y)
    const target = this.target(tool, raw, input)
    let rubber: Cubic | null = null
    let snap: PointSnap | null = null
    const last = this.penLast()
    if (last && (target.intent === 'place' || target.intent === 'close' || target.intent === 'join')) {
      const at = target.anchor?.point ?? this.snapPoint(raw, input).point
      snap = target.anchor ? null : this.snapPoint(raw, input).snap
      rubber = cubic(last.point, last.out, at, at)
    }
    const changed =
      target.intent !== this.overlay.intent || rubber !== this.overlay.rubber || snap?.kind !== this.overlay.snap?.kind
    this.overlay = { ...this.overlay, intent: target.intent, rubber, snap }
    return changed || !!rubber
  }

  private snapPoint(p: Vec, input: Pick<PointerInput, 'mod'>) {
    const scene = this.editor.scene
    if (!scene) return { point: p, snap: null }
    const last = this.penLast()
    return snapDrawingPoint({
      scene,
      scale: this.editor.viewport.scale,
      p,
      from: last?.point ?? null,
      pixelGrid: this.editor.preferences.pixelGrid,
      options: this.editor.snapOptions(),
      disabled: snapSuspended(input),
    })
  }

  /** Constrain `p` to 45° steps from `from`, by projection (shift). */
  private constrain(from: Vec, p: Vec): Vec {
    const dx = p.x - from.x
    const dy = p.y - from.y
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4)
    const ux = Math.round(Math.cos(angle) * 1e12) / 1e12
    const uy = Math.round(Math.sin(angle) * 1e12) / 1e12
    const along = dx * ux + dy * uy
    return { x: from.x + along * ux, y: from.y + along * uy }
  }

  /* -------------------------------------------------------------- */
  /* Pointer                                                        */
  /* -------------------------------------------------------------- */

  pointer(tool: DrawToolId, input: PointerInput): boolean {
    switch (input.phase) {
      case 'down':
        return this.down(tool, input)
      case 'move':
        return this.gesture ? this.move(input) : this.hover(tool, input)
      case 'up':
        return this.up(input)
      case 'cancel':
        this.cancel()
        return true
    }
  }

  private down(tool: DrawToolId, input: PointerInput): boolean {
    const editor = this.editor
    const payload = editor.payload
    if (!payload || this.readOnly) return false
    const raw = editor.toDocument(input.x, input.y)
    const target = this.target(tool, raw, input)
    if (isShapeTool(tool)) {
      const s = this.snapPoint(raw, input)
      // one appearance for the preview and the result, so the shape does not change paint when released
      const appearance = this.editor.currentAppearance ? this.editor.newAppearance() : undefined
      this.gesture = { kind: 'shape', tool, start: s.point, startScreen: { x: input.x, y: input.y }, base: payload, dragged: false, appearance }
      return true
    }
    if (tool === 'trace.shapeBuilder') {
      const face = faceAt(this.builderFaces(), raw)
      if (face < 0) return false
      this.gesture = { kind: 'build', erase: !!input.alt }
      this.overlay = { ...this.overlay, chosenFaces: [face], hoverFace: face }
      return true
    }
    if (tool === 'trace.pencil' || tool === 'trace.knife') {
      const s = this.snapPoint(raw, input)
      this.gesture = { kind: 'stroke', tool, points: [tool === 'trace.pencil' ? s.point : raw] }
      this.overlay = { ...this.overlay, stroke: [raw.x, raw.y], rubber: null }
      return true
    }
    if (target.intent === 'cut' || target.intent === 'add' || target.intent === 'delete' || target.intent === 'join') {
      this.gesture = { kind: 'click', target, tool }
      return true
    }
    if (target.intent === 'none') return false
    let at = target.anchor?.point ?? this.snapPoint(raw, input).point
    const last = this.penLast()
    if (input.shift && last && target.intent === 'place') at = this.constrain(last.point, at)
    this.gesture = {
      kind: 'handles',
      target,
      tool,
      start: at,
      startScreen: { x: input.x, y: input.y },
      base: payload,
      pen: editor.pen,
      frozen: null,
      last: raw,
      at,
      dragged: false,
    }
    this.overlay = { ...this.overlay, rubber: null }
    this.previewHandles(null, input)
    return true
  }

  private move(input: PointerInput): boolean {
    const g = this.gesture!
    const editor = this.editor
    const raw = editor.toDocument(input.x, input.y)
    if (g.kind === 'stroke') {
      const pts = g.points
      const prev = pts[pts.length - 1]
      const s = toScreen(editor.viewport, prev)
      const now = toScreen(editor.viewport, raw)
      if (Math.hypot(now.x - s.x, now.y - s.y) < 1) return false
      pts.push(raw)
      this.overlay = { ...this.overlay, stroke: pts.flatMap((p) => [p.x, p.y]) }
      return true
    }
    if (g.kind === 'click') return false
    if (g.kind === 'build') {
      // a drag gathers every region it passes over
      const face = faceAt(this.overlay.faces ?? [], raw)
      if (face < 0 || this.overlay.chosenFaces.includes(face)) return false
      this.overlay = { ...this.overlay, chosenFaces: [...this.overlay.chosenFaces, face], hoverFace: face }
      return true
    }
    if (g.kind === 'shape') {
      if (!g.dragged && Math.hypot(input.x - g.startScreen.x, input.y - g.startScreen.y) < DRAG_PX) return false
      g.dragged = true
      const end = this.snapPoint(raw, input).point
      const edit = createShape(g.base, editor.selection, SHAPE_OF[g.tool], g.start, end, input, editor.text.shape.names[SHAPE_OF[g.tool]], g.appearance)
      if (edit.patch) editor.setPreview({ ...applyTracePatchStep(g.base, edit.patch, { preview: true }), revision: g.base.revision + 1 })
      return true
    }
    if (!g.dragged && Math.hypot(input.x - g.startScreen.x, input.y - g.startScreen.y) < DRAG_PX) return false
    g.dragged = true
    if (input.space) {
      // space repositions the anchor being placed, handles and all
      g.at = { x: g.at.x + raw.x - g.last.x, y: g.at.y + raw.y - g.last.y }
      g.start = { x: g.start.x + raw.x - g.last.x, y: g.start.y + raw.y - g.last.y }
    }
    g.last = raw
    let d = { x: raw.x - g.start.x, y: raw.y - g.start.y }
    if (input.shift) {
      const c = this.constrain({ x: 0, y: 0 }, d)
      d = c
    }
    if (input.alt && !g.frozen && (g.target.intent === 'place' || g.target.intent === 'new' || g.target.intent === 'close')) {
      // the incoming handle stays where it is now; only the outgoing one follows
      g.frozen = { x: -d.x, y: -d.y }
    }
    this.previewHandles(d, input)
    return true
  }

  /** Show what the gesture would commit with drag `d`, and remember it. */
  private previewHandles(d: Vec | null, input: PointerInput): void {
    const g = this.gesture
    if (!g || g.kind !== 'handles') return
    const edit = this.editFor(g, d, input)
    const editor = this.editor
    if (edit.patch) {
      const shown = applyTracePatchStep(g.base, edit.patch, { preview: true })
      editor.setPreview({ ...shown, revision: g.base.revision + 1 }, edit.selection ?? null)
    } else editor.setPreview(null)
  }

  private editFor(g: Extract<Gesture, { kind: 'handles' }>, d: Vec | null, input: Pick<PointerInput, 'alt'>): Edit & { pen?: PenState | null } {
    const payload = g.base
    const text = this.editor.text
    const drag = d && (d.x !== 0 || d.y !== 0) ? d : null
    switch (g.target.intent) {
      case 'new':
        if (g.tool === 'trace.curvature') {
          // the first Curvature point is smooth, so closing the loop rounds it too
          const at = drag ? { x: g.at.x + drag.x, y: g.at.y + drag.y } : g.at
          return startPath(payload, this.editor.selection, at, text.doc.path, null, input.alt ? 'c' : 's', this.editor.newAppearance(drawnAppearance))
        }
        return startPath(payload, this.editor.selection, g.at, text.doc.path, drag, undefined, this.editor.newAppearance(drawnAppearance))
      case 'place': {
        const pen = g.pen!
        if (g.tool === 'trace.curvature') {
          // a drag moves the point being placed before it lands
          const at = drag ? { x: g.at.x + drag.x, y: g.at.y + drag.y } : g.at
          return placeCurvePoint(payload, pen, at, !!input.alt)
        }
        return placeAnchor(payload, pen, g.at, { out: drag, inFrozen: g.frozen })
      }
      case 'close':
        if (g.tool === 'trace.curvature') return closeCurve(payload, g.pen!)
        return closePath(payload, g.pen!, drag, !!g.frozen)
      case 'retract':
        // the outgoing handle alone: the incoming one, and so the curve drawn into the anchor, stays
        return setPenOutHandle(payload, g.pen!, drag)
      case 'continue': {
        const a = g.target.anchor!
        return continuePath(payload, a.pathId, a.subpath, g.target.end!, drag)
      }
      case 'convert': {
        const a = g.target.anchor!
        const parts = { [a.pathId]: [{ kind: 'anchor' as const, subpath: a.subpath, index: a.index }] }
        if (!drag) {
          const o = payload.tree.objects[a.pathId]
          const sp = o?.domain.type === 'trace.path' ? o.domain.geometry.subpaths[a.subpath] : null
          const an = sp ? anchorAt(sp, a.index) : null
          const hasHandles = !!an && (an.inX !== 0 || an.inY !== 0 || an.outX !== 0 || an.outY !== 0)
          return convertAnchors(payload, parts, hasHandles ? 'c' : 's')
        }
        // a drag pulls a fresh pair of mirrored handles out of the anchor
        const o = payload.tree.objects[a.pathId]
        if (!o || o.domain.type !== 'trace.path') return { patch: null }
        const local = toLocal(payload, a.pathId, { x: a.point.x + drag.x, y: a.point.y + drag.y })
        const sp = o.domain.geometry.subpaths[a.subpath]
        const an = anchorAt(sp, a.index)
        const rel = { x: local.x - an.x, y: local.y - an.y }
        const pts = sp.pts.slice()
        const off = a.index * 6
        pts[off + 2] = -rel.x
        pts[off + 3] = -rel.y
        pts[off + 4] = rel.x
        pts[off + 5] = rel.y
        const kinds = sp.kinds.slice(0, a.index) + 'm' + sp.kinds.slice(a.index + 1)
        const subpaths = [...o.domain.geometry.subpaths]
        subpaths[a.subpath] = { closed: sp.closed, pts, kinds }
        return { patch: { op: 'setDomain', entries: [{ id: a.pathId, domain: { ...o.domain, geometry: { subpaths } } }] } }
      }
      default:
        return { patch: null }
    }
  }

  private up(input: PointerInput): boolean {
    const g = this.gesture
    this.gesture = null
    const editor = this.editor
    const payload = editor.payload
    const h = editor.text.history
    this.overlay = { ...this.overlay, stroke: null }
    if (!g || !payload) return false
    if (g.kind === 'shape') {
      const end = g.dragged ? this.snapPoint(editor.toDocument(input.x, input.y), input).point : null
      const kind = SHAPE_OF[g.tool]
      const ok = editor.applyEdit(createShape(payload, editor.selection, kind, g.start, end, input, editor.text.shape.names[kind], g.appearance), h.shape)
      if (!ok) editor.setPreview(null)
      return true
    }
    if (g.kind === 'build') {
      const chosen = this.overlay.chosenFaces
      this.overlay = { ...this.overlay, chosenFaces: [] }
      editor.applyEdit(buildShapes(payload, editor.selection, chosen, g.erase, { path: editor.text.doc.path }), h.shapeBuilder)
      return true
    }
    if (g.kind === 'stroke') {
      const scale = editor.viewport.scale
      if (g.tool === 'trace.pencil') {
        const edit = pencilPath(payload, editor.selection, g.points, editor.preferences.pencilTolerance / scale, 10 / scale, editor.text.doc.path, editor.newAppearance(drawnAppearance))
        editor.applyEdit(edit, h.pencil)
      } else {
        const xs = g.points.map((p) => p.x)
        const ys = g.points.map((p) => p.y)
        const box = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }
        const ids = editor.scene!.queryRendered(box).filter((e) => this.editable(e.object.id)).map((e) => e.object.id)
        editor.applyEdit(knifeCut(payload, g.points, ids, editor.text.doc.path), h.knife)
      }
      return true
    }
    if (g.kind === 'click') {
      const t = g.target
      if (t.intent === 'cut' && t.segment) {
        const s = t.segment
        editor.applyEdit(cutAt(payload, s.pathId, s.subpath, s.seg, s.t, editor.text.doc.path), h.cut)
      } else if (t.intent === 'add' && t.segment) {
        const s = t.segment
        editor.applyEdit(addAnchor(payload, s.pathId, s.subpath, s.seg, s.t), h.addAnchor)
      } else if (t.intent === 'delete' && t.anchor) {
        const a = t.anchor
        editor.applyEdit(deleteAnchors(payload, { [a.pathId]: [{ kind: 'anchor', subpath: a.subpath, index: a.index }] }), h.deleteAnchor)
      } else if (t.intent === 'join' && t.anchor && editor.pen) {
        const done = editor.applyEdit(joinPath(payload, editor.pen, t.anchor.pathId, t.anchor.subpath, t.end!), h.join)
        if (done) editor.setPen(null)
      }
      return true
    }
    // handles: commit what the last frame showed
    const d = g.dragged ? { x: g.last.x - g.start.x, y: g.last.y - g.start.y } : null
    const drag = d && input.shift ? this.constrain({ x: 0, y: 0 }, d) : d
    const edit = this.editFor(g, drag, input)
    const label =
      g.target.intent === 'close'
        ? h.close
        : g.target.intent === 'retract'
          ? h.breakHandle
          : g.target.intent === 'convert'
          ? h.convertAnchor
          : g.target.intent === 'continue'
            ? h.pen
            : h.pen
    if (g.target.intent === 'retract' && !edit.patch) {
      // nothing to drop: the anchor was a corner already, and drawing goes on from it
      editor.setPreview(null)
      return true
    }
    if (g.target.intent === 'continue' && !edit.patch) {
      // continuing without a drag changes nothing yet: the next anchor will
      editor.setPreview(null)
      editor.setPen(edit.pen ?? null)
      if (edit.selection) editor.setSelection(edit.selection)
      return true
    }
    const ok = editor.applyEdit(edit, label)
    if (!ok) editor.setPreview(null)
    if (g.target.intent === 'close') editor.setPen(null)
    else if (edit.pen !== undefined) editor.setPen(ok ? edit.pen : editor.pen)
    return true
  }

  /* -------------------------------------------------------------- */
  /* Keyboard                                                       */
  /* -------------------------------------------------------------- */

  /**
   * The Pen from the keyboard (26.3): place an anchor at the keyboard point —
   * starting a path if none is being drawn — or close the path being drawn.
   */
  /** A live shape of the default size at the keyboard point (26.4). */
  shapeAtKeyboard(tool: ShapeToolId): boolean {
    const editor = this.editor
    const payload = editor.payload
    const at = editor.keyboardCursor
    if (!payload || !at || this.readOnly) return false
    const kind = SHAPE_OF[tool]
    return editor.applyEdit(createShape(payload, editor.selection, kind, at, null, {}, editor.text.shape.names[kind], editor.currentAppearance ? editor.newAppearance() : undefined), editor.text.history.shape)
  }

  placeAtKeyboard(tool: 'trace.pen' | 'trace.curvature', close: boolean, corner: boolean): boolean {
    const editor = this.editor
    const payload = editor.payload
    const at = editor.keyboardCursor
    if (!payload || !at || this.readOnly) return false
    const h = editor.text.history
    const pen = editor.pen
    if (close) {
      if (!pen) return false
      const edit = tool === 'trace.curvature' ? closeCurve(payload, pen) : closePath(payload, pen)
      const ok = editor.applyEdit(edit, h.close)
      if (ok) editor.setPen(null)
      return ok
    }
    if (!pen) {
      const edit = startPath(payload, editor.selection, at, editor.text.doc.path, null, tool === 'trace.curvature' && !corner ? 's' : 'c', editor.newAppearance(drawnAppearance))
      const ok = editor.applyEdit(edit, h.pen)
      if (ok) editor.setPen(edit.pen)
      return ok
    }
    const edit = tool === 'trace.curvature' ? placeCurvePoint(payload, pen, at, corner) : placeAnchor(payload, pen, at, {})
    const ok = editor.applyEdit(edit, h.pen)
    if (ok) editor.setPen(edit.pen)
    return ok
  }
}

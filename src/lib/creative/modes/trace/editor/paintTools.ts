import { applyToPoint, invert, type Matrix } from '../../../object/transform'
import { childrenOf, worldTransform } from '../../../object/tree'
import { viewMatrix } from '../../../shell/viewport'
import { toCss } from '../../../services/color'
import type { Gradient, GradientStop } from '../../../services/gradients'
import { sampleFreeform, sampleGradient } from '../../../services/gradients'
import type { Vec } from '../geometry/vec'
import { gradientPaint, solid } from '../model/appearance'
import { isCompoundShape, painted } from '../model/compound'
import { hitTestTop } from '../render/hitTest'
import { defaultCross, paintBox, unitToLocal } from '../render/paint'
import type { GradientPaint, Paint, TraceObject, TracePayload, UnitPoint } from '../model/types'
import type { TraceEditor } from './editor'
import type { PointerInput } from './gestures'
import {
  appearanceAt,
  applyAppearance,
  paintTargets,
  sampleColorAt,
  setSlotPaint,
  slotIndex,
  type PaintSlot,
} from './paint'

/**
 * The paint tools on the canvas (26.5): the Gradient tool and the shared
 * Eyedropper.
 *
 * ## The Gradient tool works in the object's own space
 *
 * A gradient's handles are stored in the unit square of the object's paint box
 * (`model/types.ts`), so dragging one means taking the pointer back through
 * the object's world transform and its box. That is the whole of "on-canvas
 * gradient editing works at any object transform": the annotator is drawn
 * forwards through the same two maps it is edited backwards through, so a
 * rotated, sheared or mirrored object's gradient is edited exactly where it is
 * drawn.
 *
 * Drag on the canvas to lay a new axis over every selected object; drag the
 * origin, the end, the second axis of a radial or conic gradient, or a stop
 * along the axis; click the axis to add a stop; drag a stop well off the axis
 * to remove it. The Gradient panel does all of it with the keyboard.
 *
 * ## The Eyedropper is the suite's
 *
 * 25.3 registered it with one interaction contract for every environment:
 * click samples the colour under the pointer into the fill, a drag samples
 * continuously, alt samples into the stroke. Trace keeps that contract as it
 * is — the colour is what is *shown* there, composited, measured by the same
 * rasteriser the fixtures use — and adds one option beside it, in the context
 * bar, that takes the object's whole appearance instead.
 */

export type PaintToolId = 'eyedropper' | 'trace.gradient'

export function isPaintTool(id: string): id is PaintToolId {
  return id === 'eyedropper' || id === 'trace.gradient'
}

/** Screen pixels. */
const HANDLE_PX = 7
const STOP_PX = 6
const AXIS_PX = 5
const REMOVE_PX = 40
const DRAG_PX = 3

/** Where a paint lives and the space it is drawn in: the path that owns it, and the box and world of what is painted. */
export interface PaintHost {
  /** The path whose appearance holds the paint. */
  owner: string
  /** Paint box → document. */
  toDocument: Matrix
  /** Document → paint box's own space (before the box). */
  local: Matrix
  box: Matrix
}

/**
 * The paint host of a selected object: a path paints in its own box; a
 * compound shape paints its result in the result's box, with its topmost
 * operand's paint.
 */
export function paintHost(payload: TracePayload, id: string): PaintHost | null {
  const o = payload.tree.objects[id]
  if (!o) return null
  let owner: TraceObject | undefined = o
  if (isCompoundShape(o)) {
    owner = [...childrenOf(payload.tree, o.id)].reverse().find((c) => c.domain.type === 'trace.path')
  }
  if (!owner || owner.domain.type !== 'trace.path') return null
  const p = painted(payload.tree, o)
  if (!p || !p.geometry.subpaths.length) return null
  const world = worldTransform(payload.tree, o.id)
  const local = invert(world)
  if (!local) return null
  const box = paintBox(p.geometry)
  return { owner: owner.id, toDocument: world, local, box }
}

export interface Annotator {
  id: string
  owner: string
  shape: Gradient['kind']
  /** Document space. */
  origin: Vec
  end: Vec
  cross: Vec
  stops: { offset: number; at: Vec; css: string }[]
  /** A freeform gradient's colour points, in document space. */
  points: { at: Vec; css: string }[]
}

function slotPaint(payload: TracePayload, owner: string, slot: PaintSlot): Paint | null {
  const o = payload.tree.objects[owner]
  if (!o || o.domain.type !== 'trace.path') return null
  const i = slotIndex(o.domain.appearance, slot)
  return i >= 0 ? o.domain.appearance.items[i].paint : null
}

/** The annotators of the selection's gradients in the focused slot, in document space. */
export function annotators(payload: TracePayload, ids: readonly string[], slot: PaintSlot): Annotator[] {
  const out: Annotator[] = []
  for (const id of ids) {
    const host = paintHost(payload, id)
    if (!host) continue
    const paint = slotPaint(payload, host.owner, slot)
    if (paint?.type !== 'gradient') continue
    const doc = (u: UnitPoint) => applyToPoint(host.toDocument, unitToLocal(host.box, u))
    const origin = doc(paint.origin)
    const end = doc(paint.end)
    const crossLocal = paint.cross ? unitToLocal(host.box, paint.cross) : defaultCross(host.box, paint)
    const cross = applyToPoint(host.toDocument, crossLocal)
    const stops =
      paint.gradient.kind === 'freeform'
        ? []
        : paint.gradient.stops.map((s) => ({
            offset: s.offset,
            at: { x: origin.x + (end.x - origin.x) * s.offset, y: origin.y + (end.y - origin.y) * s.offset },
            css: safeCss(s.color),
          }))
    const points = (paint.gradient.kind === 'freeform' ? (paint.gradient.points ?? []) : []).map((p) => ({ at: doc(p), css: safeCss(p.color) }))
    out.push({ id, owner: host.owner, shape: paint.gradient.kind, origin, end, cross, stops, points })
  }
  return out
}

function safeCss(color: GradientStop['color']): string {
  try {
    return toCss(color)
  } catch {
    return 'transparent'
  }
}

/** A document point in the unit square of a paint host. */
export function toUnit(host: PaintHost, p: Vec): UnitPoint {
  const local = applyToPoint(host.local, p)
  const inv = invert(host.box)
  return inv ? applyToPoint(inv, local) : { x: 0, y: 0 }
}

type Handle = { kind: 'origin' | 'end' | 'cross' } | { kind: 'stop'; index: number } | { kind: 'point'; index: number }

type Gesture =
  | { kind: 'axis'; start: Vec; startScreen: Vec; moved: boolean }
  | { kind: 'handle'; annotator: Annotator; handle: Handle; startScreen: Vec; moved: boolean; remove: boolean }
  | { kind: 'sample'; slot: PaintSlot; moved: boolean }

export interface PaintOverlay {
  annotators: Annotator[]
  /** A new axis being dragged, in document space. */
  axis: { from: Vec; to: Vec } | null
  /** A stop about to be removed, for the overlay to show crossed out. */
  removing: { annotator: string; index: number } | null
}

export class PaintGestures {
  overlay: PaintOverlay = { annotators: [], axis: null, removing: null }
  readOnly = false
  private gesture: Gesture | null = null

  constructor(readonly editor: TraceEditor) {}

  get active(): boolean {
    return this.gesture !== null
  }

  cancel(): void {
    if (this.gesture) this.editor.previewPatch(null)
    this.gesture = null
    this.overlay = { ...this.overlay, axis: null, removing: null }
  }

  /** Recompute the annotators from the document shown — after any change. */
  refresh(): void {
    const payload = this.editor.shown
    this.overlay = {
      ...this.overlay,
      annotators: payload ? annotators(payload, this.editor.selection.objects, this.editor.paintSlot) : [],
    }
  }

  private screen(p: Vec): Vec {
    return applyToPoint(viewMatrix(this.editor.viewport), p)
  }

  private handleAt(x: number, y: number): { annotator: Annotator; handle: Handle } | null {
    const near = (p: Vec, r: number) => {
      const s = this.screen(p)
      return Math.hypot(s.x - x, s.y - y) <= r
    }
    // the ends first: the first and last stops usually sit on them, and moving
    // the gradient is what a drag there means; those stops move in the panel
    for (const a of [...this.overlay.annotators].reverse()) {
      if (a.shape === 'freeform') {
        // a freeform gradient has no axis: its handles are its colour points
        for (let i = a.points.length - 1; i >= 0; i--) if (near(a.points[i].at, HANDLE_PX)) return { annotator: a, handle: { kind: 'point', index: i } }
        continue
      }
      if (near(a.end, HANDLE_PX)) return { annotator: a, handle: { kind: 'end' } }
      if (near(a.origin, HANDLE_PX)) return { annotator: a, handle: { kind: 'origin' } }
      if (a.shape !== 'linear' && near(a.cross, HANDLE_PX)) return { annotator: a, handle: { kind: 'cross' } }
      for (let i = a.stops.length - 1; i >= 0; i--) if (near(a.stops[i].at, STOP_PX)) return { annotator: a, handle: { kind: 'stop', index: i } }
    }
    return null
  }

  /** Where along an annotator's axis a screen point projects, and how far off it it is. */
  private project(a: Annotator, x: number, y: number): { t: number; off: number } {
    const o = this.screen(a.origin)
    const e = this.screen(a.end)
    const dx = e.x - o.x
    const dy = e.y - o.y
    const len2 = dx * dx + dy * dy || 1
    const t = ((x - o.x) * dx + (y - o.y) * dy) / len2
    const px = o.x + dx * t
    const py = o.y + dy * t
    return { t, off: Math.hypot(x - px, y - py) }
  }

  /** The cursor over `(x, y)`: a handle's grab, or the tool's own. */
  cursorAt(tool: string, x: number, y: number): string | null {
    if (tool !== 'trace.gradient') return null
    return this.handleAt(x, y) ? 'grab' : null
  }

  pointer(tool: PaintToolId, input: PointerInput): boolean {
    if (this.readOnly) return false
    if (tool === 'eyedropper') return this.eyedropper(input)
    return this.gradientTool(input)
  }

  /* -------------------------------------------------------------- */
  /* The Eyedropper                                                 */
  /* -------------------------------------------------------------- */

  private eyedropper(input: PointerInput): boolean {
    const editor = this.editor
    if (input.phase === 'down') {
      this.gesture = { kind: 'sample', slot: input.alt ? 'stroke' : 'fill', moved: false }
      this.sample(input, false)
      return true
    }
    const g = this.gesture
    if (!g || g.kind !== 'sample') return false
    if (input.phase === 'move') {
      g.moved = true
      this.sample(input, false)
      return true
    }
    if (input.phase === 'up') {
      this.sample(input, true)
      this.gesture = null
      return true
    }
    editor.previewPatch(null)
    this.gesture = null
    return true
  }

  /** Sample under the pointer into the targets — previewed while dragging, committed on release. */
  private sample(input: PointerInput, commit: boolean): void {
    const editor = this.editor
    const payload = editor.payload
    const scene = editor.scene
    const g = this.gesture
    if (!payload || !scene || !g || g.kind !== 'sample') return
    const p = editor.toDocument(input.x, input.y)
    const targets = paintTargets(payload, editor.selection)
    if (editor.preferences.eyedropper === 'appearance') {
      const hit = hitTestTop(payload, scene, p, { scale: editor.viewport.scale })
      const source = hit && !targets.includes(hit.id) ? appearanceAt(payload, hit.id) : null
      if (!source) return
      if (!targets.length) {
        if (commit) editor.setCurrentAppearance(source)
        return
      }
      const edit = applyAppearance(payload, targets, source)
      if (commit) editor.applyPaint(edit, editor.text.paint.history.eyedropper)
      else editor.previewPatch(edit.patch)
      return
    }
    const color = sampleColorAt(payload, scene, p, editor.viewport.scale, editor.paintContext())
    if (!color) return
    if (!targets.length) {
      // nothing selected: the sample becomes the current fill or stroke
      if (commit) {
        const current = editor.newAppearance()
        const i = slotIndex(current, g.slot)
        if (i >= 0) current.items[i] = { ...current.items[i], paint: solid(color) }
        editor.setCurrentAppearance(current)
      }
      return
    }
    const edit = setSlotPaint(payload, targets, g.slot, solid(color))
    if (commit) editor.applyPaint(edit, editor.text.paint.history.eyedropper)
    else editor.previewPatch(edit.patch)
  }

  /* -------------------------------------------------------------- */
  /* The Gradient tool                                              */
  /* -------------------------------------------------------------- */

  private gradientTool(input: PointerInput): boolean {
    const editor = this.editor
    const payload = editor.payload
    if (!payload) return false
    const g = this.gesture
    if (input.phase === 'down') {
      this.refresh()
      const hit = this.handleAt(input.x, input.y)
      if (hit) {
        if (hit.handle.kind === 'stop' || hit.handle.kind === 'point') editor.setGradientStop(hit.handle.index)
        this.gesture = { kind: 'handle', annotator: hit.annotator, handle: hit.handle, startScreen: { x: input.x, y: input.y }, moved: false, remove: false }
        return true
      }
      // on an axis, between stops: a new stop there
      for (const a of this.overlay.annotators) {
        if (a.shape === 'freeform') continue
        const { t, off } = this.project(a, input.x, input.y)
        if (off <= AXIS_PX && t > 0 && t < 1) {
          this.addStop(a, t)
          return true
        }
      }
      const start = editor.toDocument(input.x, input.y)
      this.gesture = { kind: 'axis', start, startScreen: { x: input.x, y: input.y }, moved: false }
      return true
    }
    if (!g || g.kind === 'sample') return false
    if (input.phase === 'cancel') {
      this.cancel()
      return true
    }
    if (Math.hypot(input.x - g.startScreen.x, input.y - g.startScreen.y) > DRAG_PX) g.moved = true
    const p = editor.toDocument(input.x, input.y)
    if (g.kind === 'axis') {
      const to = input.shift ? constrain(g.start, p) : p
      this.overlay = { ...this.overlay, axis: g.moved ? { from: g.start, to } : null }
      if (input.phase === 'up') {
        this.gesture = null
        this.overlay = { ...this.overlay, axis: null }
        if (g.moved) this.layAxis(g.start, to)
        else this.addPoint(g.start)
        this.refresh()
      }
      return true
    }
    // a handle
    const patch = this.handlePatch(g.annotator, g.handle, p, input)
    if (g.handle.kind === 'stop') {
      const { off } = this.project(g.annotator, input.x, input.y)
      g.remove = off > REMOVE_PX && g.annotator.stops.length > 2
      this.overlay = { ...this.overlay, removing: g.remove ? { annotator: g.annotator.id, index: g.handle.index } : null }
    }
    if (input.phase === 'move') {
      if (g.moved) editor.previewPatch(g.remove ? this.removeStopPatch(g.annotator, (g.handle as { index: number }).index) : patch)
      this.refreshFrom()
      return true
    }
    this.gesture = null
    this.overlay = { ...this.overlay, removing: null }
    if (!g.moved) {
      editor.previewPatch(null)
      return true
    }
    const text = editor.text.paint.history
    if (g.remove && g.handle.kind === 'stop') {
      editor.setGradientStop(null)
      editor.applyPaint({ patch: this.removeStopPatch(g.annotator, g.handle.index) }, text.removeStop)
    } else editor.applyPaint({ patch }, g.handle.kind === 'stop' || g.handle.kind === 'point' ? text.moveStop : text.gradient)
    this.refresh()
    return true
  }

  /** Recompute annotators from the preview, so handles follow the pointer during a drag. */
  private refreshFrom(): void {
    this.refresh()
  }

  private withGradient(owner: string, change: (p: GradientPaint) => GradientPaint) {
    const payload = this.editor.payload!
    return setSlotPaint(payload, [owner], this.editor.paintSlot, (current) => (current?.type === 'gradient' ? change(current) : null)).patch
  }

  private handlePatch(a: Annotator, handle: Handle, p: Vec, input: PointerInput) {
    const payload = this.editor.payload!
    const host = paintHost(payload, a.id)
    if (!host) return null
    if (handle.kind === 'point') {
      const u = toUnit(host, p)
      return this.withGradient(host.owner, (paint) => ({
        ...paint,
        gradient: { ...paint.gradient, points: (paint.gradient.points ?? []).map((pt, i) => (i === handle.index ? { ...pt, x: u.x, y: u.y } : pt)) },
      }))
    }
    if (handle.kind === 'stop') {
      const { t } = this.project(a, this.screen(p).x, this.screen(p).y)
      const offset = Math.min(1, Math.max(0, t))
      return this.withGradient(host.owner, (paint) => ({
        ...paint,
        gradient: { ...paint.gradient, stops: paint.gradient.stops.map((s, i) => (i === handle.index ? { ...s, offset } : s)) },
      }))
    }
    let target = p
    if (input.shift && handle.kind !== 'cross') target = constrain(handle.kind === 'end' ? a.origin : a.end, p)
    const u = toUnit(host, target)
    return this.withGradient(host.owner, (paint) => {
      if (handle.kind === 'cross') return { ...paint, cross: u }
      if (handle.kind === 'origin') {
        // moving the origin carries the second axis with it
        const shift = { x: u.x - paint.origin.x, y: u.y - paint.origin.y }
        return { ...paint, origin: u, ...(paint.cross ? { cross: { x: paint.cross.x + shift.x, y: paint.cross.y + shift.y } } : {}) }
      }
      return { ...paint, end: u }
    })
  }

  private removeStopPatch(a: Annotator, index: number) {
    const host = paintHost(this.editor.payload!, a.id)
    if (!host) return null
    return this.withGradient(host.owner, (paint) => ({
      ...paint,
      gradient: { ...paint.gradient, stops: paint.gradient.stops.filter((_, i) => i !== index) },
    }))
  }

  /**
   * A click inside an object with a freeform gradient adds a colour point
   * there, in the colour the gradient already has at that place — so adding
   * one changes nothing until it is recoloured.
   */
  private addPoint(p: Vec): void {
    const editor = this.editor
    const payload = editor.payload
    if (!payload) return
    for (const a of this.overlay.annotators) {
      if (a.shape !== 'freeform') continue
      const host = paintHost(payload, a.id)
      if (!host) continue
      const u = toUnit(host, p)
      if (u.x < 0 || u.x > 1 || u.y < 0 || u.y > 1) continue
      let index = 0
      const patch = this.withGradient(host.owner, (paint) => {
        const points = paint.gradient.points ?? []
        let color = points[0]?.color
        try {
          color = sampleFreeform(paint.gradient, u.x, u.y)
        } catch {
          // no points yet: the stop colour below
        }
        const next = [...points, { x: u.x, y: u.y, color: color ?? paint.gradient.stops[0]?.color ?? { space: 'srgb' as const, components: [1, 1, 1], alpha: 1 } }]
        index = next.length - 1
        return { ...paint, gradient: { ...paint.gradient, points: next } }
      })
      if (editor.applyPaint({ patch }, editor.text.paint.history.addStop)) editor.setGradientStop(index)
      return
    }
  }

  private addStop(a: Annotator, t: number): void {
    const editor = this.editor
    const host = paintHost(editor.payload!, a.id)
    if (!host) return
    let index = 0
    const patch = this.withGradient(host.owner, (paint) => {
      const color = sampleGradient(paint.gradient, t)
      const stops = [...paint.gradient.stops, { offset: t, color }].sort((x, y) => x.offset - y.offset)
      index = stops.findIndex((s) => s.offset === t)
      return { ...paint, gradient: { ...paint.gradient, stops } }
    })
    if (editor.applyPaint({ patch }, editor.text.paint.history.addStop)) editor.setGradientStop(index)
    this.refresh()
  }

  /**
   * A new axis over every target: each object's gradient runs from `from` to
   * `to` where they fall on it. A target without a gradient in the focused
   * slot gets one, from its colour to white — the tool's job is to make
   * gradients, and doing nothing on a solid fill would be a dead end.
   */
  private layAxis(from: Vec, to: Vec): void {
    const editor = this.editor
    const payload = editor.payload
    if (!payload) return
    const ids = paintTargets(payload, editor.selection)
    const hosts = editor.selection.objects.map((id) => paintHost(payload, id)).filter((h): h is PaintHost => !!h)
    const byOwner = new Map(hosts.map((h) => [h.owner, h]))
    const edit = setSlotPaint(payload, ids, editor.paintSlot, (current, o) => {
      const host = byOwner.get(o.id) ?? paintHost(payload, o.id)
      if (!host) return null
      const origin = toUnit(host, from)
      const end = toUnit(host, to)
      if (current?.type === 'gradient') {
        const keepCross = current.gradient.kind === 'radial' || current.gradient.kind === 'angular'
        return { ...current, origin, end, ...(keepCross ? {} : { cross: undefined }) }
      }
      const base = current?.type === 'solid' ? current.color : { space: 'srgb' as const, components: [0, 0, 0], alpha: 1 }
      return { ...gradientPaint(base, { space: 'srgb', components: [1, 1, 1], alpha: 1 }), origin, end }
    })
    editor.applyPaint(edit, editor.text.paint.history.gradient)
  }
}

/** Shift: the nearest 45° from `from`. */
function constrain(from: Vec, p: Vec): Vec {
  const dx = p.x - from.x
  const dy = p.y - from.y
  const len = Math.hypot(dx, dy)
  const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4)
  return { x: from.x + Math.cos(a) * len, y: from.y + Math.sin(a) * len }
}

/** Move the selected stop by `delta` (keyboard, 26.5): a fraction of the axis. */
export function nudgeStop(editor: TraceEditor, delta: number): boolean {
  const payload = editor.payload
  const index = editor.gradientStop
  if (!payload || index === null) return false
  const ids = paintTargets(payload, editor.selection)
  const edit = setSlotPaint(payload, ids, editor.paintSlot, (current) => {
    if (current?.type !== 'gradient' || !current.gradient.stops[index]) return null
    const stops = current.gradient.stops.map((s, i) => (i === index ? { ...s, offset: Math.min(1, Math.max(0, s.offset + delta)) } : s))
    return { ...current, gradient: { ...current.gradient, stops } }
  })
  return editor.applyPaint(edit, editor.text.paint.history.moveStop)
}

/** Remove the selected stop (keyboard, 26.5); a gradient keeps at least two. */
export function removeSelectedStop(editor: TraceEditor): boolean {
  const payload = editor.payload
  const index = editor.gradientStop
  if (!payload || index === null) return false
  const ids = paintTargets(payload, editor.selection)
  const edit = setSlotPaint(payload, ids, editor.paintSlot, (current) => {
    if (current?.type !== 'gradient' || current.gradient.stops.length <= 2) return null
    return { ...current, gradient: { ...current.gradient, stops: current.gradient.stops.filter((_, i) => i !== index) } }
  })
  const ok = editor.applyPaint(edit, editor.text.paint.history.removeStop)
  if (ok) editor.setGradientStop(null)
  return ok
}


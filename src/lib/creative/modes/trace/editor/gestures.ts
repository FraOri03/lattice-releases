import { textOffsetAt } from './typeTool'
import type { Rect } from '../../../object/bounds'
import { applyToPoint, translation, type Matrix, type Point } from '../../../object/transform'
import { toScreen } from '../../../shell/viewport'
import type { SnapCandidate } from '../../../services/snapping'
import { snapSuspended } from '../../../tools/shortcuts'
import { applyTracePatchStep, batch, type TracePatch } from '../model/patch'
import {
  combineSelections,
  EMPTY_SELECTION,
  isEmptySelection,
  objectSelection,
  partKey,
  partSelection,
  type CombineMode,
  type PartRef,
  type TraceSelection,
} from '../model/selection'
import type { TracePayload } from '../model/types'
import { hitTestAll } from '../render/hitTest'
import type { TraceEditor } from './editor'
import {
  allParts,
  anchorsInRegion,
  objectsInRegion,
  pick,
  pickBehind,
  pickPart,
  type Region,
} from './select'
import { snapBox, snapCandidates, snapPointTo, smartMark, type SnapMark } from './snap'
import { shownHandles, type ShownHandle } from './handles'
import { setHandle } from '../geometry/edit'
import { vectorToLocal } from './pathOps'
import { dragShapeHandle, setShapeParams, shapeHandles, type ShapeHandle } from './shapeTools'
import {
  duplicateObjects,
  frameHandles,
  framePoint,
  recordOf,
  rotateAbout,
  scaleInFrame,
  shearInFrame,
  toFrame,
  transformPatch,
  transformTargets,
  type HandleId,
  type SelectionFrame,
} from './transform'

/**
 * Pointer gestures for the selection tools (26.2): Selection, Direct
 * Selection, Lasso and the shared Transform tool.
 *
 * A gesture is a small state machine fed pointer steps — down, move, up,
 * cancel — in surface coordinates. It reads the editor, shows its progress as
 * a preview, and commits **once**, on release: one drag is one undo step
 * (26.2's "one user action equals one undo step"). The canvas feeds it real
 * pointer events; the interaction tests feed it the 25.8 harness's steps.
 *
 * ## The conventions (25.3)
 *
 * | Gesture | Meaning |
 * |---|---|
 * | click | select what is under the pointer, at the scope's level |
 * | shift+click | add or remove it |
 * | alt+click | remove it |
 * | mod+click | select *behind*: the next object down under the pointer |
 * | double-click | enter the group under the pointer; on empty canvas, leave it |
 * | drag on empty | marquee (Lasso: a freehand region) — shift adds, alt subtracts, shift+alt intersects |
 * | drag an object | move the selection — shift constrains to 45°, alt moves a copy |
 * | drag a handle | scale from the opposite side — shift keeps proportions, alt scales about the reference point |
 * | mod+drag a side handle | shear |
 * | drag just outside a corner | rotate about the reference point — shift steps by 15° |
 * | drag the reference point | move the pivot |
 *
 * Every drag computes its transform from where the gesture *started*, never
 * from the previous frame, so a long drag accumulates no error.
 */

export interface PointerInput {
  phase: 'down' | 'move' | 'up' | 'cancel'
  /** Surface coordinates, CSS pixels. */
  x: number
  y: number
  shift?: boolean
  alt?: boolean
  mod?: boolean
  /** Clicks in a row: 2 is a double-click. */
  detail?: number
  /** The space bar is held: the Pen repositions the anchor being placed (26.3). */
  space?: boolean
}

export type SelectionToolId = 'select' | 'transform' | 'trace.direct' | 'trace.lasso'

export function isSelectionTool(id: string): id is SelectionToolId {
  return id === 'select' || id === 'transform' || id === 'trace.direct' || id === 'trace.lasso'
}

/** A snap the overlay draws, and the announcement names — see `snap.ts`. */
export type { SnapMark }

/** What a drag measures (26.10's smart guides): where the box is, or its size, in the rulers' terms. */
export interface DragReadout {
  kind: 'position' | 'size'
  box: Rect
}

export interface GestureOverlay {
  /** The marquee, in surface coordinates. */
  marquee: Rect | null
  /** The lasso, as surface `x, y` pairs. */
  lasso: number[] | null
  snaps: SnapMark[]
  /** The path under the pointer, outlined as a preview of what a click selects. */
  hover: string | null
  /** The drag's measurement, with smart guides on. */
  readout?: DragReadout | null
}

/** Screen pixels: a handle's hit radius and the rotate ring outside a corner. */
const HANDLE_RADIUS = 6
const ROTATE_RING = 22
const ORIGIN_RADIUS = 7
const DRAG_THRESHOLD = 3

type Target =
  | { kind: 'handle'; handle: HandleId; u: Point }
  | { kind: 'rotate'; corner: Point }
  | { kind: 'origin' }

type Gesture =
  | {
      kind: 'press'
      start: Point
      startDoc: Point
      input: PointerInput
      tool: SelectionToolId
      /** What the press selected, if it changed the selection on the way down. */
      pressed: string | null
      pressedPart: { pathId: string; part: PartRef } | null
      wasSelected: boolean
      selectionAtPress: TraceSelection
    }
  | {
      kind: 'move'
      startDoc: Point
      base: TracePayload
      insert: TracePatch | null
      selection: TraceSelection
      frame: SelectionFrame | null
      candidates: SnapCandidate[]
      box: Rect | null
      /** The transform the last frame showed — what release commits. */
      last?: Matrix
    }
  | {
      kind: 'scale'
      handle: Point
      pivot: Point
      frame: SelectionFrame
      base: TracePayload
      candidates: SnapCandidate[]
      last?: Matrix
    }
  | { kind: 'shear'; handle: Point; pivot: Point; axis: 'x' | 'y'; frame: SelectionFrame; base: TracePayload; last?: Matrix }
  | { kind: 'rotate'; pivot: Point; startAngle: number; frame: SelectionFrame; base: TracePayload; last?: Matrix }
  | { kind: 'origin' }
  | { kind: 'region'; start: Point; points: number[]; tool: SelectionToolId; mode: CombineMode; anchors: boolean }
  | {
      kind: 'handle'
      handle: ShownHandle
      base: TracePayload
      breakSymmetry: boolean
      /** The handle's length when the drag began, for the keep-length modifier. */
      length: number
      last?: TracePatch | null
    }
  | { kind: 'shapeHandle'; id: string; handle: ShapeHandle; base: TracePayload; last?: TracePatch | null }

function modeFor(input: PointerInput): CombineMode {
  if (input.shift && input.alt) return 'intersect'
  if (input.shift) return 'add'
  if (input.alt) return 'subtract'
  return 'replace'
}

export class SelectionGestures {
  overlay: GestureOverlay = { marquee: null, lasso: null, snaps: [], hover: null }
  /**
   * In Review and Present (25.9) a selection can still be made — to comment
   * on it, to read its numbers — but nothing moves: no handle is live and a
   * drag selects rather than moves.
   */
  readOnly = false
  private gesture: Gesture | null = null

  constructor(readonly editor: TraceEditor) {}

  get active(): boolean {
    return this.gesture !== null && this.gesture.kind !== 'press'
  }

  /** Feed one pointer step. Returns true when the canvas should redraw its overlay. */
  pointer(tool: SelectionToolId, input: PointerInput): boolean {
    switch (input.phase) {
      case 'down':
        return this.down(tool, input)
      case 'move':
        return this.move(tool, input)
      case 'up':
        return this.up(input)
      case 'cancel':
        this.cancel()
        return true
    }
  }

  cancel(): void {
    if (this.gesture && this.gesture.kind !== 'press' && this.gesture.kind !== 'region') this.editor.setPreview(null)
    this.gesture = null
    this.overlay = { marquee: null, lasso: null, snaps: [], hover: this.overlay.hover }
  }

  /* -------------------------------------------------------------- */
  /* Hit zones                                                      */
  /* -------------------------------------------------------------- */

  /** Which part of the selection's frame is under a surface point, if any. */
  frameTarget(tool: SelectionToolId, x: number, y: number): Target | null {
    if (this.readOnly || tool === 'trace.direct' || tool === 'trace.lasso') return null
    const frame = this.editor.frame()
    if (!frame) return null
    const v = this.editor.viewport
    // the pivot sits at the centre of the selection by default, which is also
    // where people grab a shape to move it — so only the Transform tool, whose
    // job is pivoted transforms, can pick the pivot up
    const pivot = tool === 'transform' ? this.editor.pivot(frame) : null
    if (pivot) {
      const s = toScreen(v, pivot)
      if (Math.hypot(s.x - x, s.y - y) <= ORIGIN_RADIUS) return { kind: 'origin' }
    }
    const handles = frameHandles(frame)
    for (const h of handles) {
      const s = toScreen(v, framePoint(frame, h.u))
      if (Math.abs(s.x - x) <= HANDLE_RADIUS && Math.abs(s.y - y) <= HANDLE_RADIUS) {
        return { kind: 'handle', handle: h.id, u: h.u }
      }
    }
    // a ring just outside each corner rotates; inside the frame is for moving
    const centre = toScreen(v, framePoint(frame, { x: 0.5, y: 0.5 }))
    for (const h of handles) {
      if (h.u.x === 0.5 || h.u.y === 0.5) continue
      const s = toScreen(v, framePoint(frame, h.u))
      const d = Math.hypot(s.x - x, s.y - y)
      const outward = Math.hypot(x - centre.x, y - centre.y) > Math.hypot(s.x - centre.x, s.y - centre.y)
      if (d > HANDLE_RADIUS && d <= ROTATE_RING && outward) return { kind: 'rotate', corner: h.u }
    }
    return null
  }

  /**
   * The CSS cursor for a surface point: the resize cursor nearest the
   * handle's actual direction on screen, a rotation cursor in a corner's
   * ring, a crosshair over the pivot. `null` means "the tool's own cursor".
   */
  cursorAt(tool: SelectionToolId, x: number, y: number, mod = false): string | null {
    const target = this.frameTarget(tool, x, y)
    if (!target) return null
    if (target.kind === 'origin') return 'crosshair'
    if (target.kind === 'rotate') return 'rotate'
    const frame = this.editor.frame()!
    const v = this.editor.viewport
    const centre = toScreen(v, framePoint(frame, { x: 0.5, y: 0.5 }))
    const at = toScreen(v, framePoint(frame, target.u))
    const side = target.u.x === 0.5 || target.u.y === 0.5
    if (mod && side) return target.u.x === 0.5 ? 'ew-resize' : 'ns-resize'
    const angle = ((Math.atan2(at.y - centre.y, at.x - centre.x) * 180) / Math.PI + 360) % 180
    if (angle < 22.5 || angle >= 157.5) return 'ew-resize'
    if (angle < 67.5) return 'nwse-resize'
    if (angle < 112.5) return 'ns-resize'
    return 'nesw-resize'
  }

  /** Outline the path a click would select, as the pointer moves. */
  hover(tool: SelectionToolId, x: number, y: number): boolean {
    if (this.gesture) return false
    const payload = this.editor.payload
    const scene = this.editor.scene
    if (!payload || !scene) return false
    const p = this.editor.toDocument(x, y)
    // the lasso selects by region, so a single object under it is no preview
    const top = tool === 'trace.lasso' ? undefined : hitTestAll(payload, scene, p, { scale: this.editor.viewport.scale })[0]
    const next = top && !scene.get(top.id)?.locked ? top.id : null
    if (next === this.overlay.hover) return false
    this.overlay = { ...this.overlay, hover: next }
    return true
  }

  /* -------------------------------------------------------------- */
  /* Down                                                           */
  /* -------------------------------------------------------------- */

  private down(tool: SelectionToolId, input: PointerInput): boolean {
    const editor = this.editor
    const payload = editor.payload
    const scene = editor.scene
    if (!payload || !scene) return false
    const start = { x: input.x, y: input.y }
    const startDoc = editor.toDocument(input.x, input.y)
    const scale = editor.viewport.scale

    // a double-click means what it means wherever it lands, handles included
    if ((tool === 'select' || tool === 'transform') && (input.detail ?? 1) >= 2) {
      this.doubleClick(tool, startDoc)
      this.gesture = null
      return true
    }

    // a live shape's own handles — corner radii, an arc's end, a star's inner
    // points — come before the frame's, being smaller and inside it (26.4)
    const shapeHandle = tool === 'select' || tool === 'transform' ? this.shapeHandleAt(input.x, input.y) : null
    if (shapeHandle && !this.readOnly) {
      this.gesture = { kind: 'shapeHandle', id: shapeHandle.id, handle: shapeHandle.handle, base: payload }
      return true
    }

    const target = this.frameTarget(tool, input.x, input.y)
    if (target) {
      const frame = editor.frame()!
      if (target.kind === 'origin') {
        this.gesture = { kind: 'origin' }
        return true
      }
      if (target.kind === 'rotate') {
        const pivot = editor.pivot(frame)!
        this.gesture = {
          kind: 'rotate',
          pivot,
          startAngle: Math.atan2(startDoc.y - pivot.y, startDoc.x - pivot.x),
          frame,
          base: payload,
        }
        return true
      }
      const side = target.u.x === 0.5 || target.u.y === 0.5
      const reference = editor.origin ? toFrame(frame, editor.origin) : editor.preferences.reference
      if (input.mod && side) {
        // top and bottom handles lean the sides; left and right lean the top
        const axis = target.u.x === 0.5 ? 'x' : 'y'
        const pivot = input.alt ? reference : { x: 1 - target.u.x, y: 1 - target.u.y }
        this.gesture = { kind: 'shear', handle: target.u, pivot, axis, frame, base: payload }
        return true
      }
      const pivot = input.alt ? reference : { x: 1 - target.u.x, y: 1 - target.u.y }
      this.gesture = {
        kind: 'scale',
        handle: target.u,
        pivot,
        frame,
        base: payload,
        candidates: editor.preferences.snapping
          ? snapCandidates(payload, scene, editor.visibleRect(), transformTargets(payload, editor.selection), scale, editor.snapOptions(payload))
          : [],
      }
      return true
    }

    const selectionAtPress = editor.selection
    if (tool === 'trace.lasso') {
      this.gesture = {
        kind: 'region',
        start,
        points: [startDoc.x, startDoc.y],
        tool,
        mode: modeFor(input),
        anchors: !!input.mod,
      }
      return true
    }

    if (tool === 'trace.direct') {
      // a handle a person can see is a handle they can grab, before anything under it
      const grabbed = this.handleAt(input.x, input.y)
      if (grabbed && !this.readOnly) {
        this.gesture = {
          kind: 'handle',
          handle: grabbed,
          base: payload,
          breakSymmetry: !!input.alt,
          length: Math.hypot(grabbed.handle.x - grabbed.anchor.x, grabbed.handle.y - grabbed.anchor.y),
        }
        return true
      }
      const found = this.directHit(startDoc)
      if (!found) {
        this.gesture = { kind: 'region', start, points: [startDoc.x, startDoc.y], tool, mode: modeFor(input), anchors: true }
        return true
      }
      const current = editor.selection.parts[found.pathId] ?? []
      const wasSelected = found.part
        ? current.some((p) => partKey(p) === partKey(found.part!))
        : current.length === allParts(payload.tree.objects[found.pathId]).length
      const next = found.part ? [found.part] : allParts(payload.tree.objects[found.pathId])
      if (!input.shift && !input.alt && !wasSelected) editor.setSelection(partSelection(found.pathId, next))
      else if (input.shift && !wasSelected) {
        editor.setSelection(combineSelections(editor.selection, partSelection(found.pathId, next), 'add'))
      }
      this.gesture = {
        kind: 'press',
        start,
        startDoc,
        input,
        tool,
        pressed: found.pathId,
        pressedPart: found.part ? { pathId: found.pathId, part: found.part } : null,
        wasSelected,
        selectionAtPress,
      }
      return true
    }

    // Selection and Transform
    const scope = editor.selection.scope
    const hit = input.mod
      ? pickBehind(payload, scene, startDoc, editor.selection, { scale, scope })
      : pick(payload, scene, startDoc, { scale, scope })
    if (!hit) {
      this.gesture = { kind: 'region', start, points: [startDoc.x, startDoc.y], tool, mode: modeFor(input), anchors: false }
      return true
    }
    const wasSelected = editor.selection.objects.includes(hit.id)
    if (input.mod) {
      editor.setSelection(objectSelection([hit.id], hit.scope))
    } else if (!wasSelected) {
      // selected on the way down, so a drag moves it — and an alt-drag a copy
      // of it; an alt-click that never drags puts the selection back, less it
      editor.setSelection(
        input.shift
          ? combineSelections(editor.selection, objectSelection([hit.id], hit.scope), 'add')
          : objectSelection([hit.id], hit.scope),
      )
    }
    this.gesture = {
      kind: 'press',
      start,
      startDoc,
      input,
      tool,
      pressed: hit.id,
      pressedPart: null,
      wasSelected,
      selectionAtPress,
    }
    return true
  }

  /** The live-shape handle under a surface point, when one live shape is selected. */
  shapeHandleAt(x: number, y: number): { id: string; handle: ShapeHandle } | null {
    const payload = this.editor.payload
    const sel = this.editor.selection
    if (!payload || sel.objects.length !== 1 || Object.keys(sel.parts).length) return null
    const id = sel.objects[0]
    const v = this.editor.viewport
    for (const handle of shapeHandles(payload, id, v.scale)) {
      const s = toScreen(v, handle.point)
      if (Math.hypot(s.x - x, s.y - y) <= HANDLE_RADIUS) return { id, handle }
    }
    return null
  }

  /** The shown handle under a surface point, if any (26.3). */
  handleAt(x: number, y: number): ShownHandle | null {
    const scene = this.editor.scene
    if (!scene) return null
    const v = this.editor.viewport
    let best: { h: ShownHandle; d: number } | null = null
    for (const h of shownHandles(scene, this.editor.selection)) {
      const s = toScreen(v, h.handle)
      const d = Math.hypot(s.x - x, s.y - y)
      if (d <= HANDLE_RADIUS && (!best || d < best.d)) best = { h, d }
    }
    return best?.h ?? null
  }

  /** What Direct Selection's press lands on: an anchor or segment, or a path's body. */
  private directHit(p: Point): { pathId: string; part: PartRef | null } | null {
    const editor = this.editor
    const payload = editor.payload!
    const scene = editor.scene!
    const scale = editor.viewport.scale
    // the anchors of paths already being edited are grabbable even off the fill
    for (const id of Object.keys(editor.selection.parts)) {
      const entry = scene.get(id)
      if (!entry || entry.locked) continue
      const part = pickPart(scene, entry, p, { scale })
      if (part && part.kind === 'anchor') return { pathId: id, part }
    }
    for (const hit of hitTestAll(payload, scene, p, { scale })) {
      const entry = scene.get(hit.id)
      if (!entry || entry.locked) continue
      return { pathId: hit.id, part: pickPart(scene, entry, p, { scale }) }
    }
    return null
  }

  private doubleClick(tool: SelectionToolId, p: Point): void {
    const editor = this.editor
    const payload = editor.payload!
    const scene = editor.scene!
    const scale = editor.viewport.scale
    if (tool === 'transform') {
      // the shared Transform tool's double-click (25.3), with Trace's divergence
      editor.resetTransform()
      return
    }
    const hit = pick(payload, scene, p, { scale, scope: editor.selection.scope })
    if (!hit) {
      // double-clicking empty canvas leaves the entered group
      if (editor.selection.scope) editor.setSelection({ ...EMPTY_SELECTION, scope: null })
      return
    }
    const object = payload.tree.objects[hit.id]
    if (object?.domain.type === 'trace.text' && !this.readOnly) {
      // double-clicking text edits it, the caret where the click was (26.8)
      editor.beginTextEdit(hit.id, textOffsetAt(editor, hit.id, p))
      return
    }
    if (object?.domain.type === 'trace.instance' && !this.readOnly) {
      // double-clicking an instance goes to its main component (37.10), where the
      // component is edited; with the main gone, the instance stays selected
      if (!editor.goToMain(object.domain.symbolId)) editor.setSelection(objectSelection([object.id], hit.scope))
      return
    }
    if (object?.domain.type === 'trace.group') {
      // enter the group, and select what was double-clicked inside it
      const inner = pick(payload, scene, p, { scale, scope: hit.id })
      editor.setSelection(objectSelection(inner ? [inner.id] : [], hit.id))
    } else {
      editor.setSelection(objectSelection([hit.id], hit.scope))
    }
  }

  /* -------------------------------------------------------------- */
  /* Move                                                           */
  /* -------------------------------------------------------------- */

  private move(tool: SelectionToolId, input: PointerInput): boolean {
    const g = this.gesture
    if (!g) return this.hover(tool, input.x, input.y)
    const editor = this.editor
    const p = editor.toDocument(input.x, input.y)
    switch (g.kind) {
      case 'press': {
        if (Math.hypot(input.x - g.start.x, input.y - g.start.y) < DRAG_THRESHOLD) return false
        return this.beginMove(g) && this.move(tool, input)
      }
      case 'move':
        return this.dragMove(g, p, input)
      case 'scale':
        return this.dragScale(g, p, input)
      case 'shear':
        return this.dragShear(g, p)
      case 'rotate':
        return this.dragRotate(g, p, input)
      case 'handle':
        return this.dragHandle(g, p, input)
      case 'shapeHandle': {
        const params = dragShapeHandle(g.base, g.id, g.handle, p, !!input.alt)
        const edit = params ? setShapeParams(g.base, g.id, params) : null
        g.last = edit?.patch ?? null
        if (g.last) editor.setPreview({ ...applyTracePatchStep(g.base, g.last, { preview: true }), revision: g.base.revision + 1 })
        return true
      }
      case 'origin': {
        const frame = editor.frame()
        const snapped = frame ? this.snapToReference(frame, p) : p
        editor.setOrigin(snapped)
        return true
      }
      case 'region': {
        if (g.tool === 'trace.lasso') {
          g.points.push(p.x, p.y)
          const v = editor.viewport
          const screen: number[] = []
          for (let i = 0; i < g.points.length; i += 2) {
            const s = toScreen(v, { x: g.points[i], y: g.points[i + 1] })
            screen.push(s.x, s.y)
          }
          this.overlay = { ...this.overlay, lasso: screen, marquee: null }
        } else {
          g.points = [g.points[0], g.points[1], p.x, p.y]
          this.overlay = {
            ...this.overlay,
            marquee: {
              x: Math.min(g.start.x, input.x),
              y: Math.min(g.start.y, input.y),
              width: Math.abs(input.x - g.start.x),
              height: Math.abs(input.y - g.start.y),
            },
          }
        }
        return true
      }
    }
  }

  /** The press became a drag: move what is selected, or a copy of it with alt. */
  private beginMove(g: Extract<Gesture, { kind: 'press' }>): boolean {
    const editor = this.editor
    const payload = editor.payload!
    const scene = editor.scene!
    let selection = editor.selection
    if (isEmptySelection(selection) || this.readOnly) {
      this.gesture = null
      return false
    }
    let base = payload
    let insert: TracePatch | null = null
    // alt at the start of a drag moves a copy; a part selection has no copy
    if (g.input.alt && selection.objects.length) {
      const dup = duplicateObjects(payload, transformTargets(payload, selection))
      if (dup.patch) {
        insert = dup.patch
        base = applyTracePatchStep(payload, dup.patch)
        selection = objectSelection(dup.roots, selection.scope)
      }
    }
    const frame = editor.frame()
    const box = frame ? frameBox(frame) : null
    this.gesture = {
      kind: 'move',
      startDoc: g.startDoc,
      base,
      insert,
      selection,
      frame,
      box,
      candidates: editor.preferences.snapping
        ? snapCandidates(payload, scene, editor.visibleRect(), transformTargets(payload, editor.selection), editor.viewport.scale, editor.snapOptions(payload))
        : [],
    }
    return true
  }

  private dragMove(g: Extract<Gesture, { kind: 'move' }>, p: Point, input: PointerInput): boolean {
    let dx = p.x - g.startDoc.x
    let dy = p.y - g.startDoc.y
    if (input.shift) {
      // constrain to the nearest multiple of 45°, by projecting onto it: a
      // mostly-horizontal drag moves exactly as far across as the pointer did
      const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4)
      const ux = Math.round(Math.cos(angle) * 1e12) / 1e12
      const uy = Math.round(Math.sin(angle) * 1e12) / 1e12
      const along = dx * ux + dy * uy
      dx = along * ux
      dy = along * uy
    }
    const snaps: SnapMark[] = []
    const editor = this.editor
    // the suite's suspend modifier (25.3): held, nothing snaps (26.10)
    if (g.box && g.candidates.length && !input.shift && !snapSuspended(input)) {
      const moved = { ...g.box, x: g.box.x + dx, y: g.box.y + dy }
      const s = snapBox(moved, g.candidates, {
        scale: editor.viewport.scale,
        tolerancePx: editor.preferences.snapTolerance,
        movingIds: g.selection.objects,
      })
      dx += s.dx
      dy += s.dy
      const landed = { ...g.box, x: g.box.x + dx, y: g.box.y + dy }
      const smart = editor.preferences.smartGuides && editor.shown && editor.shownScene
      for (const r of [s.x, s.y]) {
        if (!r?.candidate) continue
        const c = r.candidate
        snaps.push(smart ? smartMark(editor.shown!, editor.shownScene!, c, landed) : { axis: c.axis, at: c.at, labelKey: c.labelKey })
      }
    }
    const readout = g.box && editor.preferences.smartGuides ? { kind: 'position' as const, box: { ...g.box, x: g.box.x + dx, y: g.box.y + dy } } : null
    this.overlay = { ...this.overlay, snaps, hover: null, readout }
    const m = translation(dx, dy)
    g.last = m
    this.preview(g.base, g.insert, g.selection, m)
    return true
  }

  private dragScale(g: Extract<Gesture, { kind: 'scale' }>, p: Point, input: PointerInput): boolean {
    const snaps: SnapMark[] = []
    let point = p
    if (g.candidates.length && !snapSuspended(input)) {
      const s = snapPointTo(p, g.candidates, {
        scale: this.editor.viewport.scale,
        tolerancePx: this.editor.preferences.snapTolerance,
        movingIds: this.editor.selection.objects,
      })
      point = { x: s.x, y: s.y }
      for (const h of s.hits) snaps.push({ axis: h.candidate!.axis, at: h.candidate!.at, labelKey: h.candidate!.labelKey })
    }
    const u = toFrame(g.frame, point)
    const spanX = g.handle.x - g.pivot.x
    const spanY = g.handle.y - g.pivot.y
    let sx = g.handle.x === 0.5 || spanX === 0 ? 1 : (u.x - g.pivot.x) / spanX
    let sy = g.handle.y === 0.5 || spanY === 0 ? 1 : (u.y - g.pivot.y) / spanY
    if (input.shift) {
      // proportions kept: a side handle carries the other axis with it
      if (g.handle.x === 0.5) sx = Math.abs(sy)
      else if (g.handle.y === 0.5) sy = Math.abs(sx)
      else {
        const s = Math.max(Math.abs(sx), Math.abs(sy))
        sx = s * Math.sign(sx || 1)
        sy = s * Math.sign(sy || 1)
      }
    }
    // a scale of exactly zero collapses the object to a line nobody can grab
    if (Math.abs(sx) < 1e-6) sx = 1e-6 * Math.sign(sx || 1)
    if (Math.abs(sy) < 1e-6) sy = 1e-6 * Math.sign(sy || 1)
    const m = scaleInFrame(g.frame, g.pivot, sx, sy)
    // the size as it will be, with smart guides on (26.10)
    let readout: DragReadout | null = null
    if (this.editor.preferences.smartGuides) {
      const pts = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }].map((u) => applyToPoint(m, framePoint(g.frame, u)))
      const xs = pts.map((q) => q.x)
      const ys = pts.map((q) => q.y)
      const x = Math.min(...xs)
      const y = Math.min(...ys)
      readout = { kind: 'size', box: { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y } }
    }
    this.overlay = { ...this.overlay, snaps, hover: null, readout }
    g.last = m
    this.preview(g.base, null, this.editor.selection, m)
    return true
  }

  private dragShear(g: Extract<Gesture, { kind: 'shear' }>, p: Point): boolean {
    const u = toFrame(g.frame, p)
    const k =
      g.axis === 'x'
        ? (u.x - g.handle.x) / (g.handle.y - g.pivot.y || 1)
        : (u.y - g.handle.y) / (g.handle.x - g.pivot.x || 1)
    const m = shearInFrame(g.frame, g.pivot, k, g.axis)
    g.last = m
    this.preview(g.base, null, this.editor.selection, m)
    return true
  }

  private dragRotate(g: Extract<Gesture, { kind: 'rotate' }>, p: Point, input: PointerInput): boolean {
    let angle = Math.atan2(p.y - g.pivot.y, p.x - g.pivot.x) - g.startAngle
    if (input.shift) angle = Math.round(angle / (Math.PI / 12)) * (Math.PI / 12)
    const m = rotateAbout(g.pivot, angle)
    g.last = m
    this.overlay = { ...this.overlay, hover: null }
    this.preview(g.base, null, this.editor.selection, m)
    return true
  }

  /**
   * Drag a handle (26.3). Its anchor's kind decides what the other handle
   * does; alt at the start breaks the pair for this drag; shift constrains the
   * handle to 45 degree steps; the modifier key keeps its length and only turns it.
   */
  private dragHandle(g: Extract<Gesture, { kind: 'handle' }>, p: Point, input: PointerInput): boolean {
    const payload = g.base
    const h = g.handle
    const o = payload.tree.objects[h.pathId]
    if (!o || o.domain.type !== 'trace.path') return false
    let d = { x: p.x - h.anchor.x, y: p.y - h.anchor.y }
    if (input.shift) {
      const angle = Math.round(Math.atan2(d.y, d.x) / (Math.PI / 4)) * (Math.PI / 4)
      const len = Math.hypot(d.x, d.y)
      d = { x: (Math.round(Math.cos(angle) * 1e12) / 1e12) * len, y: (Math.round(Math.sin(angle) * 1e12) / 1e12) * len }
    }
    if (input.mod) {
      const len = Math.hypot(d.x, d.y) || 1
      d = { x: (d.x / len) * g.length, y: (d.y / len) * g.length }
    }
    const rel = vectorToLocal(payload, h.pathId, d)
    const subpaths = [...o.domain.geometry.subpaths]
    subpaths[h.subpath] = setHandle(subpaths[h.subpath], h.index, h.which, rel, g.breakSymmetry)
    const patch: TracePatch = { op: 'setDomain', entries: [{ id: h.pathId, domain: { ...o.domain, geometry: { subpaths } } }] }
    g.last = patch
    const shown = applyTracePatchStep(payload, patch, { preview: true })
    this.editor.setPreview({ ...shown, revision: payload.revision + 1 })
    return true
  }

  private preview(base: TracePayload, insert: TracePatch | null, selection: TraceSelection, m: Matrix): void {
    const moved = transformPatch(base, selection, m, { scaleStrokes: this.editor.preferences.scaleStrokes })
    const shown = moved ? applyTracePatchStep(base, moved, { preview: true }) : base
    this.editor.setPreview({ ...shown, revision: base.revision + 1 }, insert ? selection : null)
  }

  /** The reference point snaps to the nine frame points within a few pixels. */
  private snapToReference(frame: SelectionFrame, p: Point): Point {
    const v = this.editor.viewport
    const s = toScreen(v, p)
    for (const ux of [0, 0.5, 1]) {
      for (const uy of [0, 0.5, 1]) {
        const q = framePoint(frame, { x: ux, y: uy })
        const qs = toScreen(v, q)
        if (Math.hypot(qs.x - s.x, qs.y - s.y) <= 8) return q
      }
    }
    return p
  }

  /* -------------------------------------------------------------- */
  /* Up                                                             */
  /* -------------------------------------------------------------- */

  private up(input: PointerInput): boolean {
    const g = this.gesture
    this.gesture = null
    const editor = this.editor
    this.overlay = { marquee: null, lasso: null, snaps: [], hover: this.overlay.hover }
    if (!g) return false
    const h = editor.text.history
    switch (g.kind) {
      case 'press':
        this.click(g)
        return true
      case 'move': {
        const m = g.last
        if (!m) {
          editor.setPreview(null)
          return true
        }
        const moved = transformPatch(g.base, g.selection, m, { scaleStrokes: editor.preferences.scaleStrokes })
        const patch = batch([g.insert, moved])
        editor.commit(patch, g.insert ? h.duplicate : h.move, {
          selection: g.selection,
          record: recordOf(m, null, g.frame, !!g.insert, g.insert ? h.duplicate : h.move),
        })
        if (!patch) editor.setPreview(null)
        return true
      }
      case 'scale':
      case 'shear':
      case 'rotate': {
        const m = g.last
        if (!m) {
          editor.setPreview(null)
          return true
        }
        const pivotDoc =
          g.kind === 'rotate' ? g.pivot : framePoint(g.frame, g.pivot)
        const label = g.kind === 'rotate' ? h.rotate : g.kind === 'shear' ? h.shear : h.scale
        const patch = transformPatch(g.base, editor.selection, m, { scaleStrokes: editor.preferences.scaleStrokes })
        if (!editor.commit(patch, label, { record: recordOf(m, pivotDoc, g.frame, false, label) })) editor.setPreview(null)
        return true
      }
      case 'origin':
        return true
      case 'handle':
        if (!g.last || !editor.commit(g.last, h.handle)) editor.setPreview(null)
        return true
      case 'shapeHandle':
        if (!g.last || !editor.commit(g.last, h.shapeParams)) editor.setPreview(null)
        return true
      case 'region':
        this.finishRegion(g, input)
        return true
    }
  }

  /** A press that never became a drag: a click, resolved on release. */
  private click(g: Extract<Gesture, { kind: 'press' }>): void {
    const editor = this.editor
    const { input } = g
    if (g.tool === 'trace.direct') {
      if (!g.pressed) return
      const payload = editor.payload!
      const parts = g.pressedPart ? [g.pressedPart.part] : allParts(payload.tree.objects[g.pressed])
      const next = partSelection(g.pressed, parts)
      if (input.alt) editor.setSelection(combineSelections(editor.selection, next, 'subtract'))
      else if (input.shift && g.wasSelected) editor.setSelection(combineSelections(editor.selection, next, 'subtract'))
      else if (!input.shift) editor.setSelection(next)
      return
    }
    if (!g.pressed) return
    const hit = objectSelection([g.pressed], g.selectionAtPress.scope)
    if (input.alt) editor.setSelection(combineSelections(g.selectionAtPress, hit, 'subtract'))
    else if (input.shift && g.wasSelected) editor.setSelection(combineSelections(g.selectionAtPress, hit, 'subtract'))
    // aligning to a key object (26.10): a click on one of several selected objects makes it the key, as in every editor
    else if (!input.shift && !input.mod && g.wasSelected && editor.preferences.alignTo === 'key' && g.selectionAtPress.objects.length > 1) editor.setKeyObject(g.pressed)
    else if (!input.shift && !input.mod && g.wasSelected) editor.setSelection(objectSelection([g.pressed], editor.selection.scope))
  }

  private finishRegion(g: Extract<Gesture, { kind: 'region' }>, input: PointerInput): void {
    const editor = this.editor
    const payload = editor.payload
    const scene = editor.scene
    if (!payload || !scene) return
    const moved = Math.hypot(input.x - g.start.x, input.y - g.start.y) >= DRAG_THRESHOLD
    if (!moved) {
      // a click on empty canvas clears the selection, unless it was adding
      if (g.mode === 'replace') editor.setSelection({ ...EMPTY_SELECTION, scope: editor.selection.scope })
      return
    }
    const end = editor.toDocument(input.x, input.y)
    let region: Region
    if (g.tool === 'trace.lasso') {
      region = [...g.points, end.x, end.y]
      if (region.length < 6) return
    } else {
      // the marquee is a rectangle on screen, which is a rotated one in the
      // document when the view is rotated: its four screen corners
      const corners = [
        editor.toDocument(g.start.x, g.start.y),
        editor.toDocument(input.x, g.start.y),
        editor.toDocument(input.x, input.y),
        editor.toDocument(g.start.x, input.y),
      ]
      region = corners.flatMap((c) => [c.x, c.y])
    }
    const scope = editor.selection.scope
    const found: TraceSelection = g.anchors
      ? { objects: [], parts: anchorsInRegion(scene, region, { scale: editor.viewport.scale }), scope }
      : objectSelection(objectsInRegion(payload, scene, region, { scope, scale: editor.viewport.scale }), scope)
    editor.setSelection(combineSelections(editor.selection, found, g.mode))
  }
}

/** The axis-aligned box of a frame's four corners — what a moving selection snaps by. */
export function frameBox(frame: SelectionFrame): Rect {
  const corners = [
    framePoint(frame, { x: 0, y: 0 }),
    framePoint(frame, { x: 1, y: 0 }),
    framePoint(frame, { x: 1, y: 1 }),
    framePoint(frame, { x: 0, y: 1 }),
  ]
  const xs = corners.map((c) => c.x)
  const ys = corners.map((c) => c.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  // a flat axis was padded by half a unit either side to keep the frame invertible
  const w = frame.flat.x ? 0 : Math.max(...xs) - x
  const h = frame.flat.y ? 0 : Math.max(...ys) - y
  return { x: frame.flat.x ? x + 0.5 : x, y: frame.flat.y ? y + 0.5 : y, width: w, height: h }
}


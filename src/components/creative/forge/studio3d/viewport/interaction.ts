import * as THREE from 'three'
import {
  beginPreview,
  cancelPreview,
  commitPreview,
  editMesh,
  setPreview,
  type Params,
  type StudioState,
  type StudioStore,
} from '@/lib/studio3d/editor'
import {
  deselectAll,
  selectElements,
  selectLinkedElements,
  selectLoop,
  selectObjects,
  setCursor,
  loopCutAt,
  knifeAt,
  selectPath,
  type ElementPick,
  type PickMode,
} from '@/lib/studio3d/actions'
import type { KnifePoint } from '@/lib/studio3d/mesh/knife'
import { applySession, sessionAxis, snap, snapBasePoint, startSession, type TransformKind, type TransformSession, type TransformValue } from '@/lib/studio3d/transformSession'
import { inset } from '@/lib/studio3d/mesh/ops'
import { flush, fromFaces } from '@/lib/studio3d/mesh/selection'
import { worldMatrix } from '@/lib/studio3d/transform'
import { descendantsOf, type Vec3 } from '@/lib/studio3d/model'
import type { ScreenRect, StudioEngine } from './engine'

/**
 * Everything the pointer and the keyboard do inside the viewport: picking,
 * box selection, the 3D cursor, navigating, and the modal operations — G, R
 * and S with their axis keys and typed numbers, extrude, inset, loop cut —
 * that follow the pointer until a click confirms them or Esc puts everything
 * back.
 *
 * ## Navigation presets
 *
 * - **Blender** (`standard`, the default since 2026-11-21, when the owner
 *   asked for Blender's keys): the middle button orbits (Shift pans, Ctrl
 *   zooms), the wheel zooms, the left button drags a selection box and the
 *   right one opens the context menu.
 * - **Lattice** (the owner's of 2026-11-18, still offered): the left button
 *   drags to orbit, the middle one pans, Ctrl/⌘ and the wheel zoom — a plain
 *   wheel is left to the page, and the right button opens the context menu.
 *
 * In both, Alt and the left button orbit (with Shift, pan; with Ctrl, zoom),
 * which is what a laptop's trackpad is left with; and a left click on nothing
 * selects nothing.
 */

export type NavigationPreset = 'lattice' | 'standard'

export interface ModalInfo {
  kind: TransformKind | 'inset' | 'loopcut' | 'box' | 'knife' | 'circle'
  /** The constraint, if any: an axis letter, a plane (the excluded axis), or the extrusion's normal. */
  axis: 'X' | 'Y' | 'Z' | 'normal' | null
  plane: boolean
  orientation: 'global' | 'local' | 'normal' | 'view'
  /** The numbers as they stand, already formatted. */
  values: number[]
  typed: string
  snapping: boolean
  precision: boolean
  /** Loop cut: how many cuts. */
  cuts?: number
  /** Knife: how many points the cut has. */
  points?: number
  /** Circle select: the brush, in viewport pixels. */
  circle?: { x: number; y: number; r: number }
}

export interface InteractionHost {
  store: StudioStore
  engine: StudioEngine
  navigation(): NavigationPreset
  /** The history label of an operation, in the person's language. */
  label(kind: TransformKind | 'inset' | 'loopcut'): string
  onModal(info: ModalInfo | null): void
  onBox(rect: ScreenRect | null): void
  onContextMenu(clientX: number, clientY: number): void
  onPointer?(x: number, y: number): void
  /** Run an operator by id: what a tool's drag starts (the Extrude tool runs extrude). */
  run(operatorId: string): void
}

interface TransformModal {
  type: 'transform'
  kind: TransformKind
  session: TransformSession
  /** Pointer position, moved by deltas (slowed while Shift is held). */
  virtual: { x: number; y: number }
  start: { x: number; y: number }
  pivotScreen: { x: number; y: number }
  axis: 0 | 1 | 2 | null
  plane: boolean
  /** 0: the orientation the person chose, 1: the other one. */
  orientationStep: number
  normal: THREE.Vector3 | null
  typed: string
  angle: number
  lastAngle: number
  ctrl: boolean
  shift: boolean
  onCancel?: () => void
  value: TransformValue
  numbers: number[]
}

interface InsetModal {
  type: 'inset'
  start: { x: number; y: number }
  virtual: { x: number; y: number }
  pivotScreen: { x: number; y: number }
  startDistance: number
  unitsPerPixel: number
  typed: string
  thickness: number
  depthMode: boolean
  depth: number
  ctrl: boolean
  shift: boolean
}

interface LoopModal {
  type: 'loopcut'
  edge: string | null
  cuts: number
  persistent: boolean
}

interface BoxModal {
  type: 'box'
  how: PickMode
}

/** K (28.16.8): the cut's points so far, snapped, and where each is in the mesh. */
interface KnifeModal {
  type: 'knife'
  points: KnifePoint[]
  positions: Vec3[]
}

/** C (28.16.9): a brush that selects what it passes over. */
interface CircleModal {
  type: 'circle'
  painting: PickMode | null
}

type Modal = TransformModal | InsetModal | LoopModal | BoxModal | KnifeModal | CircleModal

type Drag =
  | { kind: 'orbit' | 'pan' | 'zoom'; last: { x: number; y: number } }
  | { kind: 'pending'; start: { x: number; y: number }; button: number; shift: boolean; ctrl: boolean; alt: boolean; then: 'orbit' | 'box' | 'cursor' | 'extrude' | 'inset' }
  | { kind: 'box'; start: { x: number; y: number }; how: PickMode; current: { x: number; y: number } }
  | { kind: 'cursor' }

const AXIS_COLORS = ['#e8505b', '#7bc95a', '#4b8df0']
const DRAG_THRESHOLD = 3

export class Interaction {
  private modal: Modal | null = null
  private drag: Drag | null = null
  private pointer = { x: 0, y: 0 }
  private readonly touches = new Map<number, { x: number; y: number }>()
  private pinch: { distance: number; center: { x: number; y: number } } | null = null
  private readonly listeners: [string, EventListener, AddEventListenerOptions?][] = []

  constructor(private readonly host: InteractionHost, private readonly element: HTMLElement) {
    const on = <K extends keyof HTMLElementEventMap>(type: K, listener: (event: HTMLElementEventMap[K]) => void, options?: AddEventListenerOptions) => {
      element.addEventListener(type, listener as EventListener, options)
      this.listeners.push([type, listener as EventListener, options])
    }
    on('pointerdown', (e) => this.pointerDown(e))
    on('pointermove', (e) => this.pointerMove(e))
    on('pointerup', (e) => this.pointerUp(e))
    on('pointercancel', (e) => this.pointerUp(e))
    on('wheel', (e) => this.wheel(e), { passive: false })
    on('dblclick', (e) => this.doubleClick(e))
    on('contextmenu', (e) => this.contextMenu(e))
  }

  dispose(): void {
    if (this.modal) this.cancel()
    for (const [type, listener, options] of this.listeners) this.element.removeEventListener(type, listener, options)
  }

  get busy(): boolean {
    return this.modal !== null
  }

  get mouse(): { x: number; y: number } {
    return { ...this.pointer }
  }

  private get state(): StudioState {
    return this.host.store.getState()
  }

  /** Keep a pointer's moves while it is down; a pointer the browser no longer knows is let be. */
  private capture(pointerId: number): void {
    try {
      this.element.setPointerCapture(pointerId)
    } catch {
      // the pointer is already gone (or was never a real one): nothing to hold on to
    }
  }

  /** A right-button cancel is followed by the browser's contextmenu event: that one opens nothing. */
  private swallowMenu = false

  private local(event: { clientX: number; clientY: number }): { x: number; y: number } {
    const bounds = this.element.getBoundingClientRect()
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
  }

  /* ---------------- pointer ---------------- */

  private pointerDown(event: PointerEvent): void {
    const p = this.local(event)
    this.pointer = p
    this.element.focus({ preventScroll: true })
    if (event.pointerType === 'touch') {
      this.touches.set(event.pointerId, p)
      this.capture(event.pointerId)
      if (this.touches.size === 2) {
        this.drag = null
        const [a, b] = [...this.touches.values()]
        this.pinch = { distance: Math.hypot(a.x - b.x, a.y - b.y), center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }
        return
      }
    }
    const modal = this.modal
    if (modal?.type === 'box') {
      event.preventDefault()
      this.modal = null
      this.host.onModal(null)
      if (event.button !== 0) return
      const how: PickMode = event.ctrlKey || event.metaKey ? 'subtract' : 'extend'
      this.capture(event.pointerId)
      this.drag = { kind: 'box', start: p, how, current: p }
      return
    }
    if (modal?.type === 'circle') {
      event.preventDefault()
      if (event.button === 2) {
        this.swallowMenu = true
        window.setTimeout(() => (this.swallowMenu = false), 600)
        this.cancel()
        return
      }
      this.capture(event.pointerId)
      modal.painting = event.button === 1 || event.shiftKey ? 'subtract' : 'extend'
      this.paint()
      return
    }
    if (modal?.type === 'knife') {
      event.preventDefault()
      if (event.button === 0) this.addKnifePoint(p)
      else if (event.button === 2) {
        this.swallowMenu = true
        window.setTimeout(() => (this.swallowMenu = false), 600)
        this.cancel()
      }
      return
    }
    if (modal) {
      event.preventDefault()
      if (event.button === 0) this.confirm()
      else if (event.button === 2) {
        // only the menu this very click raises: a platform that sends none leaves nothing behind
        this.swallowMenu = true
        window.setTimeout(() => (this.swallowMenu = false), 600)
        this.cancel()
      }
      return
    }
    // a press on a gizmo handle belongs to the gizmo
    if (this.host.engine.gizmoDragging) return
    const preset = this.host.navigation()
    const state = this.state
    this.capture(event.pointerId)
    if (event.button === 1) {
      event.preventDefault()
      const shift = event.shiftKey
      const ctrl = event.ctrlKey || event.metaKey
      this.drag = { kind: preset === 'standard' ? (shift ? 'pan' : ctrl ? 'zoom' : 'orbit') : shift ? 'orbit' : ctrl ? 'zoom' : 'pan', last: p }
      return
    }
    if (event.button === 2) {
      if (event.shiftKey) this.drag = { kind: 'cursor' }
      return
    }
    if (event.button !== 0) return
    if (event.altKey) {
      // Alt and the left button: navigate, or a loop if it is only a click
      this.drag = { kind: 'pending', start: p, button: 0, shift: event.shiftKey, ctrl: event.ctrlKey || event.metaKey, alt: true, then: 'orbit' }
      return
    }
    const tool = state.tool
    let then: 'orbit' | 'box' | 'cursor' | 'extrude' | 'inset' = preset === 'standard' ? 'box' : 'orbit'
    if (tool === 'box') then = 'box'
    if (tool === 'cursor') then = 'cursor'
    if (state.mode === 'edit' && tool === 'extrude') then = 'extrude'
    if (state.mode === 'edit' && tool === 'inset') then = 'inset'
    if (state.mode === 'edit' && tool === 'loopcut') {
      this.applyLoopCut()
      return
    }
    if (tool === 'cursor') {
      this.drag = { kind: 'cursor' }
      setCursor(this.host.store, vec(this.host.engine.surfacePoint(p.x, p.y)))
      return
    }
    this.drag = { kind: 'pending', start: p, button: 0, shift: event.shiftKey, ctrl: event.ctrlKey || event.metaKey, alt: false, then }
  }

  private pointerMove(event: PointerEvent): void {
    const p = this.local(event)
    const previous = this.pointer
    this.pointer = p
    this.host.onPointer?.(p.x, p.y)
    if (event.pointerType === 'touch' && this.touches.has(event.pointerId)) {
      this.touches.set(event.pointerId, p)
      if (this.touches.size === 2 && this.pinch) {
        const [a, b] = [...this.touches.values()]
        const distance = Math.hypot(a.x - b.x, a.y - b.y)
        const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
        const nav = this.host.engine.navigator
        nav.pan(center.x - this.pinch.center.x, center.y - this.pinch.center.y)
        if (distance > 0 && this.pinch.distance > 0) nav.dolly(this.pinch.distance / distance, this.host.engine.ndc(center.x, center.y))
        this.pinch = { distance, center }
        return
      }
    }
    const modal = this.modal
    if (modal) {
      if (modal.type === 'transform' || modal.type === 'inset') {
        const slow = event.shiftKey ? 0.1 : 1
        modal.virtual = { x: modal.virtual.x + (p.x - previous.x) * slow, y: modal.virtual.y + (p.y - previous.y) * slow }
        modal.ctrl = event.ctrlKey || event.metaKey
        modal.shift = event.shiftKey
        this.update()
      } else if (modal.type === 'loopcut') {
        this.hoverLoop(p)
      } else if (modal.type === 'knife') {
        this.hoverKnife(p)
      } else if (modal.type === 'circle') {
        this.host.onModal(this.info())
        if (modal.painting) this.paint()
      }
      return
    }
    const drag = this.drag
    if (!drag) {
      if (this.state.mode === 'edit' && this.state.tool === 'loopcut') this.hoverLoop(p)
      return
    }
    const nav = this.host.engine.navigator
    if (drag.kind === 'orbit') {
      nav.orbit(p.x - drag.last.x, p.y - drag.last.y)
      drag.last = p
    } else if (drag.kind === 'pan') {
      nav.pan(p.x - drag.last.x, p.y - drag.last.y)
      drag.last = p
    } else if (drag.kind === 'zoom') {
      nav.dolly(Math.pow(1.01, p.y - drag.last.y))
      drag.last = p
    } else if (drag.kind === 'box') {
      drag.current = p
      this.host.onBox(rectOf(drag.start, p))
    } else if (drag.kind === 'cursor') {
      if (event.buttons) setCursor(this.host.store, vec(this.host.engine.surfacePoint(p.x, p.y)))
    } else if (drag.kind === 'pending') {
      if (Math.hypot(p.x - drag.start.x, p.y - drag.start.y) < DRAG_THRESHOLD) return
      if (drag.alt) {
        this.drag = { kind: drag.shift ? 'pan' : drag.ctrl ? 'zoom' : 'orbit', last: p }
        return
      }
      if (drag.then === 'orbit') {
        this.drag = { kind: 'orbit', last: p }
        nav.orbit(p.x - drag.start.x, p.y - drag.start.y)
      } else if (drag.then === 'box') {
        this.drag = { kind: 'box', start: drag.start, how: drag.shift ? 'extend' : drag.ctrl ? 'subtract' : 'set', current: p }
        this.host.onBox(rectOf(drag.start, p))
      } else if (drag.then === 'extrude') {
        this.drag = null
        this.host.run('mesh.extrude')
      } else if (drag.then === 'inset') {
        this.drag = null
        this.startInset()
      }
    }
  }

  private pointerUp(event: PointerEvent): void {
    const p = this.local(event)
    if (event.pointerType === 'touch') {
      this.touches.delete(event.pointerId)
      if (this.touches.size < 2) this.pinch = null
    }
    if (this.element.hasPointerCapture?.(event.pointerId)) {
      try {
        this.element.releasePointerCapture(event.pointerId)
      } catch {
        // already released
      }
    }
    if (this.modal?.type === 'circle') this.modal.painting = null
    const drag = this.drag
    this.drag = null
    if (!drag || this.modal) return
    if (drag.kind === 'box') {
      this.host.onBox(null)
      this.selectRect(rectOf(drag.start, p), drag.how)
      return
    }
    if (drag.kind === 'cursor') {
      if (event.button === 2 || event.button === 0) setCursor(this.host.store, vec(this.host.engine.surfacePoint(p.x, p.y)))
      return
    }
    if (drag.kind === 'pending') {
      // a click
      if (drag.alt) {
        this.loopClick(p, drag.shift ? 'toggle' : 'set', drag.ctrl)
        return
      }
      this.click(p, drag.shift ? 'toggle' : drag.ctrl ? 'subtract' : 'set')
    }
  }

  private wheel(event: WheelEvent): void {
    const modal = this.modal
    if (modal?.type === 'circle') {
      event.preventDefault()
      event.stopPropagation()
      this.resizeCircle(event.deltaY < 0 ? 1.15 : 1 / 1.15)
      return
    }
    if (modal?.type === 'loopcut') {
      event.preventDefault()
      this.setCuts(modal.cuts + (event.deltaY < 0 ? 1 : -1))
      return
    }
    const preset = this.host.navigation()
    const zoom = event.ctrlKey || event.metaKey || preset === 'standard'
    // a plain wheel is the page's on the Lattice preset: it is how a person reaches the panel beside
    if (!zoom) return
    event.preventDefault()
    event.stopPropagation()
    const p = this.local(event)
    const amount = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY
    this.host.engine.navigator.dolly(Math.pow(1.0015, amount), this.host.engine.ndc(p.x, p.y))
  }

  private doubleClick(event: MouseEvent): void {
    if (this.modal || this.state.mode !== 'edit' || event.altKey) return
    const p = this.local(event)
    const state = this.state
    void this.host.engine.pickElements(state, { point: p }, this.xray()).then((picks) => {
      if (picks[0] && this.unchanged(state)) selectLinkedElements(this.host.store, picks[0])
    })
  }

  /**
   * Whether what was clicked is still what is shown: a pick is read back from
   * the GPU asynchronously (28.16.10), and a mode switch or another mesh in
   * Edit mode in the meantime makes its answer about something else.
   */
  private unchanged(at: StudioState): boolean {
    const now = this.state
    return now.mode === at.mode && now.edit?.objectId === at.edit?.objectId && now.edit?.selectMode === at.edit?.selectMode && now.doc === at.doc
  }

  private contextMenu(event: MouseEvent): void {
    event.preventDefault()
    event.stopPropagation()
    if (this.swallowMenu) {
      this.swallowMenu = false
      return
    }
    if (this.modal) return
    if (event.shiftKey) return
    this.host.onContextMenu(event.clientX, event.clientY)
  }

  /* ---------------- selecting ---------------- */

  private xray(): boolean {
    const state = this.state
    return state.xray || state.shading === 'wireframe'
  }

  private click(p: { x: number; y: number }, how: PickMode): void {
    const state = this.state
    const engine = this.host.engine
    if (state.mode === 'edit') {
      void engine.pickElements(state, { point: p }, this.xray()).then((picks) => {
        if (!this.unchanged(state)) return
        if (picks.length) {
          const last = this.lastPick
          this.lastPick = picks[0]
          // Ctrl+click: the shortest path from the last one clicked (28.16.9)
          if (how === 'subtract') {
            if (!last || !this.isSelected(last) || !selectPath(this.host.store, last, picks[0])) selectElements(this.host.store, picks, 'extend')
          } else selectElements(this.host.store, picks, how)
        } else if (how === 'set') deselectAll(this.host.store)
      })
      return
    }
    void engine.pickObject(p.x, p.y).then((id) => {
      if (!this.unchanged(state)) return
      if (id) selectObjects(this.host.store, [id], how)
      else if (how === 'set') deselectAll(this.host.store)
    })
  }

  /** The element last clicked in Edit Mode: where a path starts, and the active one for snapping. */
  private lastPick: ElementPick | null = null

  private isSelected(pick: ElementPick): boolean {
    const edit = this.state.edit
    if (!edit || pick.kind !== edit.selectMode) return false
    return pick.kind === 'edge' ? edit.selection.edges.has(pick.key) : pick.kind === 'vert' ? edit.selection.verts.has(pick.index) : edit.selection.faces.has(pick.index)
  }

  private loopClick(p: { x: number; y: number }, how: PickMode, ring: boolean): void {
    const state = this.state
    if (state.mode !== 'edit') {
      this.click(p, how)
      return
    }
    const edge = this.host.engine.nearestEdge(state, p.x, p.y)
    if (edge) selectLoop(this.host.store, edge, how === 'set' ? 'set' : 'extend', ring)
  }

  selectRect(rect: ScreenRect, how: PickMode): void {
    const state = this.state
    const engine = this.host.engine
    if (rect.w < 2 && rect.h < 2) return
    if (state.mode === 'edit') {
      void engine.pickElements(state, { rect }, this.xray()).then((picks) => {
        if (this.unchanged(state)) selectElements(this.host.store, picks, how)
      })
      return
    }
    void engine.pickObjects(rect).then((ids) => {
      if (this.unchanged(state)) selectObjects(this.host.store, ids, how)
    })
  }

  /** B: the next left drag draws a box that adds to the selection (or, with Ctrl, takes away). */
  startBox(): void {
    if (this.modal) return
    this.modal = { type: 'box', how: 'extend' }
    this.host.onModal(this.info())
  }

  /* ---------------- modal transforms ---------------- */

  /**
   * Start G, R or S on the selection. `normal` constrains a move to a
   * direction (an extrusion's); `onCancel` runs after Esc has put everything
   * back (to take an extrusion or a duplicate away again).
   */
  startTransform(kind: TransformKind, options: { normal?: Vec3 | null; onCancel?: () => void } = {}): boolean {
    if (this.modal) return false
    const state = this.state
    if (state.readOnly) return false
    const session = startSession(state, {
      pivot: state.pivot,
      orientation: state.orientation,
      proportional: state.mode === 'edit' && state.proportional ? state.proportionalSize : null,
    })
    if (!session) return false
    if (!beginPreview(this.host.store)) return false
    const engine = this.host.engine
    const pivotScreen = engine.project(session.pivot) ?? { x: engine.size.width / 2, y: engine.size.height / 2 }
    let normal: THREE.Vector3 | null = null
    if (options.normal) {
      normal = new THREE.Vector3(...options.normal)
      const target = editMesh(state)
      if (target) normal.applyMatrix3(new THREE.Matrix3().getNormalMatrix(worldMatrix(state.doc, target.object.id)))
      if (normal.lengthSq() < 1e-12) normal = null
      else normal.normalize()
    }
    const start = { ...this.pointer }
    const angle = Math.atan2(start.y - pivotScreen.y, start.x - pivotScreen.x)
    this.modal = {
      type: 'transform',
      kind,
      session,
      virtual: start,
      start,
      pivotScreen,
      axis: null,
      plane: false,
      orientationStep: 0,
      normal,
      typed: '',
      angle: 0,
      lastAngle: angle,
      ctrl: false,
      shift: false,
      onCancel: options.onCancel,
      value: { kind },
      numbers: [],
    }
    engine.setModal(true)
    this.update()
    return true
  }

  /** The move that lands on the geometry under the pointer (28.16.9), along the constraint; null when nothing is near. */
  private snapToGeometry(modal: TransformModal, axis: THREE.Vector3 | null): { value: TransformValue; numbers: number[] } | null {
    const state = this.state
    const session = modal.session
    if (state.snapTo === 'increment') return null
    const objects = new Set<string>()
    for (const { id } of session.objects ?? []) for (const moved of [id, ...descendantsOf(state.doc, id)]) objects.add(moved)
    const target = this.host.engine.snapTarget(state, modal.virtual.x, modal.virtual.y, state.snapTo, { objects, verts: new Set(session.vertices?.indices) })
    if (!target) return null
    let active: THREE.Vector3 | null = null
    if (session.vertices) {
      const at = this.lastPick?.kind === 'vert' ? session.vertices.indices.indexOf(this.lastPick.index) : -1
      if (at >= 0) active = session.vertices.points[at]
    } else {
      const start = session.objects?.find((o) => o.id === state.selection.active)
      if (start) active = new THREE.Vector3().setFromMatrixPosition(start.startWorld)
    }
    const base = snapBasePoint(state.doc, session, target.point, state.snapBase, active)
    const delta = target.point.clone().sub(base)
    if (axis) {
      const along = axis.clone().multiplyScalar(delta.dot(axis))
      if (modal.plane) delta.sub(along)
      else return { value: { kind: 'translate', translate: along }, numbers: [delta.dot(axis)] }
    }
    const local = delta.clone().applyMatrix4(session.basis.clone().invert())
    const align = state.snapAlign && session.objects && target.normal && !axis ? { normal: target.normal, base } : undefined
    return { value: { kind: 'translate', translate: delta, align }, numbers: [local.x, local.y, local.z] }
  }

  /** The transform as the pointer, the keys and the typed number now make it. */
  private computeTransform(modal: TransformModal): { value: TransformValue; numbers: number[] } {
    const engine = this.host.engine
    const state = this.state
    const session = modal.session
    const typed = parseTyped(modal.typed)
    const snapping = state.snap !== modal.ctrl
    const v = modal.virtual
    const camera = engine.navigator.camera
    const forward = new THREE.Vector3()
    camera.getWorldDirection(forward)
    const axisVector = modal.normal && modal.axis === null ? modal.normal : modal.axis !== null ? sessionAxis(session, modal.axis) : null

    if (modal.kind === 'translate') {
      const landed = snapping && typed === null && state.snapTo !== 'increment' ? this.snapToGeometry(modal, axisVector) : null
      if (landed) return landed
      if (axisVector && !modal.plane) {
        let distance: number
        if (typed !== null) distance = typed
        else {
          const a = engine.project(session.pivot)
          const b = engine.project(session.pivot.clone().add(axisVector))
          const screenAxis = a && b ? new THREE.Vector2(b.x - a.x, b.y - a.y) : new THREE.Vector2(0, -1)
          const pixelsPerUnit = screenAxis.length()
          const moved = new THREE.Vector2(v.x - modal.start.x, v.y - modal.start.y)
          distance = pixelsPerUnit > 1e-3 ? moved.dot(screenAxis) / (pixelsPerUnit * pixelsPerUnit) : -moved.y * engine.unitsPerPixelAt(session.pivot)
          if (snapping && state.snapTo === 'increment') distance = snap(distance, state.snapIncrement)
        }
        return { value: { kind: 'translate', translate: axisVector.clone().multiplyScalar(distance) }, numbers: [distance] }
      }
      // free, or in a plane
      const normal = modal.plane && axisVector ? axisVector : forward.clone().negate()
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, session.pivot)
      const from = engine.ray(modal.start.x, modal.start.y).intersectPlane(plane, new THREE.Vector3())
      const to = engine.ray(v.x, v.y).intersectPlane(plane, new THREE.Vector3())
      let delta = from && to ? to.sub(from) : new THREE.Vector3()
      if (typed !== null) delta = sessionAxis(session, 0).multiplyScalar(typed)
      // in the session's axes, for snapping and for the numbers shown
      const basis = session.basis
      const inverse = basis.clone().invert()
      const local = delta.clone().applyMatrix4(inverse)
      if (snapping && typed === null && state.snapTo === 'increment') local.set(snap(local.x, state.snapIncrement), snap(local.y, state.snapIncrement), snap(local.z, state.snapIncrement))
      if (modal.plane && modal.axis !== null) local.setComponent(modal.axis, 0)
      delta = local.clone().applyMatrix4(basis)
      return { value: { kind: 'translate', translate: delta }, numbers: [local.x, local.y, local.z] }
    }

    if (modal.kind === 'rotate') {
      const current = Math.atan2(v.y - modal.pivotScreen.y, v.x - modal.pivotScreen.x)
      let step = current - modal.lastAngle
      if (step > Math.PI) step -= Math.PI * 2
      if (step < -Math.PI) step += Math.PI * 2
      modal.angle += step
      modal.lastAngle = current
      const axis = axisVector ?? forward.clone()
      const sign = axisVector ? (axisVector.dot(forward) < 0 ? -1 : 1) : 1
      let degrees = typed !== null ? typed : THREE.MathUtils.radToDeg(modal.angle * sign)
      if (snapping && typed === null) degrees = snap(degrees, modal.shift ? 1 : 5)
      return { value: { kind: 'rotate', axis: axis.clone().normalize(), angle: THREE.MathUtils.degToRad(degrees) }, numbers: [degrees] }
    }

    // scale
    const s0 = new THREE.Vector2(modal.start.x - modal.pivotScreen.x, modal.start.y - modal.pivotScreen.y)
    const s1 = new THREE.Vector2(v.x - modal.pivotScreen.x, v.y - modal.pivotScreen.y)
    let factor = typed !== null ? typed : s0.lengthSq() > 25 ? s1.dot(s0) / s0.lengthSq() : 1 + (s1.x - s0.x) / 100
    if (snapping && typed === null) factor = snap(factor, modal.shift ? 0.01 : 0.1)
    const scale = new THREE.Vector3(factor, factor, factor)
    if (modal.axis !== null) {
      if (modal.plane) scale.setComponent(modal.axis, 1)
      else {
        scale.set(1, 1, 1)
        scale.setComponent(modal.axis, factor)
      }
    }
    return { value: { kind: 'scale', scale }, numbers: modal.axis !== null && !modal.plane ? [factor] : [scale.x, scale.y, scale.z] }
  }

  private update(): void {
    const modal = this.modal
    if (!modal) return
    const store = this.host.store
    const base = store.getState().previewBase
    if (!base) return
    if (modal.type === 'transform') {
      const { value, numbers } = this.computeTransform(modal)
      modal.value = value
      modal.numbers = numbers
      setPreview(store, { doc: applySession(base.doc, modal.session, value) })
      const engine = this.host.engine
      const axisVector = modal.normal && modal.axis === null ? modal.normal : modal.axis !== null ? sessionAxis(modal.session, modal.axis) : null
      engine.setConstraint(axisVector && !modal.plane ? { origin: modal.session.pivot, direction: axisVector, color: modal.axis !== null ? AXIS_COLORS[modal.axis] : '#ffd23f' } : null)
    } else if (modal.type === 'inset') {
      this.updateInset(modal)
    }
    this.host.onModal(this.info())
  }

  private info(): ModalInfo | null {
    const modal = this.modal
    if (!modal) return null
    if (modal.type === 'box') return { kind: 'box', axis: null, plane: false, orientation: 'global', values: [], typed: '', snapping: false, precision: false }
    if (modal.type === 'loopcut') return { kind: 'loopcut', axis: null, plane: false, orientation: 'global', values: [], typed: '', snapping: false, precision: false, cuts: modal.cuts }
    if (modal.type === 'circle') return { kind: 'circle', axis: null, plane: false, orientation: 'global', values: [], typed: '', snapping: false, precision: false, circle: { ...this.pointer, r: this.circleRadius } }
    if (modal.type === 'knife') return { kind: 'knife', axis: null, plane: false, orientation: 'global', values: [], typed: '', snapping: true, precision: false, points: modal.points.length }
    if (modal.type === 'inset') {
      return { kind: 'inset', axis: null, plane: false, orientation: 'global', values: modal.depthMode ? [modal.thickness, modal.depth] : [modal.thickness], typed: modal.typed, snapping: modal.ctrl, precision: modal.shift }
    }
    const numbers = modal.numbers
    const preferred = this.state.orientation
    const orientation = modal.normal && modal.axis === null ? 'normal' : modal.axis === null ? 'view' : (modal.orientationStep === 0 ? preferred : preferred === 'global' ? 'local' : 'global')
    return {
      kind: modal.kind,
      axis: modal.normal && modal.axis === null ? 'normal' : modal.axis === null ? null : (['X', 'Y', 'Z'] as const)[modal.axis],
      plane: modal.plane,
      orientation,
      values: numbers,
      typed: modal.typed,
      snapping: this.state.snap !== modal.ctrl,
      precision: modal.shift,
    }
  }

  /** X, Y or Z: constrain to that axis; again: the other orientation; a third time: free. Shift: the plane without it. */
  private constrain(axis: 0 | 1 | 2, plane: boolean): void {
    const modal = this.modal
    if (!modal || modal.type !== 'transform') return
    const state = this.state
    const base = state.previewBase
    if (!base) return
    if (modal.axis === axis && modal.plane === plane) {
      if (modal.orientationStep === 0) {
        modal.orientationStep = 1
        const other = state.orientation === 'global' ? 'local' : 'global'
        const session = startSession(base, { pivot: state.pivot, orientation: other, proportional: base.mode === 'edit' && state.proportional ? state.proportionalSize : null })
        if (session) modal.session = session
      } else {
        modal.axis = null
        modal.plane = false
        modal.orientationStep = 0
        const session = startSession(base, { pivot: state.pivot, orientation: state.orientation, proportional: base.mode === 'edit' && state.proportional ? state.proportionalSize : null })
        if (session) modal.session = session
      }
    } else {
      if (modal.orientationStep !== 0) {
        const session = startSession(base, { pivot: state.pivot, orientation: state.orientation, proportional: base.mode === 'edit' && state.proportional ? state.proportionalSize : null })
        if (session) modal.session = session
      }
      modal.axis = axis
      modal.plane = plane
      modal.orientationStep = 0
    }
    this.update()
  }

  /** Swap a move for a rotation or a scale (or back), keeping where it started. */
  private switchKind(kind: TransformKind): void {
    const modal = this.modal
    if (!modal || modal.type !== 'transform' || modal.kind === kind || modal.normal) return
    modal.kind = kind
    modal.typed = ''
    modal.angle = 0
    modal.start = { ...modal.virtual }
    modal.lastAngle = Math.atan2(modal.start.y - modal.pivotScreen.y, modal.start.x - modal.pivotScreen.x)
    this.update()
  }

  /* ---------------- inset ---------------- */

  /** I: inset the selected faces, by how far the pointer moves towards their centre. */
  startInset(): boolean {
    if (this.modal) return false
    const state = this.state
    const target = editMesh(state)
    if (!target || !target.edit.selection.faces.size || state.readOnly) return false
    const session = startSession(state, { pivot: 'median', orientation: 'global' })
    if (!session || !beginPreview(this.host.store)) return false
    const engine = this.host.engine
    const pivotScreen = engine.project(session.pivot) ?? { x: engine.size.width / 2, y: engine.size.height / 2 }
    const start = { ...this.pointer }
    let startDistance = Math.hypot(start.x - pivotScreen.x, start.y - pivotScreen.y)
    if (startDistance < 40) {
      // too near the centre to measure from: measure from a little way off
      start.x = pivotScreen.x + 120
      startDistance = 120
    }
    this.modal = {
      type: 'inset',
      start,
      virtual: { ...this.pointer },
      pivotScreen,
      startDistance,
      unitsPerPixel: engine.unitsPerPixelAt(session.pivot),
      typed: '',
      thickness: 0,
      depthMode: false,
      depth: 0,
      ctrl: false,
      shift: false,
    }
    engine.setModal(true)
    this.update()
    return true
  }

  private updateInset(modal: InsetModal): void {
    const store = this.host.store
    const base = store.getState().previewBase
    if (!base) return
    const target = editMesh(base)
    if (!target) return
    const distance = Math.hypot(modal.virtual.x - modal.pivotScreen.x, modal.virtual.y - modal.pivotScreen.y)
    const typed = parseTyped(modal.typed)
    if (modal.depthMode) {
      modal.depth = typed ?? (modal.start.y - modal.virtual.y) * modal.unitsPerPixel
      if (modal.ctrl && typed === null) modal.depth = snap(modal.depth, 0.01)
    } else {
      modal.thickness = Math.max(0, typed ?? (modal.startDistance - distance) * modal.unitsPerPixel)
      if (modal.ctrl && typed === null) modal.thickness = snap(modal.thickness, 0.01)
    }
    const result = inset(target.mesh, target.edit.selection, modal.thickness, modal.depth)
    setPreview(store, {
      doc: { ...base.doc, meshes: { ...base.doc.meshes, [target.object.meshId]: result.mesh } },
      edit: { ...target.edit, selection: flush(result.mesh, fromFaces(result.mesh, result.selection.faces), target.edit.selectMode) },
    })
  }

  /* ---------------- loop cut ---------------- */

  /** Ctrl+R: hover an edge to see the loop, wheel or +/− for more cuts, click to cut. */
  startLoopCut(): boolean {
    if (this.modal || this.state.mode !== 'edit' || this.state.readOnly) return false
    this.modal = { type: 'loopcut', edge: null, cuts: 1, persistent: false }
    this.hoverLoop(this.pointer)
    this.host.onModal(this.info())
    return true
  }

  private loopCuts = 1

  private hoverLoop(p: { x: number; y: number }): void {
    const edge = this.host.engine.nearestEdge(this.state, p.x, p.y)
    const modal = this.modal
    const cuts = modal?.type === 'loopcut' ? modal.cuts : this.loopCuts
    if (modal?.type === 'loopcut') modal.edge = edge
    this.host.engine.showLoopCut(edge, cuts)
  }

  private setCuts(cuts: number): void {
    const modal = this.modal
    const next = Math.max(1, Math.min(64, cuts))
    if (modal?.type === 'loopcut') modal.cuts = next
    else this.loopCuts = next
    this.hoverLoop(this.pointer)
    this.host.onModal(this.info())
  }

  private applyLoopCut(): void {
    const modal = this.modal
    const state = this.state
    const edge = this.host.engine.nearestEdge(state, this.pointer.x, this.pointer.y)
    const cuts = modal?.type === 'loopcut' ? modal.cuts : this.loopCuts
    if (modal?.type === 'loopcut') {
      this.modal = null
      this.host.onModal(null)
    }
    this.host.engine.showLoopCut(null)
    if (edge) loopCutAt(this.host.store, { edge, cuts, factor: 0.5 })
  }

  /* ---------------- circle select ---------------- */

  private circleRadius = 40
  private picking = false
  private pickAgain = false

  /** C: paint to select, Shift or the middle button to deselect, wheel or +/− for the size; Enter, Esc or the right button ends it. */
  startCircle(): boolean {
    if (this.modal || this.state.mode !== 'edit') return false
    this.modal = { type: 'circle', painting: null }
    this.host.onModal(this.info())
    return true
  }

  private resizeCircle(factor: number): void {
    this.circleRadius = Math.min(400, Math.max(6, this.circleRadius * factor))
    this.host.onModal(this.info())
  }

  /** Select under the brush: one read of the GPU at a time, the last place always read. */
  private paint(): void {
    const modal = this.modal
    if (modal?.type !== 'circle' || !modal.painting) return
    if (this.picking) {
      this.pickAgain = true
      return
    }
    const how = modal.painting
    const state = this.state
    this.picking = true
    void this.host.engine.pickElements(state, { circle: { ...this.pointer, r: this.circleRadius } }, this.xray()).then((picks) => {
      if (picks.length && this.unchanged(state)) selectElements(this.host.store, picks, how)
    }).catch(() => {}).finally(() => {
      this.picking = false
      if (!this.pickAgain) return
      this.pickAgain = false
      this.paint()
    })
  }

  /* ---------------- knife ---------------- */

  /** K: click points on vertices and edges (the middle snaps), Enter cuts, Esc cancels, Backspace takes the last back. */
  startKnife(): boolean {
    if (this.modal || this.state.mode !== 'edit' || this.state.readOnly) return false
    this.modal = { type: 'knife', points: [], positions: [] }
    this.hoverKnife(this.pointer)
    this.host.onModal(this.info())
    return true
  }

  private hoverKnife(p: { x: number; y: number }): void {
    const modal = this.modal
    if (modal?.type !== 'knife') return
    const snap = this.host.engine.knifeSnap(this.state, p.x, p.y)
    this.host.engine.showKnife(modal.positions, snap?.position ?? null)
  }

  private addKnifePoint(p: { x: number; y: number }): void {
    const modal = this.modal
    if (modal?.type !== 'knife') return
    const snap = this.host.engine.knifeSnap(this.state, p.x, p.y)
    if (!snap) return
    modal.points.push(snap.point)
    modal.positions.push(snap.position)
    this.hoverKnife(p)
    this.host.onModal(this.info())
  }

  /* ---------------- confirming, cancelling, keys ---------------- */

  confirm(): void {
    const modal = this.modal
    if (!modal) return
    if (modal.type === 'loopcut') {
      this.applyLoopCut()
      return
    }
    if (modal.type === 'box' || modal.type === 'circle') {
      this.cancel()
      return
    }
    if (modal.type === 'knife') {
      this.modal = null
      this.host.engine.showKnife(null)
      if (modal.points.length >= 2) knifeAt(this.host.store, modal.points)
      this.host.onModal(null)
      return
    }
    this.modal = null
    const engine = this.host.engine
    engine.setConstraint(null)
    engine.setModal(false)
    if (modal.type === 'transform') {
      const v = modal.value
      const params: Params = v.kind === 'translate'
        ? { x: round(v.translate?.x ?? 0), y: round(v.translate?.y ?? 0), z: round(v.translate?.z ?? 0) }
        : v.kind === 'rotate'
          ? { angle: round(THREE.MathUtils.radToDeg(v.angle ?? 0)), ax: round(v.axis?.x ?? 0), ay: round(v.axis?.y ?? 1), az: round(v.axis?.z ?? 0) }
          : { x: round(v.scale?.x ?? 1), y: round(v.scale?.y ?? 1), z: round(v.scale?.z ?? 1) }
      // a move that also turned (aligned to a face) is not three numbers to adjust afterwards
      commitPreview(this.host.store, this.host.label(modal.kind), v.align ? undefined : { operatorId: `transform.${modal.kind}`, params })
    } else {
      commitPreview(this.host.store, this.host.label('inset'), { operatorId: 'mesh.inset', params: { thickness: round(modal.thickness), depth: round(modal.depth), individual: false } })
    }
    this.host.onModal(null)
  }

  cancel(): void {
    const modal = this.modal
    if (!modal) return
    this.modal = null
    const engine = this.host.engine
    engine.setConstraint(null)
    engine.setModal(false)
    engine.showLoopCut(null)
    engine.showKnife(null)
    if (modal.type === 'transform' || modal.type === 'inset') {
      cancelPreview(this.host.store)
      if (modal.type === 'transform' && modal.onCancel) modal.onCancel()
    }
    this.host.onModal(null)
  }

  /** Keys while a modal operation runs. True when the key was the operation's. */
  handleKey(event: KeyboardEvent): boolean {
    const modal = this.modal
    if (!modal) return false
    const key = event.key
    if (key === 'Escape') {
      this.cancel()
      return true
    }
    if (key === 'Enter' || key === ' ') {
      this.confirm()
      return true
    }
    if (modal.type === 'box') return key !== 'Shift' && key !== 'Control'
    if (modal.type === 'circle') {
      if (key === '+' || key === '=') this.resizeCircle(1.15)
      else if (key === '-') this.resizeCircle(1 / 1.15)
      return true
    }
    if (modal.type === 'knife') {
      if (key === 'Backspace' && modal.points.length) {
        modal.points.pop()
        modal.positions.pop()
        this.hoverKnife(this.pointer)
        this.host.onModal(this.info())
      }
      return true
    }
    if (modal.type === 'loopcut') {
      if (key === '+' || key === '=' || key === 'PageUp') this.setCuts(modal.cuts + 1)
      else if (key === '-' || key === 'PageDown') this.setCuts(modal.cuts - 1)
      return true
    }
    if (key === 'Control' || key === 'Meta' || key === 'Shift') {
      modal.ctrl = event.ctrlKey || event.metaKey
      modal.shift = event.shiftKey
      this.update()
      return true
    }
    const lower = key.toLowerCase()
    if (modal.type === 'transform') {
      if (lower === 'x' || lower === 'y' || lower === 'z') {
        this.constrain(lower === 'x' ? 0 : lower === 'y' ? 1 : 2, event.shiftKey)
        return true
      }
      if (lower === 'g') this.switchKind('translate')
      else if (lower === 'r') this.switchKind('rotate')
      else if (lower === 's') this.switchKind('scale')
      if (lower === 'g' || lower === 'r' || lower === 's') return true
    }
    if (modal.type === 'inset' && lower === 'd') {
      // Ctrl in Blender; here a key of its own, as Ctrl snaps: from thickness to depth and back
      modal.depthMode = !modal.depthMode
      modal.start = { ...modal.virtual }
      modal.typed = ''
      this.update()
      return true
    }
    // the decimal point: whichever key the layout gives it (a comma on an Italian numpad)
    const decimal = key === '.' || key === ',' || event.code === 'Period' || event.code === 'NumpadDecimal' || event.code === 'Comma'
    const digit = /^[0-9]$/.test(key) ? key : /^(Digit|Numpad)[0-9]$/.test(event.code) && !event.shiftKey ? event.code.slice(-1) : null
    if (digit || decimal || key === '-' || event.code === 'NumpadSubtract' || key === 'Backspace') {
      if (key === 'Backspace') modal.typed = modal.typed.slice(0, -1)
      else if (key === '-' || event.code === 'NumpadSubtract') modal.typed = modal.typed.startsWith('-') ? modal.typed.slice(1) : `-${modal.typed}`
      else if (decimal) {
        if (!modal.typed.includes('.')) modal.typed += modal.typed === '' || modal.typed === '-' ? `${modal.typed}0.` : '.'
      } else modal.typed += digit
      if (modal.type === 'transform' && modal.axis === null && !modal.normal && modal.kind === 'translate' && modal.typed) modal.axis = 0
      this.update()
      return true
    }
    // anything else waits: no shortcut runs mid-operation
    return true
  }

  /** Keys let go during a modal operation (Ctrl and Shift change snapping and precision). */
  handleKeyUp(event: KeyboardEvent): void {
    const modal = this.modal
    if (!modal || (modal.type !== 'transform' && modal.type !== 'inset')) return
    if (event.key === 'Control' || event.key === 'Meta' || event.key === 'Shift') {
      modal.ctrl = event.ctrlKey || event.metaKey
      modal.shift = event.shiftKey
      this.update()
    }
  }

  /* ---------------- the gizmo's drags ---------------- */

  private gizmoSession: TransformSession | null = null

  gizmoStart(): void {
    const state = this.state
    if (state.readOnly) return
    this.gizmoSession = startSession(state, {
      pivot: state.pivot,
      orientation: state.orientation,
      proportional: state.mode === 'edit' && state.proportional ? state.proportionalSize : null,
    })
    if (!this.gizmoSession || !beginPreview(this.host.store)) this.gizmoSession = null
  }

  gizmoChange(value: TransformValue): void {
    const base = this.host.store.getState().previewBase
    if (!this.gizmoSession || !base) return
    setPreview(this.host.store, { doc: applySession(base.doc, this.gizmoSession, value) })
  }

  gizmoEnd(kind: TransformKind): void {
    if (!this.gizmoSession) return
    this.gizmoSession = null
    commitPreview(this.host.store, this.host.label(kind))
  }

  /** Esc while the gizmo drags is the gizmo's own; a lost drag still ends cleanly. */
  abandonGizmo(): void {
    if (!this.gizmoSession) return
    this.gizmoSession = null
    cancelPreview(this.host.store)
  }
}

function parseTyped(text: string): number | null {
  if (!text || text === '-' || text === '.' || text === '-.') return null
  const value = Number(text)
  return Number.isFinite(value) ? value : null
}

function rectOf(a: { x: number; y: number }, b: { x: number; y: number }): ScreenRect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }
}

function vec(p: THREE.Vector3): Vec3 {
  return [p.x, p.y, p.z]
}

const round = (value: number) => Number(value.toFixed(5))


import type { Rect } from '../../../object/bounds'
import type { Point } from '../../../object/transform'
import { snap, type SnapCandidate, type SnapResult } from '../../../services/snapping'
import { snapSuspended } from '../../../tools/shortcuts'
import { toScreen } from '../../../shell/viewport'
import { sortedArtboards } from '../model/document'
import { applyTracePatch } from '../model/patch'
import { pick } from './select'
import { artboardAt, artboardContents, moveArtboard, updateArtboard } from './artboards'
import { moveGuide } from './guides'
import type { TraceEditor } from './editor'
import type { PointerInput } from './gestures'
import { smartMark, snapBox, snapCandidates, snapPointTo, type SnapMark } from './snap'
import { transformPatch } from './transform'
import { objectSelection } from '../model/selection'

/**
 * The document's furniture on the canvas (26.10): guides dragged out of the
 * rulers and moved with the Selection tool, and the Artboard tool — drag on
 * the canvas to make an artboard, drag one to move it (with its artwork, as
 * the person prefers), drag an edge or a corner to resize it. Each gesture is
 * one undoable step, previewed while it runs, snapping as a move does, and
 * suspended by the suite's modifier like every snap.
 *
 * An artboard lines up with the others as an object does (36.22): drawn,
 * moved or resized, its edges and centre snap to the other artboards' and to
 * the artwork's, equal gaps between artboards are found, and the smart guide
 * is drawn between what lined up — the same marks an object's move draws.
 */

/** The rulers' thickness, in screen pixels. */
export const RULER_SIZE = 18
/** How near a guide or an artboard's edge the pointer must be to take it, in screen pixels. */
const GRAB_PX = 4
const HANDLE_PX = 6

export type FurnitureToolId = 'trace.artboard'

export function isFurnitureTool(id: string): id is FurnitureToolId {
  return id === 'trace.artboard'
}

type Handle = { x: 0 | 0.5 | 1; y: 0 | 0.5 | 1 }

type Gesture =
  | { kind: 'newGuide'; axis: 'x' | 'y'; at: number; candidates: SnapCandidate[] }
  | { kind: 'moveGuide'; id: string; axis: 'x' | 'y'; at: number; candidates: SnapCandidate[] }
  | { kind: 'newArtboard'; start: Point; end: Point; candidates: SnapCandidate[]; startHits: SnapResult[] }
  | { kind: 'moveArtboard'; id: string; start: Point; from: Rect; dx: number; dy: number; moved: boolean; candidates: SnapCandidate[] }
  | { kind: 'resizeArtboard'; id: string; handle: Handle; from: Rect; rect: Rect; candidates: SnapCandidate[] }

export interface FurnitureOverlay {
  /** A guide being placed or moved, in document space. */
  guide: { axis: 'x' | 'y'; at: number } | null
  /** An artboard being drawn or resized. */
  artboard: Rect | null
  /** What an artboard being drawn, moved or resized lined up with (36.22). */
  snaps: SnapMark[]
}

const NO_OVERLAY: FurnitureOverlay = { guide: null, artboard: null, snaps: [] }

/**
 * Equal gaps between artboards (36.22): for each artboard and its nearest
 * neighbour along an axis, overlapping it across the other, the places a
 * moving artboard's near edge would sit to repeat the gap after the pair, and
 * its far edge before it — as the object spacing provider does for artwork.
 */
export function artboardSpacing(boards: readonly (Rect & { id: string })[], excludeId: string | null): SnapCandidate[] {
  const items = boards.filter((b) => b.id !== excludeId)
  const out: SnapCandidate[] = []
  for (const axis of ['x', 'y'] as const) {
    const lo = (b: Rect) => (axis === 'x' ? b.x : b.y)
    const hi = (b: Rect) => (axis === 'x' ? b.x + b.width : b.y + b.height)
    const across = (a: Rect, b: Rect) => (axis === 'x' ? a.y < b.y + b.height && b.y < a.y + a.height : a.x < b.x + b.width && b.x < a.x + a.width)
    const sorted = [...items].sort((a, b) => lo(a) - lo(b))
    for (let i = 0; i < sorted.length; i++) {
      const a = sorted[i]
      for (let j = i + 1; j < sorted.length; j++) {
        const b = sorted[j]
        if (lo(b) < hi(a) || !across(a, b)) continue
        const gap = lo(b) - hi(a)
        if (gap <= 0) break
        out.push({ axis, at: hi(b) + gap, kind: 'spacing', sourceIds: [`${a.id}|${b.id}|after`], labelKey: 'trace.snap.spacing', measure: gap })
        out.push({ axis, at: lo(a) - gap, kind: 'spacing', sourceIds: [`${a.id}|${b.id}|before`], labelKey: 'trace.snap.spacing', measure: gap })
        break
      }
    }
  }
  return out
}

const HANDLES: Handle[] = [
  { x: 0, y: 0 },
  { x: 0.5, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 0.5 },
  { x: 1, y: 1 },
  { x: 0.5, y: 1 },
  { x: 0, y: 1 },
  { x: 0, y: 0.5 },
]

export class FurnitureGestures {
  overlay: FurnitureOverlay = NO_OVERLAY
  readOnly = false
  private gesture: Gesture | null = null

  constructor(readonly editor: TraceEditor) {}

  get active(): boolean {
    return this.gesture !== null
  }

  cancel(): void {
    this.gesture = null
    this.overlay = NO_OVERLAY
    this.editor.setPreview(null)
  }

  private candidates(): SnapCandidate[] {
    const payload = this.editor.shown
    const scene = this.editor.shownScene
    if (!payload || !scene || !this.editor.preferences.snapping) return []
    return snapCandidates(payload, scene, this.editor.visibleRect(), [], this.editor.viewport.scale, { ...this.editor.snapOptions(payload), guides: [] })
  }

  /**
   * What an artboard snaps to (36.22): the other artboards' edges and centres,
   * the artwork's, the guides and the grid, and the gaps the artboards keep —
   * never its own edges, and not the gaps between objects, which are about
   * artwork rather than pages.
   */
  private artboardCandidates(movingId: string | null): SnapCandidate[] {
    const payload = this.editor.shown
    const scene = this.editor.shownScene
    if (!payload || !scene || !this.editor.preferences.snapping) return []
    const options = this.editor.snapOptions(payload)
    // the artwork that moves with the artboard moves too: it is nothing to line up with
    const riding = movingId && this.editor.preferences.moveArtwork ? artboardContents(payload, movingId) : []
    const all = snapCandidates(payload, scene, this.editor.visibleRect(), riding, this.editor.viewport.scale, options)
    const own = all.filter((c) => c.kind !== 'spacing' && !(movingId && c.sourceIds?.includes(movingId)))
    return options.targets.spacing ? [...own, ...artboardSpacing(sortedArtboards(payload.artboards), movingId)] : own
  }

  /** A snap as the overlay draws it: a smart guide to what it lined up with, or a plain line. */
  private mark(c: SnapCandidate, landed: Rect): SnapMark {
    const editor = this.editor
    if (editor.preferences.smartGuides && editor.shown && editor.shownScene) return smartMark(editor.shown, editor.shownScene, c, landed)
    return { axis: c.axis, at: c.at, labelKey: c.labelKey }
  }

  private snapAxis(at: number, axis: 'x' | 'y', candidates: readonly SnapCandidate[], input: PointerInput): number {
    if (snapSuspended(input) || !candidates.length) return at
    return snap(at, axis, candidates, { scale: this.editor.viewport.scale, tolerancePx: this.editor.preferences.snapTolerance, movingIds: [] }).value
  }

  /** A guide under a surface point, if one can be taken. */
  guideAt(x: number, y: number): string | null {
    const editor = this.editor
    const payload = editor.payload
    if (!payload || !editor.preferences.showGuides || editor.preferences.lockGuides) return null
    const v = editor.viewport
    for (const g of [...(payload.guides ?? [])].reverse()) {
      if (g.locked) continue
      if (g.artboardId) {
        const a = payload.artboards.find((b) => b.id === g.artboardId)
        if (!a) continue
        const d = editor.toDocument(x, y)
        if (g.axis === 'x' ? d.y < a.y || d.y > a.y + a.height : d.x < a.x || d.x > a.x + a.width) continue
      }
      const s = toScreen(v, g.axis === 'x' ? { x: g.at, y: 0 } : { x: 0, y: g.at })
      const t = toScreen(v, g.axis === 'x' ? { x: g.at, y: 1 } : { x: 1, y: g.at })
      // the line through s and t, measured on screen (the view may be rotated)
      const dx = t.x - s.x
      const dy = t.y - s.y
      const len = Math.hypot(dx, dy) || 1
      const dist = Math.abs((x - s.x) * dy - (y - s.y) * dx) / len
      if (dist <= GRAB_PX) return g.id
    }
    return null
  }

  /** An artboard handle under a surface point, for the Artboard tool. */
  private handleAt(x: number, y: number): { id: string; handle: Handle } | null {
    const payload = this.editor.payload
    if (!payload) return null
    const v = this.editor.viewport
    for (const a of [...sortedArtboards(payload.artboards)].reverse()) {
      for (const h of HANDLES) {
        const s = toScreen(v, { x: a.x + a.width * h.x, y: a.y + a.height * h.y })
        if (Math.abs(s.x - x) <= HANDLE_PX && Math.abs(s.y - y) <= HANDLE_PX) return { id: a.id, handle: h }
      }
    }
    return null
  }

  /** The cursor over the furniture at a surface point, or null. */
  cursorAt(tool: string, x: number, y: number): string | null {
    if (this.editor.preferences.showRulers && (x < RULER_SIZE || y < RULER_SIZE)) return x < RULER_SIZE && y < RULER_SIZE ? null : y < RULER_SIZE ? 'row-resize' : 'col-resize'
    if (tool === 'trace.artboard') {
      const h = this.handleAt(x, y)
      if (h) {
        const { x: hx, y: hy } = h.handle
        return hx === 0.5 ? 'ns-resize' : hy === 0.5 ? 'ew-resize' : (hx === hy) ? 'nwse-resize' : 'nesw-resize'
      }
      const payload = this.editor.payload
      return payload && artboardAt(payload, this.editor.toDocument(x, y)) ? 'move' : 'crosshair'
    }
    if (tool !== 'select' && tool !== 'transform' && tool !== 'trace.direct') return null
    const g = this.guideAt(x, y)
    if (g) return this.editor.payload?.guides?.find((k) => k.id === g)?.axis === 'x' ? 'col-resize' : 'row-resize'
    return null
  }

  /**
   * Feed a pointer step. Returns true when the furniture took it — a press
   * on a ruler, on a guide with nothing drawn under it, or anything the
   * Artboard tool does.
   */
  pointer(tool: string, input: PointerInput): boolean {
    if (input.phase === 'down') return this.down(tool, input)
    const g = this.gesture
    if (!g) return false
    if (input.phase === 'cancel') {
      this.cancel()
      return true
    }
    if (input.phase === 'move') return this.move(g, input)
    return this.up(g)
  }

  private down(tool: string, input: PointerInput): boolean {
    const editor = this.editor
    const payload = editor.payload
    if (!payload) return false
    const p = editor.toDocument(input.x, input.y)
    const rulers = editor.preferences.showRulers
    // a ruler: drag a guide out of it
    if (rulers && (input.x < RULER_SIZE || input.y < RULER_SIZE)) {
      if (this.readOnly || (input.x < RULER_SIZE && input.y < RULER_SIZE)) return true
      const axis = input.y < RULER_SIZE ? 'y' : 'x'
      this.gesture = { kind: 'newGuide', axis, at: axis === 'x' ? p.x : p.y, candidates: this.candidates() }
      editor.setPreferences({ showGuides: true })
      return true
    }
    if (this.readOnly) return false
    if (tool === 'trace.artboard') {
      const h = this.handleAt(input.x, input.y)
      if (h) {
        const a = payload.artboards.find((b) => b.id === h.id)!
        editor.setActiveArtboard(a.id)
        const from = { x: a.x, y: a.y, width: a.width, height: a.height }
        this.gesture = { kind: 'resizeArtboard', id: a.id, handle: h.handle, from, rect: from, candidates: this.artboardCandidates(a.id) }
        return true
      }
      const under = artboardAt(payload, p)
      if (under) {
        editor.setActiveArtboard(under.id)
        const from = { x: under.x, y: under.y, width: under.width, height: under.height }
        this.gesture = { kind: 'moveArtboard', id: under.id, start: p, from, dx: 0, dy: 0, moved: false, candidates: this.artboardCandidates(under.id) }
        return true
      }
      // the corner pressed snaps too (36.22): a new artboard starts level with the one beside it
      const candidates = this.artboardCandidates(null)
      const ctx = { scale: editor.viewport.scale, tolerancePx: editor.preferences.snapTolerance, movingIds: [] }
      const start = snapSuspended(input) || !candidates.length ? { x: p.x, y: p.y, hits: [] } : snapPointTo(p, candidates, ctx)
      this.gesture = { kind: 'newArtboard', start: { x: start.x, y: start.y }, end: { x: start.x, y: start.y }, candidates, startHits: start.hits }
      return true
    }
    // a guide, with a selection tool, where nothing drawn would be picked instead
    if (tool !== 'select' && tool !== 'transform' && tool !== 'trace.direct') return false
    const guide = this.guideAt(input.x, input.y)
    if (guide) {
      const scene = editor.scene
      const hit = scene ? pick(payload, scene, p, { scale: editor.viewport.scale, scope: editor.selection.scope }) : null
      if (hit) return false
      const g = payload.guides!.find((k) => k.id === guide)!
      editor.selectGuide(guide)
      this.gesture = { kind: 'moveGuide', id: guide, axis: g.axis, at: g.at, candidates: this.candidates() }
      return true
    }
    return false
  }

  private move(g: Gesture, input: PointerInput): boolean {
    const editor = this.editor
    const payload = editor.payload
    if (!payload) return false
    const p = editor.toDocument(input.x, input.y)
    switch (g.kind) {
      case 'newGuide':
      case 'moveGuide': {
        g.at = this.snapAxis(g.axis === 'x' ? p.x : p.y, g.axis, g.candidates, input)
        this.overlay = { guide: { axis: g.axis, at: g.at }, artboard: null, snaps: [] }
        if (g.kind === 'moveGuide') {
          const edit = moveGuide(payload, g.id, g.at)
          editor.setPreview(edit.patch ? applyTracePatch(payload, edit.patch, { preview: true }) : null)
        }
        return true
      }
      case 'newArtboard': {
        const s = snapSuspended(input) || !g.candidates.length ? { x: p.x, y: p.y, hits: [] } : snapPointTo(p, g.candidates, { scale: editor.viewport.scale, tolerancePx: editor.preferences.snapTolerance, movingIds: [] })
        g.end = { x: s.x, y: s.y }
        const rect = normal(g.start, g.end)
        // what both corners lined up with, drawn between the new artboard and it
        const hits = snapSuspended(input) ? s.hits : [...g.startHits, ...s.hits]
        this.overlay = { guide: null, artboard: rect, snaps: hits.map((h) => this.mark(h.candidate!, rect)) }
        return true
      }
      case 'moveArtboard': {
        let dx = p.x - g.start.x
        let dy = p.y - g.start.y
        if (input.shift) {
          if (Math.abs(dx) > Math.abs(dy)) dy = 0
          else dx = 0
        }
        g.moved = g.moved || Math.hypot(dx, dy) * editor.viewport.scale > 3
        if (!g.moved) return false
        // the artboard as a box, snapped as a moving object is (36.22): Shift keeps the axis instead
        const snaps: SnapMark[] = []
        if (g.candidates.length && !input.shift && !snapSuspended(input)) {
          const s = snapBox({ ...g.from, x: g.from.x + dx, y: g.from.y + dy }, g.candidates, { scale: editor.viewport.scale, tolerancePx: editor.preferences.snapTolerance, movingIds: [] })
          dx += s.dx
          dy += s.dy
          const landed = { ...g.from, x: g.from.x + dx, y: g.from.y + dy }
          for (const r of [s.x, s.y]) if (r?.candidate) snaps.push(this.mark(r.candidate, landed))
        }
        g.dx = dx
        g.dy = dy
        this.overlay = { guide: null, artboard: null, snaps }
        const edit = moveArtboard(payload, g.id, g.dx, g.dy, editor.preferences.moveArtwork, (ids, m) => (ids.length ? transformPatch(payload, objectSelection(ids), m) : null))
        editor.setPreview(edit.patch ? applyTracePatch(payload, edit.patch, { preview: true }) : null)
        return true
      }
      case 'resizeArtboard': {
        const s = snapSuspended(input) || !g.candidates.length ? { x: p.x, y: p.y, hits: [] } : snapPointTo(p, g.candidates, { scale: editor.viewport.scale, tolerancePx: editor.preferences.snapTolerance, movingIds: [] })
        const f = g.from
        let x0 = f.x
        let y0 = f.y
        let x1 = f.x + f.width
        let y1 = f.y + f.height
        if (g.handle.x === 0) x0 = s.x
        if (g.handle.x === 1) x1 = s.x
        if (g.handle.y === 0) y0 = s.y
        if (g.handle.y === 1) y1 = s.y
        g.rect = normal({ x: x0, y: y0 }, { x: x1, y: y1 })
        this.overlay = { guide: null, artboard: g.rect, snaps: s.hits.map((h) => this.mark(h.candidate!, g.rect)) }
        return true
      }
    }
  }

  private up(g: Gesture): boolean {
    const editor = this.editor
    const payload = editor.payload
    this.gesture = null
    this.overlay = NO_OVERLAY
    editor.setPreview(null)
    if (!payload) return true
    const h = editor.text.history
    switch (g.kind) {
      case 'newGuide': {
        // let go back over the ruler: no guide
        const v = editor.viewport
        const s = toScreen(v, g.axis === 'x' ? { x: g.at, y: 0 } : { x: 0, y: g.at })
        if ((g.axis === 'x' ? s.x : s.y) < RULER_SIZE) return true
        editor.addGuide(g.axis, g.at)
        return true
      }
      case 'moveGuide': {
        // dragged back onto a ruler: the guide is deleted
        const v = editor.viewport
        const s = toScreen(v, g.axis === 'x' ? { x: g.at, y: 0 } : { x: 0, y: g.at })
        if (editor.preferences.showRulers && (g.axis === 'x' ? s.x : s.y) < RULER_SIZE) editor.deleteGuides([g.id])
        else editor.moveGuideTo(g.id, g.at)
        return true
      }
      case 'newArtboard': {
        const r = normal(g.start, g.end)
        // a click, not a drag, makes nothing
        if (r.width * editor.viewport.scale < 4 || r.height * editor.viewport.scale < 4) return true
        editor.newArtboard(r)
        return true
      }
      case 'moveArtboard':
        if (g.moved) editor.moveArtboardBy(g.id, g.dx, g.dy)
        return true
      case 'resizeArtboard':
        if (g.rect.width >= 1 && g.rect.height >= 1) editor.applyEdit(updateArtboard(payload, g.id, g.rect), h.artboardResize)
        return true
    }
  }
}

function normal(a: Point, b: Point): Rect {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) }
}

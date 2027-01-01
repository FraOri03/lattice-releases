import { fillAt } from '../model/gradient'
import type { Rect } from '../../../object/bounds'
import { applyToPoint, invert, type Point } from '../../../object/transform'
import { creativePreviews } from '../../../services/imagePreviews'
import { srgb, type CreativeColor } from '../../../services/color'
import { fit, pan, toScreen } from '../../../shell/viewport'
import type { SnapCandidate } from '../../../services/snapping'
import { editDomains, editFrames } from '../model/overrides'
import { applyFolioPatch } from '../model/patch'
import { pageAt } from '../model/spreads'
import type { FolioPayload, FrameDomain } from '../model/types'
import { handlesOf, PORT_PX, portsOf, TURN_PX, wrapHandles, type WrapHandle } from '../render/overlay'
import type { FolioEditor } from './editor'
import { addFrame, contentMoved, duplicateSelection, framesIn, hitFrame, insideFrame, moveContent, movedBy, setFrames, sizedBy, takeFromMaster, threadInto, turnedBy, type Handle } from './frames'
import { addGuide, removeGuide, setGuide } from './pages'
import { guidesOf, marksOf, SNAP_PX, snapBox, snapCandidates, snapContext, snapEdges } from './snap'
import { placeLoaded } from './place'
import { addPoint, closesPen, editShape, finishPen, pointMoved, shapePoints, type ShapePoint } from './shapeEdit'
import { commentAt, newAnchor, openComment } from './comments'
import { editText, endText, offsetAtPoint, selectAround, setCaret } from './story'
import { tableCursor, tableDrag } from './tableGestures'

/**
 * The pointer on the pages (29.3): one press at a time, each kind of drag its
 * own small object. While a drag is on, what it would do is shown by laying out
 * a payload that is not the document's (`setPreview`); letting go makes one step
 * of it, and Escape makes none.
 */

export const FOLIO_TOOLS = {
  image: 'folio.imageFrame',
  rectangle: 'folio.rectangle',
  ellipse: 'folio.ellipse',
  pen: 'folio.pen',
  thread: 'folio.thread',
  guide: 'folio.guide',
  comment: 'folio.comment',
} as const

export interface FolioPointer {
  /** Screen pixels, from the canvas's corner. */
  x: number
  y: number
  shift: boolean
  alt: boolean
  /** Ctrl, or ⌘. */
  ctrl: boolean
}

export interface GuideDrag {
  axis: 'x' | 'y'
  /** On the pasteboard. */
  at: number
  pageId: string
  spread: boolean
}

interface Drag {
  move(p: FolioPointer, at: Point): void
  /** `moved`: it went further than a click's tremble. */
  up(p: FolioPointer, at: Point, moved: boolean): void
}

const rectBetween = (a: Point, b: Point): Rect => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) })

const CLICK_PX = 3
const CREATING = new Set<string>(['text', FOLIO_TOOLS.image, FOLIO_TOOLS.rectangle, FOLIO_TOOLS.ellipse, FOLIO_TOOLS.thread])

export class FolioGestures {
  /** A rectangle being dragged out, on the pasteboard: a marquee, or a frame to be. */
  area: { rect: Rect; kind: 'marquee' | 'frame' } | null = null
  guide: GuideDrag | null = null
  /** Asked to go back to the selection tool: a frame was drawn. */
  onDone: (() => void) | null = null
  private drag: Drag | null = null
  private start: FolioPointer | null = null
  private moved = false

  constructor(
    readonly editor: FolioEditor,
    private readonly canEdit: () => boolean,
  ) {}

  get busy(): boolean {
    return !!this.drag
  }

  private view = (p: Point) => toScreen(this.editor.viewport, p)

  down(tool: string, p: FolioPointer): void {
    this.start = p
    this.moved = false
    const at = this.editor.toDocument(p)
    this.drag = this.begin(tool, p, at)
    const page = pageAt(this.editor.layout.pages, at.x, at.y)
    if (page && this.editor.scope.kind === 'document' && tool !== 'hand' && tool !== 'zoom') this.editor.setCurrentPage(page.page.id)
  }

  move(p: FolioPointer): void {
    if (!this.drag || !this.start) return
    if (!this.moved && Math.hypot(p.x - this.start.x, p.y - this.start.y) < CLICK_PX) return
    this.moved = true
    this.drag.move(p, this.editor.toDocument(p))
  }

  up(p: FolioPointer): void {
    const { drag, moved } = this
    this.clear()
    drag?.up(p, this.editor.toDocument(p), moved)
    this.editor.touch()
  }

  /** Give the drag up: nothing happened. */
  cancel(): boolean {
    if (!this.drag) return false
    this.clear()
    this.editor.touch()
    return true
  }

  private clear(): void {
    this.drag = null
    this.start = null
    this.area = null
    this.guide = null
    this.pointing = null
    this.editor.marks = []
    this.editor.setPreview(null)
  }

  /* ------------------------------ what a press begins ------------------------------ */

  private begin(tool: string, p: FolioPointer, at: Point): Drag | null {
    const { editor } = this
    if (tool === 'hand') return this.panning(p)
    if (tool === 'zoom') return this.zooming(p, at)
    if (tool === 'eyedropper') return this.canEdit() ? { move: () => {}, up: (q, to) => this.sample(to, q.alt) } : null
    // what somebody said is read by whoever may read, and said by whoever may say
    const pin = tool === 'select' || tool === FOLIO_TOOLS.comment ? commentAt(editor, p) : null
    if (pin) return { move: () => {}, up: () => openComment(editor, pin) }
    if (tool === FOLIO_TOOLS.comment) return this.commenting(at)
    const editable = this.canEdit()
    const inTable = tableDrag(editor, tool, p, at, editable, (change) => this.show(change))
    if (inTable) return inTable
    // text being edited keeps the pointer while it is over its thread, whatever the tool
    if (editor.textEdit && !editor.threading) {
      const hit = hitFrame(editor, at)
      if (hit && editor.locate(hit.id)?.frame.domain.text?.storyId === editor.textEdit.storyId) {
        const to = offsetAtPoint(editor, hit.id, at)
        const anchor = p.shift ? editor.textEdit.caret.anchor : to
        setCaret(editor, anchor, to)
        return { move: (_, q) => setCaret(editor, anchor, offsetAtPoint(editor, hit.id, q)), up: () => {} }
      }
      if (tool !== 'text' || !hit) endText(editor)
    }
    if (!editable) return this.choosing(p, at)
    if (editor.loaded.length) return this.placing(at)
    if (editor.threading) return this.threading(at)
    const port = this.portAt(p)
    if (port) {
      editor.threading = port
      editor.touch()
      return { move: () => {}, up: () => {} }
    }
    if (tool === FOLIO_TOOLS.thread) {
      const hit = hitFrame(editor, at)
      const text = hit && editor.locate(hit.id)?.frame.domain.text
      if (!hit || !text) return null
      editor.select([hit.id])
      const from = hit.id
      editor.threading = from
      return {
        move: (_, q) => {
          this.pointing = q
          editor.touch(true)
        },
        // a drag from one frame to another joins them at once; a click leaves the text waiting for the next
        up: (_, q, moved) => {
          const to = moved ? hitFrame(editor, q) : null
          if (to && to.id !== from) threadInto(editor, { id: to.id })
        },
      }
    }
    if (tool === FOLIO_TOOLS.guide) {
      const g = this.guideAt(p)
      if (g) return this.draggingGuide(g)
      return this.newGuide(p.alt ? 'y' : 'x')
    }
    if (tool === 'text') {
      const hit = hitFrame(editor, at)
      if (hit && editor.locate(hit.id)?.frame.domain.text) {
        editText(editor, hit.id, at)
        const from = editor.textEdit?.caret.focus ?? 0
        return { move: (_, q) => setCaret(editor, from, offsetAtPoint(editor, hit.id, q)), up: () => {} }
      }
    }
    if (tool === FOLIO_TOOLS.pen) return this.penning(at)
    if (CREATING.has(tool)) return this.drawing(tool, at)
    return this.selecting(p, at)
  }

  /** The picture the cursor carries, put down: as large as it is where it is clicked, or in the rectangle drawn for it. */
  private placing(start: Point): Drag {
    const { editor } = this
    const next = editor.loaded[0]
    const like = Math.abs((next.height * next.scaleY) / (next.width * next.scaleX))
    const box = (at: Point, free: boolean): Rect => {
      if (free) return rectBetween(start, at)
      // drawn in the picture's own proportions; Shift lets go of them
      const width = Math.max(Math.abs(at.x - start.x), Math.abs(at.y - start.y) / like)
      return { x: at.x < start.x ? start.x - width : start.x, y: at.y < start.y ? start.y - width * like : start.y, width, height: width * like }
    }
    return {
      move: (p, at) => {
        this.area = { rect: box(at, p.shift), kind: 'frame' }
        editor.touch(true)
      },
      up: (p, at, moved) => {
        const rect = box(at, p.shift)
        placeLoaded(editor, moved && rect.width >= 1 && rect.height >= 1 ? { rect } : { at, replace: p.alt })
      },
    }
  }

  /** A corner where it is clicked, a smooth point where it is dragged; back at the first, the shape is closed. */
  private penning(at: Point): Drag {
    const { editor } = this
    const reach = 8 / editor.viewport.scale
    if (closesPen(editor.pen, at, reach)) {
      return {
        move: () => {},
        up: () => {
          if (finishPen(editor)) this.onDone?.()
        },
      }
    }
    const had = editor.pen
    const put = (x: number, y: number) => {
      editor.pen = [...had, { x: at.x, y: at.y, inX: -x, inY: -y, outX: x, outY: y, kind: x || y ? 'm' : 'c' }]
      editor.touch(true)
    }
    put(0, 0)
    return { move: (_, q) => put(q.x - at.x, q.y - at.y), up: () => {} }
  }

  private pointAt(p: FolioPointer): ShapePoint | null {
    // the handles are over the points they bend
    for (const s of shapePoints(this.editor).reverse()) {
      const v = this.view(s.at)
      if (Math.abs(p.x - v.x) <= 6 && Math.abs(p.y - v.y) <= 6) return s.point
    }
    return null
  }

  private movingPoint(point: ShapePoint): Drag {
    const { editor } = this
    const edge = editor.shapeOf!
    editor.shapeOf = { ...edge, point: { ...point, part: 'anchor' } }
    let last: { to: Point; loose: boolean } | null = null
    const patch = (d: FolioPayload) => last && pointMoved(editor, d, edge, point, last.to, last.loose)
    // where the frame was when the drag began is what its points are measured in
    const start = editor.locate(edge.id)
    return {
      move: (p, at) => {
        last = { to: at, loose: p.alt }
        editor.setPreview(null)
        if (start) this.show((d) => {
          const made = patch(d)
          return made && applyFolioPatch(d, made)
        })
      },
      up: () => {
        editor.setPreview(null)
        if (editor.payload) editor.apply(patch(editor.payload), edge.of ? editor.text.outline : editor.text.shape)
      },
    }
  }

  wrapAt(p: FolioPointer): WrapHandle['side'] | null {
    for (const h of wrapHandles(this.editor, this.view)) if (Math.hypot(p.x - h.at.x, p.y - h.at.y) <= 6) return h.side
    return null
  }

  /** The line text is kept from, pulled away from the frame or back to it. */
  private movingWrap(side: WrapHandle['side']): Drag | null {
    const { editor } = this
    const id = [...editor.selected][0]
    const l = editor.locate(id)
    const box = editor.boundsOf([id])
    if (!l || !box) return null
    const change = (at: Point) => {
      const v = side === 'top' ? box.y - at.y : side === 'bottom' ? at.y - box.y - box.height : side === 'inside' ? box.x - at.x : at.x - box.x - box.width
      return (d: FrameDomain) => ({ wrap: { ...d.wrap, offsets: { ...d.wrap.offsets, [side]: Math.round(v * 100) / 100 } } })
    }
    return {
      move: (_, at) =>
        this.show((d) => {
          const made = editDomains(d, [id], change(at))
          return made && applyFolioPatch(d, made)
        }),
      up: (_, at, moved) => void (moved && setFrames(editor, change(at), editor.text.wrap)),
    }
  }

  /** Where a drag of the thread tool has got to, for the line it draws. */
  pointing: Point | null = null

  private panning(from: FolioPointer): Drag {
    let last = from
    return {
      move: (p) => {
        this.editor.setViewport(pan(this.editor.viewport, p.x - last.x, p.y - last.y))
        last = p
      },
      up: () => {},
    }
  }

  private zooming(from: FolioPointer, start: Point): Drag {
    return {
      move: (_, at) => this.dragOut(rectBetween(start, at)),
      up: (p, at, moved) => {
        if (!moved) return this.editor.zoomBy(p.alt ? -1 : 1, from)
        const r = rectBetween(start, at)
        if (r.width > 0 && r.height > 0) this.editor.setViewport(fit(this.editor.viewport, r, 0))
      },
    }
  }

  /** The colour under the pointer into the selection's fill, or with Alt its stroke. */
  private sample(at: Point, stroke: boolean): void {
    const color = colorAt(this.editor, at)
    if (color && this.editor.selected.size) setFrames(this.editor, stroke ? (d) => ({ stroke: color, strokeWidth: d.strokeWidth || 1 }) : { fill: color }, this.editor.text.appearance)
  }

  /* ------------------------------ selecting ------------------------------ */

  /** Reading only: what is pressed is selected, and nothing moves. */
  private choosing(p: FolioPointer, at: Point): Drag {
    const hit = hitFrame(this.editor, at)
    if (hit) this.pick(hit.id, p.shift)
    return hit ? { move: () => {}, up: () => {} } : this.marquee(p, at)
  }

  private dragOut(rect: Rect): void {
    this.area = { rect, kind: 'marquee' }
    this.editor.touch(true)
  }

  private pick(id: string, add: boolean): void {
    const { editor } = this
    if (!add) return void editor.select([id])
    const next = new Set(editor.selected)
    if (!next.delete(id)) next.add(id)
    editor.select(next)
  }

  private selecting(p: FolioPointer, at: Point): Drag | null {
    const { editor } = this
    if (editor.shapeOf) {
      const pt = this.pointAt(p)
      if (pt) return this.movingPoint(pt)
      const hit = hitFrame(editor, at)
      if (hit?.id === editor.shapeOf.id) {
        editor.shapeOf = { ...editor.shapeOf, point: null }
        return { move: () => {}, up: () => {} }
      }
      editor.shapeOf = null
    }
    const wrap = this.wrapAt(p)
    if (wrap) return this.movingWrap(wrap)
    const handle = this.handleAt(p)
    if (handle) return handle.turn ? this.turning(at) : this.sizing(handle.handle)
    // the picture inside its frame, once it was asked for
    if (editor.contentOf) {
      const l = editor.locate(editor.contentOf)
      const back = l && invert(l.matrix)
      const q = back && applyToPoint(back, at)
      if (l && q && insideFrame(l.frame.domain, q.x, q.y)) return this.movingContent(editor.contentOf, at)
    }
    if (p.ctrl && p.shift) {
      const hit = hitFrame(editor, at, { masters: true })
      if (hit?.master) return takeFromMaster(editor, hit.placed.page.id, hit.id) ? this.moving(at) : null
    }
    // Ctrl reaches the frame behind the one selected
    const only = editor.selected.size === 1 ? [...editor.selected][0] : undefined
    const hit = (p.ctrl && !p.shift && hitFrame(editor, at, { below: only })) || hitFrame(editor, at)
    if (hit) {
      if (p.shift || !editor.selected.has(hit.id)) this.pick(hit.id, p.shift)
      return editor.selected.has(hit.id) ? this.moving(at, hit.id) : { move: () => {}, up: () => {} }
    }
    const g = this.guideAt(p)
    if (g) return this.draggingGuide(g)
    if (!p.shift) editor.select([])
    return this.marquee(p, at)
  }

  private marquee(p: FolioPointer, start: Point): Drag {
    const { editor } = this
    const had = p.shift ? [...editor.selected] : []
    if (!p.shift) editor.select([])
    return {
      move: (_, at) => this.dragOut(rectBetween(start, at)),
      up: (_, at, moved) => moved && editor.select([...had, ...framesIn(editor, rectBetween(start, at))]),
    }
  }

  private show(change: (p: FolioPayload) => FolioPayload | null): void {
    const p = this.editor.payload
    if (p) this.editor.setPreview(change(p))
  }

  private free(): string[] {
    return this.editor.selection().filter((l) => !l.frame.flags.locked).map((l) => l.frame.id)
  }

  private moving(start: Point, pressed?: string): Drag {
    const { editor } = this
    const ids = this.free()
    const box = editor.boundsOf(ids)
    let by = { x: 0, y: 0 }
    let copying = false
    let spread = -1
    let candidates: readonly SnapCandidate[] = []
    return {
      move: (p, at) => {
        if (!box) return
        by = { x: at.x - start.x, y: at.y - start.y }
        if (p.shift) by = Math.abs(by.x) > Math.abs(by.y) ? { x: by.x, y: 0 } : { x: 0, y: by.y }
        copying = p.alt
        const over = pageAt(editor.layout.pages, box.x + box.width / 2 + by.x, box.y + box.height / 2 + by.y)
        if (over && over.spread !== spread) {
          spread = over.spread
          candidates = snapCandidates(editor, spread, new Set(ids))
        }
        editor.marks = []
        if (!p.ctrl && over) {
          const s = snapBox(editor, { ...box, x: box.x + by.x, y: box.y + by.y }, spread, candidates)
          // a drag held straight is not pulled off its line
          by = { x: by.x + (p.shift && !by.x ? 0 : s.dx), y: by.y + (p.shift && !by.y ? 0 : s.dy) }
          editor.marks = s.marks
        }
        this.show((d) => {
          const patch = movedBy(editor, d, ids, by.x, by.y, false)
          return patch && applyFolioPatch(d, patch)
        })
      },
      up: (p, _, moved) => {
        const doc = editor.payload
        // a click on one of several leaves only it
        if (!moved) return pressed && !p.shift && editor.selected.size > 1 ? editor.select([pressed]) : undefined
        if (!doc || !ids.length) return
        if (copying) duplicateSelection(editor, by)
        else editor.apply(movedBy(editor, doc, ids, by.x, by.y, true), editor.text.move)
      },
    }
  }

  private movingContent(id: string, start: Point): Drag {
    const { editor } = this
    return {
      move: (_, at) =>
        this.show((d) => {
          const patch = contentMoved(editor, d, id, at.x - start.x, at.y - start.y)
          return patch && applyFolioPatch(d, patch)
        }),
      up: (_, at, moved) => moved && moveContent(editor, at.x - start.x, at.y - start.y),
    }
  }

  private sizing(handle: Handle): Drag | null {
    const { editor } = this
    const id = [...editor.selected][0]
    const l = editor.locate(id)
    const back = l && invert(l.matrix)
    if (!l || !back) return null
    const candidates = snapCandidates(editor, l.placed.spread, new Set([id]))
    const upright = Math.abs(l.frame.transform[1]) < 1e-6
    let last: { to: Point; keep: boolean; centred: boolean } | null = null
    const patch = (d: FolioPayload) => last && editFrames(d, [id], (f) => sizedBy(f, handle, last!.to, last!))
    return {
      move: (p, at) => {
        let to = at
        editor.marks = []
        // the sides of a turned frame are lined up with nothing
        if (!p.ctrl && upright) {
          const ctx = snapContext(editor, [id])
          const x = handle[0] ? snapEdges([at.x], 'x', candidates, ctx) : null
          const y = handle[1] ? snapEdges([at.y], 'y', candidates, ctx) : null
          to = { x: at.x + (x?.delta ?? 0), y: at.y + (y?.delta ?? 0) }
          editor.marks = marksOf(editor, l.placed.spread, x?.at, y?.at)
        }
        last = { to: applyToPoint(back, to), keep: p.shift, centred: p.alt }
        this.show((d) => {
          const made = patch(d)
          return made && applyFolioPatch(d, made)
        })
      },
      up: () => void (editor.payload && editor.apply(patch(editor.payload), editor.text.resize)),
    }
  }

  private turning(start: Point): Drag | null {
    const { editor } = this
    const ids = this.free()
    const box = editor.boundsOf(ids)
    if (!box) return null
    const about = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    const angle = (q: Point) => Math.atan2(q.y - about.y, q.x - about.x)
    let by = 0
    return {
      move: (p, at) => {
        by = angle(at) - angle(start)
        if (p.shift) by = Math.round(by / (Math.PI / 12)) * (Math.PI / 12)
        this.show((d) => {
          const patch = turnedBy(editor, d, ids, by, about)
          return patch && applyFolioPatch(d, patch)
        })
      },
      up: (_, __, moved) => void (moved && editor.payload && editor.apply(turnedBy(editor, editor.payload, ids, by, about), editor.text.rotate)),
    }
  }

  /* ------------------------------ drawing frames ------------------------------ */

  /** A rectangle dragged out and lined up with what is near; `click` when it was only pressed. */
  private rectangle(start: Point, done: (rect: Rect) => void, click?: (at: Point) => void): Drag {
    const { editor } = this
    const page = pageAt(editor.layout.pages, start.x, start.y)
    const candidates = page ? snapCandidates(editor, page.spread, new Set()) : []
    const ctx = snapContext(editor)
    const near = (q: Point): Point => ({ x: q.x + (snapEdges([q.x], 'x', candidates, ctx)?.delta ?? 0), y: q.y + (snapEdges([q.y], 'y', candidates, ctx)?.delta ?? 0) })
    const from = near(start)
    let rect: Rect | null = null
    return {
      move: (p, at) => {
        let to = p.ctrl ? at : near(at)
        if (p.shift) {
          const side = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y))
          to = { x: from.x + side * Math.sign(to.x - from.x || 1), y: from.y + side * Math.sign(to.y - from.y || 1) }
        }
        rect = p.alt ? rectBetween({ x: from.x * 2 - to.x, y: from.y * 2 - to.y }, to) : rectBetween(from, to)
        this.area = { rect, kind: 'frame' }
        editor.touch(true)
      },
      up: (_, at, moved) => (moved && rect ? done(rect) : click?.(at)),
    }
  }

  /** A click is about what is there; a drag, about a part of the page. */
  private commenting(start: Point): Drag {
    const { editor } = this
    const about = (rect: Rect | null) => {
      editor.company.composing = newAnchor(editor, rect ? null : start, rect)
      this.onDone?.()
    }
    return {
      move: (_, at) => {
        this.area = { rect: rectBetween(start, at), kind: 'marquee' }
        editor.touch(true)
      },
      up: (_, at, moved) => about(moved ? rectBetween(start, at) : null),
    }
  }

  private drawing(tool: string, start: Point): Drag {
    const { editor } = this
    return this.rectangle(start, (rect) => {
      const content = tool === FOLIO_TOOLS.image ? 'image' : tool === 'text' ? 'text' : 'graphic'
      const id = addFrame(editor, { content, shape: tool === FOLIO_TOOLS.ellipse ? 'ellipse' : 'rect', rect })
      if (id && content === 'text') editText(editor, id)
      // the text tool stays, to type with; the others have done what they were for
      else if (id) this.onDone?.()
    })
  }

  private threading(start: Point): Drag {
    const { editor } = this
    return this.rectangle(
      start,
      (rect) => void threadInto(editor, { rect }),
      (at) => {
        const hit = hitFrame(editor, at)
        if (hit) threadInto(editor, { id: hit.id })
        // a click on the paper sets the text down
        else editor.threading = null
      },
    )
  }

  /* ------------------------------ guides ------------------------------ */

  /** A guide pulled out of a ruler. */
  fromRuler(axis: 'x' | 'y', p: FolioPointer): void {
    this.start = p
    this.moved = false
    this.drag = this.newGuide(axis)
  }

  private newGuide(axis: 'x' | 'y'): Drag {
    const { editor } = this
    const place = (p: FolioPointer, q: Point) => {
      const page = pageAt(editor.layout.pages, q.x, q.y)
      if (!page) return null
      const v = this.snapped(axis, q, p, null)
      return { pageId: page.page.id, at: v, local: v - (axis === 'x' ? page.x : page.y), spread: p.ctrl }
    }
    return {
      move: (p, q) => {
        const g = place(p, q)
        this.guide = g && { axis, at: g.at, pageId: g.pageId, spread: g.spread }
        editor.touch(true)
      },
      up: (p, q) => {
        const g = place(p, q)
        if (g && this.overView(axis, p)) addGuide(editor, g.pageId, { axis, at: g.local, spread: g.spread })
      },
    }
  }

  private draggingGuide(g: { pageId: string; id: string; axis: 'x' | 'y'; spread: boolean; origin: number }): Drag {
    const { editor } = this
    editor.select([])
    editor.guide = { pageId: g.pageId, guideId: g.id }
    editor.touch()
    return {
      move: (p, at) => {
        const s = this.snapped(g.axis, at, p, g.id)
        this.guide = { axis: g.axis, at: s, pageId: g.pageId, spread: g.spread }
        editor.touch(true)
      },
      up: (p, at, moved) => {
        if (!moved) return
        // pulled back onto its ruler, it is gone
        if (!this.overView(g.axis, p)) removeGuide(editor, g.pageId, g.id)
        else setGuide(editor, g.pageId, g.id, { at: this.snapped(g.axis, at, p, g.id) - g.origin })
      },
    }
  }

  private overView(axis: 'x' | 'y', p: FolioPointer): boolean {
    return axis === 'x' ? p.x > 0 : p.y > 0
  }

  private snapped(axis: 'x' | 'y', at: Point, p: FolioPointer, not: string | null): number {
    const v = axis === 'x' ? at.x : at.y
    const page = pageAt(this.editor.layout.pages, at.x, at.y)
    if (p.shift || !page) return v
    const list = snapCandidates(this.editor, page.spread, new Set()).filter((c) => !not || !c.sourceIds?.includes(not))
    return v + (snapEdges([v], axis, list, snapContext(this.editor))?.delta ?? 0)
  }

  /* ------------------------------ what is under the pointer ------------------------------ */

  private portAt(p: FolioPointer): string | null {
    if (this.editor.cells) return null
    for (const id of this.editor.selected) {
      const ports = portsOf(this.editor, id, this.view)
      if (ports && Math.abs(p.x - ports.out.x) <= PORT_PX && Math.abs(p.y - ports.out.y) <= PORT_PX) return id
    }
    return null
  }

  handleAt(p: { x: number; y: number }): { handle: Handle; turn: boolean } | null {
    const all = handlesOf(this.editor, this.view)
    for (const { handle, at } of all) if (Math.abs(p.x - at.x) <= 6 && Math.abs(p.y - at.y) <= 6) return { handle, turn: false }
    if (!all.length) return null
    // just outside a corner, the frame turns
    const l = this.editor.locate([...this.editor.selected][0])!
    const back = invert(l.matrix)
    const q = back && applyToPoint(back, this.editor.toDocument(p))
    if (q && insideFrame({ ...l.frame.domain, shape: 'rect' }, q.x, q.y)) return null
    for (const { handle, at } of all) if (handle[0] && handle[1] && Math.hypot(p.x - at.x, p.y - at.y) <= TURN_PX) return { handle, turn: true }
    return null
  }

  private guideAt(p: FolioPointer): { pageId: string; id: string; axis: 'x' | 'y'; spread: boolean; origin: number } | null {
    const { editor } = this
    const setup = editor.payload?.setup
    if (!setup?.guides.visible || setup.guides.locked) return null
    const at = editor.toDocument(p)
    const near = pageAt(editor.layout.pages, at.x, at.y)
    const spread = near && editor.layout.pages.spreads[near.spread]
    if (!spread) return null
    const reach = SNAP_PX / editor.viewport.scale
    for (const placed of spread.pages) {
      const over = at.x >= placed.x && at.x <= placed.x + placed.width && at.y >= placed.y && at.y <= placed.y + placed.height
      for (const g of guidesOf(editor, placed)) {
        if (g.master || g.locked || (!over && !g.spread)) continue
        if (Math.abs((g.axis === 'x' ? at.x : at.y) - g.position) <= reach) return { pageId: g.pageId, id: g.id, axis: g.axis, spread: g.spread, origin: g.axis === 'x' ? placed.x : placed.y }
      }
    }
    return null
  }

  /** Twice on a frame goes into it: a text to type in, a picture to move in its frame. */
  doubleClick(p: FolioPointer, tool: string): void {
    const { editor } = this
    if (!this.canEdit()) return
    const at = editor.toDocument(p)
    if (editor.textEdit) return selectAround(editor, offsetAtPoint(editor, editor.textEdit.frameId, at))
    if (tool !== 'select') return
    if (editor.shapeOf) return void addPoint(editor, at)
    const hit = hitFrame(editor, at)
    if (hit) return enterFrame(editor, hit.id, at)
    if (hitFrame(editor, at, { masters: true })) editor.say('masterItem')
  }

  tripleClick(p: FolioPointer): void {
    const { editor } = this
    if (editor.textEdit) selectAround(editor, offsetAtPoint(editor, editor.textEdit.frameId, editor.toDocument(p)), true)
  }

  cursor(tool: string, p: FolioPointer | null): string {
    const { editor } = this
    if (tool === 'hand') return this.busy ? 'grabbing' : 'grab'
    if (tool === 'zoom') return p?.alt ? 'zoom-out' : 'zoom-in'
    if (editor.threading || editor.loaded.length) return 'copy'
    if (!p) return 'default'
    if ((tool === 'select' || tool === FOLIO_TOOLS.comment) && commentAt(editor, p)) return 'pointer'
    if (tool === FOLIO_TOOLS.comment) return 'crosshair'
    const at = editor.toDocument(p)
    if (tool === FOLIO_TOOLS.pen) return closesPen(editor.pen, at, 8 / editor.viewport.scale) ? 'pointer' : 'crosshair'
    if (editor.shapeOf && this.pointAt(p)) return 'pointer'
    if (this.wrapAt(p)) return 'grab'
    if (tool === 'eyedropper' || CREATING.has(tool)) {
      const text = tool === 'text' && hitFrame(editor, at)
      return text && editor.locate(text.id)?.frame.domain.text ? 'text' : 'crosshair'
    }
    const g = this.guideAt(p)
    if (tool === FOLIO_TOOLS.guide) return g ? (g.axis === 'x' ? 'ew-resize' : 'ns-resize') : p.alt ? 'ns-resize' : 'ew-resize'
    const inTable = tableCursor(editor, tool, at, this.canEdit())
    if (inTable) return inTable
    if (this.portAt(p)) return 'pointer'
    const h = this.handleAt(p)
    if (h) return h.turn ? 'alias' : resizeCursor(editor, h.handle)
    const hit = hitFrame(editor, at)
    if (editor.textEdit && hit && editor.locate(hit.id)?.frame.domain.text?.storyId === editor.textEdit.storyId) return 'text'
    if (editor.contentOf) return 'grab'
    if (!hit && g) return g.axis === 'x' ? 'ew-resize' : 'ns-resize'
    return hit ? 'move' : 'default'
  }
}

const RESIZE = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize']

/** The arrow that runs the way the handle does, whichever way the frame is turned. */
function resizeCursor(editor: FolioEditor, [x, y]: Handle): string {
  const m = editor.locate([...editor.selected][0])!.frame.transform
  const angle = Math.atan2(m[1] * x + m[3] * y, m[0] * x + m[2] * y)
  return RESIZE[((Math.round(angle / (Math.PI / 4)) % 4) + 4) % 4]
}

/** Go into a frame: Enter's and a double click's. */
export function enterFrame(editor: FolioEditor, id: string, at?: Point): void {
  const d = editor.locate(id)?.frame.domain
  if (!d || editor.locate(id)?.frame.flags.locked) return
  if (d.text) void editText(editor, id, at)
  else if (d.image) {
    editor.select([id])
    editor.contentOf = id
    editor.touch()
  } else if (d.shape === 'path') editShape(editor, id)
}

/** The colour a page shows at a point: the topmost frame's fill, or its picture's pixel. */
export function colorAt(editor: FolioEditor, at: Point): CreativeColor | null {
  const hit = hitFrame(editor, at, { masters: true })
  const page = pageAt(editor.layout.pages, at.x, at.y)
  if (!hit) return page && at.x >= page.x && at.x <= page.x + page.width && at.y >= page.y && at.y <= page.y + page.height ? srgb(1, 1, 1) : null
  const item = editor.layout.items(hit.placed).find((i) => i.frame.id === hit.id)!
  const { image } = item.frame.domain
  const back = invert(item.frame.transform)
  const q = back && applyToPoint(back, { x: at.x - hit.placed.x, y: at.y - hit.placed.y })
  if (image && q) {
    const u = (q.x - image.x) / (image.width * image.scaleX)
    const v = (q.y - image.y) / (image.height * image.scaleY)
    const c = u >= 0 && v >= 0 && u < 1 && v < 1 ? creativePreviews.colorAt(image.source.blobId, u, v) : null
    // where the picture is seen through, it is what is behind it that shows
    if (c && c[3] > 0.5) return srgb(c[0], c[1], c[2])
  }
  return q && fillAt(item.frame.domain, q.x, q.y)
}

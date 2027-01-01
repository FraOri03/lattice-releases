import { useCallback, useEffect, useRef, useState } from 'react'
import { ContextMenu, useMenu } from '@/components/ui/ContextMenu'
import { cursorCss, cursorFor, CURSORS } from '@/lib/creative/tools/cursors'
import { cursorChannel } from '@/lib/creative/shell/statusBar'
import { pan, toScreen, zoomStep, zoomTo, fit } from '@/lib/creative/shell/viewport'
import { isMutable, presenceVisibility, type WorkMode } from '@/lib/creative/shell/workMode'
import { detectCreativeCapabilities } from '@/lib/creative/perf/capabilities'
import { creativeMemory, degradationFor, isOutOfMemory } from '@/lib/creative/perf/memory'
import { applyToPoint, IDENTITY, type Matrix } from '@/lib/creative/object/transform'
import { childrenOf } from '@/lib/creative/object/tree'
import { creativeText } from '@/lib/creative/tools/terminology'
import { markOpen, type TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import { TraceGLRenderer, type RenderStats } from '@/lib/creative/modes/trace/render/gl/glRenderer'
import { artboardUnderlay, frameContent, parseCssColor } from '@/lib/creative/modes/trace/render/frame'
import { tessellation, toleranceForScale } from '@/lib/creative/modes/trace/render/tessellate'
import { sortedArtboards } from '@/lib/creative/modes/trace/model/document'
import { anchorCount, anchorPoint, segmentAt, segmentCount } from '@/lib/creative/modes/trace/geometry/path'
import { partKey } from '@/lib/creative/modes/trace/model/selection'
import { isSelectionTool, SelectionGestures, type PointerInput } from '@/lib/creative/modes/trace/editor/gestures'
import { DrawGestures, isDrawTool } from '@/lib/creative/modes/trace/editor/draw'
import { isPaintTool, PaintGestures } from '@/lib/creative/modes/trace/editor/paintTools'
import { isTypeTool, TypeGestures } from '@/lib/creative/modes/trace/editor/typeTool'
import { FurnitureGestures, RULER_SIZE } from '@/lib/creative/modes/trace/editor/furniture'
import { drawArtboardTool, drawGrid, drawGuides, drawRulers, drawSmartGuides } from './furnitureOverlay'
import { placeProjectAsset } from './placeProjectAsset'
import { importDropped, reportDropped } from './importFiles'
import { ASSET_DRAG_MIME } from '@/lib/dnd'
import { announce } from '@/lib/a11y/announcer'
import { iccProfiles } from '@/lib/creative/services/colorManagement'
import { inksAt } from '@/lib/creative/services/separations'
import { proofLut } from '@/lib/creative/modes/trace/render/proof'
import type { RenderFrame } from '@/lib/creative/modes/trace/render/gl/glRenderer'
import { TraceOutputLayer } from './TraceOutputLayer'

import { drawTextOverlay } from './textOverlay'
import { drawPresence } from './presenceOverlay'
import { drawComments } from './commentsOverlay'
import { drawConstructionReview } from './constructionOverlay'
import { drawComponents } from './componentsOverlay'
import { CommentComposer } from './TraceComments'
import { commentAtScreen, newCommentAnchor } from '@/lib/creative/modes/trace/editor/comments'
import type { CreativeCommentAnchor } from '@/lib/creative/services/comments'
import { hitTestAll } from '@/lib/creative/modes/trace/render/hitTest'
import { TextInput } from './TextInput'
import { useCanvasWheel } from '../useCanvasWheel'
import { shownHandles } from '@/lib/creative/modes/trace/editor/handles'
import { shapeHandles } from '@/lib/creative/modes/trace/editor/shapeTools'
import { painted } from '@/lib/creative/modes/trace/model/compound'
import type { PathGeometry } from '@/lib/creative/modes/trace/geometry/path'
import { frameHandles, framePoint, movedAnchors } from '@/lib/creative/modes/trace/editor/transform'
import { handleCanvasKey } from '@/lib/creative/modes/trace/editor/keyboard'
import { nextPress, NO_PRESS, type PressState } from '@/lib/creative/modes/trace/editor/presses'
import { useTraceText } from './useTraceText'
import { registerDevCanvas } from './devHooks'
import { describeSelection } from './selectionText'
import { canvasEntries, rulerEntries } from './traceMenus'
import { pick } from '@/lib/creative/modes/trace/editor/select'
import { objectSelection } from '@/lib/creative/modes/trace/model/selection'

/** Soft proofing as the GPU applies it (26.11): the proof's grid, or nothing when there is no profile to proof against. */
function proofFrame(editor: TraceEditor): RenderFrame['proof'] {
  const p = editor.proof
  if (!p.on) return null
  const profile = p.profileId ? iccProfiles.get(p.profileId) : editor.colorEngine.cmykProfile
  if (!profile) return null
  const lut = proofLut(profile, { intent: p.intent, bpc: editor.documentColor.bpc, paper: p.paper })
  return lut ? { lut, gamut: p.gamut } : null
}

/**
 * The Trace canvas (26.1, 26.2): the WebGL2 surface, a 2-D overlay for the
 * editor's own marks, and the input that drives the view and the selection.
 *
 * ## Two canvases, on purpose
 *
 * The artwork is drawn by the GPU renderer into one canvas. The editor's marks
 * — artboard edges and names, the selection frame and its handles, anchors,
 * the marquee, snap lines — are drawn into a second, transparent 2-D canvas
 * over it. They change on every pointer move while the artwork does not, and
 * keeping them apart means a hover never costs a scene render.
 *
 * ## What is selected is never carried by colour alone (26.2)
 *
 * The level of a selection is drawn as a shape: an object gets a solid frame
 * with square handles, a group a dashed frame, a sub-object selection hollow
 * squares on every anchor with the selected ones filled, and an entered group
 * a long-dashed outline and its name. The same thing is said in words by the
 * context bar and, when it changes, by a live region for a screen reader.
 *
 * ## The canvas is operable without a pointer
 *
 * The canvas is focusable. With something selected, the arrow keys nudge it by
 * the shared step (shift for ten); with nothing selected they pan. `+` and `-`
 * zoom about the centre, Enter enters a selected group, Escape steps back out
 * — from anchors to nothing, from a selection to none, from a group to its
 * parent — and Delete deletes.
 */

const HANDLE = 7
const MAX_OUTLINES = 400

export function TraceCanvas({
  editor,
  workMode,
  activeTool,
  onStats,
  onIntent,
}: {
  editor: TraceEditor
  workMode: WorkMode
  activeTool: string
  onStats?: (stats: RenderStats) => void
  /** What the Pen's next click would do — for the context bar's words. */
  onIntent?: (intent: string | null) => void
}) {
  const { t, tt } = useTraceText()
  const hostRef = useRef<HTMLDivElement | null>(null)
  const glRef = useRef<HTMLCanvasElement | null>(null)
  const overlayRef = useRef<HTMLCanvasElement | null>(null)
  const rendererRef = useRef<TraceGLRenderer | null>(null)
  const frameRef = useRef<number | null>(null)
  const settleRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** Frames failed in a row for want of memory (26.14): tried again twice, then not until something changes. */
  const starved = useRef(0)
  const spaceHeld = useRef(false)
  const drag = useRef<{ kind: 'pan' | 'zoomRect'; x: number; y: number; startX: number; startY: number } | null>(null)
  // the Comment tool (26.13): a press, or a drag for an area, then the composer where it ended
  const commentDrag = useRef<{ x: number; y: number; startX: number; startY: number } | null>(null)
  const [composer, setComposer] = useState<{ anchor: CreativeCommentAnchor; x: number; y: number } | null>(null)
  // 37.22: files from outside dragged over the canvas — said by its edge while they are
  const [filesOver, setFilesOver] = useState(false)
  const gestures = useRef<SelectionGestures | null>(null)
  if (!gestures.current || gestures.current.editor !== editor) {
    gestures.current = new SelectionGestures(editor)
  }
  const [hoverCursor, setHoverCursor] = useState<string | null>(null)
  const menu = useMenu()
  // 26.20: a right click on a ruler is about its unit
  const rulerMenu = useMenu()
  const draw = useRef<DrawGestures | null>(null)
  if (!draw.current || draw.current.editor !== editor) draw.current = new DrawGestures(editor)
  const paintTool = useRef<PaintGestures | null>(null)
  if (!paintTool.current || paintTool.current.editor !== editor) paintTool.current = new PaintGestures(editor)
  const typeTool = useRef<TypeGestures | null>(null)
  if (!typeTool.current || typeTool.current.editor !== editor) typeTool.current = new TypeGestures(editor)
  // rulers, guides and the Artboard tool (26.10)
  const furniture = useRef<FurnitureGestures | null>(null)
  if (!furniture.current || furniture.current.editor !== editor) furniture.current = new FurnitureGestures(editor)
  const [failure, setFailure] = useState<'webgl' | 'lost' | null>(() =>
    detectCreativeCapabilities().webgl2 ? null : 'webgl',
  )
  const readOnly = !isMutable(workMode)
  gestures.current.readOnly = readOnly
  draw.current.readOnly = readOnly
  paintTool.current.readOnly = readOnly
  typeTool.current.readOnly = readOnly
  furniture.current.readOnly = readOnly

  const colors = useCallback(() => {
    const host = hostRef.current
    const style = host ? getComputedStyle(host) : null
    return {
      background: parseCssColor(style?.backgroundColor ?? '', { r: 0.93, g: 0.93, b: 0.94, a: 1 }),
      ink: parseCssColor(style?.color ?? '', { r: 0.1, g: 0.1, b: 0.12, a: 1 }),
    }
  }, [])

  const drawOverlay = useCallback(() => {
    const canvas = overlayRef.current
    const payload = editor.shown
    const scene = editor.shownScene
    if (!canvas || !payload || !scene) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const v = editor.viewport
    const dpr = window.devicePixelRatio || 1
    const w = Math.max(1, Math.round(v.width * dpr))
    const h = Math.max(1, Math.round(v.height * dpr))
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, v.width, v.height)
    const ink = colors().ink
    const inkCss = `rgba(${Math.round(ink.r * 255)}, ${Math.round(ink.g * 255)}, ${Math.round(ink.b * 255)}, `
    // what is being edited is drawn in the selection colour, never in the interface's
    // text colour: that is a light grey in the dark theme, on an artboard that is white
    const mark = parseCssColor((hostRef.current ? getComputedStyle(hostRef.current).getPropertyValue('--edit-mark').trim() : '') || '#1473e6', { r: 0.08, g: 0.45, b: 0.9, a: 1 })
    const editCss = `rgba(${Math.round(mark.r * 255)}, ${Math.round(mark.g * 255)}, ${Math.round(mark.b * 255)}, `
    const poly = (pts: { x: number; y: number }[], close = true) => {
      ctx.beginPath()
      pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
      if (close) ctx.closePath()
    }
    const outlineGeometry = (geometry: PathGeometry, world: Matrix) => {
      for (const line of tessellation.outline(geometry, world, toleranceForScale(v.scale))) {
        const pts: { x: number; y: number }[] = []
        for (let i = 0; i < line.pts.length; i += 2) pts.push(toScreen(v, { x: line.pts[i], y: line.pts[i + 1] }))
        poly(pts, line.closed)
        ctx.stroke()
      }
    }
    const outline = (id: string) => {
      const e = scene.get(id)
      // a symbol instance (26.9): the outlines of what it draws, which are its symbol's
      if (e?.object.domain.type === 'trace.instance') {
        let n = 0
        const visit = (parent: string) => {
          for (const c of childrenOf(scene.tree, parent)) {
            if (n++ > MAX_OUTLINES) return
            if (c.domain.type === 'trace.instance' || c.domain.type === 'trace.group' || c.domain.type === 'trace.layer') visit(c.id)
            else outline(c.id)
          }
        }
        visit(id)
        return
      }
      // a path, or a compound shape's result (26.4)
      const p = e ? painted(scene.tree, e.object) : null
      if (!e || !p) return
      const lines = tessellation.outline(p.geometry, e.world, toleranceForScale(v.scale))
      for (const line of lines) {
        const pts: { x: number; y: number }[] = []
        for (let i = 0; i < line.pts.length; i += 2) pts.push(toScreen(v, { x: line.pts[i], y: line.pts[i + 1] }))
        poly(pts, line.closed)
        ctx.stroke()
      }
    }

    // artboard edges and names: the name is the artboard's identity and its
    // export filename (26.10), so it is always on the canvas
    ctx.lineWidth = 1
    ctx.font = '11px system-ui, sans-serif'
    for (const a of sortedArtboards(payload.artboards)) {
      const corners = [
        toScreen(v, { x: a.x, y: a.y }),
        toScreen(v, { x: a.x + a.width, y: a.y }),
        toScreen(v, { x: a.x + a.width, y: a.y + a.height }),
        toScreen(v, { x: a.x, y: a.y + a.height }),
      ]
      ctx.strokeStyle = `${inkCss}0.35)`
      poly(corners)
      ctx.stroke()
      ctx.fillStyle = `${inkCss}0.7)`
      ctx.fillText(a.name, corners[0].x, corners[0].y - 6)
    }

    // 37.10: main components, named above themselves in the component colour
    const componentColor = (hostRef.current ? getComputedStyle(hostRef.current).getPropertyValue('--component').trim() : '') || '#a78bfa'
    drawComponents(ctx, editor, payload, scene, componentColor)

    // the grid, the guides and the Artboard tool's marks (26.10)
    const fo = furniture.current!.overlay
    drawGrid(ctx, editor, payload, inkCss)
    drawGuides(ctx, editor, payload, fo.guide)
    drawArtboardTool(ctx, editor, payload, fo, inkCss, activeTool === 'trace.artboard')

    const g = gestures.current
    const sel = editor.shownSelection

    // the entered group: long dashes and its name
    if (sel.scope) {
      const e = scene.get(sel.scope)
      if (e) {
        const b = e.geometric
        const pts = [
          toScreen(v, { x: b.x, y: b.y }),
          toScreen(v, { x: b.x + b.width, y: b.y }),
          toScreen(v, { x: b.x + b.width, y: b.y + b.height }),
          toScreen(v, { x: b.x, y: b.y + b.height }),
        ]
        ctx.setLineDash([10, 5])
        ctx.strokeStyle = `${editCss}0.55)`
        poly(pts)
        ctx.stroke()
        ctx.setLineDash([])
        ctx.fillStyle = `${editCss}0.8)`
        ctx.fillText(tt.select.inside(e.object.name), pts[0].x, pts[0].y - 6)
      }
    }

    // what a click would select
    const hover = g?.overlay.hover
    if (hover && !sel.objects.includes(hover)) {
      ctx.strokeStyle = `${editCss}0.55)`
      ctx.lineWidth = 1
      outline(hover)
    }

    // the selected paths' own outlines, so a selection inside a crowd is legible
    ctx.strokeStyle = `${editCss}0.8)`
    let drawn = 0
    for (const id of sel.objects) {
      if (drawn++ >= MAX_OUTLINES) break
      outline(id)
    }

    // the frame, its handles and the pivot
    const frame = editor.frame()
    if (frame) {
      const corners = [
        framePoint(frame, { x: 0, y: 0 }),
        framePoint(frame, { x: 1, y: 0 }),
        framePoint(frame, { x: 1, y: 1 }),
        framePoint(frame, { x: 0, y: 1 }),
      ].map((p) => toScreen(v, p))
      const level = editor.summary().level
      ctx.lineWidth = 1
      ctx.strokeStyle = `${editCss}0.95)`
      if (level === 'group') ctx.setLineDash([6, 3])
      // an instance's frame is dotted, and its symbol's origin marked with a diamond (26.9)
      if (level === 'instance') ctx.setLineDash([2, 3])
      poly(corners)
      ctx.stroke()
      ctx.setLineDash([])
      if (level === 'instance') {
        for (const id of sel.objects.slice(0, MAX_OUTLINES)) {
          const e = scene.get(id)
          if (!e) continue
          const o = toScreen(v, { x: e.world[4], y: e.world[5] })
          ctx.beginPath()
          ctx.moveTo(o.x, o.y - 5)
          ctx.lineTo(o.x + 5, o.y)
          ctx.lineTo(o.x, o.y + 5)
          ctx.lineTo(o.x - 5, o.y)
          ctx.closePath()
          ctx.fillStyle = '#fff'
          ctx.fill()
          ctx.stroke()
        }
      }
      if (!readOnly && level !== 'part') {
        for (const handle of frameHandles(frame)) {
          const s = toScreen(v, framePoint(frame, handle.u))
          ctx.fillStyle = '#fff'
          ctx.fillRect(s.x - HANDLE / 2, s.y - HANDLE / 2, HANDLE, HANDLE)
          ctx.strokeStyle = `${editCss}1)`
          ctx.strokeRect(s.x - HANDLE / 2 + 0.5, s.y - HANDLE / 2 + 0.5, HANDLE - 1, HANDLE - 1)
        }
        const pivot = editor.pivot(frame)
        if (pivot) {
          const s = toScreen(v, pivot)
          ctx.beginPath()
          ctx.arc(s.x, s.y, 4, 0, Math.PI * 2)
          ctx.moveTo(s.x - 7, s.y)
          ctx.lineTo(s.x + 7, s.y)
          ctx.moveTo(s.x, s.y - 7)
          ctx.lineTo(s.x, s.y + 7)
          ctx.stroke()
        }
      }
    }

    // anchors of the paths being edited: hollow, the selected ones filled
    for (const id of Object.keys(sel.parts)) {
      const e = scene.get(id)
      if (!e || e.object.domain.type !== 'trace.path') continue
      const parts = sel.parts[id]
      const chosen = new Set(parts.map(partKey))
      const moved = movedAnchors(e.object, parts)
      const geometry = e.object.domain.geometry
      ctx.lineWidth = 2
      ctx.strokeStyle = `${editCss}0.9)`
      geometry.subpaths.forEach((sp, si) => {
        for (let i = 0; i < segmentCount(sp); i++) {
          if (!chosen.has(partKey({ kind: 'segment', subpath: si, index: i }))) continue
          const c = segmentAt(sp, i)
          const m = e.world
          const P = (x: number, y: number) => toScreen(v, applyToPoint(m, { x, y }))
          const a = P(c.x0, c.y0)
          const b1 = P(c.x1, c.y1)
          const b2 = P(c.x2, c.y2)
          const d = P(c.x3, c.y3)
          ctx.beginPath()
          ctx.moveTo(a.x, a.y)
          ctx.bezierCurveTo(b1.x, b1.y, b2.x, b2.y, d.x, d.y)
          ctx.stroke()
        }
      })
      ctx.lineWidth = 1
      geometry.subpaths.forEach((sp, si) => {
        const set = moved.get(si)
        for (let i = 0; i < anchorCount(sp); i++) {
          const s = toScreen(v, applyToPoint(e.world, anchorPoint(sp, i)))
          const on = !!set?.has(i)
          ctx.fillStyle = on ? `${editCss}1)` : '#fff'
          ctx.fillRect(s.x - 3, s.y - 3, 6, 6)
          ctx.strokeStyle = `${editCss}1)`
          ctx.strokeRect(s.x - 2.5, s.y - 2.5, 5, 5)
        }
      })
    }

    // node editing: the handles that can be grabbed, as lines ending in round
    // knobs — round, where anchors are square, so the two never look alike
    ctx.lineWidth = 1
    for (const handle of shownHandles(scene, sel)) {
      const a = toScreen(v, handle.anchor)
      const b = toScreen(v, handle.handle)
      ctx.strokeStyle = `${editCss}1)`
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(b.x, b.y, 3.5, 0, Math.PI * 2)
      ctx.fillStyle = '#fff'
      ctx.fill()
      ctx.strokeStyle = `${editCss}1)`
      ctx.stroke()
    }

    // text (26.8): frames, paths, overflow, and the selection and caret being edited
    drawTextOverlay(ctx, editor, v, editCss)
    const typeRect = typeTool.current?.rect
    if (typeRect) {
      const a = toScreen(v, { x: typeRect.x, y: typeRect.y })
      const b = toScreen(v, { x: typeRect.x + typeRect.width, y: typeRect.y + typeRect.height })
      ctx.setLineDash([4, 3])
      ctx.strokeStyle = `${editCss}0.85)`
      ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y))
      ctx.setLineDash([])
    }

    // the Pen: the segment the next click would draw, solid in the selection colour
    const d = draw.current
    if (d?.overlay.rubber) {
      const r = d.overlay.rubber
      const p0 = toScreen(v, { x: r.x0, y: r.y0 })
      const p1 = toScreen(v, { x: r.x1, y: r.y1 })
      const p2 = toScreen(v, { x: r.x2, y: r.y2 })
      const p3 = toScreen(v, { x: r.x3, y: r.y3 })
      ctx.lineWidth = 1.5
      ctx.strokeStyle = `${editCss}1)`
      ctx.beginPath()
      ctx.moveTo(p0.x, p0.y)
      ctx.bezierCurveTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y)
      ctx.stroke()
      ctx.lineWidth = 1
    }
    // a Pencil or Knife stroke in progress
    if (d?.overlay.stroke && d.overlay.stroke.length >= 4) {
      const pts: { x: number; y: number }[] = []
      for (let i = 0; i < d.overlay.stroke.length; i += 2) pts.push(toScreen(v, { x: d.overlay.stroke[i], y: d.overlay.stroke[i + 1] }))
      ctx.strokeStyle = `${editCss}0.85)`
      if (activeTool === 'trace.knife') ctx.setLineDash([6, 3])
      poly(pts, false)
      ctx.stroke()
      ctx.setLineDash([])
    }
    // what a point being drawn snapped to: a mark, and its word
    if (d?.overlay.snap) {
      const s = toScreen(v, d.overlay.snap.point)
      ctx.strokeStyle = `${editCss}1)`
      ctx.strokeRect(s.x - 5, s.y - 5, 10, 10)
      ctx.beginPath()
      ctx.moveTo(s.x - 5, s.y - 5)
      ctx.lineTo(s.x + 5, s.y + 5)
      ctx.moveTo(s.x + 5, s.y - 5)
      ctx.lineTo(s.x - 5, s.y + 5)
      ctx.stroke()
      ctx.fillStyle = `${editCss}1)`
      ctx.fillText(creativeText(t, d.overlay.snap.labelKey), s.x + 8, s.y - 8)
    }
    // the keyboard's pen point
    if (editor.keyboardCursor && isDrawTool(activeTool)) {
      const k = toScreen(v, editor.keyboardCursor)
      ctx.strokeStyle = `${editCss}1)`
      ctx.beginPath()
      ctx.arc(k.x, k.y, 6, 0, Math.PI * 2)
      ctx.moveTo(k.x - 10, k.y)
      ctx.lineTo(k.x + 10, k.y)
      ctx.moveTo(k.x, k.y - 10)
      ctx.lineTo(k.x, k.y + 10)
      ctx.stroke()
    }

    // a live shape's own handles: diamonds, unlike square anchors and round handles
    if (!readOnly && (activeTool === 'select' || activeTool === 'transform') && sel.objects.length === 1 && !Object.keys(sel.parts).length) {
      for (const h of shapeHandles(payload, sel.objects[0], v.scale)) {
        const s = toScreen(v, h.point)
        ctx.beginPath()
        ctx.moveTo(s.x, s.y - 5)
        ctx.lineTo(s.x + 5, s.y)
        ctx.lineTo(s.x, s.y + 5)
        ctx.lineTo(s.x - 5, s.y)
        ctx.closePath()
        ctx.fillStyle = '#fff'
        ctx.fill()
        ctx.strokeStyle = `${editCss}1)`
        ctx.stroke()
      }
    }

    // the Shape Builder's regions: the one under the pointer outlined, the gathered ones shaded
    if (activeTool === 'trace.shapeBuilder' && d?.overlay.faces) {
      const faces = d.overlay.faces
      ctx.lineWidth = 2
      for (const i of d.overlay.chosenFaces) {
        const f = faces[i]
        if (!f) continue
        ctx.fillStyle = `${editCss}0.18)`
        for (const line of tessellation.outline(f.world, IDENTITY, toleranceForScale(v.scale))) {
          const pts: { x: number; y: number }[] = []
          for (let k = 0; k < line.pts.length; k += 2) pts.push(toScreen(v, { x: line.pts[k], y: line.pts[k + 1] }))
          poly(pts, true)
          ctx.fill()
        }
      }
      const hovered = faces[d.overlay.hoverFace]
      if (hovered) {
        ctx.setLineDash([5, 3])
        ctx.strokeStyle = `${editCss}1)`
        outlineGeometry(hovered.world, IDENTITY)
        ctx.setLineDash([])
      }
      ctx.lineWidth = 1
    }

    // the Gradient tool's annotators (26.5): the axis from origin to end, the
    // second axis of a radial or conic gradient, and the stops in their colours
    if (activeTool === 'trace.gradient' && paintTool.current) {
      const pg = paintTool.current
      if (!pg.active) pg.refresh()
      for (const a of pg.overlay.annotators) {
        if (a.shape === 'freeform') {
          // a freeform gradient's handles are its colour points, ringed so they read on any colour
          a.points.forEach((pt, i) => {
            const sp = toScreen(v, pt.at)
            ctx.fillStyle = pt.css
            ctx.beginPath()
            ctx.arc(sp.x, sp.y, 6, 0, Math.PI * 2)
            ctx.fill()
            ctx.lineWidth = editor.gradientStop === i ? 2.5 : 1.5
            ctx.strokeStyle = '#fff'
            ctx.stroke()
            ctx.lineWidth = 1
            ctx.strokeStyle = `${editCss}1)`
            ctx.beginPath()
            ctx.arc(sp.x, sp.y, 7.5, 0, Math.PI * 2)
            ctx.stroke()
          })
          continue
        }
        const o = toScreen(v, a.origin)
        const e = toScreen(v, a.end)
        const c = toScreen(v, a.cross)
        ctx.lineWidth = 3
        ctx.strokeStyle = 'rgba(255,255,255,0.9)'
        ctx.beginPath()
        ctx.moveTo(o.x, o.y)
        ctx.lineTo(e.x, e.y)
        ctx.stroke()
        ctx.lineWidth = 1
        ctx.strokeStyle = `${editCss}1)`
        ctx.beginPath()
        ctx.moveTo(o.x, o.y)
        ctx.lineTo(e.x, e.y)
        ctx.stroke()
        if (a.shape === 'radial' || a.shape === 'angular') {
          ctx.setLineDash([4, 3])
          ctx.beginPath()
          ctx.moveTo(o.x, o.y)
          ctx.lineTo(c.x, c.y)
          ctx.stroke()
          ctx.setLineDash([])
          ctx.fillStyle = '#fff'
          ctx.beginPath()
          ctx.moveTo(c.x, c.y - 5)
          ctx.lineTo(c.x + 5, c.y)
          ctx.lineTo(c.x, c.y + 5)
          ctx.lineTo(c.x - 5, c.y)
          ctx.closePath()
          ctx.fill()
          ctx.stroke()
        }
        // origin round, end square: the two ends never look alike
        ctx.fillStyle = '#fff'
        ctx.beginPath()
        ctx.arc(o.x, o.y, 5, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
        ctx.fillRect(e.x - 4.5, e.y - 4.5, 9, 9)
        ctx.strokeRect(e.x - 4.5, e.y - 4.5, 9, 9)
        a.stops.forEach((stop, i) => {
          const sp = toScreen(v, stop.at)
          const removing = pg.overlay.removing?.annotator === a.id && pg.overlay.removing.index === i
          ctx.fillStyle = stop.css
          ctx.beginPath()
          ctx.arc(sp.x, sp.y, 4.5, 0, Math.PI * 2)
          ctx.fill()
          ctx.lineWidth = editor.gradientStop === i ? 2.5 : 1
          ctx.strokeStyle = removing ? '#f24822' : `${editCss}1)`
          ctx.stroke()
          ctx.lineWidth = 1
        })
      }
      const axis = pg.overlay.axis
      if (axis) {
        const a = toScreen(v, axis.from)
        const b = toScreen(v, axis.to)
        ctx.setLineDash([6, 3])
        ctx.strokeStyle = `${editCss}1)`
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.stroke()
        ctx.setLineDash([])
      }
    }

    // what a hovered Pathfinder button would make, before anything changes
    if (editor.resultPreview) {
      ctx.lineWidth = 2
      ctx.setLineDash([6, 3])
      ctx.strokeStyle = `${editCss}1)`
      outlineGeometry(editor.resultPreview, IDENTITY)
      ctx.setLineDash([])
      ctx.lineWidth = 1
    }

    // the marquee, the lasso
    const overlay = g?.overlay
    if (overlay?.marquee) {
      const r = overlay.marquee
      ctx.setLineDash([3, 3])
      ctx.strokeStyle = `${editCss}0.8)`
      ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.width, r.height)
      ctx.setLineDash([])
    }
    if (overlay?.lasso && overlay.lasso.length >= 4) {
      ctx.setLineDash([3, 3])
      ctx.strokeStyle = `${editCss}0.8)`
      const pts: { x: number; y: number }[] = []
      for (let i = 0; i < overlay.lasso.length; i += 2) pts.push({ x: overlay.lasso[i], y: overlay.lasso[i + 1] })
      poly(pts)
      ctx.stroke()
      ctx.setLineDash([])
    }

    // the zoom tool's rectangle
    const box = drag.current
    if (box?.kind === 'zoomRect') {
      ctx.setLineDash([3, 3])
      ctx.strokeStyle = `${editCss}0.8)`
      ctx.strokeRect(
        Math.min(box.startX, box.x),
        Math.min(box.startY, box.y),
        Math.abs(box.x - box.startX),
        Math.abs(box.y - box.startY),
      )
      ctx.setLineDash([])
    }

    // smart guides (26.10): lines between what lined up, gaps, measurements — an
    // artboard's too, drawn, moved or resized with the Artboard tool (36.22)
    if (overlay && editor.preferences.smartGuides) {
      drawSmartGuides(ctx, editor, overlay.snaps, overlay.readout, tt, (key) => creativeText(t, key))
    }
    if (fo.snaps.length && editor.preferences.smartGuides) drawSmartGuides(ctx, editor, fo.snaps, null, tt, (key) => creativeText(t, key))
    // snap lines, each with the word for what it snapped to
    const plain = [...(overlay?.snaps ?? []), ...fo.snaps].filter((s) => !s.from)
    if (plain.length) {
      const vis = editor.visibleRect()
      ctx.setLineDash([1, 2])
      ctx.strokeStyle = `${editCss}0.9)`
      ctx.fillStyle = `${editCss}0.9)`
      for (const s of plain) {
        const a = toScreen(v, s.axis === 'x' ? { x: s.at, y: vis.y } : { x: vis.x, y: s.at })
        const b = toScreen(v, s.axis === 'x' ? { x: s.at, y: vis.y + vis.height } : { x: vis.x + vis.width, y: s.at })
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.stroke()
        // the word beside the line: what it snapped to, not only where
        if (s.labelKey) ctx.fillText(creativeText(t, s.labelKey), a.x + 4, a.y + 14)
      }
      ctx.setLineDash([])
    }

    // the key object Align aligns to (26.10): a heavier frame, and the word in the Align menu
    if (editor.preferences.alignTo === 'key' && editor.keyObject) {
      const e = scene.get(editor.keyObject)
      if (e) {
        const b = e.geometric
        ctx.lineWidth = 3
        ctx.strokeStyle = `${editCss}1)`
        poly([toScreen(v, { x: b.x, y: b.y }), toScreen(v, { x: b.x + b.width, y: b.y }), toScreen(v, { x: b.x + b.width, y: b.y + b.height }), toScreen(v, { x: b.x, y: b.y + b.height })])
        ctx.stroke()
        ctx.lineWidth = 1
      }
    }

    // Construction's guided review (26.17): the references a geometrized copy would be built on
    drawConstructionReview(ctx, editor)

    // comment pins (26.13), and the area being dragged for a new one
    if (presenceVisibility(workMode).commentPins) drawComments(ctx, editor, inkCss)
    const cd = commentDrag.current
    if (cd && Math.hypot(cd.x - cd.startX, cd.y - cd.startY) > 4) {
      ctx.setLineDash([5, 4])
      ctx.strokeStyle = `${inkCss}0.8)`
      ctx.lineWidth = 1
      ctx.strokeRect(Math.min(cd.x, cd.startX), Math.min(cd.y, cd.startY), Math.abs(cd.x - cd.startX), Math.abs(cd.y - cd.startY))
      ctx.setLineDash([])
    }
    // collaborators' pointers and selections (26.13) — not in Present, where the chrome stays out of the way
    if (presenceVisibility(workMode).cursors) drawPresence(ctx, editor, editor.peers, tt)

    // the rulers, over everything (26.10)
    const bg = colors().background
    drawRulers(ctx, editor, inkCss, `rgb(${Math.round(bg.r * 255)}, ${Math.round(bg.g * 255)}, ${Math.round(bg.b * 255)})`)
  }, [activeTool, colors, editor, readOnly, t, tt, workMode])

  // the latest props, read by the frame callback without re-creating it: a
  // renderer tied to a callback identity would be rebuilt on every parent render
  const statsRef = useRef(onStats)
  statsRef.current = onStats

  const renderRef = useRef<(force?: boolean, blocking?: boolean) => RenderStats | undefined>(() => undefined)
  renderRef.current = (force = false, blocking = false) => {
    const renderer = rendererRef.current
    const payload = editor.shown
    const scene = editor.shownScene
    if (!renderer || !payload || !scene) return undefined
    const c = colors()
    // isolation mode (26.7): the entered group draws as it is, the rest faded
    const content = frameContent(payload, scene, { ...editor.paintContext(), isolate: editor.selection.scope })
    // memory critical (26.14): the canvas is drawn at a lower resolution until it eases
    const preview = degradationFor(creativeMemory.pressure).actions.includes('render-at-preview-resolution')
    let stats: RenderStats
    try {
      stats = renderer.render(
        {
          // compiled whole only when the view is drawn whole; an edit redraws where it changed (26.14)
          nodes: content.nodes,
          nodesIn: content.nodesIn,
          changesSince: content.changesSince,
          underlay: artboardUnderlay(payload),
          viewport: editor.viewport,
          dpr: preview ? 1 : window.devicePixelRatio || 1,
          background: c.background,
          outlineColor: c.ink,
          mode: editor.viewMode,
          // the content changes with the document, the palette and everything else the list depends on
          contentKey: content.key,
          // 26.11: proofing is applied as the view is presented, the cached view untouched
          proof: proofFrame(editor),
        },
        force,
        blocking,
      )
    } catch (error) {
      if (!isOutOfMemory(error)) throw error
      // out of memory (26.14): everything that can be made again is let go, the
      // view is drawn at a lower resolution and the status bar says so — and the
      // frame is tried again; the drawing itself is untouched, and saves as ever
      starved.current++
      creativeMemory.report('critical')
      if (starved.current <= 2) schedule()
      return undefined
    }
    starved.current = 0
    // the open budget, read where it ends (26.14): the first frame of an opened drawing, then its view whole
    const opened = OPENED.get(editor) ?? 0
    if (opened === 0) {
      markOpen('first-frame')
      OPENED.set(editor, 1)
    }
    if (opened < 2 && !stats.refining) {
      markOpen('drawn')
      OPENED.set(editor, 2)
    }
    drawOverlay()
    statsRef.current?.(stats)
    // a whole view drawn a slice per frame (26.14): the next slice on the next frame
    if (stats.refining) schedule()
    if (stats.stale) {
      // the gesture moved on faster than a full render; refine when it rests
      if (settleRef.current) clearTimeout(settleRef.current)
      settleRef.current = setTimeout(() => {
        settleRef.current = null
        renderRef.current(true)
      }, 120)
    }
    return stats
  }

  const schedule = useCallback(() => {
    if (frameRef.current !== null) return
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null
      renderRef.current()
    })
  }, [])

  // renderer lifetime: one per mounted canvas
  useEffect(() => {
    const canvas = glRef.current
    if (!canvas) return
    let renderer: TraceGLRenderer
    try {
      renderer = new TraceGLRenderer(canvas)
    } catch {
      setFailure('webgl')
      return
    }
    rendererRef.current = renderer
    registerDevCanvas({ renderer, renderNow: (force, blocking = force) => renderRef.current(force, blocking) })
    // memory short (26.14): what can be drawn again is let go, and the view drawn again
    const unrelieve = creativeMemory.onRelief((step) => {
      const level = step.actions.includes('drop-every-cache') ? 'critical' : step.actions.includes('drop-offscreen-tiles') ? 'elevated' : null
      if (!level) return
      renderer.relieve(level)
      if (starved.current <= 2) schedule()
    })
    // and drawn at full resolution again when it eases
    const unwatch = creativeMemory.subscribe(schedule)
    const lost = () => setFailure('lost')
    const restored = () => {
      setFailure(null)
      schedule()
    }
    canvas.addEventListener('webglcontextlost', lost)
    canvas.addEventListener('webglcontextrestored', restored)
    schedule()
    return () => {
      unrelieve()
      unwatch()
      canvas.removeEventListener('webglcontextlost', lost)
      canvas.removeEventListener('webglcontextrestored', restored)
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
      frameRef.current = null
      if (settleRef.current) clearTimeout(settleRef.current)
      registerDevCanvas(null)
      renderer.dispose()
      rendererRef.current = null
    }
  }, [schedule])

  // redraw whenever the editor changes
  useEffect(() => editor.subscribe(schedule), [editor, schedule])

  // the surface size is the viewport size
  useEffect(() => {
    const host = hostRef.current
    if (!host || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      editor.resizeView(Math.round(width), Math.round(height))
    })
    observer.observe(host)
    return () => observer.disconnect()
  }, [editor])

  // hold space for the Hand, from any tool (25.3)
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target as HTMLElement | null)?.isContentEditable) spaceHeld.current = true
    }
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') spaceHeld.current = false
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [])

  const local = (e: { clientX: number; clientY: number }) => {
    const rect = hostRef.current?.getBoundingClientRect()
    return { x: e.clientX - (rect?.left ?? 0), y: e.clientY - (rect?.top ?? 0) }
  }

  /**
   * Presses counted here, not read from the event (26.9, `editor/presses.ts`):
   * Chromium reports `detail` 0 on every `pointerdown`, so a double-click —
   * entering a group, editing a text or a symbol — would never reach the tools.
   */
  const presses = useRef<PressState>(NO_PRESS)
  const pressCount = (e: React.PointerEvent, p: { x: number; y: number }): number => {
    presses.current = nextPress(presses.current, e.timeStamp, p.x, p.y)
    return Math.max(presses.current.n, e.detail || 0)
  }

  const input = (e: React.PointerEvent, phase: PointerInput['phase']): PointerInput => {
    const p = local(e)
    return {
      phase,
      x: p.x,
      y: p.y,
      shift: e.shiftKey,
      alt: e.altKey,
      mod: e.ctrlKey || e.metaKey,
      detail: phase === 'down' ? pressCount(e, p) : Math.max(presses.current.n, e.detail || 0),
      space: spaceHeld.current,
    }
  }

  const handTool = activeTool === 'hand' || spaceHeld.current

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return
    const p = local(e)
    e.currentTarget.setPointerCapture(e.pointerId)
    // the canvas is in view when it is pressed: focusing it must not scroll an
    // ancestor and move the drawing out from under the pointer mid-gesture
    hostRef.current?.focus({ preventScroll: true })
    if (handTool || e.button === 1) {
      drag.current = { kind: 'pan', x: p.x, y: p.y, startX: p.x, startY: p.y }
      return
    }
    if (activeTool === 'zoom') {
      drag.current = { kind: 'zoomRect', x: p.x, y: p.y, startX: p.x, startY: p.y }
      return
    }
    // one press, counted once (26.9), whoever takes it
    const down = input(e, 'down')
    // the rulers, a guide, or the Artboard tool (26.10)
    if (furniture.current!.pointer(activeTool, down)) {
      drawOverlay()
      return
    }
    // the Comment tool (26.13): a pin opens its thread; anywhere else starts a comment
    if (activeTool === 'trace.comment') {
      const pin = commentAtScreen(editor, p.x, p.y)
      setComposer(null)
      if (pin) editor.focusComment(pin.thread.id)
      else commentDrag.current = { x: p.x, y: p.y, startX: p.x, startY: p.y }
      drawOverlay()
      return
    }
    // editing a text: a press on it places the caret, whatever the tool (26.8)
    if (typeRouted(p)) {
      if (typeTool.current!.pointer(isTypeTool(activeTool) ? activeTool : 'text', down)) drawOverlay()
      return
    }
    if (isSelectionTool(activeTool) && gestures.current!.pointer(activeTool, down)) drawOverlay()
    else if (isDrawTool(activeTool) && draw.current!.pointer(activeTool, down)) drawOverlay()
    else if (isPaintTool(activeTool) && paintTool.current!.pointer(activeTool, down)) drawOverlay()
  }

  /** Does a press here belong to the Type tools: a Type tool is active, or it lands on the text being edited. */
  const typeRouted = (p: { x: number; y: number }) => {
    if (isTypeTool(activeTool)) return true
    const te = editor.textEdit
    const payload = editor.payload
    const scene = editor.scene
    if (!te || !payload || !scene) return false
    const doc = editor.toDocument(p.x, p.y)
    return hitTestAll(payload, scene, doc, { scale: editor.viewport.scale }).some((h) => h.id === te.id)
  }

  /** While a text is edited, its input has the focus back after every press. */
  const refocusText = () => {
    if (editor.textEdit) hostRef.current?.querySelector('textarea')?.focus({ preventScroll: true })
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const p = local(e)
    const doc = editor.toDocument(p.x, p.y)
    cursorChannel.publish({
      x: doc.x,
      y: doc.y,
      width: 0,
      height: 0,
      angle: ((editor.viewport.rotation ?? 0) * 180) / Math.PI,
      unitKey: 'creative.status.cursor',
    })
    // where this person's pointer is, for the others (26.13)
    editor.setPresenceCursor(doc)
    // the inks under the pointer, while the output preview shows plates (26.11)
    const plates = editor.output.mode !== 'off' ? editor.outputFrame : null
    if (plates) editor.setInkReadout(inksAt(plates.result, (doc.x - plates.region.x) * plates.pixelsPerUnit, (doc.y - plates.region.y) * plates.pixelsPerUnit))
    const d = drag.current
    if (d) {
      if (d.kind === 'pan') editor.setViewport(pan(editor.viewport, p.x - d.x, p.y - d.y))
      d.x = p.x
      d.y = p.y
      if (d.kind === 'zoomRect') drawOverlay()
      return
    }
    if (commentDrag.current) {
      commentDrag.current.x = p.x
      commentDrag.current.y = p.y
      drawOverlay()
      return
    }
    if (furniture.current!.active) {
      if (furniture.current!.pointer(activeTool, input(e, 'move'))) drawOverlay()
      return
    }
    // over a ruler, a guide or an artboard's handle: say what a press there does
    if (!handTool && !typeTool.current!.active && !gestures.current!.active && !draw.current!.active && !paintTool.current!.active) {
      const over = furniture.current!.cursorAt(activeTool, p.x, p.y)
      if (over || activeTool === 'trace.artboard') {
        if (over !== hoverCursor) setHoverCursor(over)
        return
      }
    }
    if (typeTool.current!.active) {
      if (typeTool.current!.pointer(isTypeTool(activeTool) ? activeTool : 'text', input(e, 'move'))) drawOverlay()
      return
    }
    if (isDrawTool(activeTool)) {
      // space during a Pen drag moves the anchor rather than the view
      if (handTool && !draw.current!.active) return
      if (draw.current!.pointer(activeTool, input(e, 'move'))) drawOverlay()
      const intent = draw.current!.overlay.intent
      const next = activeTool === 'trace.pen' && intent !== 'none' && intent !== 'draw' ? `pen:${intent}` : null
      if (next !== hoverCursor) setHoverCursor(next)
      onIntent?.(intent)
      return
    }
    if (isPaintTool(activeTool)) {
      if (handTool) return
      const pg = paintTool.current!
      if (pg.pointer(activeTool, input(e, 'move'))) drawOverlay()
      if (!pg.active) {
        const next = pg.cursorAt(activeTool, p.x, p.y)
        if (next !== hoverCursor) setHoverCursor(next)
      }
      return
    }
    if (!isSelectionTool(activeTool) || handTool) return
    const g = gestures.current!
    if (g.pointer(activeTool, input(e, 'move'))) drawOverlay()
    if (!g.active) {
      const next = g.cursorAt(activeTool, p.x, p.y, e.ctrlKey || e.metaKey)
      if (next !== hoverCursor) setHoverCursor(next)
    }
  }

  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current
    drag.current = null
    const p = local(e)
    if (d) {
      if (d.kind === 'zoomRect') {
        const moved = Math.hypot(p.x - d.startX, p.y - d.startY) > 4
        if (moved) {
          const a = editor.toDocument(Math.min(d.startX, p.x), Math.min(d.startY, p.y))
          const b = editor.toDocument(Math.max(d.startX, p.x), Math.max(d.startY, p.y))
          editor.setViewport(
            fit(
              editor.viewport,
              { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) },
              0,
            ),
          )
        } else {
          editor.setViewport(zoomStep(editor.viewport, e.altKey ? -1 : 1, p))
        }
        drawOverlay()
      }
      return
    }
    const cd = commentDrag.current
    if (cd) {
      commentDrag.current = null
      const area =
        Math.hypot(p.x - cd.startX, p.y - cd.startY) > 4
          ? (() => {
              const a = editor.toDocument(Math.min(cd.startX, p.x), Math.min(cd.startY, p.y))
              const b = editor.toDocument(Math.max(cd.startX, p.x), Math.max(cd.startY, p.y))
              return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) }
            })()
          : null
      const start = editor.toDocument(cd.startX, cd.startY)
      const anchor = newCommentAnchor(editor, start, area)
      if (anchor) setComposer({ anchor, x: area ? Math.min(cd.startX, p.x) : cd.startX, y: area ? Math.min(cd.startY, p.y) : cd.startY })
      drawOverlay()
      return
    }
    if (furniture.current!.active) {
      furniture.current!.pointer(activeTool, input(e, 'up'))
      drawOverlay()
      return
    }
    if (typeTool.current!.active) {
      if (typeTool.current!.pointer(isTypeTool(activeTool) ? activeTool : 'text', input(e, 'up'))) drawOverlay()
      refocusText()
      return
    }
    if (isSelectionTool(activeTool) && gestures.current!.pointer(activeTool, input(e, 'up'))) drawOverlay()
    else if (isDrawTool(activeTool) && draw.current!.pointer(activeTool, input(e, 'up'))) drawOverlay()
    else if (isPaintTool(activeTool) && paintTool.current!.pointer(activeTool, input(e, 'up'))) drawOverlay()
    refocusText()
  }

  const onPointerCancel = () => {
    drag.current = null
    commentDrag.current = null
    gestures.current?.cancel()
    draw.current?.cancel()
    paintTool.current?.cancel()
    typeTool.current?.cancel()
    furniture.current?.cancel()
    drawOverlay()
  }

  // another tool — not a Type tool, not a selection tool — ends editing a text
  useEffect(() => {
    if (editor.textEdit && !isTypeTool(activeTool) && !isSelectionTool(activeTool) && activeTool !== 'hand' && activeTool !== 'zoom') editor.endTextEdit()
  }, [activeTool, editor])

  // another tool closes a comment being written
  useEffect(() => {
    if (activeTool !== 'trace.comment') setComposer(null)
  }, [activeTool])

  // leaving the drawing tools ends the path being drawn
  useEffect(() => {
    if (isDrawTool(activeTool)) return
    if (editor.pen) editor.setPen(null)
    if (editor.keyboardCursor) editor.setKeyboardCursor(null)
  }, [activeTool, editor])

  // a right-click selects what is under it, if it is not already selected,
  // and opens the drawing's menu for it (24.3's rule: every gesture has a
  // menu equivalent; 26.20: the whole menu a vector editor gives there). On a
  // ruler, the ruler's: its unit.
  const onContextMenu = (e: React.MouseEvent) => {
    const p = local(e)
    if (editor.preferences.showRulers && (p.x < RULER_SIZE || p.y < RULER_SIZE)) {
      rulerMenu.onContextMenu(e)
      return
    }
    const payload = editor.payload
    const scene = editor.scene
    if (payload && scene && isSelectionTool(activeTool) && activeTool !== 'trace.direct') {
      const hit = pick(payload, scene, editor.toDocument(p.x, p.y), {
        scale: editor.viewport.scale,
        scope: editor.selection.scope,
      })
      if (hit && !editor.selection.objects.includes(hit.id)) editor.setSelection(objectSelection([hit.id], hit.scope))
    }
    menu.onContextMenu(e)
  }

  // the wheel is the canvas's, never the page's (26.15): a native listener that is not passive
  useCanvasWheel(hostRef, (w) => {
    if (w.zoom) {
      editor.setViewport(zoomTo(editor.viewport, editor.viewport.scale * Math.exp(-w.dy / 300), { x: w.x, y: w.y }))
      return
    }
    if (w.alt) {
      editor.rotateView((w.dy / 100) * (Math.PI / 36))
      return
    }
    editor.setViewport(pan(editor.viewport, -(w.shift ? w.dy : w.dx), -(w.shift ? 0 : w.dy)))
  })

  const onKeyDown = (e: React.KeyboardEvent) => {
    // Delete: the active artboard with the Artboard tool, a grabbed guide with nothing selected (26.10)
    if ((e.key === 'Delete' || e.key === 'Backspace') && !readOnly && !editor.textEdit) {
      const board = editor.activeArtboard
      if (activeTool === 'trace.artboard' && board) {
        editor.deleteArtboardsById([board.id])
        e.preventDefault()
        return
      }
      if (editor.selectedGuide && !editor.selection.objects.length && !Object.keys(editor.selection.parts).length) {
        editor.deleteGuides([editor.selectedGuide])
        e.preventDefault()
        return
      }
    }
    const handled = handleCanvasKey(
      editor,
      { key: e.key, shift: e.shiftKey, alt: e.altKey, mod: e.ctrlKey || e.metaKey },
      {
        readOnly,
        tool: activeTool,
        draw: draw.current,
        cancelGesture: () => {
          const active = gestures.current?.active
            ? gestures.current
            : draw.current?.active
              ? draw.current
              : paintTool.current?.active
                ? paintTool.current
                : null
          if (!active) return false
          active.cancel()
          drawOverlay()
          return true
        },
      },
    )
    if (handled) e.preventDefault()
  }

  const cursorTool = handTool ? 'hand' : activeTool
  const toolSpec = cursorFor(cursorTool, { dragging: drag.current?.kind === 'pan' })
  const cursor =
    hoverCursor && !handTool
      ? hoverCursor === 'rotate'
        ? cursorCss(CURSORS['transform.rotate'])
        : hoverCursor.startsWith('pen:')
          ? cursorCss(CURSORS[`trace.pen.${hoverCursor.slice(4)}`] ?? CURSORS['tool.trace.pen'])
          : hoverCursor
      : toolSpec
        ? cursorCss(toolSpec)
        : 'default'

  if (failure === 'webgl') {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center bg-bg p-6">
        <p className="max-w-sm text-center text-xs leading-relaxed text-muted" role="status">
          {tt.canvas.noWebgl}
        </p>
      </div>
    )
  }

  return (
    <div
      ref={hostRef}
      tabIndex={0}
      role="application"
      aria-label={tt.canvas.label}
      aria-roledescription={t.creative.shell.canvas}
      aria-readonly={readOnly || undefined}
      aria-describedby="trace-selection-status"
      className="relative min-h-0 min-w-0 flex-1 touch-none overflow-hidden bg-panel2 text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      style={{ cursor }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onPointerLeave={() => {
        cursorChannel.publish(null)
        editor.setPresenceCursor(null)
      }}
      onKeyDown={onKeyDown}
      onContextMenu={onContextMenu}
      // a project file dragged from the Project panel or the sidebar (36.26), or a
      // file from outside — an SVG, a PDF, an Illustrator file, an image (37.22):
      // placed where it is let go. A file from outside is never left to the
      // browser, which would open it in a tab of its own
      onDragOver={(e) => {
        const types = e.dataTransfer.types
        if (types.includes(ASSET_DRAG_MIME)) {
          if (readOnly) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          return
        }
        if (!types.includes('Files')) return
        e.preventDefault()
        e.dataTransfer.dropEffect = readOnly ? 'none' : 'copy'
        if (!readOnly && !filesOver) setFilesOver(true)
      }}
      onDragLeave={(e) => {
        // leaving for a child of the canvas is not leaving it
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFilesOver(false)
      }}
      onDrop={(e) => {
        const id = e.dataTransfer.getData(ASSET_DRAG_MIME)
        if (id) {
          if (readOnly) return
          e.preventDefault()
          const p = local(e)
          void placeProjectAsset(editor, id, editor.toDocument(p.x, p.y))
          return
        }
        const files = [...e.dataTransfer.files]
        if (!files.length) return
        e.preventDefault()
        setFilesOver(false)
        if (readOnly) {
          announce(t.creative.workMode.blocked)
          return
        }
        const p = local(e)
        void importDropped(editor, files, editor.toDocument(p.x, p.y), tt.import.page).then((outcome) => reportDropped(outcome, t, tt))
      }}
    >
      {/* text editing's real input (26.8): IME, clipboard and assistive technology meet a text field */}
      <TextInput editor={editor} readOnly={readOnly} onExit={() => hostRef.current?.focus()} />
      {/* where the rulers count from (26.10): the document origin or the active artboard */}
      {editor.preferences.showRulers && (
        <button
          type="button"
          className="absolute top-0 left-0 z-10 flex items-center justify-center border-r border-b border-bord bg-panel2 text-[9px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          style={{ width: RULER_SIZE, height: RULER_SIZE }}
          aria-label={`${tt.rulers.corner}: ${editor.preferences.rulerOrigin === 'artboard' ? tt.rulers.artboard : tt.rulers.document}`}
          title={`${tt.rulers.origin}: ${editor.preferences.rulerOrigin === 'artboard' ? tt.rulers.artboard : tt.rulers.document}`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => editor.setPreferences({ rulerOrigin: editor.preferences.rulerOrigin === 'artboard' ? 'document' : 'artboard' })}
        >
          {editor.preferences.rulerOrigin === 'artboard' ? '▣' : '+'}
        </button>
      )}
      <canvas ref={glRef} aria-hidden className="absolute inset-0 h-full w-full" />
      {/* 26.11: the plates as they print, over the artboards, while the output preview is on */}
      <TraceOutputLayer editor={editor} />
      <canvas ref={overlayRef} aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" />
      {/* 37.22: files from outside over the canvas come in where they are let go */}
      {filesOver && <div aria-hidden data-testid="trace-drop-target" className="pointer-events-none absolute inset-0 z-10 ring-2 ring-accent ring-inset" />}
      {/* 26.11: a proof or an output preview is a way of looking, never the document — said while it is on */}
      <PrintBanner editor={editor} />
      {/* 26.13: a new comment, where the Comment tool was pressed */}
      {composer && (
        <CommentComposer
          editor={editor}
          anchor={composer.anchor}
          x={composer.x}
          y={composer.y}
          onClose={() => {
            setComposer(null)
            hostRef.current?.focus({ preventScroll: true })
          }}
        />
      )}
      {/* the selection, in words, whenever it changes */}
      <p id="trace-selection-status" className="sr-only" role="status" aria-live="polite">
        {describeSelection(editor.summary(), tt)}
      </p>
      <ContextMenu
        menu={menu}
        label={tt.canvas.label}
        entries={canvasEntries(
          editor,
          tt,
          { undo: t.creative.history.undo, redo: t.creative.history.redo, zoomIn: t.creative.shell.zoomIn, zoomOut: t.creative.shell.zoomOut },
          workMode,
          t.creative.workMode.blocked,
        )}
      />
      <ContextMenu menu={rulerMenu} label={tt.rulers.units} entries={rulerEntries(editor, workMode, t.creative.workMode.blocked)} />
      {failure === 'lost' && (
        <p
          role="status"
          className="absolute top-2 left-1/2 -translate-x-1/2 rounded-md border border-bord bg-panel px-2 py-1 text-[11px] text-muted shadow"
        >
          {tt.canvas.contextLost}
        </p>
      )}
    </div>
  )
}

/** How far each editor's drawing is on screen since it opened (26.14): 1 a first frame, 2 the whole view. */
const OPENED = new WeakMap<TraceEditor, 1 | 2>()

/** What the canvas is showing instead of the document's own colours (26.11), in words. */
function PrintBanner({ editor }: { editor: TraceEditor }) {
  const { tt } = useTraceText()
  const c = tt.color
  const lines: string[] = []
  const proof = editor.proof
  if (proof.on) {
    const profile = proof.profileId ? iccProfiles.get(proof.profileId) : editor.colorEngine.cmykProfile
    lines.push(profile ? c.proofBanner(profile.name, c.intents[proof.intent]) : c.proofNeedsProfile)
    if (profile && proof.gamut) lines.push(c.gamutBanner)
  }
  if (editor.output.mode !== 'off') lines.push(c.outputBanner(c.outputModes[editor.output.mode]))
  if (!lines.length) return null
  return (
    <div role="status" className="pointer-events-none absolute top-6 left-1/2 z-10 flex max-w-[90%] -translate-x-1/2 flex-col items-center gap-0.5 rounded-md border border-bord bg-panel/95 px-2 py-1 text-center text-[11px] text-ink shadow">
      {lines.map((l) => (
        <span key={l}>{l}</span>
      ))}
    </div>
  )
}

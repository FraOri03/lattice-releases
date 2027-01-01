import { finishPen, nudgePoint, stepPoint } from '@/lib/creative/modes/folio/editor/shapeEdit'
import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'
import { ContextMenu, useMenu } from '@/components/ui/ContextMenu'
import { announce } from '@/lib/a11y/announcer'
import { ImageError } from '@/lib/creative/services/images'
import { creativeLive } from '@/lib/creative/interop/liveRenders'
import { creativePreviews } from '@/lib/creative/services/imagePreviews'
import { formatInUnit } from '@/lib/creative/services/measure'
import { ticks, toUnit } from '@/lib/creative/services/rulers'
import { pan, toScreen, visibleRect, zoomTo } from '@/lib/creative/shell/viewport'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import { describeCells, describeFrame } from '@/lib/creative/modes/folio/editor/describe'
import { hitFrame, insertFrame, moveSelection, type InsertKind } from '@/lib/creative/modes/folio/editor/frames'
import { readPicture, type Keep } from '@/lib/creative/modes/folio/editor/pictures'
import { dropLoaded, loadPictures, placePicture } from '@/lib/creative/modes/folio/editor/place'
import type { FrameImage } from '@/lib/creative/modes/folio/model/types'
import { ASSET_DRAG_MIME } from '@/lib/dnd'
import { fileBytes } from '../paint/fileBytes'
import { enterFrame, FOLIO_TOOLS, FolioGestures, type FolioPointer } from '@/lib/creative/modes/folio/editor/gestures'
import { runFolioCommand } from '@/lib/creative/modes/folio/editor/commands'
import { activeTable, cellValues, clearCells, editCell, moveCells, pasteValues, stepCell } from '@/lib/creative/modes/folio/editor/tables'
import { caretLine, deleteFrom, editText, endText, formatCharacters, moveTextCaret, setCaret, typeInto } from '@/lib/creative/modes/folio/editor/story'
import { setOutput } from '@/lib/creative/modes/folio/editor/output'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { drawPrintMarks, drawPrintPaper, OutputPages } from './outputPages'
import { drawChanges, drawComments, drawPresence } from './reviewOverlay'
import { CommentAtPointer, FolioFollowing } from './FolioReviewPanels'
import type { FolioCatalog } from '@/lib/creative/modes/folio/i18n/messages'
import { masterName } from '@/lib/creative/modes/folio/model/masters'
import { visibleSpreads, type Spread } from '@/lib/creative/modes/folio/model/spreads'
import { drawCells, drawConditions, drawEdges, drawMarks, drawRules, drawSelection, drawText, drawThreads, OVERLAY_COLORS } from '@/lib/creative/modes/folio/render/overlay'
import { forgetShapedParagraphs } from '@/lib/creative/services/richLayout'
import { creativeMemory } from '@/lib/creative/perf/memory'
import { PageCache, pageContent } from '@/lib/creative/modes/folio/render/page'
import { CanvasTextInput, type CanvasTextHost } from '../type/CanvasTextInput'
import { useCanvasWheel } from '../useCanvasWheel'
import { FolioMenu } from './folioMenus'
import { useFolioText } from './useFolioText'

/**
 * The pages (29.1): what is printed on them, what they are ruled with, and the
 * pointer and keys that work on them. Only the spreads in view are laid out and
 * drawn, and a page is drawn again only when something on it changed.
 *
 * Everything the pointer does has a key: arrows move the selection, or the view
 * with none; Enter goes into a frame and Escape back out; Page Up and Page Down
 * turn the spreads; the menu key opens the canvas's menu.
 */

const RULER = 20
/**
 * Milliseconds of a frame given to drawing pages that changed; the rest are shown as they were until the next. What is
 * counted is the asking: the letters are filled afterwards, which takes some five times as long (29.15 measured 1.2 ms
 * and 6 for a full page), so this is about one page of text a frame, or many that have little on them.
 */
const DRAW_MS = 1
/** How long after the last change of size pages are drawn at it. */
const ZOOM_MS = 90
/** The most pixels of pages in and about the view for the ones about it to be drawn before they are seen. */
const KEPT_AHEAD = 40_000_000
const BLINK_MS = 530

function pagesOf(s: Spread): string {
  return s.pages.map((p) => p.label).join('–')
}

interface Painter {
  editor: FolioEditor
  gestures: FolioGestures
  cache: PageCache
  plates: OutputPages
  text: FolioCatalog
  caretOn: boolean
  /** Where the next frame goes on from, when this one ran out of time. */
  from: number
  /** The size pages were last asked for at, and when that changed. */
  zoom: { scale: number; at: number }
}

/** One frame. Returns true when pages are still waiting to be drawn as they are now. */
function paint(canvas: HTMLCanvasElement, p: Painter): boolean {
  const { editor, gestures, cache } = p
  const ctx = canvas.getContext('2d')
  if (!ctx || !editor.shown) return false
  const v = editor.viewport
  const dpr = window.devicePixelRatio || 1
  const [w, h] = [Math.round(v.width * dpr), Math.round(v.height * dpr)]
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  const view = (q: { x: number; y: number }) => toScreen(v, q)
  const reset = () => ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  reset()
  ctx.clearRect(0, 0, v.width, v.height)
  const spreads = visibleSpreads(editor.layout.pages, visibleRect(v), 40 / v.scale)
  const pages = spreads.flatMap((s) => s.pages)
  // the paper of every page first: a frame may reach across the spine
  if (editor.output.marks) {
    for (const pl of pages) {
      const a = view(pl)
      ctx.setTransform(v.scale * dpr, 0, 0, v.scale * dpr, a.x * dpr, a.y * dpr)
      drawPrintPaper(ctx, editor, pl)
    }
    reset()
  }
  for (const pl of pages) {
    const a = view(pl)
    ctx.fillStyle = '#fff'
    ctx.shadowColor = 'rgba(0,0,0,0.35)'
    ctx.shadowBlur = 12
    ctx.shadowOffsetY = 2
    ctx.fillRect(a.x, a.y, pl.width * v.scale, pl.height * v.scale)
  }
  ctx.shadowColor = 'transparent'
  for (const pl of pages) {
    const a = view(pl)
    ctx.fillRect(a.x, a.y, pl.width * v.scale, pl.height * v.scale)
  }
  if (editor.preview) {
    // as it will be trimmed
    ctx.save()
    ctx.beginPath()
    for (const s of spreads) {
      const a = view(s.rect)
      ctx.rect(a.x, a.y, s.rect.width * v.scale, s.rect.height * v.scale)
    }
    ctx.clip()
  }
  if (editor.output.mode !== 'off') p.plates.want(pages, v.scale * dpr)
  if (p.zoom.scale !== v.scale) p.zoom = { scale: v.scale, at: p.zoom.scale ? performance.now() : -Infinity }
  // while the size changes, pages are shown as they are kept: drawn at every step, none would be in time
  const zooming = performance.now() - p.zoom.at < ZOOM_MS
  let spent = 0
  let waiting = 0
  let next = 0
  pages.forEach((_, n) => {
    const i = (n + p.from) % pages.length
    const pl = pages[i]
    const a = view(pl)
    ctx.setTransform(v.scale * dpr, 0, 0, v.scale * dpr, a.x * dpr, a.y * dpr)
    const content = pageContent(editor.layout, pl, v.scale * dpr)
    if ((spent > DRAW_MS || (zooming && cache.has(pl.page.id))) && !cache.current(content, v.scale * dpr)) {
      if (!waiting++) next = i
      cache.show(ctx, pl.page.id)
    } else {
      const started = performance.now()
      const { drawn } = cache
      cache.paint(ctx, content, v.scale * dpr)
      if (cache.drawn > drawn) spent += performance.now() - started
    }
    if (editor.output.mode !== 'off') p.plates.paint(ctx, pl, v.scale * dpr)
  })
  if (editor.output.marks) {
    for (const pl of pages) {
      const a = view(pl)
      ctx.setTransform(v.scale * dpr, 0, 0, v.scale * dpr, a.x * dpr, a.y * dpr)
      drawPrintMarks(ctx, editor, pl, v.scale * dpr, `${editor.title} · ${pl.label}`)
    }
  }
  p.from = next
  reset()
  if (editor.preview) ctx.restore()
  else {
    for (const s of spreads) {
      drawRules(ctx, editor, s, view, OVERLAY_COLORS)
      if (editor.frameEdges) drawEdges(ctx, editor, s, view, OVERLAY_COLORS)
      caption(ctx, p, s, view)
    }
    drawConditions(ctx, editor, spreads, view)
    drawChanges(ctx, editor, spreads)
    drawComments(ctx, editor, spreads, p.text)
    drawPresence(ctx, editor, p.text)
    if (editor.showThreads) drawThreads(ctx, editor, view, OVERLAY_COLORS)
    drawSelection(ctx, editor, view, OVERLAY_COLORS)
    drawMarks(ctx, editor, view, OVERLAY_COLORS)
  }
  drawCells(ctx, editor, view, OVERLAY_COLORS)
  drawText(ctx, editor, view, OVERLAY_COLORS, p.caretOn)
  const { area, guide, pointing } = gestures
  if (area) {
    const a = view(area.rect)
    const size = [area.rect.width * v.scale, area.rect.height * v.scale] as const
    ctx.strokeStyle = OVERLAY_COLORS.accent
    ctx.lineWidth = 1
    if (area.kind === 'marquee') {
      ctx.fillStyle = 'rgba(13,153,255,0.12)'
      ctx.fillRect(a.x, a.y, ...size)
    }
    ctx.strokeRect(Math.round(a.x) + 0.5, Math.round(a.y) + 0.5, ...size)
  }
  if (guide) {
    const at = Math.round(guide.axis === 'x' ? view({ x: guide.at, y: 0 }).x : view({ x: 0, y: guide.at }).y) + 0.5
    ctx.strokeStyle = OVERLAY_COLORS.guide
    ctx.setLineDash(guide.spread ? [8, 4] : [])
    ctx.beginPath()
    ctx.moveTo(...((guide.axis === 'x' ? [at, 0] : [0, at]) as [number, number]))
    ctx.lineTo(...((guide.axis === 'x' ? [at, v.height] : [v.width, at]) as [number, number]))
    ctx.stroke()
    ctx.setLineDash([])
  }
  const from = pointing && editor.threading ? editor.locate(editor.threading) : null
  if (from && pointing) {
    const a = view({ x: from.placed.x + from.frame.transform[4], y: from.placed.y + from.frame.transform[5] })
    const b = view(pointing)
    ctx.strokeStyle = OVERLAY_COLORS.accent
    ctx.beginPath()
    ctx.moveTo(a.x + (from.frame.domain.width * v.scale) / 2, a.y + (from.frame.domain.height * v.scale) / 2)
    ctx.lineTo(b.x, b.y)
    ctx.stroke()
  }
  cache.trim(new Set(pages.map((pl) => pl.page.id)))
  return waiting > 0
}

/** The pages' numbers, their master and their size, under them. */
function caption(ctx: CanvasRenderingContext2D, { editor, text }: Painter, s: Spread, view: (q: { x: number; y: number }) => { x: number; y: number }): void {
  const at = view({ x: s.rect.x, y: s.rect.y + s.rect.height })
  const width = s.rect.width * editor.viewport.scale
  if (width < 90) return
  const p = editor.shown!
  const [first] = s.pages
  const size = text.status.size(formatInUnit(first.width, editor.unit, 1), formatInUnit(first.height, editor.unit, 1), editor.unit)
  const master = first.page.domain.masterId
  ctx.fillStyle = OVERLAY_COLORS.caption
  ctx.font = '10px system-ui, sans-serif'
  ctx.fillText(text.canvas.caption(editor.scope.kind === 'document' ? pagesOf(s) : '', master ? masterName(p.tree, master) : '', size), at.x, at.y + 18 + Math.max(p.setup.slug.bottom, p.setup.bleed.bottom) * editor.viewport.scale, width)
}

/** A ruler, measured from the corner of the spread being worked on. */
/** Draw one page just out of sight, for when it is scrolled to. True when there was one to draw. */
function ahead({ editor, cache }: Painter): boolean {
  if (editor.preview || editor.busy || creativeMemory.pressure !== 'normal') return false
  const v = editor.viewport
  const scale = v.scale * (window.devicePixelRatio || 1)
  const r = visibleRect(v)
  const pages = visibleSpreads(editor.layout.pages, r, r.height * 0.6).flatMap((s) => s.pages)
  // more than are kept would be let go of and drawn again for ever
  if (pages.reduce((sum, pl) => sum + pl.width * pl.height, 0) * scale * scale > KEPT_AHEAD) return false
  return pages.some((pl) => cache.keep(pageContent(editor.layout, pl, scale), scale))
}

function paintRuler(canvas: HTMLCanvasElement, editor: FolioEditor, axis: 'x' | 'y', ink: string): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const v = editor.viewport
  const dpr = window.devicePixelRatio || 1
  const [w, h] = axis === 'x' ? [v.width, RULER] : [RULER, v.height]
  const [cw, ch] = [Math.round(w * dpr), Math.round(h * dpr)]
  // a canvas given its size again is made again, even when it is the same
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw
    canvas.height = ch
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, w, h)
  ctx.globalAlpha = 1
  const spread = editor.layout.pages.spreads[editor.currentPage?.spread ?? 0]
  if (!spread) return
  const origin = axis === 'x' ? spread.rect.x : spread.rect.y
  const r = visibleRect(v)
  const [from, length] = axis === 'x' ? [r.x, r.width] : [r.y, r.height]
  ctx.strokeStyle = ink
  ctx.fillStyle = ink
  ctx.font = '9px system-ui, sans-serif'
  ctx.globalAlpha = 0.75
  ctx.beginPath()
  const major = ticks(from - origin, from + length - origin, v.scale, editor.unit)
  const step = major.length > 1 ? major[1] - major[0] : 0
  const put = (at: number, size: number) => {
    const s = Math.round((at + origin - from) * v.scale) + 0.5
    if (axis === 'x') ctx.moveTo(s, RULER - size), ctx.lineTo(s, RULER)
    else ctx.moveTo(RULER - size, s), ctx.lineTo(RULER, s)
    return s
  }
  for (const at of [major[0] - step, ...major]) {
    if (!step) break
    for (let i = 1; i < 5; i++) put(at + (step * i) / 5, 4)
  }
  for (const at of major) {
    const s = put(at, 9)
    const label = String(Math.round(toUnit(at, editor.unit)))
    if (axis === 'x') ctx.fillText(label, s + 3, 10)
    else {
      ctx.save()
      ctx.translate(9, s - 3)
      ctx.rotate(-Math.PI / 2)
      ctx.fillText(label, 0, 0)
      ctx.restore()
    }
  }
  ctx.stroke()
}

function textHost(editor: FolioEditor, text: FolioCatalog, done: () => void): CanvasTextHost {
  const te = editor.textEdit
  const story = te && editor.payload?.stories[te.storyId]
  return {
    id: te?.storyId ?? null,
    content: story?.content ?? null,
    caret: te?.caret ?? null,
    label: text.canvas.text,
    roleDescription: text.canvas.textRole,
    caretScreen: () => {
      const line = caretLine(editor)
      return line && toScreen(editor.viewport, line[0])
    },
    setCaret: (a, b) => setCaret(editor, a, b),
    move: (motion, extend) => moveTextCaret(editor, motion, extend),
    // values from a sheet go into the cells, one each
    type: (s) => void (pasteValues(editor, s) || typeInto(editor, s)),
    tab: (by) => stepCell(editor, by),
    remove: (dir, unit) => void deleteFrom(editor, dir, unit),
    format: (change) => void formatCharacters(editor, change),
    undo: () => void editor.undo(),
    redo: () => void editor.redo(),
    end: () => {
      endText(editor)
      done()
    },
  }
}

export function FolioCanvas({ editor, readOnly, activeTool, setTool, onPlace, onDropAsset }: { editor: FolioEditor; readOnly: boolean; activeTool: string; setTool: (id: string) => void; onPlace: () => void; onDropAsset: (assetId: string, at: { x: number; y: number }) => void }) {
  const text = useFolioText()
  const hostRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const rulerX = useRef<HTMLCanvasElement | null>(null)
  const rulerY = useRef<HTMLCanvasElement | null>(null)
  const [hand, setHand] = useState(false)
  const [cursor, setCursor] = useState('default')
  const [filesOver, setFilesOver] = useState(false)
  const menu = useMenu()
  const canEdit = useRef(!readOnly)
  canEdit.current = !readOnly
  const live = useRef({ text, setTool })
  live.current = { text, setTool }
  const painter = useRef<Painter | null>(null)
  if (painter.current?.editor !== editor) {
    const gestures = new FolioGestures(editor, () => canEdit.current && !editor.preview)
    gestures.onDone = () => live.current.setTool('select')
    painter.current = { editor, gestures, cache: new PageCache(), plates: new OutputPages(editor, () => schedule.current()), text, caretOn: true, from: 0, zoom: { scale: 0, at: -Infinity } }
  }
  painter.current.text = text
  const { gestures } = painter.current
  const tool = hand ? 'hand' : activeTool

  // draw on the next frame, once, however many things changed
  const schedule = useRef(() => {})
  useEffect(() => {
    let frame = 0
    const draw = () => {
      frame = 0
      const canvas = canvasRef.current
      const p = painter.current
      if (!canvas || !p) return
      const ink = getComputedStyle(canvas).color
      const { drawn } = p.cache
      // a frame with nothing of its own to draw draws a page that is about to be seen
      if (paint(canvas, p) || (p.cache.drawn === drawn && ahead(p))) schedule.current()
      if (rulerX.current) paintRuler(rulerX.current, editor, 'x', ink)
      if (rulerY.current) paintRuler(rulerY.current, editor, 'y', ink)
    }
    schedule.current = () => {
      frame ||= requestAnimationFrame(draw)
    }
    const go = () => schedule.current()
    // memory short (29.15): the pages out of sight go, and are drawn again when they are come to
    const relieve = () => {
      const [a, b] = [editor.toDocument({ x: 0, y: 0 }), editor.toDocument({ x: editor.viewport.width, y: editor.viewport.height })]
      const seen = editor.layout.pages.pages.filter((p) => p.x < b.x && p.x + p.width > a.x && p.y < b.y && p.y + p.height > a.y)
      painter.current?.cache.trim(new Set(seen.map((p) => p.page.id)), 0)
      // paragraphs shaped before, some of publications closed since
      forgetShapedParagraphs()
    }
    const offs = [editor.subscribe(go), creativePreviews.subscribe(go), creativeLive.subscribe(go), creativeMemory.onRelief((step) => step.actions.length && relieve())]
    go()
    return () => {
      cancelAnimationFrame(frame)
      offs.forEach((off) => off())
      schedule.current = () => {}
    }
  }, [editor, text])

  // the view is as large as the canvas; a theme or another screen draws it again
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const measure = () => {
      const r = el.getBoundingClientRect()
      editor.resizeView(r.width, r.height)
      schedule.current()
    }
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    const themed = new MutationObserver(() => schedule.current())
    themed.observe(document.documentElement, { attributes: true })
    measure()
    return () => {
      watch.disconnect()
      themed.disconnect()
    }
  }, [editor, editor.preview])

  // the caret blinks from the moment it moved
  const te = editor.textEdit
  useEffect(() => {
    const p = painter.current!
    p.caretOn = true
    if (!te) return
    const timer = setInterval(() => {
      p.caretOn = !p.caretOn
      schedule.current()
    }, BLINK_MS)
    return () => clearInterval(timer)
  }, [te])

  // what is selected, for whoever does not see it
  const { selected, cells } = editor
  useEffect(() => {
    if (!selected.size || editor.textEdit) return
    if (cells) return announce(describeCells(editor, live.current.text))
    const only = selected.size === 1 ? describeFrame(editor, [...selected][0], live.current.text) : null
    announce(only ? [only.title, ...only.facts].join(', ') : live.current.text.canvas.selected(selected.size))
  }, [editor, selected, cells])

  useCanvasWheel(canvasRef, (w) => {
    const v = editor.viewport
    if (w.zoom) editor.setViewport(zoomTo(v, v.scale * Math.exp(-w.dy * 0.0022), { x: w.x, y: w.y }))
    else if (w.shift && !w.dx) editor.setViewport(pan(v, -w.dy, 0))
    else editor.setViewport(pan(v, -w.dx, -w.dy))
    if (editor.scope.kind === 'document' && !w.zoom) followView(editor)
  })

  const pointer = (e: { clientX: number; clientY: number; shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean }): FolioPointer => {
    const r = canvasRef.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top, shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey }
  }
  // pressing on the page takes the keys from an open text: it has them back at once, or the first letters typed are lost
  const focusText = () => {
    if (editor.textEdit) hostRef.current?.querySelector('textarea')?.focus({ preventScroll: true })
  }
  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.button === 2) {
      const at = editor.toDocument(pointer(e))
      const hit = editor.textEdit ? null : hitFrame(editor, at)
      if (hit && !editor.selected.has(hit.id)) editor.select([hit.id])
      else if (!hit && !editor.textEdit) editor.select([])
      return
    }
    if (e.button > 1) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    gestures.down(e.button === 1 ? 'hand' : tool, pointer(e))
    if (!editor.textEdit) hostRef.current?.focus({ preventScroll: true })
    else requestAnimationFrame(focusText)
  }
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    const p = pointer(e)
    editor.company.point(editor.toDocument(p))
    if (gestures.busy) gestures.move(p)
    else setCursor(gestures.cursor(tool, p))
  }
  const up = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!gestures.busy) return
    gestures.up(pointer(e))
    focusText()
    setCursor(gestures.cursor(tool, pointer(e)))
  }
  const click = (e: React.MouseEvent) => {
    const p = pointer(e)
    if (e.detail === 2) {
      const hit = hitFrame(editor, editor.toDocument(p))
      if (!readOnly && tool === 'select' && hit && wantsPicture(editor, hit.id)) return onPlace()
      gestures.doubleClick(p, tool)
    } else if (e.detail === 3) gestures.tripleClick(p)
    focusText()
  }

  const rulerDrag = (axis: 'x' | 'y') => ({
    onPointerDown: (e: PointerEvent<HTMLCanvasElement>) => {
      if (e.button !== 0 || readOnly) return
      e.currentTarget.setPointerCapture(e.pointerId)
      gestures.fromRuler(axis, pointer(e))
    },
    onPointerMove: (e: PointerEvent<HTMLCanvasElement>) => gestures.busy && gestures.move(pointer(e)),
    onPointerUp: (e: PointerEvent<HTMLCanvasElement>) => gestures.busy && gestures.up(pointer(e)),
    onPointerCancel: () => void gestures.cancel(),
  })

  const keyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return
    const done = () => {
      e.preventDefault()
      e.stopPropagation()
    }
    const mod = e.ctrlKey || e.metaKey
    if (e.key === ' ' && !e.repeat) return done(), setHand(true)
    if (e.key === ' ') return done()
    if (e.key === 'Escape') {
      if (gestures.cancel()) return done()
      if (editor.loaded.length) return done(), dropLoaded(editor)
      if (editor.pen.length) editor.pen = []
      else if (editor.shapeOf) editor.shapeOf = null
      else if (editor.threading) editor.threading = null
      else if (editor.contentOf) editor.select([editor.contentOf])
      else if (editor.cells) editor.select([editor.cells.frameId])
      else if (editor.selected.size || editor.guide) {
        editor.guide = null
        editor.select([])
      } else if (editor.preview) editor.preview = false
      else return
      editor.touch()
      return done()
    }
    if (editor.cells && cellKey(e)) return done()
    // the clipboard's own events carry the cells
    if (editor.cells && mod && /^[cxv]$/i.test(e.key)) return e.stopPropagation()
    if (mod) return
    if (editor.pen.length && !readOnly) {
      if (e.key === 'Enter') return done(), void (finishPen(editor) && setTool('select'))
      if (e.key === 'Backspace') {
        editor.pen = editor.pen.slice(0, -1)
        return done(), editor.touch()
      }
    }
    if (editor.shapeOf && e.key === 'Tab') return done(), stepPoint(editor, e.shiftKey ? -1 : 1)
    if (e.key === 'Enter' && !readOnly && INSERTS[tool]) {
      done()
      const id = insertFrame(editor, INSERTS[tool])
      if (id && tool === 'text') editText(editor, id)
      return setTool('select')
    }
    if (e.key === 'Enter' && editor.selected.size === 1) {
      const [id] = editor.selected
      done()
      if (readOnly) return
      return wantsPicture(editor, id) ? onPlace() : enterFrame(editor, id)
    }
    if (e.key === 'Delete' || e.key === 'Backspace') return done(), void runFolioCommand(editor, 'folio.delete', !readOnly)
    if (e.key === 'PageDown' && !e.altKey) return done(), editor.turn(1)
    if (e.key === 'PageUp' && !e.altKey) return done(), editor.turn(-1)
    if (e.key === '+' || e.key === '=') return done(), editor.zoomBy(1)
    if (e.key === '-') return done(), editor.zoomBy(-1)
    const [x, y] = e.key === 'ArrowLeft' ? [-1, 0] : e.key === 'ArrowRight' ? [1, 0] : e.key === 'ArrowUp' ? [0, -1] : e.key === 'ArrowDown' ? [0, 1] : [0, 0]
    if (!x && !y) return
    done()
    if (!editor.selected.size) return editor.setViewport(pan(editor.viewport, -x * 60, -y * 60))
    const by = e.shiftKey ? 10 : 1
    if (editor.shapeOf?.point) return void (!readOnly && nudgePoint(editor, x * by, y * by))
    if (!readOnly) moveSelection(editor, x * by, y * by, 'nudge')
  }

  /** Keys in a table, with cells chosen: true when it was one of theirs. */
  const cellKey = (e: KeyboardEvent): boolean => {
    const on = activeTable(editor)
    if (!on?.range || e.ctrlKey || e.metaKey || e.altKey) return false
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (arrow) return moveCells(editor, arrow[0], arrow[1], e.shiftKey), true
    if (e.key === 'Tab') return stepCell(editor, e.shiftKey ? -1 : 1)
    if (readOnly) return false
    if (e.key === 'Enter' || e.key === 'F2') return editCell(editor, on, on.range.r0, on.range.c0)
    if (e.key.length !== 1) return false
    // typing takes the place of what is in the cell
    editCell(editor, on, on.range.r0, on.range.c0)
    return typeInto(editor, e.key), true
  }

  const drop = async (e: DragEvent) => {
    setFilesOver(false)
    const asset = e.dataTransfer.getData(ASSET_DRAG_MIME)
    if (readOnly || (!e.dataTransfer.files.length && !asset)) return
    e.preventDefault()
    const at = editor.toDocument(pointer(e))
    if (asset) return onDropAsset(asset, at)
    await placeFiles(editor, [...e.dataTransfer.files], at)
  }

  const takeCells = (e: ClipboardEvent, cut: boolean) => {
    const said = e.target === e.currentTarget && editor.cells ? cellValues(editor) : null
    if (said === null) return
    e.preventDefault()
    e.clipboardData.setData('text/plain', said)
    if (cut) clearCells(editor)
  }

  const chrome = !editor.preview
  return (
    <div
      ref={hostRef}
      role="application"
      tabIndex={0}
      aria-label={text.canvas.label}
      aria-roledescription={text.canvas.role}
      aria-describedby="folio-canvas-help"
      className={`relative grid min-h-0 flex-1 bg-bg outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset ${filesOver ? 'ring-2 ring-accent ring-inset' : ''}`}
      style={{ gridTemplateColumns: chrome ? `${RULER}px minmax(0,1fr)` : 'minmax(0,1fr)', gridTemplateRows: chrome ? `${RULER}px minmax(0,1fr)` : 'minmax(0,1fr)' }}
      onKeyDown={keyDown}
      onKeyUp={(e) => e.key === ' ' && setHand(false)}
      onBlur={() => setHand(false)}
      onCopy={(e) => takeCells(e, false)}
      onCut={(e) => takeCells(e, !readOnly)}
      onPaste={(e) => {
        if (!editor.cells || e.target !== e.currentTarget) return
        e.preventDefault()
        if (!readOnly) pasteValues(editor, e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n'))
      }}
      onContextMenu={menu.onContextMenu}
      onDragOver={(e) => {
        if (readOnly || !(e.dataTransfer.types.includes('Files') || e.dataTransfer.types.includes(ASSET_DRAG_MIME))) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        setFilesOver(true)
      }}
      onDragLeave={() => setFilesOver(false)}
      onDrop={(e) => void drop(e)}
    >
      <p id="folio-canvas-help" className="sr-only">
        {text.canvas.help}
      </p>
      {chrome && (
        <>
          <div className="border-r border-b border-bord bg-panel" aria-hidden />
          <Ruler canvas={rulerX} axis="x" label={text.canvas.rulerX} drag={rulerDrag('y')} />
          <Ruler canvas={rulerY} axis="y" label={text.canvas.rulerY} drag={rulerDrag('x')} />
        </>
      )}
      <div className="relative min-h-0 min-w-0 overflow-hidden">
        <canvas
          ref={canvasRef}
          aria-hidden
          className="absolute inset-0 h-full w-full touch-none text-muted"
          style={{ cursor: gestures.busy && tool === 'hand' ? 'grabbing' : hand ? 'grab' : cursor }}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={() => void gestures.cancel()}
          onPointerLeave={() => editor.company.point(null)}
          onClick={click}
        />
        {editor.output.mode !== 'off' && (
          <div role="status" className="absolute top-2 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-md border border-bord bg-panel px-2 py-1 text-[11px] font-medium text-ink shadow-md">
            <CreativeIcon id="folio.look" size={14} />
            {text.prepress.preview.banner[editor.output.mode]}
            <button type="button" className="cursor-pointer rounded-sm px-1.5 py-0.5 text-muted underline hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none" onClick={() => setOutput(editor, { mode: 'off' })}>
              {text.prepress.preview.leave}
            </button>
          </div>
        )}
        <FolioFollowing editor={editor} />
        {editor.company.composing && (
          <CommentAtPointer
            editor={editor}
            anchor={editor.company.composing}
            onClose={() => {
              editor.company.composing = null
              editor.touch()
              hostRef.current?.focus({ preventScroll: true })
            }}
          />
        )}
        <CanvasTextInput host={textHost(editor, text, () => hostRef.current?.focus({ preventScroll: true }))} readOnly={readOnly} onExit={() => hostRef.current?.focus({ preventScroll: true })} />
      </div>
      <ContextMenu menu={menu} entries={menu.open ? new FolioMenu(editor, text, readOnly).canvas() : []} label={text.canvas.label} />
    </div>
  )
}

/** What Enter makes with a tool that otherwise draws. */
const INSERTS: Readonly<Record<string, InsertKind | undefined>> = { text: 'text', [FOLIO_TOOLS.image]: 'image', [FOLIO_TOOLS.rectangle]: 'rectangle', [FOLIO_TOOLS.ellipse]: 'ellipse' }

function wantsPicture(editor: FolioEditor, id: string): boolean {
  const f = editor.locate(id)?.frame
  return !!f && f.domain.content === 'image' && !f.domain.image && !f.flags.locked
}

function Ruler({ canvas, axis, label, drag }: { canvas: RefObject<HTMLCanvasElement | null>; axis: 'x' | 'y'; label: string; drag: object }) {
  return (
    <div className={`min-h-0 min-w-0 overflow-hidden border-bord bg-panel ${axis === 'x' ? 'border-b' : 'border-r'}`} title={label}>
      <canvas ref={canvas} aria-hidden className={`block touch-none ${axis === 'x' ? 'h-5 w-full cursor-ns-resize' : 'h-full w-5 cursor-ew-resize'}`} {...drag} />
    </div>
  )
}

/** The page worked on is the one in the middle of the view, once the last one has gone out of it. */
function followView(editor: FolioEditor): void {
  const r = visibleRect(editor.viewport)
  const now = editor.currentPage
  if (now && now.y + now.height > r.y && now.y < r.y + r.height) return
  const mid = r.y + r.height / 2
  const near = visibleSpreads(editor.layout.pages, r).sort((a, b) => Math.abs(a.rect.y + a.rect.height / 2 - mid) - Math.abs(b.rect.y + b.rect.height / 2 - mid))[0]
  if (near) editor.setCurrentPage(near.pages[0].page.id)
}

/** Read files as pictures, saying which are not. */
export async function readFiles(editor: FolioEditor, files: readonly File[], keep: Keep): Promise<FrameImage[]> {
  const out: FrameImage[] = []
  for (const file of files) {
    try {
      out.push(await readPicture(editor.projectId, { bytes: new Uint8Array(await fileBytes(file)), name: file.name, type: file.type }, keep))
    } catch (error) {
      if (!(error instanceof ImageError)) throw error
      editor.say(error.reason === 'too-large' ? 'tooLarge' : 'notAnImage', file.name)
    }
  }
  return out
}

/** Pictures dropped or picked: the first where it was dropped or in the frame selected, and the others on the cursor, to be put down one by one. */
export async function placeFiles(editor: FolioEditor, files: readonly File[], at?: { x: number; y: number }, keep: Keep = 'link'): Promise<void> {
  const [first, ...rest] = await readFiles(editor, files, keep)
  if (!first) return
  placePicture(editor, first, { at })
  loadPictures(editor, rest)
}

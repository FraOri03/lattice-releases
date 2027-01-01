import type { Rect } from '@/lib/creative/object/bounds'
import { formatMeasure, ticks, toUnit } from '@/lib/creative/services/rulers'
import { toScreen, type Viewport } from '@/lib/creative/shell/viewport'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import type { DragReadout } from '@/lib/creative/modes/trace/editor/gestures'
import type { SnapMark } from '@/lib/creative/modes/trace/editor/snap'
import { RULER_SIZE, type FurnitureOverlay } from '@/lib/creative/modes/trace/editor/furniture'
import { guideSpan } from '@/lib/creative/modes/trace/editor/guides'
import { sortedArtboards } from '@/lib/creative/modes/trace/model/document'
import { DEFAULT_GRID, GUIDE_COLORS, type TracePayload } from '@/lib/creative/modes/trace/model/types'
import type { TraceCatalog } from '@/lib/creative/modes/trace/i18n/messages'

/**
 * The document's furniture drawn over the canvas (26.10): the grid, the
 * guides, the Artboard tool's handles, smart guides with their measurements,
 * and the rulers — all in the overlay, so none of them costs a scene render.
 *
 * Nothing here is told by colour alone: a guide's colour is the person's
 * choice and a locked one is dotted; a smart guide carries the word for what
 * it lined up with or the gap it repeated; a measurement is words and numbers.
 */

type Ctx = CanvasRenderingContext2D

/** Smart guides' colour: a UI aid, drawn with words beside it. */
const SMART = '#d6409f'
/** The minimum spacing on screen for a grid line to be worth drawing. */
const GRID_MIN_PX = 8
/** From this zoom up, Bitmap Preview shows the pixel grid — 600 %, where the tools people know show it. */
const PIXEL_GRID_SCALE = 6

function line(ctx: Ctx, v: Viewport, a: { x: number; y: number }, b: { x: number; y: number }): void {
  const s = toScreen(v, a)
  const e = toScreen(v, b)
  ctx.moveTo(s.x, s.y)
  ctx.lineTo(e.x, e.y)
}

export function drawGrid(ctx: Ctx, editor: TraceEditor, payload: TracePayload, inkCss: string): void {
  const v = editor.viewport
  const r = editor.visibleRect()
  ctx.lineWidth = 1
  // the pixel grid: one line per whole unit — the pixels Bitmap Preview renders and whole-pixel snapping lands on
  if (editor.viewMode === 'pixel' && v.scale >= PIXEL_GRID_SCALE) {
    ctx.strokeStyle = `${inkCss}0.12)`
    ctx.beginPath()
    for (let x = Math.ceil(r.x); x <= r.x + r.width; x++) line(ctx, v, { x, y: r.y }, { x, y: r.y + r.height })
    for (let y = Math.ceil(r.y); y <= r.y + r.height; y++) line(ctx, v, { x: r.x, y }, { x: r.x + r.width, y })
    ctx.stroke()
  }
  if (!editor.preferences.showGrid) return
  const grid = payload.settings.grid ?? DEFAULT_GRID
  if (grid.kind === 'rect') {
    const major = grid.spacing
    const minor = major / Math.max(1, grid.subdivisions)
    for (const [step, alpha] of [
      [minor, 0.08],
      [major, 0.18],
    ] as const) {
      if (step * v.scale < GRID_MIN_PX) continue
      ctx.strokeStyle = `${inkCss}${alpha})`
      ctx.beginPath()
      for (let x = Math.ceil(r.x / step) * step; x <= r.x + r.width; x += step) line(ctx, v, { x, y: r.y }, { x, y: r.y + r.height })
      for (let y = Math.ceil(r.y / step) * step; y <= r.y + r.height; y += step) line(ctx, v, { x: r.x, y }, { x: r.x + r.width, y })
      ctx.stroke()
    }
    return
  }
  // isometric: verticals every half cell across, and the two families at ±30°
  const s = grid.spacing
  const w = (s * Math.sqrt(3)) / 2
  if (w * v.scale < GRID_MIN_PX) return
  ctx.strokeStyle = `${inkCss}0.14)`
  ctx.beginPath()
  for (let x = Math.ceil(r.x / w) * w; x <= r.x + r.width; x += w) line(ctx, v, { x, y: r.y }, { x, y: r.y + r.height })
  const k = s / (2 * w)
  for (const dir of [1, -1]) {
    // y = dir * k * x + i * s, for the i that cross the visible rectangle
    const values = [r.x, r.x + r.width].flatMap((x) => [r.y, r.y + r.height].map((y) => (y - dir * k * x) / s))
    for (let i = Math.floor(Math.min(...values)); i <= Math.ceil(Math.max(...values)); i++) {
      line(ctx, v, { x: r.x, y: dir * k * r.x + i * s }, { x: r.x + r.width, y: dir * k * (r.x + r.width) + i * s })
    }
  }
  ctx.stroke()
}

export function drawGuides(ctx: Ctx, editor: TraceEditor, payload: TracePayload, preview: FurnitureOverlay['guide']): void {
  const v = editor.viewport
  const r = editor.visibleRect()
  if (editor.preferences.showGuides) {
    for (const g of payload.guides ?? []) {
      const span = guideSpan(g, payload.artboards, g.axis === 'x' ? { min: r.y, max: r.y + r.height } : { min: r.x, max: r.x + r.width })
      if (!span) continue
      ctx.strokeStyle = g.color
      ctx.lineWidth = g.id === editor.selectedGuide ? 2 : 1
      // a locked guide is dotted: its state is a shape, not only its colour
      ctx.setLineDash(g.locked || editor.preferences.lockGuides ? [2, 3] : [])
      ctx.beginPath()
      if (g.axis === 'x') line(ctx, v, { x: g.at, y: span.from }, { x: g.at, y: span.to })
      else line(ctx, v, { x: span.from, y: g.at }, { x: span.to, y: g.at })
      ctx.stroke()
    }
    ctx.setLineDash([])
  }
  if (preview) {
    ctx.strokeStyle = GUIDE_COLORS[0]
    ctx.lineWidth = 1
    ctx.setLineDash([6, 3])
    ctx.beginPath()
    if (preview.axis === 'x') line(ctx, v, { x: preview.at, y: r.y }, { x: preview.at, y: r.y + r.height })
    else line(ctx, v, { x: r.x, y: preview.at }, { x: r.x + r.width, y: preview.at })
    ctx.stroke()
    ctx.setLineDash([])
  }
}

/** The Artboard tool's marks: the active artboard's frame and handles, and a rectangle being drawn. */
export function drawArtboardTool(ctx: Ctx, editor: TraceEditor, payload: TracePayload, overlay: FurnitureOverlay, inkCss: string, toolActive: boolean): void {
  const v = editor.viewport
  const active = editor.activeArtboard
  for (const a of sortedArtboards(payload.artboards)) {
    // the bleed and the slug, so what exports is visible where it is
    const bleed = a.bleed
    if (bleed.some((b) => b > 0)) {
      ctx.strokeStyle = 'rgba(229, 72, 77, 0.8)'
      ctx.lineWidth = 1
      strokeRect(ctx, v, { x: a.x - bleed[3], y: a.y - bleed[0], width: a.width + bleed[1] + bleed[3], height: a.height + bleed[0] + bleed[2] })
    }
    if (a.slug && a.slug.some((s) => s > 0)) {
      ctx.strokeStyle = `${inkCss}0.35)`
      ctx.setLineDash([4, 3])
      strokeRect(ctx, v, { x: a.x - bleed[3] - a.slug[3], y: a.y - bleed[0] - a.slug[0], width: a.width + bleed[1] + bleed[3] + a.slug[1] + a.slug[3], height: a.height + bleed[0] + bleed[2] + a.slug[0] + a.slug[2] })
      ctx.setLineDash([])
    }
  }
  if (active && toolActive) {
    ctx.strokeStyle = `${inkCss}1)`
    ctx.lineWidth = 2
    strokeRect(ctx, v, active)
    ctx.lineWidth = 1
    for (const hx of [0, 0.5, 1]) {
      for (const hy of [0, 0.5, 1]) {
        if (hx === 0.5 && hy === 0.5) continue
        const s = toScreen(v, { x: active.x + active.width * hx, y: active.y + active.height * hy })
        ctx.fillStyle = '#fff'
        ctx.fillRect(s.x - 4, s.y - 4, 8, 8)
        ctx.strokeRect(s.x - 3.5, s.y - 3.5, 7, 7)
      }
    }
  }
  if (overlay.artboard) {
    ctx.strokeStyle = `${inkCss}1)`
    ctx.setLineDash([6, 3])
    strokeRect(ctx, v, overlay.artboard)
    ctx.setLineDash([])
  }
}

function strokeRect(ctx: Ctx, v: Viewport, r: Rect): void {
  const pts = [
    toScreen(v, { x: r.x, y: r.y }),
    toScreen(v, { x: r.x + r.width, y: r.y }),
    toScreen(v, { x: r.x + r.width, y: r.y + r.height }),
    toScreen(v, { x: r.x, y: r.y + r.height }),
  ]
  ctx.beginPath()
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
  ctx.closePath()
  ctx.stroke()
}

/** A length in the document's unit, for a readout. */
function measure(editor: TraceEditor, value: number): string {
  const unit = editor.shown?.settings.unit ?? 'px'
  return formatMeasure(value, unit, { decimals: unit === 'px' || unit === 'pt' ? 1 : 2 }).replace(/\.0 /, ' ')
}

function label(ctx: Ctx, text: string, x: number, y: number): void {
  ctx.font = '11px system-ui, sans-serif'
  const w = ctx.measureText(text).width + 8
  ctx.fillStyle = SMART
  ctx.fillRect(x, y - 13, w, 16)
  ctx.fillStyle = '#fff'
  ctx.fillText(text, x + 4, y - 1)
}

/**
 * Smart guides (26.10): a line from the moved box to what it lined up with,
 * both gaps of an equal spacing with their length, and the drag's position or
 * size in the rulers' terms.
 */
export function drawSmartGuides(ctx: Ctx, editor: TraceEditor, marks: readonly SnapMark[], readout: DragReadout | null | undefined, tt: TraceCatalog, word: (key: string) => string): void {
  const v = editor.viewport
  ctx.lineWidth = 1
  ctx.strokeStyle = SMART
  for (const m of marks) {
    const from = m.from
    if (!from) continue
    if (m.gaps) {
      const { a, b, gap } = m.gaps
      // the pair's gap and the moved box's, drawn along the axis at the middle of the moved box
      const spans: [number, number][] = m.axis === 'x' ? [[a.x + a.width, b.x], from.x > b.x ? [b.x + b.width, from.x] : [from.x + from.width, a.x]] : [[a.y + a.height, b.y], from.y > b.y ? [b.y + b.height, from.y] : [from.y + from.height, a.y]]
      const mid = m.axis === 'x' ? from.y + from.height / 2 : from.x + from.width / 2
      ctx.beginPath()
      for (const [s0, s1] of spans) {
        if (m.axis === 'x') line(ctx, v, { x: s0, y: mid }, { x: s1, y: mid })
        else line(ctx, v, { x: mid, y: s0 }, { x: mid, y: s1 })
      }
      ctx.stroke()
      const p = toScreen(v, m.axis === 'x' ? { x: (spans[1][0] + spans[1][1]) / 2, y: mid } : { x: mid, y: (spans[1][0] + spans[1][1]) / 2 })
      label(ctx, tt.measure.gap(measure(editor, gap)), p.x + 4, p.y - 4)
      continue
    }
    const to = m.to
    ctx.beginPath()
    if (m.axis === 'x') {
      const y0 = Math.min(from.y, to?.y ?? from.y)
      const y1 = Math.max(from.y + from.height, to ? to.y + to.height : from.y + from.height)
      line(ctx, v, { x: m.at, y: y0 }, { x: m.at, y: y1 })
    } else {
      const x0 = Math.min(from.x, to?.x ?? from.x)
      const x1 = Math.max(from.x + from.width, to ? to.x + to.width : from.x + from.width)
      line(ctx, v, { x: x0, y: m.at }, { x: x1, y: m.at })
    }
    ctx.stroke()
    if (m.labelKey) {
      const p = toScreen(v, m.axis === 'x' ? { x: m.at, y: from.y } : { x: from.x, y: m.at })
      label(ctx, word(m.labelKey), p.x + 4, p.y - 4)
    }
  }
  if (readout) {
    const o = editor.rulerOrigin()
    const b = readout.box
    const text = readout.kind === 'position' ? tt.measure.position(measure(editor, b.x - o.x), measure(editor, b.y - o.y)) : tt.measure.size(measure(editor, b.width), measure(editor, b.height))
    const p = toScreen(v, { x: b.x + b.width, y: b.y + b.height })
    label(ctx, text, p.x + 8, p.y + 18)
  }
}

/** The rulers along the top and the left, counting from the ruler origin in the document's unit. */
export function drawRulers(ctx: Ctx, editor: TraceEditor, inkCss: string, background: string): void {
  if (!editor.preferences.showRulers) return
  const v = editor.viewport
  const R = RULER_SIZE
  ctx.fillStyle = background
  ctx.fillRect(0, 0, v.width, R)
  ctx.fillRect(0, 0, R, v.height)
  ctx.strokeStyle = `${inkCss}0.35)`
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(0, R + 0.5)
  ctx.lineTo(v.width, R + 0.5)
  ctx.moveTo(R + 0.5, 0)
  ctx.lineTo(R + 0.5, v.height)
  ctx.stroke()
  // a rotated view has no horizontal document axis to measure along
  if (v.rotation) return
  const unit = editor.shown?.settings.unit ?? 'px'
  const o = editor.rulerOrigin()
  const r = editor.visibleRect()
  ctx.fillStyle = `${inkCss}0.8)`
  ctx.font = '9px system-ui, sans-serif'
  ctx.beginPath()
  for (const t of ticks(r.x - o.x, r.x + r.width - o.x, v.scale, unit, 60)) {
    const s = toScreen(v, { x: t + o.x, y: 0 })
    if (s.x < R) continue
    ctx.moveTo(Math.round(s.x) + 0.5, R * 0.35)
    ctx.lineTo(Math.round(s.x) + 0.5, R)
    ctx.fillText(String(Math.round(toUnit(t, unit) * 100) / 100), s.x + 2, 9)
  }
  for (const t of ticks(r.y - o.y, r.y + r.height - o.y, v.scale, unit, 60)) {
    const s = toScreen(v, { x: 0, y: t + o.y })
    if (s.y < R) continue
    ctx.moveTo(R * 0.35, Math.round(s.y) + 0.5)
    ctx.lineTo(R, Math.round(s.y) + 0.5)
    ctx.save()
    ctx.translate(9, s.y + 2)
    ctx.rotate(-Math.PI / 2)
    ctx.fillText(String(Math.round(toUnit(t, unit) * 100) / 100), 0, 0)
    ctx.restore()
  }
  ctx.stroke()
}

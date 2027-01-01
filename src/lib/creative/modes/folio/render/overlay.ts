import { edgeOf, shapePoints } from '../editor/shapeEdit'
import { anchorsOf } from '../../trace/geometry/path'
import { activeTable } from '../editor/tables'
import { wrapShape } from '../layout/layout'
import type { Rect } from '../../../object/bounds'
import { applyToPoint, compose, type Matrix, type Point } from '../../../object/transform'
import type { LinkStatus } from '../../../services/links'
import { flowSelection } from '../../../services/textFlow'
import { range } from '../../../services/textEdit'
import type { FolioEditor, Located } from '../editor/editor'
import { HANDLES, type Handle } from '../editor/frames'
import { gridOf, guidesOf } from '../editor/snap'
import { caretLine, columnPlace } from '../editor/story'
import { textBox } from '../layout/layout'
import { columnsOf, marginBox, outerBox, type Spread } from '../model/spreads'
import { conditional } from '../model/long'
import { threadOf } from '../model/threads'
import { visibleRect } from '../../../shell/viewport'
import { shapePath } from './page'

/**
 * What is drawn over the pages while they are worked on (29.7): the rules they
 * are laid out by, the frames' edges, the selection and its handles, the ports a
 * thread is followed by, the caret. All of it in screen pixels, so a line is one
 * pixel at any zoom.
 */

export interface OverlayColors {
  accent: string
  bleed: string
  margin: string
  column: string
  guide: string
  baseline: string
  grid: string
  edge: string
  overset: string
  caption: string
}

export const OVERLAY_COLORS: OverlayColors = {
  accent: '#0d99ff',
  bleed: '#ff7a1a',
  margin: '#e05ab8',
  column: '#9b7be8',
  guide: '#16b8c4',
  baseline: '#7cc4ea',
  grid: '#b9bec7',
  edge: '#7fb6e8',
  overset: '#f0522d',
  caption: '#8b929e',
}

export const HANDLE_PX = 7
export const PORT_PX = 9
/** How far from a corner, outside the frame, turning begins. */
export const TURN_PX = 16

type Ctx = CanvasRenderingContext2D
type View = (p: Point) => Point

const crisp = (v: number) => Math.round(v) + 0.5

function line(ctx: Ctx, a: Point, b: Point): void {
  ctx.moveTo(a.x === b.x ? crisp(a.x) : a.x, a.y === b.y ? crisp(a.y) : a.y)
  ctx.lineTo(a.x === b.x ? crisp(b.x) : b.x, a.y === b.y ? crisp(b.y) : b.y)
}

function box(ctx: Ctx, view: View, r: Rect): void {
  const a = view(r)
  const b = view({ x: r.x + r.width, y: r.y + r.height })
  ctx.rect(crisp(a.x), crisp(a.y), Math.round(b.x) - Math.round(a.x), Math.round(b.y) - Math.round(a.y))
}

function stroke(ctx: Ctx, color: string, draw: () => void, options: { alpha?: number; dash?: number[]; width?: number } = {}): void {
  ctx.save()
  ctx.globalAlpha = options.alpha ?? 1
  ctx.strokeStyle = color
  ctx.lineWidth = options.width ?? 1
  ctx.setLineDash(options.dash ?? [])
  ctx.beginPath()
  draw()
  ctx.stroke()
  ctx.restore()
}

/** Bleed, margins, columns, grids and guides of a spread. */
export function drawRules(ctx: Ctx, editor: FolioEditor, spread: Spread, view: View, c: OverlayColors): void {
  const p = editor.shown!
  const { setup } = p
  const k = editor.viewport.scale
  const some = (s: typeof setup.bleed) => s.top + s.bottom + s.inside + s.outside > 0
  if (some(setup.slug)) stroke(ctx, c.guide, () => spread.pages.forEach((pl) => box(ctx, view, outerBox(pl, spread, setup.slug))), { alpha: 0.6 })
  if (some(setup.bleed)) stroke(ctx, c.bleed, () => spread.pages.forEach((pl) => box(ctx, view, outerBox(pl, spread, setup.bleed))), { alpha: 0.8 })
  if (!setup.guides.visible) return
  for (const pl of spread.pages) {
    const at = (x: number, y: number) => view({ x: pl.x + x, y: pl.y + y })
    const { margins, columns } = gridOf(editor, pl)
    const inner = marginBox(pl, margins, pl.side)
    if (setup.grid.visible) {
      const small = setup.grid.spacing / Math.max(1, setup.grid.subdivisions)
      for (const [step, alpha] of [[small, 0.35], [setup.grid.spacing, 0.7]]) {
        if (step * k < 4) continue
        stroke(ctx, c.grid, () => {
          for (let x = step; x < pl.width; x += step) line(ctx, at(x, 0), at(x, pl.height))
          for (let y = step; y < pl.height; y += step) line(ctx, at(0, y), at(pl.width, y))
        }, { alpha })
      }
    }
    if (setup.baseline.visible && k >= setup.baseline.threshold && setup.baseline.step * k >= 3) {
      const from = setup.baseline.start + (setup.baseline.relativeTo === 'margin' ? margins.top : 0)
      stroke(ctx, c.baseline, () => {
        for (let y = from; y <= pl.height; y += setup.baseline.step) line(ctx, at(0, y), at(pl.width, y))
      }, { alpha: 0.8 })
    }
    if (columns.count > 1) {
      stroke(ctx, c.column, () => {
        for (const col of columnsOf(inner, columns)) for (const x of [col.x, col.x + col.width]) line(ctx, at(x, inner.y), at(x, inner.y + inner.height))
      }, { alpha: 0.55 })
    }
    stroke(ctx, c.margin, () => box(ctx, view, { ...inner, x: inner.x + pl.x, y: inner.y + pl.y }), { alpha: 0.85 })
    for (const g of guidesOf(editor, pl)) {
      const chosen = editor.guide?.guideId === g.id
      const { rect } = spread
      stroke(ctx, chosen ? c.accent : c.guide, () => {
        if (g.axis === 'x') line(ctx, view({ x: g.position, y: g.spread ? rect.y - 24 : pl.y }), view({ x: g.position, y: g.spread ? rect.y + rect.height + 24 : pl.y + pl.height }))
        else line(ctx, view({ x: g.spread ? rect.x - 24 : pl.x, y: g.position }), view({ x: g.spread ? rect.x + rect.width + 24 : pl.x + pl.width, y: g.position }))
      }, { width: chosen ? 2 : 1, dash: g.master && editor.scope.kind === 'document' ? [6, 3] : [] })
    }
  }
}

/** A document placed live is marked at its corner: a ring while it is as it was placed, filled when the original has changed, crossed when it is not here. */
function drawLive(ctx: Ctx, at: Point, status: LinkStatus, c: OverlayColors): void {
  const [x, y] = [at.x + 8, at.y + 8]
  ctx.setLineDash([])
  ctx.globalAlpha = 1
  ctx.beginPath()
  ctx.arc(x, y, 4.5, 0, Math.PI * 2)
  ctx.fillStyle = status === 'stale' ? c.bleed : '#ffffff'
  ctx.fill()
  ctx.strokeStyle = status === 'current' ? c.accent : status === 'stale' ? c.bleed : c.overset
  ctx.lineWidth = 1.5
  ctx.stroke()
  if (status !== 'missing' && status !== 'forbidden') return
  ctx.beginPath()
  ctx.moveTo(x - 3, y - 3)
  ctx.lineTo(x + 3, y + 3)
  ctx.stroke()
}

/** The frames' own outlines, so an empty one can be seen and taken hold of. */
export function drawEdges(ctx: Ctx, editor: FolioEditor, spread: Spread, view: View, c: OverlayColors): void {
  const standing = new Map(editor.files().flatMap((l) => (l.document ? l.pictures.map((q) => [q.image, l.row.status] as const) : [])))
  for (const pl of spread.pages) {
    for (const { frame, origin } of editor.layout.items(pl)) {
      if (frame.flags.hidden) continue
      const m = onScreen(view, { frame, placed: pl })
      ctx.save()
      ctx.globalAlpha = origin === 'master' ? 0.45 : 0.9
      ctx.strokeStyle = c.edge
      ctx.lineWidth = 1
      ctx.setLineDash(origin === 'master' ? [2, 2] : [])
      outline(ctx, m, frame.domain)
      ctx.stroke()
      if (frame.domain.content === 'image' && !frame.domain.image) {
        const { width: w, height: h } = frame.domain
        const [a, b, d, e] = [{ x: 0, y: 0 }, { x: w, y: h }, { x: w, y: 0 }, { x: 0, y: h }].map((q) => applyToPoint(m, q))
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.moveTo(d.x, d.y)
        ctx.lineTo(e.x, e.y)
        ctx.stroke()
      }
      const source = frame.domain.content === 'image' ? frame.domain.image?.source : null
      if (source?.kind === 'document') drawLive(ctx, applyToPoint(m, { x: 0, y: 0 }), standing.get(frame.domain.image!) ?? 'current', c)
      ctx.restore()
    }
  }
}

function onScreen(view: View, l: Pick<Located, 'frame' | 'placed'>): Matrix {
  const o = view({ x: l.placed.x, y: l.placed.y })
  const k = view({ x: l.placed.x + 1, y: l.placed.y }).x - o.x
  return compose([k, 0, 0, k, o.x, o.y], l.frame.transform)
}

/** A frame's shape, traced in screen pixels so its line is one pixel whatever its transform. */
function outline(ctx: Ctx, m: Matrix, d: Located['frame']['domain']): void {
  ctx.save()
  ctx.transform(...m)
  shapePath(ctx, d)
  ctx.restore()
}

export interface Ports {
  in: Point
  out: Point
}

/** Where a text frame's thread comes in and goes out, on screen. */
export function portsOf(editor: FolioEditor, id: string, view: View): Ports | null {
  const l = editor.locate(id)
  if (!l || !l.frame.domain.text) return null
  const m = onScreen(view, l)
  const { width: w, height: h } = l.frame.domain
  return { in: applyToPoint(m, { x: 0, y: Math.min(h * 0.12, 14) }), out: applyToPoint(m, { x: w, y: h - Math.min(h * 0.12, 14) }) }
}

/** The handles of the frame selected, on screen. */
export function handlesOf(editor: FolioEditor, view: View): { handle: Handle; at: Point }[] {
  if (editor.selected.size !== 1 || editor.cells || editor.textEdit || editor.contentOf || editor.shapeOf) return []
  const l = editor.locate([...editor.selected][0])
  if (!l || l.frame.flags.locked) return []
  const m = onScreen(view, l)
  const { width: w, height: h } = l.frame.domain
  return HANDLES.map((handle) => ({ handle, at: applyToPoint(m, { x: (w * (handle[0] + 1)) / 2, y: (h * (handle[1] + 1)) / 2 }) }))
}

export function drawSelection(ctx: Ctx, editor: FolioEditor, view: View, c: OverlayColors): void {
  const square = (p: Point, size: number, fill: string, edge: string) => {
    ctx.fillStyle = fill
    ctx.strokeStyle = edge
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.rect(Math.round(p.x - size / 2) + 0.5, Math.round(p.y - size / 2) + 0.5, size, size)
    ctx.fill()
    ctx.stroke()
  }
  for (const l of editor.selection()) {
    const m = onScreen(view, l)
    ctx.strokeStyle = c.accent
    ctx.lineWidth = 1.5
    ctx.setLineDash([])
    outline(ctx, m, l.frame.domain)
    ctx.stroke()
    const d = l.frame.domain
    // the rest of a table that the columns of its text have divided
    const parts = d.anchor && d.text ? editor.layout.tableOf(d.text.storyId)?.places : undefined
    for (const at of parts?.slice(1) ?? []) {
      outline(ctx, onScreen(view, editor.located(at)), at.frame.domain)
      ctx.stroke()
    }
    if (editor.contentOf === l.frame.id && d.image) {
      const i = d.image
      ctx.strokeStyle = c.bleed
      ctx.save()
      ctx.transform(...m)
      ctx.beginPath()
      ctx.rect(i.x, i.y, i.width * i.scaleX, i.height * i.scaleY)
      ctx.restore()
      ctx.stroke()
    }
    if (d.text) {
      if (d.text.columns > 1) {
        const inner = textBox(d, d.text)
        stroke(ctx, c.accent, () => {
          for (const col of columnsOf(inner, { count: d.text!.columns, gutter: d.text!.gutter })) for (const x of [col.x, col.x + col.width]) {
            const a = applyToPoint(m, { x, y: inner.y })
            const b = applyToPoint(m, { x, y: inner.y + inner.height })
            ctx.moveTo(a.x, a.y)
            ctx.lineTo(b.x, b.y)
          }
        }, { alpha: 0.5, dash: [3, 3] })
      }
      const ports = portsOf(editor, l.frame.id, view)!
      const item = editor.layout.items(l.placed).find((i) => i.frame.id === l.frame.id)
      const text = item && editor.layout.textOf(l.placed, item)
      const arrow = (p: Point) => {
        ctx.beginPath()
        ctx.moveTo(p.x - 2, p.y - 2.5)
        ctx.lineTo(p.x + 2.5, p.y + 0.5)
        ctx.lineTo(p.x - 2, p.y + 3.5)
        ctx.fillStyle = c.accent
        ctx.fill()
      }
      square(ports.in, PORT_PX, '#fff', c.accent)
      if (text && text.position > 0) arrow(ports.in)
      square(ports.out, PORT_PX, '#fff', text?.overset ? c.overset : c.accent)
      if (text?.overset) {
        ctx.strokeStyle = c.overset
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.moveTo(ports.out.x - 2.5, ports.out.y + 0.5)
        ctx.lineTo(ports.out.x + 3.5, ports.out.y + 0.5)
        ctx.moveTo(ports.out.x + 0.5, ports.out.y - 2.5)
        ctx.lineTo(ports.out.x + 0.5, ports.out.y + 3.5)
        ctx.stroke()
      } else if (text && text.position < text.count - 1) arrow(ports.out)
    }
  }
  for (const h of handlesOf(editor, view)) square(h.at, HANDLE_PX, '#fff', c.accent)
  drawWrap(ctx, editor, view, c)
  drawPoints(ctx, editor, view, c, square)
}

export interface WrapHandle {
  side: 'top' | 'bottom' | 'inside' | 'outside'
  at: Point
}

/** Handles on the line text is kept from: a quarter along each side, clear of the frame's own. */
export function wrapHandles(editor: FolioEditor, view: View): WrapHandle[] {
  if (editor.selected.size !== 1 || editor.cells || editor.textEdit || editor.contentOf || editor.shapeOf) return []
  const l = editor.locate([...editor.selected][0])
  const s = l && !l.frame.flags.locked && wrapShape(l.frame)
  if (!l || !s) return []
  const at = (u: number, v: number) => view({ x: l.placed.x + s.x + s.width * u, y: l.placed.y + s.y + s.height * v })
  return [
    { side: 'top', at: at(0.25, 0) },
    { side: 'outside', at: at(1, 0.25) },
    { side: 'bottom', at: at(0.75, 1) },
    { side: 'inside', at: at(0, 0.75) },
  ]
}

function drawWrap(ctx: Ctx, editor: FolioEditor, view: View, c: OverlayColors): void {
  if (editor.textEdit) return
  for (const l of editor.selection()) {
    const s = wrapShape(l.frame)
    if (!s) continue
    const at = (x: number, y: number) => view({ x: l.placed.x + s.x + x, y: l.placed.y + s.y + y })
    stroke(ctx, c.bleed, () => {
      if (s.shape === 'ellipse') {
        const m = at(s.width / 2, s.height / 2)
        ctx.ellipse(m.x, m.y, Math.max(0, (s.width / 2) * editor.viewport.scale), Math.max(0, (s.height / 2) * editor.viewport.scale), 0, 0, Math.PI * 2)
      } else box(ctx, view, { x: l.placed.x + s.x, y: l.placed.y + s.y, width: s.width, height: s.height })
      for (const r of s.rings ?? []) {
        for (let i = 0; i < r.length; i += 2) {
          const q = at(r[i], r[i + 1])
          if (i) ctx.lineTo(q.x, q.y)
          else ctx.moveTo(q.x, q.y)
        }
        ctx.closePath()
      }
    }, { dash: [4, 3], alpha: 0.9 })
  }
  for (const h of wrapHandles(editor, view)) dot(ctx, h.at, 3.5, '#fff', c.bleed)
}

function dot(ctx: Ctx, p: Point, r: number, fill: string, edge: string): void {
  ctx.beginPath()
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
  ctx.fillStyle = fill
  ctx.strokeStyle = edge
  ctx.lineWidth = 1.25
  ctx.fill()
  ctx.stroke()
}

/** The points of the shape being edited, and what the pen has drawn so far. */
function drawPoints(ctx: Ctx, editor: FolioEditor, view: View, c: OverlayColors, square: (p: Point, size: number, fill: string, edge: string) => void): void {
  const chosen = editor.shapeOf?.point
  const l = editor.shapeOf?.of && editor.locate(editor.shapeOf.id)
  if (l)
    stroke(ctx, c.accent, () => {
      for (const sp of edgeOf(l.frame.domain, 'outline').subpaths) {
        anchorsOf(sp).forEach((a, i) => {
          const p = view(applyToPoint(l.matrix, a))
          if (i) ctx.lineTo(p.x, p.y)
          else ctx.moveTo(p.x, p.y)
        })
        ctx.closePath()
      }
    })
  for (const { point, at, from } of shapePoints(editor)) {
    const p = view(at)
    if (from) {
      stroke(ctx, c.accent, () => line(ctx, view(from), p))
      dot(ctx, p, 3, '#fff', c.accent)
    } else square(p, 6, chosen?.sub === point.sub && chosen.index === point.index ? c.accent : '#fff', c.accent)
  }
  const { pen } = editor
  if (!pen.length) return
  stroke(ctx, c.accent, () => {
    pen.forEach((a, i) => {
      const p = view(a)
      const b = pen[i - 1]
      if (!b) return ctx.moveTo(p.x, p.y)
      const [q, r] = [view({ x: b.x + b.outX, y: b.y + b.outY }), view({ x: a.x + a.inX, y: a.y + a.inY })]
      ctx.bezierCurveTo(q.x, q.y, r.x, r.y, p.x, p.y)
    })
  }, { width: 1.5 })
  pen.forEach((a, i) => square(view(a), 6, i ? '#fff' : c.accent, c.accent))
}

/** Lines from each frame of a selected thread to the next. */
export function drawThreads(ctx: Ctx, editor: FolioEditor, view: View, c: OverlayColors): void {
  const stories = new Set(editor.selection().map((l) => l.frame.domain.text?.storyId))
  for (const id of stories) {
    const frames = id ? threadOf(editor.shown!.tree, id) : []
    stroke(ctx, c.accent, () => {
      frames.slice(1).forEach((f, i) => {
        const a = portsOf(editor, frames[i].id, view)
        const b = portsOf(editor, f.id, view)
        if (!a || !b) return
        ctx.moveTo(a.out.x, a.out.y)
        ctx.lineTo(b.in.x, b.in.y)
      })
    }, { alpha: 0.8 })
  }
}

/** The cells chosen, in every frame that shows them. */
export function drawCells(ctx: Ctx, editor: FolioEditor, view: View, c: OverlayColors): void {
  const on = editor.cells && activeTable(editor, editor.shown)
  const made = on && editor.layout.tableOf(on.story.id)
  if (!on?.range || !made) return
  const { r0, r1, c0, c1 } = on.range
  ctx.save()
  ctx.fillStyle = c.accent
  ctx.strokeStyle = c.accent
  ctx.lineWidth = 1.5
  made.frames.forEach((f, i) => {
    const part = made.layout.part(i)
    const own = part?.cells.filter((x) => !x.again && x.row >= r0 && x.row <= r1 && x.column >= c0 && x.column <= c1)
    const l = !own?.length ? null : made.places ? editor.located(made.places[i]) : editor.locate(f.id)
    if (!l || !own) return
    const box = textBox(l.frame.domain, l.frame.domain.text!)
    const m = onScreen(view, l)
    const quad = (x: number, y: number, w: number, h: number) => {
      ctx.beginPath()
      for (const [u, v] of [[0, 0], [w, 0], [w, h], [0, h]]) {
        const p = applyToPoint(m, { x: box.x + x + u, y: box.y + y + v })
        ctx.lineTo(p.x, p.y)
      }
      ctx.closePath()
    }
    ctx.globalAlpha = 0.18
    for (const x of own) quad(x.x, x.y, x.width, x.height), ctx.fill()
    ctx.globalAlpha = 1
    const [x, y] = [Math.min(...own.map((q) => q.x)), Math.min(...own.map((q) => q.y))]
    quad(x, y, Math.max(...own.map((q) => q.x + q.width)) - x, Math.max(...own.map((q) => q.y + q.height)) - y)
    ctx.stroke()
  })
  ctx.restore()
}

const CONDITION_COLORS = ['#e0457b', '#0a8f6c', '#b45f06', '#6a3df0', '#0b7fd1', '#8a8f00']

/** A line under the text a condition governs, in the condition's colour, on the spreads in sight. */
export function drawConditions(ctx: Ctx, editor: FolioEditor, spreads: readonly Spread[], view: View): void {
  const { conditions, showConditions } = editor.payload!.long
  if (!showConditions || !conditions.length || editor.preview) return
  const order = new Map(conditions.map((c, i) => [c.id, i]))
  const pages = new Set(spreads.flatMap((s) => s.pages.map((p) => p.page.id)))
  const stories = new Set(spreads.flatMap((s) => s.pages.flatMap((p) => editor.layout.items(p).flatMap((i) => (i.origin !== 'master' && i.frame.domain.text ? [i.frame.domain.text.storyId] : [])))))
  for (const id of stories) {
    const story = editor.payload!.stories[id]
    if (!story || story.table || !conditional(story.content)) continue
    const flow = editor.layout.storyFlow(id, 1)
    if (!flow) continue
    const shown = (column: number) => pages.has(flow.flow.columns[column].region.page)
    let at = 0
    for (const s of story.content) {
      const [from, to] = [at, (at += s.insert.length)]
      for (const c of s.attributes?.when ?? []) {
        const i = order.get(c)
        if (i === undefined || !conditions[i].visible) continue
        stroke(ctx, CONDITION_COLORS[i % CONDITION_COLORS.length], () => {
          for (const r of flowSelection(flow.flow, flow.said.shown(from), flow.said.shown(to), shown)) {
            const place = columnPlace(editor, id, r.column)
            if (!place) continue
            const y = place.y + r.y + r.height + i * 1.2
            line(ctx, view(applyToPoint(place.at.matrix, { x: place.x + r.x, y })), view(applyToPoint(place.at.matrix, { x: place.x + r.x + r.width, y })))
          }
        }, { width: 1.5 })
      }
    }
  }
}

export function drawText(ctx: Ctx, editor: FolioEditor, view: View, c: OverlayColors, caretOn: boolean): void {
  const te = editor.textEdit
  const flow = te && editor.layout.flowAround(te.storyId, te.caret.focus)
  if (!te || !flow) return
  const [a, b] = range(te.caret)
  if (b > a) {
    ctx.save()
    ctx.globalAlpha = 0.28
    ctx.fillStyle = c.accent
    // a chapter may be selected with two of its pages in sight
    const places = new Map<number, ReturnType<typeof columnPlace>>()
    const seen = visibleRect(editor.viewport)
    const placeOf = (column: number) => {
      if (!places.has(column)) places.set(column, columnPlace(editor, te.storyId, column))
      return places.get(column)
    }
    const inSight = (column: number) => {
      const at = placeOf(column)?.at.placed
      return !!at && at.y < seen.y + seen.height && at.y + at.height > seen.y
    }
    for (const r of flowSelection(flow.flow, flow.said.shown(a), flow.said.shown(b), inSight)) {
      const place = placeOf(r.column)
      if (!place) continue
      ctx.beginPath()
      for (const [x, y] of [[0, 0], [r.width, 0], [r.width, r.height], [0, r.height]]) {
        const p = view(applyToPoint(place.at.matrix, { x: place.x + r.x + x, y: place.y + r.y + y }))
        ctx.lineTo(p.x, p.y)
      }
      ctx.fill()
    }
    ctx.restore()
  }
  const caret = caretOn && a === b ? caretLine(editor) : null
  if (caret) {
    const [p, q] = caret.map(view)
    stroke(ctx, '#111', () => line(ctx, p, q), { width: 1.5 })
  }
}

export function drawMarks(ctx: Ctx, editor: FolioEditor, view: View, c: OverlayColors): void {
  stroke(ctx, c.margin, () => {
    for (const m of editor.marks) line(ctx, view(m.axis === 'x' ? { x: m.at, y: m.from } : { x: m.from, y: m.at }), view(m.axis === 'x' ? { x: m.at, y: m.to } : { x: m.to, y: m.at }))
  })
}

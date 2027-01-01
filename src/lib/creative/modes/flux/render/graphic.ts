import { eased, EASES } from '../model/animate'
import type { Graphic, ShapeGraphic, TextGraphic, TextMove } from '../model/look'
import { familyOf, onFont, textEngine } from './fonts'
import type { SetLine } from './setText'

/**
 * Titles, shapes and grounds, drawn (30.10): lines and letters every time, at
 * whatever size they are asked for, so they are as sharp at 4K as in a corner of
 * the monitor. Drawn on a frame of `width` by `height`, about its middle.
 *
 * Words are set by the suite's text engine (`setText.ts`), and written by the browser
 * only where it cannot.
 */

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
export interface Point {
  x: number
  y: number
}
export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/* ---------------------------------- shapes ---------------------------------- */

const arc = (cx: number, cy: number, rx: number, ry: number, from: number, to: number, steps: number): Point[] => Array.from({ length: steps + 1 }, (_, i) => ({ x: cx + rx * Math.cos(from + ((to - from) * i) / steps), y: cy + ry * Math.sin(from + ((to - from) * i) / steps) }))

/** A shape's outline as points, about (0,0), and whether its end is its beginning. */
export function outlineOf(g: ShapeGraphic): { points: Point[]; closed: boolean } {
  const [w, h] = [g.width / 2, g.height / 2]
  const quarter = Math.PI / 2
  switch (g.shape) {
    case 'ellipse':
      return { points: arc(0, 0, w, h, -quarter, 3 * quarter, 128), closed: true }
    case 'polygon':
    case 'star': {
      const star = g.shape === 'star'
      const n = star ? g.sides * 2 : g.sides
      return { points: Array.from({ length: n }, (_, i) => ({ x: Math.sin((i * 2 * Math.PI) / n) * w * (star && i % 2 ? 0.45 : 1), y: -Math.cos((i * 2 * Math.PI) / n) * h * (star && i % 2 ? 0.45 : 1) })), closed: true }
    }
    case 'line':
    case 'arrow':
      return { points: [{ x: -w, y: 0 }, { x: w, y: 0 }], closed: false }
    default: {
      const r = Math.min(g.radius, w, h)
      if (!r) return { points: [{ x: -w, y: -h }, { x: w, y: -h }, { x: w, y: h }, { x: -w, y: h }], closed: true }
      return { points: [...arc(w - r, -h + r, r, r, -quarter, 0, 12), ...arc(w - r, h - r, r, r, 0, quarter, 12), ...arc(-w + r, h - r, r, r, quarter, 2 * quarter, 12), ...arc(-w + r, -h + r, r, r, 2 * quarter, 3 * quarter, 12)], closed: true }
    }
  }
}

/** The part of a line of points between two parts of its length, 0 to 1. */
export function partOf(points: readonly Point[], from: number, to: number): Point[] {
  const lengths = [0]
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y))
  const whole = lengths[lengths.length - 1]
  const [a, b] = [from * whole, to * whole]
  if (!(b > a)) return []
  const at = (d: number): Point => {
    const i = Math.max(1, lengths.findIndex((l) => l >= d - 1e-9))
    const t = lengths[i] === lengths[i - 1] ? 0 : (d - lengths[i - 1]) / (lengths[i] - lengths[i - 1])
    return { x: points[i - 1].x + (points[i].x - points[i - 1].x) * t, y: points[i - 1].y + (points[i].y - points[i - 1].y) * t }
  }
  return [at(a), ...points.filter((_, i) => lengths[i] > a && lengths[i] < b), at(b)]
}

function trace(ctx: Context, points: readonly Point[], closed: boolean): void {
  ctx.beginPath()
  points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
  if (closed) ctx.closePath()
}

function drawShape(ctx: Context, g: ShapeGraphic): void {
  const { points, closed } = outlineOf(g)
  if (g.fill && closed) {
    trace(ctx, points, true)
    ctx.fillStyle = g.fill
    ctx.fill()
  }
  // a line has nothing to fill: its colour is the line's own
  const pen = g.stroke ?? (closed ? null : { color: g.fill ?? '#ffffff', width: Math.max(1, g.radius || 8) })
  if (!pen?.width) return
  const [from, to] = [Math.min(g.trimStart, g.trimEnd) / 100, Math.max(g.trimStart, g.trimEnd) / 100]
  const whole = from <= 0 && to >= 1
  const line = whole ? points : partOf(closed ? [...points, points[0]] : points, from, to)
  if (line.length < 2) return
  trace(ctx, line, whole && closed)
  ctx.strokeStyle = pen.color
  ctx.lineWidth = pen.width
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.stroke()
  if (g.shape !== 'arrow') return
  const [a, b] = [line[line.length - 2], line[line.length - 1]]
  const turn = Math.atan2(b.y - a.y, b.x - a.x)
  const size = pen.width * 3
  trace(ctx, [{ x: b.x - size * Math.cos(turn - 0.5), y: b.y - size * Math.sin(turn - 0.5) }, b, { x: b.x - size * Math.cos(turn + 0.5), y: b.y - size * Math.sin(turn + 0.5) }], false)
  ctx.stroke()
}

/* ----------------------------------- text ----------------------------------- */

const fontOf = (g: TextGraphic): string => `${g.italic ? 'italic ' : ''}${g.weight} ${g.size}px ${g.font}`

interface Line {
  text: string
  width: number
  x: number
  /** Where its letters stand. */
  y: number
  /** As the text engine set it. */
  set?: SetLine
}
export interface TextLayout {
  lines: Line[]
  box: Box
}

function set(ctx: Context, g: TextGraphic): void {
  ctx.font = fontOf(g)
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'
  if ('letterSpacing' in ctx) (ctx as unknown as { letterSpacing: string }).letterSpacing = `${(g.tracking * g.size) / 1000}px`
}

/** Capitals, where the browser writes. */
const cased = (g: TextGraphic): string => (g.set?.case === 'upper' || g.set?.case === 'allSmallCaps' ? g.text.toUpperCase() : g.set?.case === 'lower' ? g.text.toLowerCase() : g.text)

/** Break what is too long between its words. */
function broken(ctx: Context, text: string, wrap: number): string[] {
  if (!wrap) return text.split('\n')
  return text.split('\n').flatMap((paragraph) => {
    const out: string[] = []
    let line = ''
    for (const word of paragraph.split(/(?<=\s)/)) {
      if (line && ctx.measureText((line + word).trimEnd()).width > wrap) {
        out.push(line.trimEnd())
        line = word
      } else line += word
    }
    return [...out, line.trimEnd()]
  })
}

interface Part {
  text: string
  path?: Path2D
  x: number
  y: number
  width: number
}
/** What was measured of a title, for as long as it is written as it is: measuring is most of what drawing one costs. */
let measured = new WeakMap<TextGraphic, { layout: TextLayout; parts?: Part[] }>()
// a face that comes is as wide as it is, and not as the one that stood in for it
onFont(() => void (measured = new WeakMap()))

/** Where every line goes, about the middle of the frame. */
export function layoutText(ctx: Context, g: TextGraphic): TextLayout {
  let there = measured.get(g)
  if (!there) measured.set(g, (there = { layout: laidOut(ctx, g) }))
  return there.layout
}

function laidOut(ctx: Context, g: TextGraphic): TextLayout {
  const engine = textEngine()?.setLines(g, familyOf(g.font))
  let texts: string[]
  let widths: number[]
  if (engine) [texts, widths] = [engine.map((l) => l.text), engine.map((l) => l.width)]
  else {
    ctx.save()
    set(ctx, g)
    texts = broken(ctx, cased(g), g.wrap)
    widths = texts.map((t) => ctx.measureText(t).width)
    ctx.restore()
  }
  const width = Math.max(g.wrap, ...widths, 1)
  const step = g.size * g.leading
  const height = step * texts.length
  const lines = texts.map((text, i) => ({ text, set: engine?.[i], width: widths[i], x: g.align === 'left' ? -width / 2 : g.align === 'right' ? width / 2 - widths[i] : -widths[i] / 2, y: -height / 2 + step * i + step / 2 + g.size * 0.35 }))
  return { lines, box: { x: -width / 2, y: -height / 2, width, height } }
}

/** How a letter is on its way in, `t` of it done. */
function wayOf(move: TextMove, t: number, size: number): { dx: number; dy: number; scale: number; alpha: number; blur: number } {
  const still = { dx: 0, dy: 0, scale: 1, alpha: 1, blur: 0 }
  if (move === 'none' || move === 'wave' || t >= 1) return still
  if (move === 'type') return { ...still, alpha: t > 0 ? 1 : 0 }
  const q = eased(EASES.swiftOut, t)
  const alpha = Math.min(1, t * 1.6)
  switch (move) {
    case 'rise':
      return { ...still, dy: (1 - q) * size * 0.8, alpha }
    case 'drop':
      return { ...still, dy: -(1 - q) * size * 0.8, alpha }
    case 'slide':
      return { ...still, dx: -(1 - q) * size * 1.2, alpha }
    case 'grow':
      return { ...still, scale: Math.max(0.001, eased(EASES.overshoot, t)), alpha }
    case 'blur':
      return { ...still, blur: (1 - q) * size * 0.25, alpha }
    default:
      return { ...still, alpha: t }
  }
}

/** Each part that moves by itself, and where it is when it does not. The context is set for writing it. */
function partsOf(ctx: Context, g: TextGraphic, lines: readonly Line[]): Part[] {
  const parts: Part[] = []
  for (const l of lines) {
    if (l.set) {
      for (const p of l.set.pieces(g.move.unit)) parts.push({ text: '', path: p.path, x: l.x + p.x, y: l.y, width: p.width })
      continue
    }
    const pieces = g.move.unit === 'letter' ? [...l.text] : g.move.unit === 'word' ? l.text.split(/(?<=\s)/) : [l.text]
    let before = ''
    for (const text of pieces) {
      // measured from the start of the line, so that the letters stand as they do together
      const x = l.x + ctx.measureText(before).width
      before += text
      if (text.trim()) parts.push({ text, x, y: l.y, width: ctx.measureText(text).width })
    }
  }
  return parts
}

/** How far what crosses the frame is from its middle: from just out of sight on one side to just out of sight on the other. */
export function rolled(g: TextGraphic, box: Box, size: { width: number; height: number }, frame: number, length: number): Point {
  if (!g.roll) return { x: 0, y: 0 }
  const along = g.roll === 'left' || g.roll === 'right'
  const pad = (g.box?.padding ?? 0) * 2
  const reach = along ? (size.width + box.width + pad) / 2 : (size.height + box.height + pad) / 2
  const at = (1 - 2 * Math.min(1, frame / Math.max(1, length - 1))) * reach * (g.roll === 'up' || g.roll === 'left' ? 1 : -1)
  return along ? { x: at, y: 0 } : { x: 0, y: at }
}

function drawText(ctx: Context, g: TextGraphic, frame: number, length: number, size: { width: number; height: number }): void {
  const { lines, box } = layoutText(ctx, g)
  const by = rolled(g, box, size, frame, length)
  if (g.roll) ctx.translate(by.x, by.y)
  if (g.box) {
    const { padding } = g.box
    const out = { ...DEFAULT_RECT, width: box.width + padding * 2, height: box.height + padding * 2, radius: g.box.radius }
    ctx.save()
    ctx.globalAlpha *= g.box.opacity
    trace(ctx, outlineOf(out).points, true)
    ctx.fillStyle = g.box.color
    ctx.fill()
    ctx.restore()
  }
  set(ctx, g)
  ctx.fillStyle = g.color
  ctx.lineJoin = 'round'
  const write = (text: string, x: number, y: number, path?: Path2D) => {
    if (path) {
      ctx.save()
      ctx.translate(x, y)
      if (g.stroke?.width) {
        ctx.strokeStyle = g.stroke.color
        ctx.lineWidth = g.stroke.width * 2
        ctx.stroke(path)
      }
      ctx.fill(path)
      return ctx.restore()
    }
    if (g.stroke?.width) {
      ctx.strokeStyle = g.stroke.color
      ctx.lineWidth = g.stroke.width * 2
      ctx.strokeText(text, x, y)
    }
    ctx.fillText(text, x, y)
  }
  const { move } = g
  if (move.in === 'none' && move.out === 'none') {
    for (const l of lines) {
      if (l.set) for (const p of l.set.pieces('all')) write('', l.x + p.x, l.y, p.path)
      else write(l.text, l.x, l.y)
    }
    return
  }
  const parts = (measured.get(g)!.parts ??= partsOf(ctx, g, lines))
  const last = parts.length - 1
  parts.forEach((p, i) => {
    const step = move.unit === 'all' ? 0 : i * move.stagger
    const back = move.unit === 'all' ? 0 : (last - i) * move.stagger
    const come = wayOf(move.in, (frame + 1 - step) / move.frames, g.size)
    const go = wayOf(move.out, (length - frame - back) / move.frames, g.size)
    const alpha = Math.max(0, come.alpha) * Math.max(0, go.alpha)
    if (!alpha) return
    const wave = move.in === 'wave' || move.out === 'wave' ? Math.sin((frame / move.frames - i * 0.12) * Math.PI) * g.size * 0.12 : 0
    ctx.save()
    ctx.globalAlpha *= alpha
    const scale = come.scale * go.scale
    ctx.translate(p.x + p.width / 2 + come.dx - go.dx, p.y - g.size * 0.35 + come.dy - go.dy + wave)
    if (scale !== 1) ctx.scale(scale, scale)
    const blur = come.blur + go.blur
    if (blur > 0.3 && 'filter' in ctx) ctx.filter = `blur(${blur * Math.abs(ctx.getTransform?.().a ?? 1)}px)`
    write(p.text, -p.width / 2, g.size * 0.35, p.path)
    ctx.restore()
  })
}

const DEFAULT_RECT: ShapeGraphic = { type: 'shape', shape: 'rect', width: 0, height: 0, radius: 0, sides: 4, fill: null, stroke: null, trimStart: 0, trimEnd: 100 }

/** Draw one, its frame's corner at the context's. */
export function drawGraphic(ctx: Context, g: Graphic, width: number, height: number, frame: number, length: number): void {
  if (g.type === 'solid') {
    if (g.to) {
      const turn = (g.angle * Math.PI) / 180
      const reach = (Math.abs(width * Math.cos(turn)) + Math.abs(height * Math.sin(turn))) / 2
      const way = ctx.createLinearGradient(width / 2 - Math.cos(turn) * reach, height / 2 - Math.sin(turn) * reach, width / 2 + Math.cos(turn) * reach, height / 2 + Math.sin(turn) * reach)
      way.addColorStop(0, g.color)
      way.addColorStop(1, g.to)
      ctx.fillStyle = way
    } else ctx.fillStyle = g.color
    ctx.fillRect(0, 0, width, height)
    return
  }
  if (g.type === 'adjustment' || g.type === 'null') return
  ctx.save()
  ctx.translate(width / 2, height / 2)
  if (g.type === 'shape') drawShape(ctx, g)
  else drawText(ctx, g, frame, length, { width, height })
  ctx.restore()
}

/** What it covers of its frame, from the frame's corner: for the box drawn round it. */
export function boundsOf(ctx: Context, g: Graphic, width: number, height: number, when?: { frame: number; length: number }): Box {
  if (g.type === 'shape') return { x: (width - g.width) / 2, y: (height - g.height) / 2, width: g.width, height: Math.max(g.height, 1) }
  if (g.type === 'text') {
    const { box } = layoutText(ctx, g)
    const pad = g.box?.padding ?? 0
    const by = when ? rolled(g, box, { width, height }, when.frame, when.length) : { x: 0, y: 0 }
    return { x: width / 2 + box.x + by.x - pad, y: height / 2 + box.y + by.y - pad, width: box.width + pad * 2, height: box.height + pad * 2 }
  }
  if (g.type === 'null') return { x: width / 2 - 50, y: height / 2 - 50, width: 100, height: 100 }
  return { x: 0, y: 0, width, height }
}

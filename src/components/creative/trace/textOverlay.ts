import { applyToPoint, compose, type Matrix, type Point } from '@/lib/creative/object/transform'
import { caretAt } from '@/lib/creative/services/richLayout'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import { pointOnTextPath, textShapeIn, type TextShape } from '@/lib/creative/modes/trace/model/text'
import type { LayoutLine } from '@/lib/creative/services/richLayout'
import { toScreen, type Viewport } from '@/lib/creative/shell/viewport'

/**
 * What the canvas draws over text (26.8): an area's frame, a path text's
 * path, a mark where text overflows, and — while editing — the selection and
 * the caret. The caret does not blink: a blinking caret is a motion a person
 * cannot turn off, and the textarea behind it carries the position for
 * assistive technology anyway.
 */

/** A point in a line's layout space, in the document. */
function layoutToDocument(shape: TextShape, world: Matrix, line: LayoutLine, frame: Matrix, x: number, y: number): Point {
  if (shape.along) {
    const p = pointOnTextPath(shape, x)
    if (p) {
      // across the path by the distance from the baseline
      const d = y - line.baseline + shape.along.lift
      const local = { x: p.x - Math.sin(p.angle) * d, y: p.y + Math.cos(p.angle) * d }
      return applyToPoint(world, local)
    }
  }
  return applyToPoint(compose(world, frame), { x, y })
}

/** Where the caret is on screen: the top of its line, for the input the system's IME attaches to. */
export function caretScreen(editor: TraceEditor): Point | null {
  const edited = editor.editedText()
  const te = editor.textEdit
  const entry = edited ? editor.shownScene?.get(edited.id) : undefined
  if (!edited || !te || !entry) return null
  const shape = edited.shape
  const c = caretAt(shape.layout, te.focus)
  const frame = shape.lineFrames[c.line]
  if (!frame) return toScreen(editor.viewport, applyToPoint(entry.world, { x: 0, y: 0 }))
  const p = layoutToDocument(shape, entry.world, frame.line, frame.m, c.x, frame.line.baseline - frame.line.ascent)
  return toScreen(editor.viewport, p)
}

export function drawTextOverlay(ctx: CanvasRenderingContext2D, editor: TraceEditor, v: Viewport, inkCss: string): void {
  const payload = editor.shown
  const scene = editor.shownScene
  if (!payload || !scene) return
  const S = (p: Point) => toScreen(v, p)
  const te = editor.textEdit
  for (const id of editor.shownSelection.objects) {
    const o = payload.tree.objects[id]
    const entry = scene.get(id)
    if (!o || !entry || o.domain.type !== 'trace.text') continue
    const shape = textShapeIn(payload.tree, o.domain)
    ctx.lineWidth = 1
    ctx.strokeStyle = `${inkCss}0.55)`
    if (o.domain.kind === 'area' && o.domain.frame) {
      const { width, height } = o.domain.frame
      const corners = [
        { x: 0, y: 0 },
        { x: width, y: 0 },
        { x: width, y: height },
        { x: 0, y: height },
      ].map((p) => S(applyToPoint(entry.world, p)))
      ctx.beginPath()
      corners.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
      ctx.closePath()
      ctx.stroke()
      if (shape.overflow) overflowMark(ctx, corners[2], inkCss)
    } else if (o.domain.kind === 'path' && o.domain.path) {
      const g = o.domain.path.geometry
      ctx.beginPath()
      for (const sp of g.subpaths) {
        const n = sp.pts.length / 6
        for (let i = 0; i < n + (sp.closed ? 1 : 0); i++) {
          const k = (i % n) * 6
          const prev = ((i - 1 + n) % n) * 6
          const p = S(applyToPoint(entry.world, { x: sp.pts[k], y: sp.pts[k + 1] }))
          if (i === 0) {
            ctx.moveTo(p.x, p.y)
            continue
          }
          const c1 = S(applyToPoint(entry.world, { x: sp.pts[prev] + sp.pts[prev + 4], y: sp.pts[prev + 1] + sp.pts[prev + 5] }))
          const c2 = S(applyToPoint(entry.world, { x: sp.pts[k] + sp.pts[k + 2], y: sp.pts[k + 1] + sp.pts[k + 3] }))
          ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, p.x, p.y)
        }
      }
      ctx.stroke()
      if (shape.overflow && shape.along) {
        const end = shape.along.sampler.at(o.domain.path.end * shape.along.sampler.length)
        overflowMark(ctx, S(applyToPoint(entry.world, end)), inkCss)
      }
    } else if (!te || te.id !== id) {
      // point text: the baseline of each line, as a hint of where the type sits
      for (const f of shape.lineFrames) {
        const a = S(layoutToDocument(shape, entry.world, f.line, f.m, f.line.left, f.line.baseline))
        const b = S(layoutToDocument(shape, entry.world, f.line, f.m, f.line.left + f.line.width, f.line.baseline))
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.stroke()
      }
    }
  }

  if (!te) return
  const edited = editor.editedText()
  const entry = edited ? scene.get(edited.id) : undefined
  if (!edited || !entry) return
  const shape = edited.shape
  const a = Math.min(te.anchor, te.focus)
  const b = Math.max(te.anchor, te.focus)
  if (b > a) {
    ctx.fillStyle = 'rgba(56, 132, 255, 0.28)'
    for (const f of shape.lineFrames) {
      const line = f.line
      const from = Math.max(a, line.start)
      const to = Math.min(b, line.end)
      if (to < from || (to === from && !(a <= line.start && b > line.end))) continue
      const xa = caretX(line, from)
      const xb = to === line.end && b > line.end ? line.left + line.width : caretX(line, to)
      const top = line.baseline - line.ascent
      const bottom = line.baseline + line.descent
      const x0 = Math.min(xa, xb)
      const x1 = Math.max(xa, xb)
      // a quad in straight text; along a path, a strip of small ones
      const steps = shape.along ? Math.max(1, Math.ceil((x1 - x0) / 3)) : 1
      for (let s = 0; s < steps; s++) {
        const u0 = x0 + ((x1 - x0) * s) / steps
        const u1 = x0 + ((x1 - x0) * (s + 1)) / steps
        const quad = [
          [u0, top],
          [u1, top],
          [u1, bottom],
          [u0, bottom],
        ].map(([x, y]) => S(layoutToDocument(shape, entry.world, line, f.m, x, y)))
        ctx.beginPath()
        quad.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
        ctx.closePath()
        ctx.fill()
      }
    }
  }
  const c = caretAt(shape.layout, te.focus)
  const f = shape.lineFrames[c.line]
  if (f) {
    const top = S(layoutToDocument(shape, entry.world, f.line, f.m, c.x, f.line.baseline - f.line.ascent))
    const bottom = S(layoutToDocument(shape, entry.world, f.line, f.m, c.x, f.line.baseline + f.line.descent))
    ctx.strokeStyle = `${inkCss}1)`
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(top.x, top.y)
    ctx.lineTo(bottom.x, bottom.y)
    ctx.stroke()
    ctx.lineWidth = 1
  }
}

function caretX(line: LayoutLine, offset: number): number {
  const k = line.caretOffsets.indexOf(offset)
  return k >= 0 ? line.caretX[k] : offset <= line.start ? line.left : line.left + line.width
}

/** The overflow mark: a small boxed plus, where the hidden text would continue. */
function overflowMark(ctx: CanvasRenderingContext2D, at: Point, inkCss: string): void {
  ctx.fillStyle = '#fff'
  ctx.strokeStyle = '#d92d20'
  ctx.lineWidth = 1.5
  ctx.fillRect(at.x - 5, at.y - 5, 10, 10)
  ctx.strokeRect(at.x - 5, at.y - 5, 10, 10)
  ctx.beginPath()
  ctx.moveTo(at.x - 3, at.y)
  ctx.lineTo(at.x + 3, at.y)
  ctx.moveTo(at.x, at.y - 3)
  ctx.lineTo(at.x, at.y + 3)
  ctx.stroke()
  ctx.lineWidth = 1
  void inkCss
}

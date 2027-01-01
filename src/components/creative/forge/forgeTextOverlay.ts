import { applyToPoint } from '@/lib/creative/object/transform'
import { viewMatrix } from '@/lib/creative/shell/viewport'
import type { ForgeEditor } from '@/lib/creative/modes/forge/editor/editor'
import { areaBox, caretLine, editedText, selectionQuads, textOverflows } from '@/lib/creative/modes/forge/editor/textEditing'
import { isTextLayer } from '@/lib/creative/modes/forge/model/types'
import type { Pt } from './forgeOverlay'

const OUTLINE = [
  ['rgba(255,255,255,0.9)', 3],
  ['#0d99ff', 1.25],
] as const

/**
 * What the canvas draws over text while the Type tool is the tool (28.11): an
 * area's frame, the selection and the caret. The caret does not blink (a blink
 * is a motion a person cannot turn off), and is blue over white, so it reads
 * on any picture.
 */
export function drawTextOverlay(ctx: CanvasRenderingContext2D, editor: ForgeEditor): void {
  const m = viewMatrix(editor.viewport)
  const S = (p: Pt) => applyToPoint(m, p)
  const trace = (pts: Pt[], close: boolean) => {
    ctx.beginPath()
    pts.map(S).forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
    if (close) ctx.closePath()
  }
  const outline = (pts: Pt[], close: boolean) => {
    for (const [style, width] of OUTLINE) {
      ctx.strokeStyle = style
      ctx.lineWidth = width
      trace(pts, close)
      ctx.stroke()
    }
  }
  const edited = editedText(editor)
  const active = editor.activeLayer
  const spec = edited?.spec ?? (active && isTextLayer(active) ? active.domain.text : null)
  if (!spec) return
  ctx.setLineDash([])
  const box = areaBox(spec)
  if (box) {
    outline(box, true)
    if (textOverflows(spec)) {
      // a small boxed plus, where the hidden text would go on
      const at = S(box[2])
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
    }
  }
  if (!edited) return
  const { anchor, focus } = edited.caret
  if (anchor !== focus) {
    ctx.fillStyle = 'rgba(56, 132, 255, 0.35)'
    for (const quad of selectionQuads(spec, Math.min(anchor, focus), Math.max(anchor, focus))) {
      trace(quad, true)
      ctx.fill()
    }
  }
  outline(caretLine(spec, focus), false)
}

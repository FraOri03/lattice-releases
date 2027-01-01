import { toScreen } from '@/lib/creative/shell/viewport'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import { placedComments } from '@/lib/creative/modes/trace/editor/comments'

/**
 * Comment pins on the canvas (26.13), drawn into the 2-D overlay.
 *
 * A pin is a numbered disc whose tail points at the spot: the number is the
 * thread's place in the Comments panel, so the two are read together. The
 * states are shapes, not colours: open is a filled disc, resolved a hollow
 * one, and **detached** — the object it was on was deleted — a hollow disc
 * with a broken, dashed rim, shown where the comment was placed. An area
 * comment is its rectangle, dashed, with the pin at its corner. The thread
 * open in the panel has a ring.
 */

/** A pin sits over artwork of any colour, in either theme: dark with a light rim, or light with a dark one. */
const DARK = '#1f2328'
const LIGHT = '#ffffff'

/** `inkCss`: the canvas's text colour as `rgba(r, g, b, ` awaiting an alpha — the area outlines'. */
export function drawComments(ctx: CanvasRenderingContext2D, editor: TraceEditor, inkCss: string): void {
  const placed = placedComments(editor)
  if (!placed.length) return
  const v = editor.viewport
  ctx.save()
  for (const c of placed) {
    const at = toScreen(v, { x: c.at.x, y: c.at.y })
    if (c.at.state === 'area') {
      const corners = [
        at,
        toScreen(v, { x: c.at.x + c.at.width, y: c.at.y }),
        toScreen(v, { x: c.at.x + c.at.width, y: c.at.y + c.at.height }),
        toScreen(v, { x: c.at.x, y: c.at.y + c.at.height }),
      ]
      ctx.beginPath()
      corners.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
      ctx.closePath()
      ctx.fillStyle = `${inkCss}0.06)`
      ctx.fill()
      ctx.setLineDash([5, 4])
      ctx.strokeStyle = `${inkCss}0.6)`
      ctx.lineWidth = 1
      ctx.stroke()
      ctx.setLineDash([])
    }
    const cx = at.x + 9
    const cy = at.y - 9
    // the tail, from the disc to the spot
    ctx.beginPath()
    ctx.moveTo(at.x, at.y)
    ctx.lineTo(cx - 3, cy + 6)
    ctx.lineTo(cx + 2, cy + 7)
    ctx.closePath()
    const open = !c.thread.resolved && c.at.state !== 'orphaned'
    ctx.fillStyle = DARK
    ctx.fill()
    ctx.beginPath()
    ctx.arc(cx, cy, 9, 0, Math.PI * 2)
    ctx.fillStyle = open ? DARK : LIGHT
    ctx.fill()
    if (c.at.state === 'orphaned') ctx.setLineDash([3, 2])
    ctx.lineWidth = 1.5
    ctx.strokeStyle = open ? LIGHT : DARK
    ctx.stroke()
    ctx.setLineDash([])
    ctx.font = '600 10px system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.fillStyle = open ? LIGHT : DARK
    ctx.fillText(String(c.n), cx, cy + 3.5)
    ctx.textAlign = 'start'
    if (editor.focusedComment === c.thread.id) {
      // the open thread: a second ring, dark inside light, readable on any ground
      ctx.beginPath()
      ctx.arc(cx, cy, 12.5, 0, Math.PI * 2)
      ctx.lineWidth = 3
      ctx.strokeStyle = LIGHT
      ctx.stroke()
      ctx.lineWidth = 1.5
      ctx.strokeStyle = DARK
      ctx.stroke()
    }
  }
  ctx.restore()
}

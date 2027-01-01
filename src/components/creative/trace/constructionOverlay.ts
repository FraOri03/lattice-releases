import { toScreen } from '@/lib/creative/shell/viewport'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import type { Pt, ReviewMark } from '@/lib/creative/services/construction'

/**
 * Construction's guided review on the canvas (26.17, 26.21), drawn into the
 * 2-D overlay: the grid, every line and arc of the copy where it will stand,
 * and a mark on each anchor protected or forced. None of it is in the drawing.
 *
 * The engine's points are y up; the page is y down, so each is flipped back.
 * Nothing is told by colour alone: a part no rule holds is dashed as well as
 * faint, the one in focus has its name and measure in words beside it and its
 * whole circle behind it; the anchors are a filled disc (protected) and a
 * filled square (forced).
 */

const DECIDED = '#20a464'
const FORCED = '#f39c12'

function rgba(hex: string, alpha: number): string {
  const h = hex.replace('#', '')
  const n = parseInt(h.length === 3 ? h.replace(/(.)/g, '$1$1') : h, 16)
  if (!Number.isFinite(n)) return `rgba(0, 160, 210, ${alpha})`
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}

export function drawConstructionReview(ctx: CanvasRenderingContext2D, editor: TraceEditor): void {
  const view = editor.constructionReview
  if (!view) return
  const v = editor.viewport
  const at = (p: Pt) => toScreen(v, { x: p[0], y: -p[1] })
  const { grid, marks } = view.overlay
  const style = view.style
  ctx.save()

  // the grid, its fourth lines stronger so that squares can be counted
  for (const pass of [false, true]) {
    ctx.beginPath()
    for (let i = 0; i <= grid.cols; i++) {
      if (i % 4 === 0 !== pass) continue
      const x = grid.x0 + i * grid.step
      const a = at([x, grid.y0])
      const b = at([x, grid.y1])
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
    }
    for (let i = 0; i <= grid.rows; i++) {
      if (i % 4 === 0 !== pass) continue
      const y = grid.y0 + i * grid.step
      const a = at([grid.x0, y])
      const b = at([grid.x1, y])
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
    }
    ctx.lineWidth = 1
    ctx.strokeStyle = rgba(style.colorSecondary, pass ? 0.55 : 0.22)
    ctx.stroke()
  }

  const hotOne = (m: ReviewMark) => m.kind !== 'anchor' && m.of === view.highlight
  // the one in focus last, over the others
  const ordered = [...marks].sort((a, b) => Number(hotOne(a)) - Number(hotOne(b)))
  let label: { x: number; y: number; text: string } | null = null
  for (const m of ordered) {
    if (m.kind === 'anchor') {
      const p = at(m.at)
      const r = Math.max(3, m.r * v.scale)
      ctx.setLineDash([])
      ctx.fillStyle = m.decision === 'protected' ? DECIDED : FORCED
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 1
      ctx.beginPath()
      if (m.decision === 'protected') ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
      else ctx.rect(p.x - r, p.y - r, r * 2, r * 2)
      ctx.fill()
      ctx.stroke()
      continue
    }
    const hot = hotOne(m)
    const colour = m.state === 'decided' ? DECIDED : m.kind === 'line' ? style.colorPrimary : style.colorAccent
    const c = m.kind === 'line' ? null : at([m.cx, m.cy])
    if (hot && c && m.kind === 'arc') {
      // the circle it is of, behind it
      ctx.setLineDash([2, 3])
      ctx.lineWidth = 1
      ctx.strokeStyle = rgba(colour, 0.7)
      ctx.beginPath()
      ctx.arc(c.x, c.y, Math.max(0.5, m.r * v.scale), 0, Math.PI * 2)
      ctx.stroke()
    }
    ctx.strokeStyle = rgba(colour, hot ? 1 : m.state === 'free' ? 0.55 : 0.85)
    ctx.lineWidth = hot ? 3 : 1.5
    ctx.setLineDash(m.state === 'free' ? [6, 4] : [])
    ctx.beginPath()
    if (m.kind === 'line') {
      const a = at(m.a)
      const b = at(m.b)
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
      if (hot) label ??= { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, text: view.label(m.of) }
    } else if (c && m.kind === 'arc') {
      // y up to y down: angles turn the other way
      ctx.arc(c.x, c.y, Math.max(0.5, m.r * v.scale), -m.from, -(m.from + m.sweep), m.sweep > 0)
      const middle = m.from + m.sweep / 2
      if (hot) label ??= { x: c.x + m.r * v.scale * Math.cos(middle), y: c.y - m.r * v.scale * Math.sin(middle), text: view.label(m.of) }
    } else if (c && m.kind === 'ellipse') {
      ctx.ellipse(c.x, c.y, m.rx * v.scale, m.ry * v.scale, -m.rotation, 0, Math.PI * 2)
      if (hot) label ??= { x: c.x, y: c.y - m.ry * v.scale, text: view.label(m.of) }
    }
    ctx.stroke()
  }
  ctx.setLineDash([])

  // the part in focus, named, on a plate that reads over any artwork
  if (label) {
    ctx.font = '12px system-ui, sans-serif'
    const w = ctx.measureText(label.text).width
    const x = label.x + 8
    const y = label.y - 8
    ctx.fillStyle = 'rgba(31, 35, 40, 0.88)'
    ctx.fillRect(x - 4, y - 13, w + 8, 18)
    ctx.fillStyle = '#ffffff'
    ctx.fillText(label.text, x, y)
  }
  ctx.restore()
}

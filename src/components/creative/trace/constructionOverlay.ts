import { toScreen } from '@/lib/creative/shell/viewport'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import type { Pt, ReviewMark } from '@/lib/creative/services/construction'

/**
 * Construction's guided review on the canvas (26.17), drawn into the 2-D
 * overlay: the square grid the copy will snap to, every candidate reference,
 * and a dot on each anchor protected or forced — what Logo Construction drew
 * on its review layer, here outside the drawing.
 *
 * The engine's points are y up; the page is y down, so each is flipped back.
 * Nothing is told by colour alone: an ambiguous reference is dashed as well
 * as faint, a decided one has its state in the panel's row and, when it is
 * the row in focus, in words beside it on the canvas; the anchors are a
 * filled disc (protected) and a filled square (forced).
 */

const CONFIRMED = '#20a464'
const REJECTED = '#c0392b'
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

  // the grid the copy snaps to: every cell faint, the one-eighth nodes stronger
  const every = grid.snapEvery || 1
  for (const pass of [false, true]) {
    ctx.beginPath()
    for (let i = 0; i <= grid.cols; i++) {
      if (i % every === 0 !== pass) continue
      const x = grid.x0 + i * grid.step
      const a = at([x, grid.y0])
      const b = at([x, grid.y1])
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
    }
    for (let i = 0; i <= grid.rows; i++) {
      if (i % every === 0 !== pass) continue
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

  const highlighted = (m: ReviewMark) => m.kind !== 'anchor' && view.highlight?.kind === m.ref.kind && view.highlight.index === m.ref.index
  const colour = (m: Extract<ReviewMark, { kind: 'line' | 'circle' }>) => {
    if (m.status === 'confirmed') return CONFIRMED
    if (m.status === 'rejected') return REJECTED
    return m.kind === 'line' ? style.colorPrimary : style.colorAccent
  }
  // the highlighted one last, over the others
  const ordered = [...marks].sort((a, b) => Number(highlighted(a)) - Number(highlighted(b)))
  let label: { x: number; y: number; text: string } | null = null
  for (const m of ordered) {
    if (m.kind === 'anchor') {
      const p = at(m.at)
      const r = Math.max(3, m.r * v.scale)
      ctx.setLineDash([])
      ctx.fillStyle = m.decision === 'protected' ? CONFIRMED : FORCED
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 1
      ctx.beginPath()
      if (m.decision === 'protected') ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
      else ctx.rect(p.x - r, p.y - r, r * 2, r * 2)
      ctx.fill()
      ctx.stroke()
      continue
    }
    const hot = highlighted(m)
    const alpha = hot ? 1 : m.status === 'rejected' ? 0.28 : m.ambiguous ? 0.48 : 0.78
    ctx.strokeStyle = rgba(colour(m), alpha)
    ctx.lineWidth = hot ? 3 : 1.5
    ctx.setLineDash(m.ambiguous && m.status !== 'confirmed' ? [6, 4] : [])
    ctx.beginPath()
    if (m.kind === 'line') {
      const a = at(m.a)
      const b = at(m.b)
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
      if (hot) label = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, text: view.label(m.ref) }
    } else {
      const c = at([m.cx, m.cy])
      ctx.arc(c.x, c.y, Math.max(0.5, m.r * v.scale), 0, Math.PI * 2)
      if (hot) label = { x: c.x, y: c.y - m.r * v.scale, text: view.label(m.ref) }
    }
    ctx.stroke()
  }
  ctx.setLineDash([])

  // the reference in focus, named, on a plate that reads over any artwork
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

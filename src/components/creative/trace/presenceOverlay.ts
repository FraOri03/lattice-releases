import type { Rect } from '@/lib/creative/object/bounds'
import type { CreativePeer } from '@/lib/creative/services/collaboration'
import { toScreen, type Viewport } from '@/lib/creative/shell/viewport'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import type { TraceCatalog } from '@/lib/creative/modes/trace/i18n/messages'

/**
 * Collaborators on the canvas (26.13): their pointers and their selections,
 * drawn into the 2-D overlay with the editor's own marks.
 *
 * A rendering concern, as #157 says, not a DOM overlay: the marks are a few
 * strokes per person into the canvas the selection is already drawn on, so a
 * room of people costs the same at fifty thousand paths as at five — an
 * announced selection is at most 200 ids, past which its frame and its count
 * say the rest.
 *
 * ## Never colour alone
 *
 * Every mark carries the person's name: the pointer has a name tag, the
 * selection frame has a tag with the name and how many are selected. Their
 * selection is drawn dashed, one's own solid with handles — two shapes for two
 * meanings, whatever the colours.
 */

function quad(ctx: CanvasRenderingContext2D, v: Viewport, r: Rect): void {
  const pts = [
    toScreen(v, { x: r.x, y: r.y }),
    toScreen(v, { x: r.x + r.width, y: r.y }),
    toScreen(v, { x: r.x + r.width, y: r.y + r.height }),
    toScreen(v, { x: r.x, y: r.y + r.height }),
  ]
  ctx.beginPath()
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
  ctx.closePath()
}

/** A name tag: the person's colour behind white words. */
function tag(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, color: string): void {
  ctx.font = '600 10px system-ui, sans-serif'
  const w = Math.ceil(ctx.measureText(text).width) + 8
  const h = 15
  ctx.fillStyle = color
  ctx.beginPath()
  if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, 3)
  else ctx.rect(x, y, w, h)
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.fillText(text, x + 4, y + 11)
}

function pointer(ctx: CanvasRenderingContext2D, x: number, y: number, color: string): void {
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(x, y + 14)
  ctx.lineTo(x + 4, y + 10.5)
  ctx.lineTo(x + 7.5, y + 16)
  ctx.lineTo(x + 9.5, y + 15)
  ctx.lineTo(x + 6.2, y + 9.6)
  ctx.lineTo(x + 10.5, y + 9.6)
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
  ctx.lineWidth = 1
  ctx.strokeStyle = '#ffffff'
  ctx.stroke()
}

export function drawPresence(ctx: CanvasRenderingContext2D, editor: TraceEditor, peers: readonly CreativePeer[], tt: TraceCatalog): void {
  if (!peers.length) return
  const v = editor.viewport
  const scene = editor.shownScene
  ctx.save()
  for (const peer of peers) {
    const p = peer.presence
    if (p.selectionCount && scene) {
      ctx.strokeStyle = peer.color
      ctx.lineWidth = 1
      ctx.setLineDash([4, 3])
      for (const id of p.selection) {
        const e = scene.get(id)
        if (!e) continue
        quad(ctx, v, e.geometric)
        ctx.stroke()
      }
      if (p.selectionBounds) {
        ctx.setLineDash([6, 3])
        ctx.lineWidth = 1.5
        quad(ctx, v, p.selectionBounds)
        ctx.stroke()
        const corner = toScreen(v, { x: p.selectionBounds.x, y: p.selectionBounds.y })
        ctx.setLineDash([])
        tag(ctx, corner.x, corner.y - 18, tt.collab.tag(peer.name, p.selectionCount), peer.color)
      }
      ctx.setLineDash([])
    }
    if (p.cursor) {
      const at = toScreen(v, p.cursor)
      pointer(ctx, at.x, at.y, peer.color)
      tag(ctx, at.x + 10, at.y + 16, peer.name, peer.color)
    }
  }
  ctx.restore()
}

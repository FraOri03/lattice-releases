import { toScreen } from '@/lib/creative/shell/viewport'
import { mainsOf } from '@/lib/creative/modes/trace/model/components'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import type { SceneIndex } from '@/lib/creative/modes/trace/model/scene'
import type { TracePayload } from '@/lib/creative/modes/trace/model/types'

/**
 * Main components on the canvas (37.10), marked as Figma marks them: each
 * named above its top-left corner in the component colour, after the
 * component glyph — four diamonds — and the one selected boxed in that colour.
 * An instance says what it is in the Layers panel and the context bar.
 */
export function drawComponents(ctx: CanvasRenderingContext2D, editor: TraceEditor, payload: TracePayload, scene: SceneIndex, color: string): void {
  const mains = mainsOf(payload.tree)
  if (!mains.size) return
  const v = editor.viewport
  const selected = new Set(editor.shownSelection.objects)
  ctx.save()
  ctx.font = '11px system-ui, sans-serif'
  ctx.fillStyle = color
  ctx.strokeStyle = color
  ctx.lineWidth = 1
  for (const main of mains.values()) {
    const box = scene.get(main.id)?.geometric
    if (!box || (box.width <= 0 && box.height <= 0)) continue
    const corners = [
      toScreen(v, { x: box.x, y: box.y }),
      toScreen(v, { x: box.x + box.width, y: box.y }),
      toScreen(v, { x: box.x + box.width, y: box.y + box.height }),
      toScreen(v, { x: box.x, y: box.y + box.height }),
    ]
    const left = Math.min(...corners.map((c) => c.x))
    const top = Math.min(...corners.map((c) => c.y))
    const right = Math.max(...corners.map((c) => c.x))
    const bottom = Math.max(...corners.map((c) => c.y))
    // nothing to mark off the screen
    if (right < 0 || bottom < 0 || left > v.width || top - 16 > v.height) continue
    glyph(ctx, left + 4, top - 10, 3.5)
    ctx.fillText(main.name, left + 11, top - 6)
    if (selected.has(main.id)) ctx.strokeRect(Math.round(left) - 0.5, Math.round(top) - 0.5, Math.round(right - left) + 1, Math.round(bottom - top) + 1)
  }
  ctx.restore()
}

/** The component glyph: four diamonds about a centre, `r` from it. */
function glyph(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  const d = r * 0.6
  for (const [dx, dy] of [
    [0, -r],
    [r, 0],
    [0, r],
    [-r, 0],
  ]) {
    ctx.beginPath()
    ctx.moveTo(cx + dx, cy + dy - d)
    ctx.lineTo(cx + dx + d, cy + dy)
    ctx.lineTo(cx + dx, cy + dy + d)
    ctx.lineTo(cx + dx - d, cy + dy)
    ctx.closePath()
    ctx.fill()
  }
}

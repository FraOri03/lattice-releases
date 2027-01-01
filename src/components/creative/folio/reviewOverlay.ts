import type { Rect } from '@/lib/creative/object/bounds'
import { toScreen } from '@/lib/creative/shell/viewport'
import { linesOf, placedComments } from '@/lib/creative/modes/folio/editor/comments'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import type { FolioCatalog } from '@/lib/creative/modes/folio/i18n/messages'
import { changesIn } from '@/lib/creative/modes/folio/model/review'
import type { Spread } from '@/lib/creative/modes/folio/model/spreads'

/**
 * What others put over the pages (29.14): where they are, what they said, what
 * they changed. Strokes on the canvas, not elements over it; and never colour
 * alone — a person has their name, a comment its number, a change its mark.
 */

type Ctx = CanvasRenderingContext2D

const DARK = '#1f2328'
const LIGHT = '#ffffff'
/** The owner's frames: a comment is orange. */
const COMMENT = '#b45309'

function box(editor: FolioEditor, r: Rect): [number, number, number, number] {
  const a = toScreen(editor.viewport, r)
  const k = editor.viewport.scale
  return [Math.round(a.x) + 0.5, Math.round(a.y) + 0.5, r.width * k, r.height * k]
}

function tag(ctx: Ctx, x: number, y: number, text: string, color: string, end = false): void {
  ctx.font = '600 10px system-ui, sans-serif'
  const w = Math.ceil(ctx.measureText(text).width) + 8
  const from = end ? x - w : x
  ctx.fillStyle = color
  ctx.beginPath()
  if (typeof ctx.roundRect === 'function') ctx.roundRect(from, y, w, 15, 3)
  else ctx.rect(from, y, w, 15)
  ctx.fill()
  ctx.fillStyle = LIGHT
  ctx.fillText(text, from + 4, y + 11)
}

/** Their pointers and what they have selected: dashed, where one's own selection is solid. */
export function drawPresence(ctx: Ctx, editor: FolioEditor, text: FolioCatalog): void {
  const { peers } = editor.company
  if (!peers.length || editor.scope.kind !== 'document') return
  ctx.save()
  for (const { name, color, presence } of peers) {
    ctx.strokeStyle = color
    if (presence.selectionCount) {
      ctx.setLineDash([4, 3])
      ctx.lineWidth = 1
      for (const id of presence.selection) {
        const r = editor.boundsOf([id])
        if (r) ctx.strokeRect(...box(editor, r))
      }
      ctx.setLineDash([])
      const all = presence.selectionBounds
      if (all) {
        const [x, y] = box(editor, all)
        tag(ctx, x, y - 18, text.review.collab.tag(name, presence.selectionCount), color)
      }
    }
    if (!presence.cursor) continue
    const { x, y } = toScreen(editor.viewport, presence.cursor)
    ctx.beginPath()
    for (const [dx, dy] of [[0, 0], [0, 14], [4, 10.5], [7.5, 16], [9.5, 15], [6.2, 9.6], [10.5, 9.6]]) ctx.lineTo(x + dx, y + dy)
    ctx.closePath()
    ctx.fillStyle = color
    ctx.fill()
    ctx.lineWidth = 1
    ctx.strokeStyle = LIGHT
    ctx.stroke()
    tag(ctx, x + 10, y + 16, name, color)
  }
  ctx.restore()
}

/** Numbered pins: filled when open, hollow when resolved, broken when detached. The words, the frame or the part of the page it is on is marked with it. */
export function drawComments(ctx: Ctx, editor: FolioEditor, spreads: readonly Spread[], text: FolioCatalog): void {
  const placed = placedComments(editor)
  if (!placed.length) return
  const pages = new Set(spreads.flatMap((s) => s.pages.map((p) => p.label)))
  ctx.save()
  for (const c of placed) {
    // a pin off a page is on the pasteboard, wherever that is
    if (c.page !== null && !pages.has(c.page)) continue
    const focused = editor.company.focused === c.thread.id
    for (const r of c.lines) {
      ctx.fillStyle = focused ? 'rgba(217,119,6,0.32)' : 'rgba(217,119,6,0.16)'
      ctx.fillRect(...box(editor, r))
    }
    if (c.on === 'area' || (c.on === 'frame' && focused)) {
      const r = c.on === 'area' ? c : editor.boundsOf([c.thread.anchor?.creative?.objectId ?? ''])
      if (r) {
        ctx.setLineDash(c.on === 'area' ? [5, 4] : [])
        ctx.strokeStyle = COMMENT
        ctx.lineWidth = 1.5
        ctx.strokeRect(...box(editor, r))
        ctx.setLineDash([])
      }
    }
    const at = toScreen(editor.viewport, c)
    const [cx, cy] = [at.x + 9, at.y - 9]
    const open = !c.thread.resolved && c.on !== 'orphaned'
    ctx.beginPath()
    ctx.moveTo(at.x, at.y)
    ctx.lineTo(cx - 3, cy + 6)
    ctx.lineTo(cx + 2, cy + 7)
    ctx.closePath()
    ctx.fillStyle = open ? COMMENT : DARK
    ctx.fill()
    ctx.beginPath()
    ctx.arc(cx, cy, 9, 0, Math.PI * 2)
    ctx.fillStyle = open ? COMMENT : LIGHT
    ctx.fill()
    if (c.on === 'orphaned') ctx.setLineDash([3, 2])
    ctx.lineWidth = 1.5
    ctx.strokeStyle = open ? LIGHT : DARK
    ctx.stroke()
    ctx.setLineDash([])
    ctx.font = '600 10px system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.fillStyle = open ? LIGHT : DARK
    ctx.fillText(String(c.n), cx, cy + 3.5)
    ctx.textAlign = 'start'
    if (focused) {
      ctx.beginPath()
      ctx.arc(cx, cy, 12, 0, Math.PI * 2)
      ctx.lineWidth = 1.5
      ctx.strokeStyle = DARK
      ctx.stroke()
      tag(ctx, cx + 15, cy - 8, text.review.comments.tag(c.thread.authorName, 1 + c.thread.replies.length), COMMENT)
    }
  }
  ctx.restore()
}

const WRITTEN = '#0f766e'
const DELETED = '#b91c1c'

/** Written words underlined twice; where words were deleted, a wedge under the line. */
export function drawChanges(ctx: Ctx, editor: FolioEditor, spreads: readonly Spread[]): void {
  const stories = new Set(spreads.flatMap((s) => s.pages.flatMap((p) => editor.layout.items(p).flatMap((i) => (i.origin !== 'master' && i.frame.domain.text ? [i.frame.domain.text.storyId] : [])))))
  const k = editor.viewport.scale
  const seen = spreads.map((s) => s.rect)
  ctx.save()
  for (const id of stories) {
    const story = editor.payload?.stories[id]
    if (!story || story.table) continue
    for (const c of changesIn(id, story.content)) {
      const lines = linesOf(editor, id, c.from, c.kind === 'added' ? c.to : c.from + 1)
      for (const r of c.kind === 'added' ? lines : lines.slice(0, 1)) {
        if (!seen.some((s) => r.x < s.x + s.width && r.x + r.width > s.x && r.y < s.y + s.height && r.y + r.height > s.y)) continue
        const at = toScreen(editor.viewport, { x: r.x, y: r.y + r.height })
        if (c.kind === 'added') {
          ctx.fillStyle = WRITTEN
          ctx.fillRect(at.x, at.y, r.width * k, 1)
          ctx.fillRect(at.x, at.y + 2, r.width * k, 1)
        } else {
          ctx.fillStyle = DELETED
          ctx.beginPath()
          ctx.moveTo(at.x, at.y - 3)
          ctx.lineTo(at.x - 4, at.y + 4)
          ctx.lineTo(at.x + 4, at.y + 4)
          ctx.closePath()
          ctx.fill()
        }
      }
    }
  }
  ctx.restore()
}

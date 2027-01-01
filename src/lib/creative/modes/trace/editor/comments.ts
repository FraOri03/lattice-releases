import type { CommentThread } from '@/types/collab'
import type { Rect } from '../../../object/bounds'
import type { Point } from '../../../object/transform'
import { anchorAt, creativeAnchorOf, resolveAnchor, type CreativeCommentAnchor, type ResolvedCommentAnchor } from '../../../services/comments'
import { toScreen } from '../../../shell/viewport'
import { traceRuntime } from '../model/runtime'
import { hitTestAll } from '../render/hitTest'
import type { TraceEditor } from './editor'

/**
 * Comments on a drawing (26.13): where a new one is anchored, where each one
 * is now, and which one a press landed on. The threads themselves are the
 * app's comment service's (`services/comments.ts`); this is the drawing's
 * side of the anchor.
 */

/** A thread with its number on the canvas and where it is now. */
export interface PlacedComment {
  thread: CommentThread
  /** 1-based, in the order the drawing's comments were made — the pin's number. */
  n: number
  at: ResolvedCommentAnchor
}

/** An object's bounds in document space, if it can still carry a comment. */
function boundsOf(editor: TraceEditor, id: string): Rect | null {
  const payload = editor.shown
  const scene = editor.shownScene
  if (!payload || !scene || !traceRuntime.canAnchorComment(payload, id)) return null
  return scene.get(id)?.geometric ?? null
}

/** Every comment of the drawing, numbered and placed; resolved ones only when asked for. */
export function placedComments(editor: TraceEditor, includeResolved = editor.showResolvedComments): PlacedComment[] {
  const out: PlacedComment[] = []
  editor.comments.forEach((thread, i) => {
    const anchor = creativeAnchorOf(thread)
    if (!anchor || (thread.resolved && !includeResolved)) return
    out.push({ thread, n: i + 1, at: resolveAnchor(anchor, (id) => boundsOf(editor, id)) })
  })
  return out
}

/** The anchor a new comment at `at` gets: the object under it, the area dragged, or the point. */
export function newCommentAnchor(editor: TraceEditor, at: Point, area: Rect | null): CreativeCommentAnchor | null {
  const payload = editor.payload
  const scene = editor.scene
  const documentId = editor.documentId
  if (!payload || !scene || !documentId) return null
  let hit: { objectId: string; name: string; bounds: Rect } | null = null
  if (!area) {
    const top = hitTestAll(payload, scene, at, { scale: editor.viewport.scale }).find((h) => payload.tree.objects[h.id]?.domain.type !== 'trace.layer')
    const entry = top ? scene.get(top.id) : null
    if (top && entry) hit = { objectId: top.id, name: entry.object.name, bounds: entry.geometric }
  }
  return anchorAt(documentId, at, hit, area, editor.title)
}

/** The pin under a surface point, topmost first — `null` when there is none. */
export function commentAtScreen(editor: TraceEditor, x: number, y: number, radius = 11): PlacedComment | null {
  const placed = placedComments(editor)
  for (let i = placed.length - 1; i >= 0; i--) {
    const c = placed[i]
    const pin = toScreen(editor.viewport, { x: c.at.x, y: c.at.y })
    if (Math.hypot(pin.x + 9 - x, pin.y - 9 - y) <= radius) return c
  }
  return null
}

import type { CommentAnchor, CommentThread } from '@/types/collab'
import type { Rect } from '../object/bounds'
import type { Point } from '../object/transform'

/**
 * Comments on a creative document (26.13) — the Core's half.
 *
 * `serviceMatrix.ts`: comments are **shared**, "anchored to creative objects,
 * on the existing CommentService". So a thread here *is* a Lattice comment
 * thread — the same record, the same mentions, notifications, assignment,
 * resolution rules and role checks, synced through the same collab room — of
 * a new target type, `creative`, whose anchor says where on the drawing it
 * sits. Nothing here stores a comment.
 *
 * ## Three anchors, and what happens to them as the drawing changes
 *
 *  - **on an object**: the point is kept as a fraction of the object's bounds,
 *    so the pin follows the object as it moves, scales or is reshaped;
 *  - **on a point** or **on an area** of the canvas: kept in document space —
 *    the area-comment precedent (`CommentArea`), on a drawing instead of a
 *    board;
 *  - **orphaned**: the object it was on was deleted. The comment does not
 *    vanish: it is shown where it was placed, in a shape that says "detached",
 *    with the sentence saying why — and if the object comes back (an undo puts
 *    it back with its id), the comment is attached to it again.
 *
 * Whether an object can still carry a comment is the environment's answer —
 * the `canAnchorComment` capability every environment implements (25.1).
 */

/**
 * Where a comment sits: `documentId`; the object it is on (`objectId`, its
 * name when the comment was made, `u`/`v` as fractions of its bounds); `x`/`y`
 * in document space — where it was placed, and where a detached comment is
 * shown; and an area's `width`/`height`. The wire shape is the app's
 * (`CommentAnchor.creative`), so the comment service carries it unchanged.
 */
export type CreativeCommentAnchor = NonNullable<CommentAnchor['creative']>

export type CommentAnchorState = 'object' | 'point' | 'area' | 'orphaned'

export interface ResolvedCommentAnchor {
  state: CommentAnchorState
  /** Document space. */
  x: number
  y: number
  /** For an area: its size. */
  width: number
  height: number
}

/** The creative anchor of a thread, if it is a creative comment. */
export function creativeAnchorOf(thread: CommentThread): CreativeCommentAnchor | null {
  if (thread.targetType !== 'creative') return null
  const a = thread.anchor?.creative
  return a && typeof a.x === 'number' && typeof a.y === 'number' ? a : null
}

/**
 * Where a comment is now. `boundsOf` answers with an object's current bounds
 * in document space — `null` when it is gone or can no longer carry a comment.
 */
export function resolveAnchor(anchor: CreativeCommentAnchor, boundsOf: (objectId: string) => Rect | null): ResolvedCommentAnchor {
  if (anchor.objectId) {
    const b = boundsOf(anchor.objectId)
    if (!b) return { state: 'orphaned', x: anchor.x, y: anchor.y, width: 0, height: 0 }
    return { state: 'object', x: b.x + (anchor.u ?? 0.5) * b.width, y: b.y + (anchor.v ?? 0.5) * b.height, width: 0, height: 0 }
  }
  if (anchor.width && anchor.height) return { state: 'area', x: anchor.x, y: anchor.y, width: anchor.width, height: anchor.height }
  return { state: 'point', x: anchor.x, y: anchor.y, width: 0, height: 0 }
}

/** An anchor for a new comment: on `object` when one was hit, on the area when one was dragged, on the point otherwise. */
export function anchorAt(
  documentId: string,
  at: Point,
  hit: { objectId: string; name: string; bounds: Rect } | null,
  area: Rect | null,
  documentTitle?: string,
): CreativeCommentAnchor {
  const base = { documentId, ...(documentTitle ? { documentTitle } : {}) }
  if (area && area.width > 0 && area.height > 0) return { ...base, x: area.x, y: area.y, width: area.width, height: area.height }
  if (hit) {
    const b = hit.bounds
    const fraction = (v: number, o: number, size: number) => (size > 0 ? Math.min(1, Math.max(0, (v - o) / size)) : 0.5)
    return { ...base, objectId: hit.objectId, objectName: hit.name, u: fraction(at.x, b.x, b.width), v: fraction(at.y, b.y, b.height), x: at.x, y: at.y }
  }
  return { ...base, x: at.x, y: at.y }
}

/**
 * Comments, as the app keeps them — `CommentService` and the project's
 * roles — or in memory in a test. Every rule about who may add, resolve or
 * delete is the service's; none is restated here.
 */
export interface CreativeCommentChannel {
  threads(projectId: string, documentId: string): CommentThread[]
  add(projectId: string, documentId: string, body: string, anchor: CreativeCommentAnchor): CommentThread | null
  reply(projectId: string, threadId: string, body: string): boolean
  setResolved(projectId: string, threadId: string, resolved: boolean): boolean
  remove(projectId: string, threadId: string): boolean
  canAdd(projectId: string): boolean
  canResolve(projectId: string, thread: CommentThread): boolean
  canRemove(projectId: string, thread: CommentThread): boolean
  subscribe(fn: () => void): () => void
}

let commentChannel: CreativeCommentChannel | null = null

export function creativeComments(): CreativeCommentChannel | null {
  return commentChannel
}

export function setCreativeComments(channel: CreativeCommentChannel | null): void {
  commentChannel = channel
}

/** Threads in memory, shared by every editor given the same channel — two people in a test. */
export function memoryComments(identity: { userId: string; name: string } = { userId: 'me', name: 'Me' }, canAdd = true): CreativeCommentChannel & { as(identity: { userId: string; name: string }): CreativeCommentChannel } {
  const threads: CommentThread[] = []
  const listeners = new Set<() => void>()
  let n = 0
  const notify = () => {
    for (const fn of [...listeners]) fn()
  }
  const make = (who: { userId: string; name: string }): CreativeCommentChannel => ({
    threads: (projectId, documentId) => threads.filter((t) => t.projectId === projectId && t.targetId === documentId),
    add(projectId, documentId, body, anchor) {
      if (!canAdd || !body.trim()) return null
      const now = Date.now() + n
      const thread: CommentThread = {
        id: `cmt-${++n}`,
        projectId,
        targetType: 'creative',
        targetId: documentId,
        anchor: { creative: anchor },
        authorId: who.userId,
        authorName: who.name,
        body: body.trim(),
        mentions: [],
        createdAt: now,
        updatedAt: now,
        resolved: false,
        replies: [],
      }
      threads.push(thread)
      notify()
      return thread
    },
    reply(_projectId, threadId, body) {
      const t = threads.find((x) => x.id === threadId)
      if (!t || !body.trim()) return false
      t.replies = [...t.replies, { id: `rep-${++n}`, authorId: who.userId, authorName: who.name, body: body.trim(), createdAt: Date.now(), updatedAt: Date.now() }]
      notify()
      return true
    },
    setResolved(_projectId, threadId, resolved) {
      const t = threads.find((x) => x.id === threadId)
      if (!t) return false
      t.resolved = resolved
      notify()
      return true
    },
    remove(_projectId, threadId) {
      const i = threads.findIndex((x) => x.id === threadId)
      if (i < 0) return false
      threads.splice(i, 1)
      notify()
      return true
    },
    canAdd: () => canAdd,
    canResolve: () => canAdd,
    canRemove: (_p, t) => t.authorId === who.userId,
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  })
  return { ...make(identity), as: make }
}

import type { CommentThread } from '@/types/collab'

/**
 * "Zoom to this area", asked of the board from the comments panel and from a
 * notification (45.3). Apart from `CommentAreas`, which draws on React Flow:
 * the bell is on every screen, and importing it from there put the whole canvas
 * in the first load.
 *
 * The board may not be up yet — a notification can be what opens it, and its
 * code may still be on its way. A request nobody took is kept for the board
 * that comes, a few seconds: later it would move a view somebody has chosen.
 */

const KEEP_MS = 10_000

type Take = (threadId: string) => void

let board: Take | null = null
let waiting: { threadId: string; at: number } | null = null

export function focusAreaOnBoard(thread: Pick<CommentThread, 'id' | 'area'>): void {
  if (!thread.area) return
  if (board) board(thread.id)
  else waiting = { threadId: thread.id, at: Date.now() }
}

/** The board on screen, for as long as it is; what was asked before it came is asked now. */
export function onFocusArea(take: Take): () => void {
  board = take
  if (waiting && Date.now() - waiting.at < KEEP_MS) take(waiting.threadId)
  waiting = null
  return () => {
    if (board === take) board = null
  }
}

import type { Board } from '@/types/model'

/**
 * Where the store says a board was changed by hand here.
 *
 * Only the board's own actions report to it: a peer's edit, a sync or the trash
 * write the store directly, and are not this person's to undo. A seam and not
 * an import, because what listens (`history.ts`) loads with the canvas and the
 * store loads with everything.
 */
export const boardWatch: { edited: ((before: Board, after: Board) => void) | null } = { edited: null }

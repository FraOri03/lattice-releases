import { useCallback } from 'react'
import { redoBoard, undoBoard } from '@/lib/board/history'
import { announce } from '@/lib/a11y/announcer'
import { useI18n } from '@/lib/i18n'

/** Undo or redo on the board, and say which: a card that comes back off screen is otherwise silent. */
export function useBoardUndo(boardId: string): (what: 'undo' | 'redo') => void {
  const words = useI18n().board.a11y
  return useCallback(
    (what) => {
      const done = (what === 'undo' ? undoBoard : redoBoard)(boardId)
      announce(what === 'undo' ? (done ? words.undone : words.nothingToUndo) : done ? words.redone : words.nothingToRedo)
    },
    [boardId, words],
  )
}

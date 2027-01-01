import { create } from 'zustand'

/**
 * The board's pointer (36.28): **Select**, the board as it always was — a
 * drag on the empty canvas moves the view, Shift and a drag selects, a card
 * is grabbed by its header — or the **Hand**, which moves the view from
 * anywhere, over cards too, and selects, drags and edits nothing.
 *
 * Comment mode is a tool of its own (`collabStore.commentMode`) and wins over
 * either while it is on; picking a pointer turns it off. The choice is the
 * session's, not the board's: it is how this person is working, not
 * something saved with what they work on.
 */
export type BoardPointer = 'select' | 'hand'

interface BoardToolState {
  tool: BoardPointer
  setTool: (tool: BoardPointer) => void
}

export const useBoardTool = create<BoardToolState>((set) => ({
  tool: 'select',
  setTool: (tool) => set({ tool }),
}))

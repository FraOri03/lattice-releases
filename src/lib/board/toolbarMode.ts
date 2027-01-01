import { create } from 'zustand'

/**
 * The toolbar's modes (the frames' "Lattice Toolbar", variant `Mode`): one bar
 * that changes the family of tools it offers without navigating away from what
 * is open. The frames have a fourth, Motion: the board can do none of its
 * tools, and a mode whose every tool is off is not a mode, so it is added with
 * its first working one. The mode is the session's: a reload starts on the
 * board, as the bar always has.
 */
export const TOOLBAR_MODES = ['board', 'document', 'ai'] as const
export type ToolbarMode = (typeof TOOLBAR_MODES)[number]

interface ToolbarModeState {
  mode: ToolbarMode
  setMode: (mode: ToolbarMode) => void
}

export const useToolbarMode = create<ToolbarModeState>((set) => ({
  mode: 'board',
  setMode: (mode) => set({ mode }),
}))

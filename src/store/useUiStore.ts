import { create } from 'zustand'

/** Ephemeral UI state (dialogs, palettes) — never persisted. */
interface UiState {
  paletteOpen: boolean
  githubDialogOpen: boolean
  driveDialogOpen: boolean
  projectDialogOpen: boolean
  /**
   * The New project dialog (24.1).
   *
   * Its own flag rather than a mode of `projectDialogOpen`, because the two
   * are opposites: one edits a project that exists, the other exists so that
   * one does not — until Create is pressed. Sharing a flag is how the
   * creation dialog would end up repurposed as the settings dialog again.
   */
  newProjectOpen: boolean
  shareDialogOpen: boolean
  /**
   * Which project the share dialog is about (24.3).
   *
   * `null` means the active one, which is every caller inside a project. The
   * dashboard's project menu needs the other case: sharing a project from a
   * card must not first NAVIGATE into it, and binding the dialog to
   * `activeProjectId` was the only reason it would have had to.
   */
  shareDialogProjectId: string | null
  shortcutsOpen: boolean
  /**
   * Manage workspaces (24.7), and which workspace it opens on.
   *
   * `null` means the list; an id means that workspace's detail. Ephemeral
   * like every other overlay here — the workspaces it manages are not.
   */
  workspaceManagerOpen: boolean
  workspaceManagerFocus: string | null
  /**
   * The AI panel (21.3). Ephemeral like every other overlay here — a job
   * survives it, because the job lives in `lib/ai/jobsStore`, not in the
   * panel that happens to be showing it.
   */
  aiPanelOpen: boolean
  /**
   * Whether the AI panel's action catalogue is unfolded.
   *
   * Here rather than in the panel's own `useState` because the panel is a
   * popover and is unmounted the moment the user clicks elsewhere — local
   * state would re-fold the list on every open, and somebody who went looking
   * for a price wants it to stay open while they work. Ephemeral like the
   * rest of this store: folded again on the next page load, which is the
   * right default for a list that is not needed most of the time.
   */
  aiActionsOpen: boolean
  /**
   * The creation queue behind the top bar's clock.
   *
   * Its own flag rather than a mode of `aiPanelOpen`, because the two are
   * different surfaces over the same store and both are reachable from the
   * bar: one is opened before a run to read a price, the other during one to
   * read a clock. Ephemeral like every other overlay here — the jobs it
   * lists are not, which is exactly why the panel may be closed at will.
   */
  aiQueueOpen: boolean
  /**
   * The product guide (phase 42): the first-run path, or the guide centre.
   * Ephemeral like every other overlay here — what the person has been
   * through lives in `onboardingStore`, so closing this loses nothing. `wait` is
   * a first visit whose account is being asked whether the path was already
   * taken: the page stays blank, so Home is not shown and then covered.
   */
  guideView: 'none' | 'wait' | 'path' | 'hub'
  /** The family the guide centre opens on, when something sent it to one. */
  guideFamily: string | null
  /** import progress: null when idle */
  importProgress: { done: number; total: number; current: string } | null

  setPaletteOpen: (open: boolean) => void
  setGithubDialogOpen: (open: boolean) => void
  setDriveDialogOpen: (open: boolean) => void
  setProjectDialogOpen: (open: boolean) => void
  setNewProjectOpen: (open: boolean) => void
  setShareDialogOpen: (open: boolean, projectId?: string | null) => void
  setShortcutsOpen: (open: boolean) => void
  setWorkspaceManagerOpen: (open: boolean, workspaceId?: string | null) => void
  setAiPanelOpen: (open: boolean) => void
  setAiActionsOpen: (open: boolean) => void
  setAiQueueOpen: (open: boolean) => void
  setImportProgress: (p: UiState['importProgress']) => void
  openGuide: (view: 'wait' | 'path' | 'hub', family?: string | null) => void
  closeGuide: () => void
}

export const useUiStore = create<UiState>()((set) => ({
  paletteOpen: false,
  githubDialogOpen: false,
  driveDialogOpen: false,
  projectDialogOpen: false,
  newProjectOpen: false,
  shareDialogOpen: false,
  shareDialogProjectId: null,
  shortcutsOpen: false,
  workspaceManagerOpen: false,
  workspaceManagerFocus: null,
  aiPanelOpen: false,
  aiActionsOpen: false,
  aiQueueOpen: false,
  importProgress: null,
  guideView: 'none',
  guideFamily: null,

  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  setGithubDialogOpen: (githubDialogOpen) => set({ githubDialogOpen }),
  setDriveDialogOpen: (driveDialogOpen) => set({ driveDialogOpen }),
  setProjectDialogOpen: (projectDialogOpen) => set({ projectDialogOpen }),
  setNewProjectOpen: (newProjectOpen) => set({ newProjectOpen }),
  setShareDialogOpen: (shareDialogOpen, shareDialogProjectId = null) =>
    set({ shareDialogOpen, shareDialogProjectId }),
  setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
  setWorkspaceManagerOpen: (workspaceManagerOpen, workspaceManagerFocus = null) =>
    set({ workspaceManagerOpen, workspaceManagerFocus }),
  setAiPanelOpen: (aiPanelOpen) => set({ aiPanelOpen }),
  setAiActionsOpen: (aiActionsOpen) => set({ aiActionsOpen }),
  setAiQueueOpen: (aiQueueOpen) => set({ aiQueueOpen }),
  setImportProgress: (importProgress) => set({ importProgress }),
  openGuide: (guideView, guideFamily = null) => set({ guideView, guideFamily }),
  closeGuide: () => set({ guideView: 'none', guideFamily: null }),
}))

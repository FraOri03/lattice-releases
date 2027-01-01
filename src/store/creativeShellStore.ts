import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import {
  closePanel as closePanelIn,
  dock as dockIn,
  dockGroup as dockGroupIn,
  float as floatIn,
  floatGroup as floatGroupIn,
  moveFloating as moveFloatingIn,
  resizeBetween as resizeBetweenIn,
  resizeDock as resizeDockIn,
  resizeColumn as resizeColumnIn,
  resizeFloating as resizeFloatingIn,
  toggleIconic as toggleIconicIn,
  openPanel as openPanelIn,
  revealPanel as revealPanelIn,
  reorderGroup as reorderGroupIn,
  resizeGroup as resizeGroupIn,
  setActiveTab as setActiveTabIn,
  toggleCollapsed as toggleCollapsedIn,
  togglePanels as togglePanelsIn,
  type DockSide,
  type DockTarget,
  type PanelLayout,
} from '@/lib/creative/shell/panelModel'
import {
  fromPersisted,
  initialWorkspaceState,
  toPersisted,
  type PersistedWorkspaces,
  type WorkspaceState,
} from '@/lib/creative/shell/workspaces'
import { workspaceKey, type WorkMode } from '@/lib/creative/shell/workMode'
import { creativeModes } from '@/lib/creative/core/modeRegistry'

/**
 * The creative shell's own state (25.2, 25.9, 25.10).
 *
 * Its own store, beside `workspaceLayoutStore`, for the reason that file gives
 * about staying small: the app shell owns a two-pane split and a collapsible
 * inspector, and the creative shell owns a docking panel system, six workspace
 * presets, a work-mode axis and a tool rail. Merging them would give one store
 * two unrelated jobs, and the smaller one would lose.
 *
 * ## The keys are three-dimensional, and each dimension earns its place
 *
 * `environment : project : work mode`.
 *
 *  - **environment**, because a vector layout is not a video layout.
 *  - **project**, because #98 requires project A to stay in one environment
 *    while project B is in another. The Trace prototype stores one global key
 *    and its own menu already says the layout is per user and per mode; this
 *    extends it, as 25.2 asks.
 *  - **work mode**, because Review with the Comments panel open and Edit with
 *    the author's own arrangement is the whole ergonomic argument for having
 *    work modes at all.
 *
 * ## Where the work mode itself lives — settled
 *
 * **Per user, per document, on this device.** Not on the document: a work mode
 * stored on the document would mean opening a link could drop a colleague into
 * Review because the last person to touch it was reviewing, and a posture is
 * not a property of the file. Not per session either, because coming back to
 * the same drawing tomorrow and finding yourself in Edit when you left in
 * Review is the same surprise in the other direction.
 *
 * ## What is persisted, and what is not
 *
 * Layouts and work modes persist; the viewport, the active tool and the drag
 * in progress do not. That is the same line `workspaceLayoutStore.partialize`
 * already draws — deliberate panel choices survive, transient layout does not.
 */

interface CreativeShellState {
  /** Workspace state per `environment:project:workMode`. */
  workspaces: Record<string, WorkspaceState>
  /**
   * Persisted layouts not yet read back (26.1).
   *
   * Reading a layout validates it against the panel catalogue, and the
   * catalogue is filled by the creative shell's chunk — core panels — and by
   * each environment's chunk — its own panels. Both load long after this store
   * rehydrates at boot, so validating on rehydration dropped every panel as
   * unknown and every reload opened an empty dock. A layout is now kept as
   * stored until the shell asks for it, by which time what it names exists;
   * and one nobody asks for this session is written back untouched rather than
   * lost.
   */
  pending: Record<string, PersistedWorkspaces>
  /** Chosen work mode per document. The ACL still has the final say. */
  workModes: Record<string, WorkMode>
  /** The tool the user picked, per environment. Not persisted. */
  activeTool: Record<string, string>
  /** Is the status bar showing? Persisted, like a panel choice. */
  statusBarVisible: boolean

  workspaceFor(modeId: string, projectId: string, workMode: WorkMode): WorkspaceState
  setWorkspace(
    modeId: string,
    projectId: string,
    workMode: WorkMode,
    next: WorkspaceState,
  ): void
  updateLayout(
    modeId: string,
    projectId: string,
    workMode: WorkMode,
    fn: (layout: PanelLayout) => PanelLayout,
  ): void

  workModeFor(documentId: string): WorkMode
  setWorkMode(documentId: string, mode: WorkMode): void

  toolFor(modeId: string): string
  setTool(modeId: string, toolId: string): void

  setStatusBarVisible(visible: boolean): void
}

/** The default preset an environment opens with, from its registry entry. */
function defaultPreset(modeId: string): string {
  return creativeModes.get(modeId)?.defaultWorkspace ?? 'essentials'
}

export const useCreativeShellStore = create<CreativeShellState>()(
  persist(
    (set, get) => ({
      workspaces: {},
      pending: {},
      workModes: {},
      activeTool: {},
      statusBarVisible: true,

      workspaceFor(modeId, projectId, workMode) {
        const key = workspaceKey(modeId, projectId, workMode)
        const existing = get().workspaces[key]
        if (existing) return existing
        const stored = get().pending[key]
        if (stored) {
          const restored = fromPersisted(stored, modeId, defaultPreset(modeId))
          set((s) => {
            const { [key]: _read, ...rest } = s.pending
            return { workspaces: { ...s.workspaces, [key]: restored }, pending: rest }
          })
          return restored
        }
        const fresh = initialWorkspaceState(modeId, defaultPreset(modeId))
        // seeded lazily rather than up front: a user who never opens Folio
        // should not carry a Folio layout around in their persisted state
        set((s) => ({ workspaces: { ...s.workspaces, [key]: fresh } }))
        return fresh
      },

      setWorkspace(modeId, projectId, workMode, next) {
        const key = workspaceKey(modeId, projectId, workMode)
        set((s) => ({ workspaces: { ...s.workspaces, [key]: next } }))
      },

      updateLayout(modeId, projectId, workMode, fn) {
        const key = workspaceKey(modeId, projectId, workMode)
        const current = get().workspaceFor(modeId, projectId, workMode)
        set((s) => ({
          workspaces: { ...s.workspaces, [key]: { ...current, layout: fn(current.layout) } },
        }))
      },

      workModeFor(documentId) {
        return get().workModes[documentId] ?? 'edit'
      },

      setWorkMode(documentId, mode) {
        set((s) => ({ workModes: { ...s.workModes, [documentId]: mode } }))
      },

      toolFor(modeId) {
        return get().activeTool[modeId] ?? 'select'
      },

      setTool(modeId, toolId) {
        set((s) => ({ activeTool: { ...s.activeTool, [modeId]: toolId } }))
      },

      setStatusBarVisible(statusBarVisible) {
        set({ statusBarVisible })
      },
    }),
    {
      name: 'lattice-creative-shell',
      version: 1,
      partialize: (s) => ({
        // layouts are serialised through `toPersisted` so a corrupt entry is
        // recoverable per key rather than taking the whole store down with it;
        // the ones not read this session go back exactly as they came
        workspaces: {
          ...s.pending,
          ...Object.fromEntries(
            Object.entries(s.workspaces).map(([key, value]) => [key, toPersisted(value)]),
          ),
        },
        workModes: s.workModes,
        statusBarVisible: s.statusBarVisible,
      }),
      merge: (persisted, current) => {
        const raw = (persisted ?? {}) as {
          workspaces?: Record<string, PersistedWorkspaces>
          workModes?: Record<string, WorkMode>
          statusBarVisible?: boolean
        }
        const pending: Record<string, PersistedWorkspaces> = {}
        for (const [key, value] of Object.entries(raw.workspaces ?? {})) {
          // the key carries the environment, and `fromPersisted` will need it
          // to know which panels exist; a key that is not shaped like one is
          // dropped rather than reconstructed against the wrong catalogue
          if (!key.split(':')[0] || !value || typeof value !== 'object') continue
          pending[key] = value
        }
        return {
          ...current,
          workspaces: {},
          pending,
          workModes: raw.workModes ?? {},
          statusBarVisible: raw.statusBarVisible ?? true,
        }
      },
    },
  ),
)

/* ------------------------------------------------------------------ */
/* Layout helpers — the shell calls these, never the model directly    */
/* ------------------------------------------------------------------ */

export interface ShellTarget {
  modeId: string
  projectId: string
  workMode: WorkMode
}

export const shellLayout = {
  dock(target: ShellTarget, panelId: string, side: DockSide, at: DockTarget = {}) {
    useCreativeShellStore
      .getState()
      .updateLayout(target.modeId, target.projectId, target.workMode, (l) =>
        dockIn(l, panelId, side, at),
      )
  },
  float(target: ShellTarget, panelId: string, at: { x: number; y: number }) {
    useCreativeShellStore
      .getState()
      .updateLayout(target.modeId, target.projectId, target.workMode, (l) =>
        floatIn(l, panelId, at),
      )
  },
  moveFloating(target: ShellTarget, groupId: string, at: { x: number; y: number }) {
    useCreativeShellStore
      .getState()
      .updateLayout(target.modeId, target.projectId, target.workMode, (l) =>
        moveFloatingIn(l, groupId, at),
      )
  },
  resize(target: ShellTarget, groupId: string, size: number) {
    useCreativeShellStore
      .getState()
      .updateLayout(target.modeId, target.projectId, target.workMode, (l) =>
        resizeGroupIn(l, groupId, size),
      )
  },
  reorder(target: ShellTarget, side: DockSide, groupId: string, index: number) {
    useCreativeShellStore
      .getState()
      .updateLayout(target.modeId, target.projectId, target.workMode, (l) =>
        reorderGroupIn(l, side, groupId, index),
      )
  },
  activate(target: ShellTarget, groupId: string, panelId: string) {
    useCreativeShellStore
      .getState()
      .updateLayout(target.modeId, target.projectId, target.workMode, (l) =>
        setActiveTabIn(l, groupId, panelId),
      )
  },
  toggleCollapsed(target: ShellTarget, groupId: string) {
    useCreativeShellStore
      .getState()
      .updateLayout(target.modeId, target.projectId, target.workMode, (l) =>
        toggleCollapsedIn(l, groupId),
      )
  },
  close(target: ShellTarget, panelId: string) {
    useCreativeShellStore
      .getState()
      .updateLayout(target.modeId, target.projectId, target.workMode, (l) =>
        closePanelIn(l, panelId),
      )
  },
  open(target: ShellTarget, panelId: string) {
    useCreativeShellStore
      .getState()
      .updateLayout(target.modeId, target.projectId, target.workMode, (l) =>
        openPanelIn(l, panelId),
      )
  },
  /** Open the panel, or — where it is open — bring it to the front of its group (see `revealPanel`). */
  reveal(target: ShellTarget, panelId: string, beside?: string) {
    useCreativeShellStore
      .getState()
      .updateLayout(target.modeId, target.projectId, target.workMode, (l) =>
        revealPanelIn(l, panelId, beside),
      )
  },
  togglePanels(target: ShellTarget) {
    useCreativeShellStore
      .getState()
      .updateLayout(target.modeId, target.projectId, target.workMode, togglePanelsIn)
  },
  // 26.15: panels moved, sized and collapsed as in Illustrator
  dockGroup(target: ShellTarget, groupId: string, side: DockSide, at: DockTarget = {}) {
    useCreativeShellStore
      .getState()
      .updateLayout(target.modeId, target.projectId, target.workMode, (l) => dockGroupIn(l, groupId, side, at))
  },
  floatGroup(target: ShellTarget, groupId: string, at: { x: number; y: number; width?: number; height?: number }) {
    useCreativeShellStore
      .getState()
      .updateLayout(target.modeId, target.projectId, target.workMode, (l) => floatGroupIn(l, groupId, at))
  },
  resizeDock(target: ShellTarget, side: DockSide, size: number) {
    useCreativeShellStore
      .getState()
      .updateLayout(target.modeId, target.projectId, target.workMode, (l) => resizeDockIn(l, side, size))
  },
  resizeBetween(target: ShellTarget, side: DockSide, index: number, delta: number, length: number) {
    useCreativeShellStore
      .getState()
      .updateLayout(target.modeId, target.projectId, target.workMode, (l) => resizeBetweenIn(l, side, index, delta, length))
  },
  resizeFloating(target: ShellTarget, groupId: string, rect: { x?: number; y?: number; width: number; height: number }) {
    useCreativeShellStore
      .getState()
      .updateLayout(target.modeId, target.projectId, target.workMode, (l) => resizeFloatingIn(l, groupId, rect))
  },
  toggleIconic(target: ShellTarget, side: DockSide, column = 0) {
    useCreativeShellStore
      .getState()
      .updateLayout(target.modeId, target.projectId, target.workMode, (l) => toggleIconicIn(l, side, column))
  },
  // 26.19: a side dock's columns, each its own width
  resizeColumn(target: ShellTarget, side: DockSide, column: number, size: number) {
    useCreativeShellStore
      .getState()
      .updateLayout(target.modeId, target.projectId, target.workMode, (l) => resizeColumnIn(l, side, column, size))
  },
}

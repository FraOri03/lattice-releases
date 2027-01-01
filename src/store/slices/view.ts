/** The sidebar, folders and the graph: how the vault is being looked at. */
import { findFolder } from '@/lib/dashboard/projectFolders'
import type { Folder, ViewMode } from '@/types/model'
import { detached } from '@/lib/async/detached'
import { isLoaded, loadLocale } from '@/lib/i18n/catalogs'
import { preferredLocale, rememberLocale } from '@/lib/i18n/localePreference'
import { nid } from '@/lib/id'
import { activeTab, openTab } from '@/lib/tabs/tabSession'
import {
  fileInto,
  foldersOf,
  nextFolderOrder,
  unfileFrom,
  uniqueFolderName,
  type FoldableItem,
} from '@/lib/sidebar/folders'
import { decodeGraphSettings } from '@/lib/graph/GraphSettingsService'
import { environmentEntity, type NavSurface } from '@/lib/nav/navUrl'
import { isCreativeTabKind } from '@/lib/tabs/drawingKind'
import { DEFAULT_SETTINGS_SECTION } from '@/lib/settings/sections'
import { DEFAULT_DESTINATION } from '@/lib/dashboard/destinations'
import { useWorkspaceLayoutStore } from '../workspaceLayoutStore'
import { FOLDER_RECORD_KEY, latestDrawing, sessionOf, withSession, withOpenTab } from '../helpers'
import type { AppState, SetState, GetState } from '../appState'

export const viewSlice = (set: SetState, get: GetState) => ({
  setSearch: (search) => set({ search }),
  setTagFilter: (tagFilter) => set({ tagFilter }),
  setSidebarFilter: (sidebarFilter) => set({ sidebarFilter }),
  setViewMode: (viewMode) => {
    // Switching to a full section (or the graph view) is mutually
    // exclusive with the split layout — this matches the pre-refactor
    // enum where board/graph/split were a single value. Split is
    // re-opened explicitly via the ViewModeIsland or openSplit().
    useWorkspaceLayoutStore.getState().closeSplit()
    // choosing a section is entering the project: it leaves the dashboard
    set({ viewMode, navSurface: 'project' })
  },
  /**
   * Entering an environment sets the mode and the environment together.
   * `setViewMode('creative')` on its own would leave the shell asking the
   * registry for `null`, which is the class of bug the six `active*Id`
   * slots already taught this store — a mode and its id have to move in
   * one `set`, or something renders between the two.
   */
  enterCreativeMode: (modeId) => {
    useWorkspaceLayoutStore.getState().closeSplit()
    set((s) => {
      const entering = { viewMode: 'creative' as ViewMode, activeCreativeModeId: modeId, navSurface: 'project' as NavSurface }
      // 37.23: an environment's documents have tabs. Entering it shows the
      // one it last showed, or another that is open, as a section shows
      // what it had open — or, none open, the project's most recent; with
      // none at all the environment makes one, and opens its tab itself
      const kind = environmentEntity(modeId)
      const session = sessionOf(s, s.activeProjectId)
      if (!kind || activeTab(session)?.kind === kind) return entering
      const open = session.tabs.filter((t) => t.kind === kind)
      const last = s.lastCreativeTab[`${s.activeProjectId}:${kind}`]
      const id = (open.find((t) => t.id === last) ?? open[open.length - 1])?.id ?? (isCreativeTabKind(kind) ? latestDrawing(s.drawings, s.activeProjectId, kind) : undefined)
      return id ? { ...entering, ...withOpenTab(s, s.activeProjectId, { kind, id }), lastCreativeTab: { ...s.lastCreativeTab, [`${s.activeProjectId}:${kind}`]: id } } : entering
    })
  },
  // setTheme writes the RESOLVED theme. A direct light/dark choice is also
  // a preference, so it is recorded as one — otherwise the next reload
  // would resolve 'system' again and undo the click.
  setTheme: (theme) =>
    set((s) => ({
      theme,
      appearance: s.appearance.theme === 'system' ? s.appearance : { ...s.appearance, theme },
    })),
  setAppearance: (patch) => set((s) => ({ appearance: { ...s.appearance, ...patch } })),
  /**
   * Also remembered outside the vault (23.9). A visitor choosing a
   * language on the portal has no account to store it against, and the
   * choice has to survive the sign-in that gives them one.
   */
  setLocale: (locale) => {
    rememberLocale(locale)
    if (isLoaded(locale)) return set({ locale })
    // its words first, then the switch: no screen half in one language (45.3)
    void loadLocale(locale)
      .then(() => {
        // the last language chosen wins, whichever arrived last
        if (preferredLocale() === locale) set({ locale })
      })
      .catch(detached('loadLocale'))
  },

  createFolder: (category, name) => {
    const s = get()
    const id = nid('folder')
    const siblings = foldersOf(s.folders, category, s.activeProjectId)
    const now = Date.now()
    const folder: Folder = {
      id,
      name: uniqueFolderName(name, siblings),
      category,
      projectId: s.activeProjectId,
      order: nextFolderOrder(siblings),
      collapsed: false,
      createdAt: now,
      updatedAt: now,
    }
    set({ folders: { ...s.folders, [id]: folder } })
    return id
  },

  renameFolder: (id, name) =>
    set((s) => {
      const folder = s.folders[id]
      if (!folder) return {}
      const siblings = foldersOf(s.folders, folder.category, folder.projectId).filter(
        (f) => f.id !== id,
      )
      return {
        folders: {
          ...s.folders,
          [id]: {
            ...folder,
            name: uniqueFolderName(name, siblings),
            updatedAt: Date.now(),
          },
        },
      }
    }),

  deleteFolder: (id) =>
    set((s) => {
      const folder = s.folders[id]
      if (!folder) return {}
      const folders = { ...s.folders }
      delete folders[id]
      // the items outlive the folder — only the pointer goes
      const key = FOLDER_RECORD_KEY[folder.category]
      const records = s[key] as Record<string, FoldableItem>
      const next = unfileFrom(records, [id])
      return { folders, ...(next === records ? {} : { [key]: next }) } as Partial<AppState>
    }),

  toggleFolderCollapsed: (id) =>
    set((s) => {
      const folder = s.folders[id]
      if (!folder) return {}
      return {
        folders: { ...s.folders, [id]: { ...folder, collapsed: !folder.collapsed } },
      }
    }),

  toggleCategoryCollapsed: (category) =>
    set((s) => ({
      collapsedCategories: s.collapsedCategories.includes(category)
        ? s.collapsedCategories.filter((c) => c !== category)
        : [...s.collapsedCategories, category],
    })),

  moveToFolder: (category, itemId, folderId) =>
    set((s) => {
      const key = FOLDER_RECORD_KEY[category]
      // the record maps have different value types but all carry the
      // optional folderId, so the move is expressed once over the
      // structural minimum and re-attached to the right slice
      const records = s[key] as Record<string, FoldableItem>
      const next = fileInto(records, itemId, folderId)
      return (next === records ? {} : { [key]: next }) as Partial<AppState>
    }),

  setGraphSettings: (projectId, patch) =>
    set((s) => {
      const current = decodeGraphSettings(s.graphSettings[projectId])
      const next = decodeGraphSettings({ ...current, ...patch })
      return { graphSettings: { ...s.graphSettings, [projectId]: next } }
    }),

  openDashboard: () =>
    set({ navSurface: 'dashboard', dashboardDestination: DEFAULT_DESTINATION, dashboardFolderId: null }),

  openAdmin: () => set({ navSurface: 'admin' }),

  /**
   * Out is the same transition as `openDashboard`, and it is a separate
   * action because it is a separate decision: leaving administration is
   * a deliberate act, and naming it means the surface has exactly one
   * exit rather than six callers that each happen to go Home.
   */
  leaveAdmin: () =>
    set({ navSurface: 'dashboard', dashboardDestination: DEFAULT_DESTINATION, dashboardFolderId: null }),

  openDestination: (destination, folderId) =>
    set({ navSurface: 'dashboard', dashboardDestination: destination, dashboardFolderId: folderId ?? null }),

  setDashboardView: (dashboardView) => set({ dashboardView }),

  openSettings: (section = DEFAULT_SETTINGS_SECTION) =>
    set({ settingsSection: section }),
  closeSettings: () => set({ settingsSection: null }),

  applyNav: (nav) => {
    // settings rides over either surface, so it is applied before the
    // branch — including when an unknown project makes the rest a no-op
    set({ settingsSection: nav.settings ?? null })
    if (nav.surface === 'dashboard') {
      // The shell leaves the project surface, but the active project and
      // its open entity survive so going back in costs nothing.
      // a folder is one workspace's, so opening it opens that workspace
      const found = findFolder(nav.folderId, get().workspaces)
      set({
        navSurface: 'dashboard',
        dashboardDestination: nav.destination,
        dashboardFolderId: found?.folder.id ?? null,
        ...(found ? { activeWorkspaceId: found.workspace.id } : {}),
      })
      return
    }
    // restore the split layout alongside the section (only for a valid
    // project target; unknown projects keep the current view)
    if (get().projects[nav.projectId]) {
      const layout = useWorkspaceLayoutStore.getState()
      if (nav.split) layout.openSplit({ secondary: 'board' })
      else layout.closeSplit()
    }
    set((s) => {
      const project = s.projects[nav.projectId]
      if (!project) return {} // unknown project: keep the current view
      const workspace = Object.values(s.workspaces).find((ws) =>
        ws.projectIds.includes(nav.projectId),
      )
      const boardId =
        nav.boardId && s.boards[nav.boardId]?.projectId === nav.projectId
          ? nav.boardId
          : (s.boardOrder.find((b) => s.boards[b]?.projectId === nav.projectId) ??
            s.activeBoardId)
      // The URL carries one open entity, so it decides which tab is
      // ACTIVE — not which tabs exist. A link without `e=` therefore
      // focuses nothing and keeps the strip, instead of closing it.
      const session = sessionOf(s, nav.projectId)
      const next = nav.entity
        ? openTab(session, nav.entity)
        : { ...session, activeKey: null }
      return {
        activeWorkspaceId: workspace?.id ?? s.activeWorkspaceId,
        activeProjectId: nav.projectId,
        recentProjectIds: [
          nav.projectId,
          ...s.recentProjectIds.filter((p) => p !== nav.projectId),
        ].slice(0, 8),
        activeBoardId: boardId,
        viewMode: nav.mode,
        activeCreativeModeId:
          nav.mode === 'creative'
            ? (nav.creativeModeId ?? s.activeCreativeModeId)
            : s.activeCreativeModeId,
        navSurface: 'project' as NavSurface,
        ...withSession(s, nav.projectId, next),
      }
    })
  },
}) satisfies Partial<AppState>

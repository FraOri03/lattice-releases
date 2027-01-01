/** Workspaces. */
import type { Workspace } from '@/types/model'
import { nid } from '@/lib/id'
import { findFolder, foldersOf, refile } from '@/lib/dashboard/projectFolders'
import type { NavSurface } from '@/lib/nav/navUrl'
import { DEFAULT_DESTINATION } from '@/lib/dashboard/destinations'
import { accountIdFromStorage, PERSONAL_WORKSPACE_ID } from '../helpers'
import type { AppState, SetState, GetState } from '../appState'

export const workspacesSlice = (set: SetState, get: GetState) => ({
  /* ---------------- workspaces (Phase 8) ---------------- */

  createWorkspace: (partial = {}) => {
    const id = nid('ws')
    const now = Date.now()
    const ws: Workspace = {
      id,
      name: 'New workspace',
      icon: '🏢',
      color: 'purple',
      ownerId: accountIdFromStorage(),
      memberIds: [],
      projectIds: [],
      settings: {},
      archived: false,
      personal: false,
      createdAt: now,
      updatedAt: now,
      ...partial,
    }
    set((s) => ({ workspaces: { ...s.workspaces, [id]: ws } }))
    return id
  },

  updateWorkspace: (id, patch) =>
    set((s) => {
      const ws = s.workspaces[id]
      if (!ws) return {}
      return {
        workspaces: {
          ...s.workspaces,
          [id]: { ...ws, ...patch, updatedAt: Date.now() },
        },
      }
    }),

  deleteWorkspace: (id) => {
    const s = get()
    const ws = s.workspaces[id]
    if (!ws || ws.personal) return // the personal workspace stays
    const personal = s.workspaces[PERSONAL_WORKSPACE_ID]
    const workspaces = { ...s.workspaces }
    delete workspaces[id]
    // safe deletion: projects survive, adopted by the personal workspace
    if (personal) {
      workspaces[PERSONAL_WORKSPACE_ID] = {
        ...personal,
        projectIds: [...new Set([...personal.projectIds, ...ws.projectIds])],
        ...(ws.folders?.length ? { folders: [...foldersOf(personal), ...ws.folders] } : {}),
        updatedAt: Date.now(),
      }
    }
    set({
      workspaces,
      activeWorkspaceId:
        s.activeWorkspaceId === id ? PERSONAL_WORKSPACE_ID : s.activeWorkspaceId,
    })
    // the folder it had on this PC stays as it is: the program only stops going there (47.8)
    if (__DESKTOP__) void import('@/desktop/folders').then((folders) => folders.leaveFolder(folders.folderKey(id))).catch(console.error)
  },

  /**
   * Switching workspace opens no project and creates none (13.1).
   *
   * This used to pick the target workspace's first non-archived project and
   * open it — and, when the workspace was empty, invent a project so there
   * would be something to open. Both are implicit fallbacks into a project
   * the user did not ask for, which is the one thing `docs/navigation.md`
   * rules out. From a project surface you now land Home in the new
   * workspace; from a dashboard destination you stay on that destination,
   * re-scoped. An empty workspace shows Home's empty state, which is a
   * screen that has to exist anyway.
   */
  setActiveWorkspace: (id) => {
    const s = get()
    const ws = s.workspaces[id]
    if (!ws || s.activeWorkspaceId === id) return
    set({
      activeWorkspaceId: id,
      dashboardFolderId: null,
      ...(s.navSurface === 'project'
        ? {
            navSurface: 'dashboard' as NavSurface,
            dashboardDestination: DEFAULT_DESTINATION,
          }
        : {}),
    })
  },

  moveProjectToWorkspace: (projectId, workspaceId) => {
    const s = get()
    if (!s.projects[projectId] || !s.workspaces[workspaceId]) return
    const workspaces = Object.fromEntries(
      Object.entries(s.workspaces).map(([wid, ws]) => {
        const has = ws.projectIds.includes(projectId)
        const should = wid === workspaceId
        if (has === should) return [wid, ws]
        return [
          wid,
          {
            ...ws,
            projectIds: should
              ? [...ws.projectIds, projectId]
              : ws.projectIds.filter((p) => p !== projectId),
            // the folder it was in stays behind
            ...(ws.folders ? { folders: refile(ws.folders, projectId) } : {}),
            updatedAt: Date.now(),
          },
        ]
      }),
    )
    set({
      workspaces,
      // the visible context follows the moved active project
      activeWorkspaceId:
        s.activeProjectId === projectId ? workspaceId : s.activeWorkspaceId,
    })
  },

  createProjectFolder: (name, projectId) => {
    const id = nid('pfold')
    const now = Date.now()
    set((s) => {
      const ws =
        (projectId ? Object.values(s.workspaces).find((w) => w.projectIds.includes(projectId)) : undefined) ??
        s.workspaces[s.activeWorkspaceId]
      if (!ws) return {}
      const folders = [...foldersOf(ws), { id, name, projectIds: [], createdAt: now }]
      return {
        workspaces: {
          ...s.workspaces,
          [ws.id]: { ...ws, folders: projectId ? refile(folders, projectId, id) : folders, updatedAt: now },
        },
      }
    })
    return id
  },

  renameProjectFolder: (folderId, name) => {
    const found = findFolder(folderId, get().workspaces)
    if (!found) return
    get().updateWorkspace(found.workspace.id, {
      folders: foldersOf(found.workspace).map((f) => (f.id === folderId ? { ...f, name } : f)),
    })
  },

  deleteProjectFolder: (folderId) => {
    const found = findFolder(folderId, get().workspaces)
    if (!found) return () => {}
    const { folder, workspace } = found
    get().updateWorkspace(workspace.id, { folders: foldersOf(workspace).filter((f) => f.id !== folderId) })
    if (get().dashboardFolderId === folderId) set({ dashboardFolderId: null })
    return () => {
      const ws = get().workspaces[workspace.id]
      if (!ws || foldersOf(ws).some((f) => f.id === folderId)) return
      // what has been filed or moved since stays where it was put
      const filed = new Set(foldersOf(ws).flatMap((f) => f.projectIds))
      const projectIds = folder.projectIds.filter((p) => ws.projectIds.includes(p) && !filed.has(p))
      get().updateWorkspace(ws.id, {
        folders: [...foldersOf(ws), { ...folder, projectIds }].sort((a, b) => a.createdAt - b.createdAt),
      })
    }
  },

  moveProjectToFolder: (projectId, folderId) => {
    const ws = Object.values(get().workspaces).find((w) => w.projectIds.includes(projectId))
    if (!ws || (folderId && !foldersOf(ws).some((f) => f.id === folderId))) return
    get().updateWorkspace(ws.id, { folders: refile(foldersOf(ws), projectId, folderId) })
  },

  /**
   * Adopt every project that belongs to no workspace into the personal
   * one.
   *
   * Workspace membership lives in `workspace.projectIds` and is written
   * by `createProject` — which is the only way a project enters a vault
   * locally. A project can also arrive WITHOUT being created here: the
   * Drive pull merges project records straight into `projects`, and the
   * snapshot on Drive carries no workspace (workspaces are local
   * organization, projects are the synced unit). Such a project is in
   * `projects` but in no `projectIds`, and since Home, the dashboard nav
   * and the project switcher all list `projectIds`, it is invisible in
   * every one of them while sync reports it perfectly in order.
   *
   * That is why this runs both on hydration — healing vaults already in
   * that state — and after each pull. Adoption is the conservative
   * choice: a project the user can see in the wrong workspace can be
   * moved; one they cannot see at all looks like data loss.
   */
  adoptOrphanProjects: () => {
    const s = get()
    const personal = s.workspaces[PERSONAL_WORKSPACE_ID]
    // no personal workspace: the lists fall back to showing everything,
    // so there is nothing to heal and nowhere safe to put these
    if (!personal) return
    const owned = new Set(
      Object.values(s.workspaces).flatMap((ws) => ws.projectIds),
    )
    const orphans = Object.keys(s.projects).filter((id) => !owned.has(id))
    if (!orphans.length) return
    set({
      workspaces: {
        ...s.workspaces,
        [PERSONAL_WORKSPACE_ID]: {
          ...personal,
          projectIds: [...personal.projectIds, ...orphans],
          updatedAt: Date.now(),
        },
      },
    })
  },
}) satisfies Partial<AppState>

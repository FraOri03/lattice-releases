/** Projects: made, renamed, moved, joined, left. */
import type { Board, Project } from '@/types/model'
import { currentIdentity } from '@/lib/collab/localIdentity'
// a leaf store (zustand + types only), so unlike ServerAclService it needs no
// dynamic import to stay out of a cycle
import { newProjectId } from '@/lib/collab/claimStore'
import { useCollabStore } from '@/lib/collab/collabStore'
import { messages } from '@/lib/i18n/catalogs'
import { nid } from '@/lib/id'
import { folderOfProject, refile } from '@/lib/dashboard/projectFolders'
import { storage } from '@/lib/storage/StorageProvider'
import { activeTab, EMPTY_SESSION } from '@/lib/tabs/tabSession'
import { releaseAssetUrl } from '@/lib/assets/AssetRegistry'
import { releaseProjectCopies } from '@/lib/assets/releaseOutbox'
import { ENTITY_MODE } from '@/lib/nav/navUrl'
import { useWorkspaceLayoutStore } from '../workspaceLayoutStore'
import { detached } from '@/lib/async/detached'
import { rememberForgottenProject } from '@/lib/dashboard/forgottenProjects'
import { sessionOf, withSession, logActivity } from '../helpers'
import type { AppState, SetState, GetState } from '../appState'

export const projectsSlice = (set: SetState, get: GetState) => ({
  /* ---------------- projects ---------------- */

  createProject: (partial = {}, opts = {}) => {
    const id = newProjectId()
    const now = Date.now()
    /**
     * The creator is the owner, and it is decided here — once, at the only
     * moment the answer is unambiguous. Deciding it later means deciding
     * it from whoever opens the project first on each device, which is how
     * a project ends up with several owners and no way to tell which is
     * real.
     */
    const creator = currentIdentity()
    const project: Project = {
      id,
      name: 'New project',
      description: '',
      icon: '📁',
      color: 'blue',
      createdAt: now,
      updatedAt: now,
      archived: false,
      starred: false,
      createdBy: {
        userId: creator.userId,
        email: creator.email.trim().toLowerCase(),
        name: creator.name,
        avatarUrl: creator.avatarUrl,
      },
      storageRoot: `projects/${id}`,
      settings: {},
      ...partial,
    }
    // every project starts with one board
    const boardId = nid('board')
    const board: Board = {
      id: boardId,
      name: messages[get().locale].untitled.mainBoard,
      nodes: [],
      edges: [],
      projectId: id,
    }
    set((s) => {
      // the workspace the dialog named, or the one in view; an id that no
      // longer resolves falls back rather than orphaning the project
      const ws =
        (opts.workspaceId ? s.workspaces[opts.workspaceId] : undefined) ??
        s.workspaces[s.activeWorkspaceId]
      return {
        projects: { ...s.projects, [id]: project },
        boards: { ...s.boards, [boardId]: board },
        boardOrder: [...s.boardOrder, boardId],
        // every project belongs to the workspace it was created in
        workspaces: ws
          ? {
              ...s.workspaces,
              [ws.id]: {
                ...ws,
                projectIds: [...ws.projectIds, id],
                ...(ws.folders && opts.folderId ? { folders: refile(ws.folders, id, opts.folderId) } : {}),
                updatedAt: Date.now(),
              },
            }
          : s.workspaces,
      }
    })
    logActivity(id, 'project.created', `Project “${project.name}” created`)
    return id
  },

  updateProject: (id, patch) =>
    set((s) => {
      const project = s.projects[id]
      if (!project) return {}
      const now = Date.now()
      /**
       * Archiving and starring are decisions, so they are stamped with
       * the moment they turned rather than sharing the record's clock
       * with the rename that happened to come after them (22.17).
       */
      const lifecycleAt = { ...project.lifecycleAt }
      if (patch.archived !== undefined && patch.archived !== project.archived) {
        lifecycleAt.archived = now
      }
      if (patch.starred !== undefined && patch.starred !== project.starred) {
        lifecycleAt.starred = now
      }
      return {
        projects: {
          ...s.projects,
          [id]: { ...project, ...patch, updatedAt: now, lifecycleAt },
        },
      }
    }),

  duplicateProject: async (id) => {
    const s = get()
    const source = s.projects[id]
    if (!source || source.deletedAt) return null

    const now = Date.now()
    const creator = currentIdentity()
    const projectId = newProjectId()

    /*
     * One id map for everything the project owns.
     *
     * Without it a copied card still points at the ORIGINAL note, and
     * "editing the copy does not touch the original" is false in the one
     * place a user would notice: the board they open first. The prefix is
     * taken from the source id rather than hard-coded per kind, so a new
     * entity kind cannot silently be given the wrong one.
     */
    const map = new Map<string, string>()
    const mint = (from: string) => {
      const next = nid(from.slice(0, from.indexOf('_')) || 'id')
      map.set(from, next)
      return next
    }
    const remap = (from: string | undefined) =>
      from === undefined ? undefined : (map.get(from) ?? from)

    interface Owned {
      id: string
      projectId?: string
      folderId?: string
      starred?: boolean
      deletedAt?: number
      deletedBy?: string
      createdAt?: number
      updatedAt?: number
    }
    const ownedOf = <T extends Owned>(rec: Record<string, T>) =>
      // what is in the trash stays there: a copy is not a way to restore it
      Object.values(rec).filter((e) => e.projectId === id && !e.deletedAt)

    // folders first: everything else may point at one
    const folders = ownedOf(s.folders)
    const boards = ownedOf(s.boards)
    const notes = ownedOf(s.notes)
    const docs = ownedOf(s.docs)
    const sheetDocs = ownedOf(s.sheetDocs)
    const presentDocs = ownedOf(s.presentDocs)
    const codeDocs = ownedOf(s.codeDocs)
    const assets = ownedOf(s.assets)
    for (const e of [
      ...folders,
      ...boards,
      ...notes,
      ...docs,
      ...sheetDocs,
      ...presentDocs,
      ...codeDocs,
      ...assets,
    ])
      mint(e.id)

    /** A record, re-identified and re-parented. Lifecycle state is dropped. */
    const clone = <T extends Owned>(e: T): T => ({
      ...e,
      id: map.get(e.id)!,
      projectId,
      folderId: remap(e.folderId),
      starred: false,
      deletedAt: undefined,
      deletedBy: undefined,
      createdAt: e.createdAt === undefined ? undefined : now,
      updatedAt: e.updatedAt === undefined ? undefined : now,
    })
    const byId = <T extends Owned>(list: T[]) =>
      Object.fromEntries(list.map((e) => [map.get(e.id)!, clone(e)]))

    const project: Project = {
      ...source,
      id: projectId,
      name: `${source.name} copy`,
      createdAt: now,
      updatedAt: now,
      archived: false,
      starred: false,
      deletedAt: undefined,
      deletedBy: undefined,
      lifecycleAt: undefined,
      // the copy is a new object, owned by whoever made it
      createdBy: {
        userId: creator.userId,
        email: creator.email.trim().toLowerCase(),
        name: creator.name,
        avatarUrl: creator.avatarUrl,
      },
      storageRoot: `projects/${projectId}`,
    }

    const copiedBoards: Record<string, Board> = {}
    for (const board of boards) {
      /*
       * The cards get new ids too, so the edges between them have to
       * follow. Built in the same pass rather than a second one: an edge
       * whose endpoints no longer exist is one React Flow silently drops,
       * and the copy would open with its cards intact and its links gone.
       * The section a card stands in has to follow for the same reason, and
       * a card can come before its section, so the ids are all made first.
       */
      const nodeIds = new Map(
        board.nodes.map((n) => [n.id, nid(n.id.slice(0, n.id.indexOf('_')) || 'card')]),
      )
      const nodes = board.nodes.map((n) => {
        const nodeId = nodeIds.get(n.id)!
        const section = n.data.section
        return {
          ...n,
          id: nodeId,
          ...(n.parentId ? { parentId: nodeIds.get(n.parentId) ?? n.parentId } : {}),
          data: {
            ...n.data,
            ...(section
              ? {
                  section: {
                    ...section,
                    id: nodeId,
                    childCardIds: section.childCardIds.flatMap((c) => nodeIds.get(c) ?? []),
                  },
                }
              : {}),
            noteId: remap(n.data.noteId),
            docId: remap(n.data.docId),
            codeId: remap(n.data.codeId),
            sheetId: remap(n.data.sheetId),
            presentId: remap(n.data.presentId),
            assetId: remap(n.data.assetId),
          },
        }
      })
      copiedBoards[map.get(board.id)!] = {
        ...clone(board),
        nodes,
        edges: board.edges.map((e) => ({
          ...e,
          id: nid('edge'),
          source: nodeIds.get(e.source) ?? e.source,
          target: nodeIds.get(e.target) ?? e.target,
        })),
      }
    }

    set((st) => ({
      projects: { ...st.projects, [projectId]: project },
      folders: { ...st.folders, ...byId(folders) },
      boards: { ...st.boards, ...copiedBoards },
      boardOrder: [...st.boardOrder, ...boards.map((b) => map.get(b.id)!)],
      notes: { ...st.notes, ...byId(notes) },
      docs: { ...st.docs, ...byId(docs) },
      sheetDocs: { ...st.sheetDocs, ...byId(sheetDocs) },
      presentDocs: { ...st.presentDocs, ...byId(presentDocs) },
      codeDocs: { ...st.codeDocs, ...byId(codeDocs) },
      assets: { ...st.assets, ...byId(assets) },
      // the copy lands in the same workspace as the original
      workspaces: Object.fromEntries(
        Object.entries(st.workspaces).map(([wid, ws]) =>
          ws.projectIds.includes(id)
            ? [
                wid,
                {
                  ...ws,
                  projectIds: [...ws.projectIds, projectId],
                  // and in the same folder
                  ...(ws.folders ? { folders: refile(ws.folders, projectId, folderOfProject(id, st.workspaces)?.id) } : {}),
                  updatedAt: now,
                },
              ]
            : [wid, ws],
        ),
      ),
    }))

    /*
     * The bodies, which are not in this store.
     *
     * A record without its body is an empty document wearing a title, so
     * this is part of duplicating rather than a follow-up: the ids are
     * written above and these fill them in. A body that cannot be read is
     * skipped rather than fatal — one unreadable asset should not cost
     * the user the other forty.
     */
    await Promise.all([
      ...[...docs, ...sheetDocs, ...presentDocs, ...codeDocs].map(async (e) => {
        const body = await storage.getDocument(e.id).catch(() => undefined)
        if (body !== undefined)
          await storage.putDocument(map.get(e.id)!, body).catch(() => {})
      }),
      ...assets.map(async (a) => {
        const blob = await storage.getBlob(a.id).catch(() => undefined)
        if (blob) await storage.putBlob(map.get(a.id)!, blob).catch(() => {})
      }),
    ])

    logActivity(projectId, 'project.created', `Project “${project.name}” created`)
    return projectId
  },

  purgeProject: (id) => {
    const s = get()
    const remaining = Object.values(s.projects).filter((p) => p.id !== id)
    if (!remaining.length) return // never delete the last project
    // Home must not offer it back as "not on this device yet" (#769)
    rememberForgottenProject(id)
    // tear down the realtime rooms too (server verifies ownership)
    void import('@/lib/collab/ServerAclService').then(({ serverAcl }) =>
      serverAcl.deleteRooms(id),
    ).catch(detached('ServerAclService'))
    /**
     * …and the Drive mirror, which outlived every purge before this.
     *
     * A purge that leaves `/Lattice/projects/<name>/project.json` on
     * Drive is not a purge: the next pull finds a snapshot with no local
     * counterpart, which is exactly what a project from another device
     * looks like, and puts it back on Home. Whether the engine is even
     * running is not this call's problem — it writes the id down and the
     * next sync honours it.
     *
     * Two `.catch`es and they cover different things (34.5, #408). The
     * inner one is the call; the outer one is the **load**, which had
     * none. `SyncEngine` pulls `GoogleDriveStorageProvider` → `env` →
     * `buildStamp` behind it, so a purge in a test that ended before that
     * graph resolved rejected into nobody's hands — an intermittent
     * `EnvironmentTeardownError` that turned `npm test` red for a reason
     * unrelated to anything the person had just changed.
     */
    void import('@/lib/sync/SyncEngine')
      .then(({ syncEngine }) => syncEngine.forgetProject(id).catch(console.error))
      .catch(detached('SyncEngine'))
    // and the collaboration records, which live in their own persisted
    // store: members, invitations (addresses included), comments, the
    // activity trail and the version index all outlived the project
    useCollabStore.getState().forgetProject(id)
    // its creative files, which the Core keeps (`drawingTrash`)
    void import('@/lib/boot/afterFirstLoad').then((m) => m.drawingTrash.purgeDrawingsOf(id)).catch(detached('drawingTrash'))
    // collect and remove everything the project owns
    const ownedBoards = Object.values(s.boards).filter((b) => b.projectId === id)
    const ownedNotes = Object.values(s.notes).filter((n) => n.projectId === id)
    const ownedDocs = Object.values(s.docs).filter((d) => d.projectId === id)
    const ownedCode = Object.values(s.codeDocs).filter((c) => c.projectId === id)
    const ownedSheets = Object.values(s.sheetDocs).filter((sh) => sh.projectId === id)
    const ownedPresents = Object.values(s.presentDocs).filter(
      (p) => p.projectId === id,
    )
    const ownedAssets = Object.values(s.assets).filter((a) => a.projectId === id)
    // and its part of the bucket (27.3.8), which only its owner can empty:
    // the server refuses anybody else, so removing a shared project from
    // this device takes nothing from the people it is shared with
    releaseProjectCopies(id, ownedAssets)
    for (const d of ownedDocs) void storage.deleteDocument(d.id).catch(console.error)
    for (const c of ownedCode) void storage.deleteDocument(c.id).catch(console.error)
    for (const sh of ownedSheets)
      void storage.deleteDocument(sh.id).catch(console.error)
    for (const p of ownedPresents)
      void storage.deleteDocument(p.id).catch(console.error)
    for (const a of ownedAssets) {
      releaseAssetUrl(a.id)
      void storage.deleteBlob(a.id).catch(console.error)
    }
    const omit = <T,>(rec: Record<string, T>, ids: Set<string>) =>
      Object.fromEntries(Object.entries(rec).filter(([k]) => !ids.has(k)))
    const boardIds = new Set(ownedBoards.map((b) => b.id))
    const projects = { ...s.projects }
    delete projects[id]
    const nextActiveProject =
      s.activeProjectId === id
        ? (remaining.find((p) => !p.archived && !p.deletedAt && !p.pendingBootstrap) ?? remaining[0]).id
        : s.activeProjectId
    const boards = omit(s.boards, boardIds)
    const boardOrder = s.boardOrder.filter((b) => !boardIds.has(b))
    let activeBoardId = s.activeBoardId
    if (boardIds.has(activeBoardId)) {
      activeBoardId =
        boardOrder.find((b) => boards[b]?.projectId === nextActiveProject && !boards[b].deletedAt) ??
        boardOrder[0]
    }
    // unlink the deleted project from every workspace
    const workspaces = Object.fromEntries(
      Object.entries(s.workspaces).map(([wid, ws]) =>
        ws.projectIds.includes(id)
          ? [
              wid,
              {
                ...ws,
                projectIds: ws.projectIds.filter((p) => p !== id),
                ...(ws.folders ? { folders: refile(ws.folders, id) } : {}),
                updatedAt: Date.now(),
              },
            ]
          : [wid, ws],
      ),
    )
    set({
      workspaces,
      projects,
      activeProjectId: nextActiveProject,
      recentProjectIds: s.recentProjectIds.filter((p) => p !== id),
      boards,
      boardOrder,
      activeBoardId,
      notes: omit(s.notes, new Set(ownedNotes.map((n) => n.id))),
      docs: omit(s.docs, new Set(ownedDocs.map((d) => d.id))),
      codeDocs: omit(s.codeDocs, new Set(ownedCode.map((c) => c.id))),
      sheetDocs: omit(s.sheetDocs, new Set(ownedSheets.map((sh) => sh.id))),
      presentDocs: omit(s.presentDocs, new Set(ownedPresents.map((p) => p.id))),
      assets: omit(s.assets, new Set(ownedAssets.map((a) => a.id))),
      // the deleted project's session goes with it; the one we land in
      // supplies whatever it had open
      ...withSession(
        { tabSessions: omit(s.tabSessions, new Set([id])) },
        nextActiveProject,
        s.tabSessions[nextActiveProject] ?? EMPTY_SESSION,
      ),
    })
  },

  setActiveProject: (id) => {
    const s = get()
    if (!s.projects[id]) return
    if (s.activeProjectId === id) {
      // already active, but opening it from the dashboard is still
      // navigation — enter the project surface without re-seeding anything
      if (s.navSurface !== 'project') set({ navSurface: 'project' })
      return
    }
    // one in the trash is not one to land on (#763)
    let activeBoardId = s.boardOrder.find((b) => s.boards[b]?.projectId === id && !s.boards[b].deletedAt)
    let boards = s.boards
    let boardOrder = s.boardOrder
    if (!activeBoardId) {
      activeBoardId = nid('board')
      boards = {
        ...boards,
        [activeBoardId]: {
          id: activeBoardId,
          name: messages[s.locale].untitled.mainBoard,
          nodes: [],
          edges: [],
          projectId: id,
        },
      }
      boardOrder = [...boardOrder, activeBoardId]
    }
    // the visible context (workspace → project) always matches
    const containing = Object.values(s.workspaces).find((ws) =>
      ws.projectIds.includes(id),
    )
    // a fresh project starts in a single pane
    useWorkspaceLayoutStore.getState().closeSplit()
    const restored = activeTab(sessionOf(s, id))
    set({
      activeWorkspaceId: containing?.id ?? s.activeWorkspaceId,
      activeProjectId: id,
      recentProjectIds: [id, ...s.recentProjectIds.filter((p) => p !== id)].slice(0, 8),
      boards,
      boardOrder,
      activeBoardId,
      // Entering a project restores ITS tab session rather than clearing
      // everything: what you had open is a property of the project, not
      // of the visit. Landing on the section that tab belongs to keeps
      // the URL, the slots and what renders in agreement.
      ...withSession(s, id, sessionOf(s, id)),
      viewMode: restored ? ENTITY_MODE[restored.kind] : s.viewMode,
      navSurface: 'project',
    })
  },
}) satisfies Partial<AppState>

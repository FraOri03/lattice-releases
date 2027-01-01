import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { vaultStorage } from '@/lib/storage/vaultStorage'
import type { CodeDocMeta, NoteDoc, RichDocMeta, VaultExport } from '@/types/model'
import { blobToDataUrl } from '@/lib/media'
import { storage } from '@/lib/storage/StorageProvider'
import { vaultKey } from '@/lib/storage/vaultScope'
import { EMPTY_SESSION, openTab, tabFromSlots } from '@/lib/tabs/tabSession'
import { registerAssetFacts } from '@/lib/assets/AssetRegistry'
import { DEFAULT_DESTINATION } from '@/lib/dashboard/destinations'
import { DEFAULT_APPEARANCE } from '@/lib/theme/appearance'
import {
  STARTER_PROJECT_ID,
  makeDefaultProject,
  seedBoardOrder,
  seedBoards,
  seedNotes,
  seedProjects,
  SEED_BOARD_ID,
} from './seed'
import { PERSONAL_WORKSPACE_ID, makePersonalWorkspace, stampProject, seedLocale } from './helpers'
import type { PersistedBeforeTabs, AppState } from './appState'
import { viewSlice } from './slices/view'
import { workspacesSlice } from './slices/workspaces'
import { projectsSlice } from './slices/projects'
import { trashSlice } from './slices/trash'
import { boardsSlice } from './slices/boards'
import { documentsSlice } from './slices/documents'
import { filesSlice } from './slices/files'
import { tabsSlice } from './slices/tabs'
import { importingSlice } from './slices/importing'

export {
  CARD_DEFAULTS,
  DUPLICATE_OFFSET,
  PERSONAL_WORKSPACE_ID,
  RECENTS_CAP,
  SECTION_COLLAPSED_H,
  makePersonalWorkspace,
} from './helpers'
export type { SidebarFilter } from './appState'

export const useStore = create<AppState>()(
  persist(
    (set, get) => ({
      workspaces: {
        [PERSONAL_WORKSPACE_ID]: makePersonalWorkspace(Object.keys(seedProjects(seedLocale))),
      },
      activeWorkspaceId: PERSONAL_WORKSPACE_ID,
      projects: seedProjects(seedLocale),
      activeProjectId: STARTER_PROJECT_ID,
      recentProjectIds: [STARTER_PROJECT_ID],
      boards: seedBoards(seedLocale),
      boardOrder: seedBoardOrder,
      activeBoardId: SEED_BOARD_ID,
      notes: seedNotes(seedLocale),
      assets: {},
      docs: {},
      codeDocs: {},
      sheetDocs: {},
      presentDocs: {},
      drawings: {},
      trashedDrawings: {},
      drawingsKnown: false,
      lastCreativeTab: {},
      tabSessions: {},
      activeNoteId: null,
      activeAssetId: null,
      activeDocId: null,
      activeCodeId: null,
      activeSheetId: null,
      activePresentId: null,
      recents: [],
      viewMode: 'board',
      activeCreativeModeId: null,
      navSurface: 'project',
      dashboardDestination: DEFAULT_DESTINATION,
      dashboardFolderId: null,
      dashboardView: 'grid',
      settingsSection: null,
      theme: 'dark',
      appearance: DEFAULT_APPEARANCE,
      locale: seedLocale,
      search: '',
      tagFilter: null,
      sidebarFilter: 'all',
      graphSettings: {},
      folders: {},
      collapsedCategories: [],

      ...viewSlice(set, get),
      ...workspacesSlice(set, get),
      ...projectsSlice(set, get),
      ...trashSlice(set, get),
      ...boardsSlice(set, get),
      ...documentsSlice(set, get),
      ...filesSlice(set, get),
      ...tabsSlice(set, get),
      ...importingSlice(set),
    }),
    {
      // one vault per account, not per browser — see `lib/storage/vaultScope`.
      // The name is captured here, at import time, which is why switching
      // accounts reloads the page rather than trying to swap it in place.
      name: vaultKey('lattice-vault-v1'),
      storage: createJSONStorage(() => vaultStorage),
      version: 5,
      migrate: (persisted, version) => {
        // v0 → v1: introduce projects; the default project adopts everything
        // A migration reads OLD shapes by definition: the six entity slots
        // and the code-only tab list were state up to v4, and are keys in
        // storage here even though the store no longer has them (11.3.5).
        const s = persisted as PersistedBeforeTabs
        if (version < 1) {
          const project = makeDefaultProject(seedLocale)
          s.projects = { [project.id]: project }
          s.activeProjectId = project.id
          s.recentProjectIds = [project.id]
          s.recents = s.recents ?? []
          s.sidebarFilter = 'all'
          if (s.boards) s.boards = stampProject(s.boards, project.id)
          if (s.notes) s.notes = stampProject(s.notes, project.id)
          if (s.assets) s.assets = stampProject(s.assets, project.id)
          if (s.docs) s.docs = stampProject(s.docs, project.id)
          if (s.codeDocs) s.codeDocs = stampProject(s.codeDocs, project.id)
          if (s.sheetDocs) s.sheetDocs = stampProject(s.sheetDocs, project.id)
        }
        // v1 → v2 (Phase 8): the personal workspace adopts every project
        if (version < 2) {
          s.presentDocs = s.presentDocs ?? {}
          s.activePresentId = s.activePresentId ?? null
          s.workspaces = {
            [PERSONAL_WORKSPACE_ID]: makePersonalWorkspace(
              Object.keys(s.projects ?? {}),
            ),
          }
          s.activeWorkspaceId = PERSONAL_WORKSPACE_ID
        }
        // v2 → v3 (call-and-toolbar IA refactor): `split` is no longer a
        // ViewMode — it moved to workspaceLayoutStore. A persisted `split`
        // degrades to the section it was pairing with the board: the open
        // editor entity's Document section, or the Board when none was open.
        // (The split layout itself is not restored — a safe, explicit
        // degradation, matching how the layout store does not persist `split`.)
        if (version < 3) {
          const legacy = s as { viewMode?: string }
          if (legacy.viewMode === 'split') {
            const hasEntity =
              !!s.activeNoteId ||
              !!s.activeDocId ||
              !!s.activeCodeId ||
              !!s.activeSheetId ||
              !!s.activeAssetId
            s.viewMode = hasEntity ? 'doc' : 'board'
          }
        }
        // v3 → v4: sidebar folders. Nothing to rewrite — membership lives on
        // the item, so every existing entity already reads as unfiled. This
        // takes v4 because v3 was already shipped for the split degradation
        // above; reusing it would skip these keys for anyone already on v3.
        if (version < 4) {
          s.folders = s.folders ?? {}
          s.collapsedCategories = s.collapsedCategories ?? []
        }
        // v4 → v5: tab sessions. The slots and the code-only tab list were the
        // two places that knew what was open; both fold into one session for
        // the project they belonged to, so nobody's open file is lost on the
        // way in. The old keys are simply no longer read.
        if (version < 5) {
          const legacy = s
          const projectId = legacy.activeProjectId
          s.tabSessions = s.tabSessions ?? {}
          if (projectId) {
            let session = EMPTY_SESSION
            for (const id of legacy.codeTabs ?? []) {
              session = openTab(session, { kind: 'code', id })
            }
            const open = tabFromSlots({
              activeNoteId: legacy.activeNoteId ?? null,
              activeDocId: legacy.activeDocId ?? null,
              activeCodeId: legacy.activeCodeId ?? null,
              activeSheetId: legacy.activeSheetId ?? null,
              activePresentId: legacy.activePresentId ?? null,
              activeAssetId: legacy.activeAssetId ?? null,
            })
            if (open) session = openTab(session, open)
            s.tabSessions[projectId] = session
          }
        }
        return s as AppState
      },
      // hydration is the moment a session meets the vault it was stored
      // against: anything it points at that is no longer there goes now —
      // and any project the vault holds but no workspace claims (a project
      // pulled from Drive, which is invisible until adopted) gets a home
      onRehydrateStorage: () => (state) => {
        state?.pruneTabSessions()
        state?.adoptOrphanProjects()
        // a title field emptied before 0.30.16-5 was saved empty
        state?.nameNameless()
        // a conversion lives in a page, and this is the first moment the
        // vault meets a page that may not be the one doing it (#596)
        state?.settleInterruptedVideoConversions()
      },
      partialize: (s) => ({
        workspaces: s.workspaces,
        activeWorkspaceId: s.activeWorkspaceId,
        projects: s.projects,
        activeProjectId: s.activeProjectId,
        recentProjectIds: s.recentProjectIds,
        boards: s.boards,
        boardOrder: s.boardOrder,
        activeBoardId: s.activeBoardId,
        notes: s.notes,
        assets: s.assets,
        docs: s.docs,
        codeDocs: s.codeDocs,
        sheetDocs: s.sheetDocs,
        presentDocs: s.presentDocs,
        recents: s.recents,
        // what is open is persisted ONCE, as the sessions; the six slots are
        // derived from them on every read and are not stored at all
        tabSessions: s.tabSessions,
        viewMode: s.viewMode,
        activeCreativeModeId: s.activeCreativeModeId,
        theme: s.theme,
        // the resolved theme is stored so the first paint after a reload is
        // not a flash of the wrong one; `appearance` is what it was resolved
        // FROM, and is the thing the user actually chose
        appearance: s.appearance,
        locale: s.locale,
        graphSettings: s.graphSettings,
        folders: s.folders,
        collapsedCategories: s.collapsedCategories,
        // a density preference, like theme and locale — not page state
        dashboardView: s.dashboardView,
      }),
    },
  ),
)

/*
 * What the asset registry may ask about an asset (27.3.8): its project, its
 * digest and its remote copy, without the registry importing the store. A
 * digest computed on read is recorded only where none is, so a lazy hash of
 * bytes that have since been replaced never overwrites the newer one.
 */
registerAssetFacts({
  factsOf: (id) => useStore.getState().assets[id],
  noteSha256: (id, sha256) => {
    const asset = useStore.getState().assets[id]
    if (asset && !asset.sha256) useStore.getState().patchAsset(id, { sha256 })
  },
})

/**
 * Build a fully self-contained project file: vault metadata plus every
 * asset binary (base64) and every rich document body. Async because
 * payloads stream out of the StorageProvider.
 */
export async function exportVaultFull(): Promise<VaultExport> {
  const s = useStore.getState()
  const assetData: Record<string, string> = {}
  for (const id of Object.keys(s.assets)) {
    const blob = await storage.getBlob(id)
    if (blob) assetData[id] = await blobToDataUrl(blob)
  }
  const docData: Record<string, unknown> = {}
  for (const id of Object.keys(s.docs)) {
    const body = await storage.getDocument(id)
    if (body) docData[id] = body
  }
  const codeData: Record<string, string> = {}
  for (const id of Object.keys(s.codeDocs)) {
    const source = await storage.getDocument(id)
    if (typeof source === 'string') codeData[id] = source
  }
  const sheetData: Record<string, unknown> = {}
  for (const id of Object.keys(s.sheetDocs)) {
    const body = await storage.getDocument(id)
    if (body) sheetData[id] = body
  }
  const presentData: Record<string, unknown> = {}
  for (const id of Object.keys(s.presentDocs)) {
    const body = await storage.getDocument(id)
    if (body) presentData[id] = body
  }
  return {
    app: 'lattice',
    version: 8,
    exportedAt: Date.now(),
    workspaces: s.workspaces,
    activeWorkspaceId: s.activeWorkspaceId,
    folders: s.folders,
    boards: s.boards,
    boardOrder: s.boardOrder,
    notes: s.notes,
    assets: s.assets,
    assetData,
    docs: s.docs,
    docData,
    codeDocs: s.codeDocs,
    codeData,
    sheetDocs: s.sheetDocs,
    sheetData,
    presentDocs: s.presentDocs,
    presentData,
    projects: s.projects,
    activeProjectId: s.activeProjectId,
  }
}

const WIKILINK_RE = /\[\[([^\]]+)\]\]/g

export interface Backlinks {
  notes: NoteDoc[]
  docs: RichDocMeta[]
  code: CodeDocMeta[]
}

/**
 * Everything that wikilinks to the given title. Notes are scanned (they
 * are small and always in memory); rich documents and code documents are
 * matched via their digested outgoingLinks — bodies are never loaded.
 */
export function backlinksToTitle(
  notes: Record<string, NoteDoc>,
  docs: Record<string, RichDocMeta>,
  codeDocs: Record<string, CodeDocMeta>,
  title: string,
  excludeId?: string,
): Backlinks {
  const t = title.toLowerCase()
  return {
    notes: Object.values(notes).filter(
      (n) =>
        n.id !== excludeId &&
        [...n.content.matchAll(WIKILINK_RE)].some(
          (m) => m[1].trim().toLowerCase() === t,
        ),
    ),
    docs: Object.values(docs).filter(
      (d) =>
        d.id !== excludeId &&
        d.outgoingLinks.some((l) => l.trim().toLowerCase() === t),
    ),
    code: Object.values(codeDocs).filter(
      (c) =>
        c.id !== excludeId &&
        c.outgoingLinks.some((l) => l.trim().toLowerCase() === t),
    ),
  }
}

/** Notes whose content wikilinks to the given note's title. */
export function backlinksTo(
  notes: Record<string, NoteDoc>,
  note: NoteDoc,
): NoteDoc[] {
  return backlinksToTitle(notes, {}, {}, note.title, note.id).notes
}

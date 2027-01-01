/** A vault read from a file. */
import { storage } from '@/lib/storage/StorageProvider'
import { normalizeBody } from '@/lib/sheet/sheetModel'
import { releaseAllAssetUrls } from '@/lib/assets/AssetRegistry'
import { STARTER_PROJECT_ID, makeDefaultProject } from '../seed'
import { PERSONAL_WORKSPACE_ID, importedWorkspaces, stampProject, seedLocale } from '../helpers'
import type { AppState, SetState } from '../appState'

export const importingSlice = (set: SetState) => ({
  /* ---------------- project file import ---------------- */

  importVault: async (data) => {
    if (data?.app !== 'lattice' || !data.boards || !data.notes) {
      throw new Error('Not a Lattice project file')
    }
    const boardOrder = data.boardOrder.filter((id) => data.boards[id])
    if (!boardOrder.length) throw new Error('Project file contains no boards')

    releaseAllAssetUrls()
    await storage.clear()
    for (const [id, dataUrl] of Object.entries(data.assetData ?? {})) {
      const blob = await (await fetch(dataUrl)).blob()
      await storage.putBlob(id, blob)
    }
    for (const [id, body] of Object.entries(data.docData ?? {})) {
      await storage.putDocument(id, body)
    }
    for (const [id, source] of Object.entries(data.codeData ?? {})) {
      await storage.putDocument(id, source)
    }
    for (const [id, body] of Object.entries(data.sheetData ?? {})) {
      await storage.putDocument(id, normalizeBody(body))
    }
    const decks = Object.entries(data.presentData ?? {})
    // a deck from an older project file is migrated as it lands (43.17); the migration loads only when there is one
    const { loadPitchBody } = decks.length ? await import('@/lib/pitch/load') : { loadPitchBody: undefined }
    for (const [id, body] of decks) await storage.putDocument(id, loadPitchBody!(body))
    // pre-v6 files have no projects: stamp everything with a default one
    const projects =
      data.projects && Object.keys(data.projects).length
        ? data.projects
        : { [STARTER_PROJECT_ID]: makeDefaultProject(seedLocale) }
    const fallbackProject =
      data.activeProjectId && projects[data.activeProjectId]
        ? data.activeProjectId
        : Object.keys(projects)[0]
    const workspaces = importedWorkspaces(data.workspaces, projects)
    set({
      workspaces,
      activeWorkspaceId:
        data.activeWorkspaceId && workspaces[data.activeWorkspaceId]
          ? data.activeWorkspaceId
          : PERSONAL_WORKSPACE_ID,
      folders: data.folders ?? {},
      projects,
      activeProjectId: fallbackProject,
      recentProjectIds: [fallbackProject],
      boards: stampProject(data.boards, fallbackProject),
      boardOrder,
      notes: stampProject(data.notes, fallbackProject),
      assets: stampProject(data.assets ?? {}, fallbackProject),
      docs: stampProject(data.docs ?? {}, fallbackProject),
      codeDocs: stampProject(data.codeDocs ?? {}, fallbackProject),
      sheetDocs: stampProject(data.sheetDocs ?? {}, fallbackProject),
      presentDocs: stampProject(data.presentDocs ?? {}, fallbackProject),
      recents: [],
      activeBoardId: boardOrder[0],
      // an imported vault opens nothing: every session starts empty
      tabSessions: {},
    })
  },
}) satisfies Partial<AppState>

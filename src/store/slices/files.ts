/** Sheets, presentations and code. */
import type { CodeDocMeta, PresentationDocMeta, SpreadsheetDocMeta } from '@/types/model'
import { nid } from '@/lib/id'
import { storage } from '@/lib/storage/StorageProvider'
import { messages } from '@/lib/i18n/catalogs'
import { digestCode } from '@/lib/code/digest'
import { extForLang } from '@/lib/code/languages'
import { createBody, digestSpreadsheet } from '@/lib/sheet/sheetModel'
import { createPitchBody, digestPitch } from '@/lib/pitch/model'
import type { NavSurface } from '@/lib/nav/navUrl'
import { useWorkspaceLayoutStore } from '../workspaceLayoutStore'
import {
  pushRecent,
  dropRecent,
  withOpenTab,
  withClosedTab,
  closeActiveOfKind,
  stripCards,
  announceEdit,
  followRename,
  opensFrom,
  untitled,
} from '../helpers'
import type { AppState, SetState, GetState } from '../appState'


export const filesSlice = (set: SetState, get: GetState) => ({
  /* ---------------- spreadsheets ---------------- */

  createSheetDoc: (partial = {}) => {
    const id = nid('sheet')
    const body = createBody(messages[get().locale].units.sheetTab(1))
    const meta: SpreadsheetDocMeta = {
      id,
      title: untitled(get(), 'sheet'),
      type: 'sheet',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      tags: [],
      metadata: {},
      projectId: get().activeProjectId,
      ...digestSpreadsheet(body),
      ...partial,
    }
    set((s) => ({ sheetDocs: { ...s.sheetDocs, [id]: meta } }))
    void storage.putDocument(id, body).catch(console.error)
    return id
  },

  updateSheetMeta: (id, patch) =>
    set((s) => {
      const meta = s.sheetDocs[id]
      if (!meta) return {}
      if (patch.title !== undefined)
        followRename({ kind: 'sheet', id, projectId: meta.projectId }, meta.title, patch.title)
      return {
        sheetDocs: {
          ...s.sheetDocs,
          [id]: { ...meta, ...patch, updatedAt: Date.now() },
        },
      }
    }),

  persistSheetBody: (id, body, opts) => {
    const written = storage.putDocument(id, body)
    const meta = get().sheetDocs[id]
    if (!meta) {
      void written.catch(console.error)
      return
    }
    set((s) => ({
      sheetDocs: {
        ...s.sheetDocs,
        [id]: { ...s.sheetDocs[id], ...digestSpreadsheet(body), updatedAt: Date.now() },
      },
    }))
    // announced once the body is in storage: another tab reloads it on
    // the announcement, and must not read the previous one (#759)
    if (opts?.silent) void written.catch(console.error)
    else void written
      .then(() => announceEdit('sheet', id, `Edited spreadsheet “${meta.title}”`))
      .catch(console.error)
  },

  purgeSheetDoc: (id) => {
    void storage.deleteDocument(id).catch(console.error)
    set((s) => {
      const sheetDocs = { ...s.sheetDocs }
      delete sheetDocs[id]
      return {
        sheetDocs,
        boards: stripCards(s.boards, (d) => d.sheetId === id),
        ...withClosedTab(s, s.activeProjectId, { kind: 'sheet', id }),
        recents: dropRecent(s.recents, 'sheet', id),
      }
    })
  },

  openSheet: (id) =>
    set((s) =>
      opensFrom(s.sheetDocs, id)
        ? {
            ...withOpenTab(s, s.activeProjectId, { kind: 'sheet', id }),
            viewMode: 'sheet',
            navSurface: 'project' as NavSurface,
            recents: pushRecent(s.recents, { kind: 'sheet', id }),
          }
        : {},
    ),

  closeSheet: () => set((s) => closeActiveOfKind(s, 'sheet')),

  /* ---------------- presentations (Phase 8) ---------------- */

  createPresentDoc: (partial = {}, initial) => {
    const id = nid('pres')
    const title = partial.title ?? untitled(get(), 'present')
    // a new deck is a Pitch deck (43.6); a slide deck migrates when it opens
    const body = initial ?? createPitchBody(title)
    const meta: PresentationDocMeta = {
      id,
      title,
      type: 'presentation',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      tags: [],
      metadata: {},
      projectId: get().activeProjectId,
      ...digestPitch(body),
      ...partial,
    }
    set((s) => ({ presentDocs: { ...s.presentDocs, [id]: meta } }))
    void storage.putDocument(id, body).catch(console.error)
    return id
  },

  updatePresentMeta: (id, patch) =>
    set((s) => {
      const meta = s.presentDocs[id]
      if (!meta) return {}
      if (patch.title !== undefined)
        followRename({ kind: 'present', id, projectId: meta.projectId }, meta.title, patch.title)
      return {
        presentDocs: {
          ...s.presentDocs,
          [id]: { ...meta, ...patch, updatedAt: Date.now() },
        },
      }
    }),

  persistPresentBody: (id, body) => {
    void storage.putDocument(id, body).catch(console.error)
    const meta = get().presentDocs[id]
    if (!meta) return
    set((s) => ({
      presentDocs: {
        ...s.presentDocs,
        [id]: { ...meta, ...digestPitch(body), updatedAt: Date.now() },
      },
    }))
    announceEdit('present', id, `Edited presentation “${meta.title}”`)
  },

  purgePresentDoc: (id) => {
    void storage.deleteDocument(id).catch(console.error)
    set((s) => {
      const presentDocs = { ...s.presentDocs }
      delete presentDocs[id]
      return {
        presentDocs,
        boards: stripCards(s.boards, (d) => d.presentId === id),
        ...withClosedTab(s, s.activeProjectId, { kind: 'present', id }),
        recents: dropRecent(s.recents, 'present', id),
      }
    })
  },

  openPresent: (id) => {
    if (!opensFrom(get().presentDocs, id)) return
    // presentations render as a full-page section, never in a split pane
    useWorkspaceLayoutStore.getState().closeSplit()
    set((s) => ({
      ...withOpenTab(s, s.activeProjectId, { kind: 'present', id }),
      viewMode: 'presentation',
      navSurface: 'project' as NavSurface,
      recents: pushRecent(s.recents, { kind: 'present', id }),
    }))
  },

  // 11.3.2 rewired the other five and this one kept writing its slot
  // directly; removing the field is what surfaced it
  closePresent: () => set((s) => closeActiveOfKind(s, 'present')),

  /* ---------------- code documents ---------------- */

  createCode: (partial = {}) => {
    const id = nid('code')
    const language = partial.language ?? 'typescript'
    const meta: CodeDocMeta = {
      id,
      title: untitled(get(), 'code'),
      type: 'code',
      language,
      extension: partial.extension ?? extForLang(language),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      snippet: '',
      lineCount: 0,
      size: 0,
      outgoingLinks: [],
      tags: [],
      metadata: {},
      projectId: get().activeProjectId,
      ...partial,
    }
    set((s) => ({ codeDocs: { ...s.codeDocs, [id]: meta } }))
    void storage.putDocument(id, '').catch(console.error)
    return id
  },

  updateCodeMeta: (id, patch) =>
    set((s) => {
      const meta = s.codeDocs[id]
      if (!meta) return {}
      if (patch.title !== undefined)
        followRename({ kind: 'code', id, projectId: meta.projectId }, meta.title, patch.title)
      return {
        codeDocs: {
          ...s.codeDocs,
          [id]: { ...meta, ...patch, updatedAt: Date.now() },
        },
      }
    }),

  persistCodeContent: (id, content, opts) => {
    void storage.putDocument(id, content).catch(console.error)
    const meta = get().codeDocs[id]
    if (!meta) return
    set((s) => ({
      codeDocs: {
        ...s.codeDocs,
        [id]: { ...meta, ...digestCode(content), updatedAt: Date.now() },
      },
    }))
    if (!opts?.silent) announceEdit('code', id, `Edited ${meta.title}.${meta.extension}`)
  },

  purgeCode: (id) => {
    void storage.deleteDocument(id).catch(console.error)
    const codeProject = get().codeDocs[id]?.projectId ?? get().activeProjectId
    void Promise.all([
      import('@/lib/crdt/YjsManager'),
      import('@/lib/crdt/CodeCRDT'),
    ]).then(([{ yjsManager }, { deleteCodeCRDT }]) =>
      deleteCodeCRDT(yjsManager.room(codeProject), id),
    )
    set((s) => {
      const codeDocs = { ...s.codeDocs }
      delete codeDocs[id]
      return {
        codeDocs,
        boards: stripCards(s.boards, (d) => d.codeId === id),
        ...withClosedTab(s, s.activeProjectId, { kind: 'code', id }),
        recents: dropRecent(s.recents, 'code', id),
      }
    })
  },

  openCode: (id) =>
    set((s) =>
      opensFrom(s.codeDocs, id)
        ? {
            ...withOpenTab(s, s.activeProjectId, { kind: 'code', id }),
            viewMode: 'code',
            navSurface: 'project' as NavSurface,
            recents: pushRecent(s.recents, { kind: 'code', id }),
          }
        : {},
    ),

  closeCode: () => set((s) => closeActiveOfKind(s, 'code')),
}) satisfies Partial<AppState>

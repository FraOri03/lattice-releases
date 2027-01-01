/** Notes, assets and documents. */
import type { NoteDoc, RichDocMeta } from '@/types/model'
import { nid } from '@/lib/id'
import { storage } from '@/lib/storage/StorageProvider'
import { digestDocJson, EMPTY_DOC } from '@/lib/richdoc/docjson'
import { notTrashed } from '@/lib/entities/entityLabel'
import { releaseAssetUrl } from '@/lib/assets/AssetRegistry'
import { releaseCopyOf } from '@/lib/assets/releaseOutbox'
import type { NavSurface } from '@/lib/nav/navUrl'
import { detached } from '@/lib/async/detached'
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
import { notices } from '@/lib/i18n/notices'

export const documentsSlice = (set: SetState, get: GetState) => ({
  /* ---------------- notes ---------------- */

  createNote: (partial = {}) => {
    const id = nid('note')
    const doc: NoteDoc = {
      id,
      title: untitled(get(), 'note'),
      content: '',
      tags: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
      projectId: get().activeProjectId,
      ...partial,
    }
    set((s) => ({ notes: { ...s.notes, [id]: doc } }))
    return id
  },

  updateNote: (id, patch) =>
    set((s) => {
      const note = s.notes[id]
      if (!note) return {}
      if (patch.title !== undefined)
        followRename({ kind: 'note', id, projectId: note.projectId }, note.title, patch.title)
      return {
        notes: {
          ...s.notes,
          [id]: { ...note, ...patch, updatedAt: Date.now() },
        },
      }
    }),

  purgeNote: (id) =>
    set((s) => {
      const notes = { ...s.notes }
      delete notes[id]
      return {
        notes,
        boards: stripCards(s.boards, (d) => d.noteId === id),
        ...withClosedTab(s, s.activeProjectId, { kind: 'note', id }),
        recents: dropRecent(s.recents, 'note', id),
      }
    }),

  openNote: (id) =>
    set((s) =>
      opensFrom(s.notes, id)
        ? {
            ...withOpenTab(s, s.activeProjectId, { kind: 'note', id }),
            viewMode: 'doc',
            navSurface: 'project' as NavSurface,
            recents: pushRecent(s.recents, { kind: 'note', id }),
          }
        : {},
    ),

  promoteNoteToDoc: async (id) => {
    const note = get().notes[id]
    if (!note) return null
    // the Tiptap schema is heavy and only this path needs it here
    const { markdownToDocBody } = await import('@/lib/notes/noteToDocument')
    const docId = get().createDoc({
      title: note.title,
      tags: [...note.tags],
      // spreading an explicit `undefined` would blank the default
      ...(note.projectId ? { projectId: note.projectId } : {}),
    })
    get().persistDocContent(docId, markdownToDocBody(note.content))
    // purge, not trash: promotion CONSUMES the note — the same text now
    // lives in the document, and leaving a recoverable copy in the trash
    // would offer to restore a duplicate of something that still exists
    get().purgeNote(id)
    return docId
  },

  openWikilink: (title) => {
    const s = get()
    const t = title.toLowerCase()
    // A wikilink to something in the trash resolves to nothing, and
    // falls through to creating a fresh note — the same thing that
    // happens for a title that never existed, which is what a trashed
    // one is from every list's point of view (22.18).
    const byTitle = <T extends { title: string; deletedAt?: number }>(
      map: Record<string, T>,
    ): T | undefined =>
      Object.values(map).find((e) => e.title.toLowerCase() === t && notTrashed(e))
    const foundNote = byTitle(s.notes)
    if (foundNote) {
      s.openNote(foundNote.id)
      return
    }
    const foundDoc = byTitle(s.docs)
    if (foundDoc) {
      s.openDoc(foundDoc.id)
      return
    }
    const foundCode = byTitle(s.codeDocs)
    if (foundCode) {
      s.openCode(foundCode.id)
      return
    }
    const foundSheet = byTitle(s.sheetDocs)
    if (foundSheet) {
      s.openSheet(foundSheet.id)
      return
    }
    s.openNote(s.createNote({ title }))
  },

  /* ---------------- assets ---------------- */

  addAsset: (asset) =>
    set((s) => ({
      assets: {
        ...s.assets,
        [asset.id]: { projectId: s.activeProjectId, ...asset },
      },
    })),

  renameAsset: (id, name) =>
    set((s) => {
      const asset = s.assets[id]
      if (!asset) return {}
      return { assets: { ...s.assets, [id]: { ...asset, name } } }
    }),

  patchAsset: (id, patch) =>
    set((s) => {
      const asset = s.assets[id]
      if (!asset) return {}
      return { assets: { ...s.assets, [id]: { ...asset, ...patch } } }
    }),

  purgeAsset: (id) => {
    const purged = get().assets[id]
    releaseAssetUrl(id)
    void storage.deleteBlob(id)
    // Its copy in the bucket is let go of too (27.3.8), and goes once no other asset holds it.
    if (purged) releaseCopyOf(purged)
    set((s) => {
      const assets = { ...s.assets }
      delete assets[id]
      return {
        assets,
        boards: stripCards(s.boards, (d) => d.assetId === id),
        ...withClosedTab(s, s.activeProjectId, { kind: 'asset', id }),
        recents: dropRecent(s.recents, 'asset', id),
      }
    })
  },

  openAsset: (id) =>
    set((s) =>
      opensFrom(s.assets, id)
        ? {
            ...withOpenTab(s, s.activeProjectId, { kind: 'asset', id }),
            viewMode: 'doc',
            navSurface: 'project' as NavSurface,
            recents: pushRecent(s.recents, { kind: 'asset', id }),
          }
        : {},
    ),

  closeAsset: () => set((s) => closeActiveOfKind(s, 'asset')),

  /* ---------------- rich documents ---------------- */

  createDoc: (partial = {}) => {
    const id = nid('doc')
    const meta: RichDocMeta = {
      id,
      title: untitled(get(), 'doc'),
      type: 'rich-document',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      linkedAssets: [],
      outgoingLinks: [],
      snippet: '',
      wordCount: 0,
      outline: [],
      tags: [],
      metadata: {},
      projectId: get().activeProjectId,
      ...partial,
    }
    set((s) => ({ docs: { ...s.docs, [id]: meta } }))
    // seed an empty body; editors treat a missing body as empty anyway
    void storage.putDocument(id, EMPTY_DOC).catch(console.error)
    return id
  },

  updateDocMeta: (id, patch) =>
    set((s) => {
      const meta = s.docs[id]
      if (!meta) return {}
      if (patch.title !== undefined)
        followRename({ kind: 'doc', id, projectId: meta.projectId }, meta.title, patch.title)
      return {
        docs: {
          ...s.docs,
          [id]: { ...meta, ...patch, updatedAt: Date.now() },
        },
      }
    }),

  setDocDriveExport: (id, driveExport) =>
    set((s) => {
      const meta = s.docs[id]
      if (!meta) return {}
      return { docs: { ...s.docs, [id]: { ...meta, driveExport } } }
    }),

  persistDocContent: (id, body, opts) => {
    const meta = get().docs[id]
    if (!meta) return
    /**
     * Digesting walks the body, and a body deep enough to exhaust the
     * walker used to take the tab down here — on **every save**, not
     * only on import, which turned one bad file into a document that
     * could not be opened again (22.21).
     *
     * The walker is iterative now and refuses past a ceiling instead of
     * overflowing. The body is still written: what the user typed is
     * theirs, and refusing to save it would be a worse answer than
     * saving it with a stale digest. What is skipped is the digest,
     * which is a search snippet and an outline — recoverable, and not
     * worth losing the document over.
     */
    let digest: ReturnType<typeof digestDocJson> | null = null
    try {
      digest = digestDocJson(body)
    } catch (err) {
      console.error(`[doc] could not digest “${meta.title}”`, err)
      void import('@/components/ui/Toaster').then(({ toast }) =>
        toast.error(notices().tooDeep[0], notices().tooDeep[1]),
      ).catch(detached('Toaster'))
    }
    void storage.putDocument(id, body).catch(console.error)
    const now = Date.now()
    set((s) => ({
      docs: {
        ...s.docs,
        [id]: {
          ...meta,
          ...(digest ?? {}),
          updatedAt: now,
          // 37.16: a change made here is the document's last, where it was made
          ...(opts?.edit && !opts.silent ? { lastEdit: { at: now, ...opts.edit } } : {}),
        },
      },
    }))
    if (!opts?.silent) announceEdit('doc', id, `Edited document “${meta.title}”`)
  },

  purgeDoc: (id) => {
    void storage.deleteDocument(id).catch(console.error)
    const docProject = get().docs[id]?.projectId ?? get().activeProjectId
    void Promise.all([
      import('@/lib/crdt/YjsManager'),
      import('@/lib/crdt/DocumentCRDT'),
    ]).then(([{ yjsManager }, { deleteDocumentCRDT }]) =>
      deleteDocumentCRDT(yjsManager.room(docProject), id),
    )
    set((s) => {
      const docs = { ...s.docs }
      delete docs[id]
      return {
        docs,
        boards: stripCards(s.boards, (d) => d.docId === id),
        ...withClosedTab(s, s.activeProjectId, { kind: 'doc', id }),
        recents: dropRecent(s.recents, 'doc', id),
      }
    })
  },

  openDoc: (id) =>
    set((s) =>
      opensFrom(s.docs, id)
        ? {
            ...withOpenTab(s, s.activeProjectId, { kind: 'doc', id }),
            viewMode: 'doc',
            navSurface: 'project' as NavSurface,
            recents: pushRecent(s.recents, { kind: 'doc', id }),
          }
        : {},
    ),

  closeDoc: () => set((s) => closeActiveOfKind(s, 'doc')),
}) satisfies Partial<AppState>

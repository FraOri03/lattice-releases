import type * as Y from 'yjs'
import { useStore } from '@/store/useStore'
import { presenceService } from '@/lib/collab/PresenceService'
import { useCollabStore } from '@/lib/collab/collabStore'
import { SESSION_ID } from '@/lib/collab/CollaborationProvider'
import { commentService } from '@/lib/collab/CommentService'
import { registerVersionTarget, versionHistory } from '@/lib/collab/VersionHistoryService'
import { unpackVersion } from '@/lib/collab/packedVersion'
import { autoSnapshot } from '@/lib/collab/AutoSnapshot'
import { membersService } from '@/lib/collab/MembersService'
import { can, isReadOnly } from '@/lib/collab/permissions'
import { setCreativeFiles } from '@/lib/creative/services/sharedFiles'
import { creativeDocuments, DamagedPayloadError } from '@/lib/creative/core/persistence'
import { setCreativeVersions, versionSourceFor, type CreativeVersionChannel } from '@/lib/creative/services/versions'
import { setRecordShare } from '@/lib/creative/services/projectPalette'
import { setCreativeComments, type CreativeCommentChannel } from '@/lib/creative/services/comments'
import {
  initialsOf,
  setCreativePresence,
  setCreativeSync,
  type CollaborationStatus,
  type CreativePresenceChannel,
  type CreativeSyncHandle,
  type CreativeSyncProvider,
} from '@/lib/creative/services/collaboration'
import { hasRealtimeBackend } from '@/lib/env'
import { useCrdtStore } from './crdtStore'
import { ProjectSubdocs } from './subdocs'
import { yjsManager } from './YjsManager'

/**
 * Creative documents on the project's CRDT room (26.13) — the app's side of
 * `lib/creative/services/collaboration.ts`.
 *
 * Each creative document's shared state is a Yjs **subdocument** of the
 * project's content doc, under `creativeDocuments`: the content doc carries a
 * reference to it and no more, so a board or a note never loads a drawing.
 * Opening a document loads the subdocument and gives it what the room gives
 * its own docs:
 *
 *  - IndexedDB, its own store, scoped per account like every other one
 *    (`vaultScope`) — offline editing and instant reopening;
 *  - the cross-tab relay, its own channel — this browser's other tabs see an
 *    edit as it happens, with no backend;
 *  - the Liveblocks attachment, which syncs a loaded subdocument by its guid
 *    in the *same* room as the project's content: the same server-enforced
 *    ACL, unchanged, and nothing creative-specific on the server.
 *
 * Releasing the last hold unloads the subdocument (Yjs replaces it with an
 * unloaded placeholder), so leaving a 50,000-path drawing frees the memory
 * its shared state took. What was not yet sent is in IndexedDB, and the next
 * sync sends what the backend lacks.
 *
 * This module is imported by the creative shell, so none of it is in the
 * first load.
 */

export const CREATIVE_DOCUMENTS = 'creativeDocuments'

export const creativeSubdocs = new ProjectSubdocs(CREATIVE_DOCUMENTS, 'creative')

/** Open in an editor here, which keeps the stored copy in step itself. */
const editing = new Map<string, number>()
export const isCreativeOpen = (projectId: string, documentId: string): boolean => (editing.get(`${projectId}:${documentId}`) ?? 0) > 0

class RoomCreativeSync implements CreativeSyncProvider {
  private readonly listeners = new Set<() => void>()
  private unsubscribeStore: (() => void) | null = null

  async open(projectId: string, documentId: string): Promise<CreativeSyncHandle> {
    const key = `${projectId}:${documentId}`
    editing.set(key, (editing.get(key) ?? 0) + 1)
    let held = true
    const letGo = () => {
      if (held) editing.set(key, (editing.get(key) ?? 1) - 1)
      held = false
    }
    try {
      const handle = await creativeSubdocs.open(projectId, documentId)
      return {
        documentId,
        // read each time: another client creating it at once can replace it
        get doc() {
          return handle.doc
        },
        whenSynced: (ms) => handle.whenSynced(ms),
        onReplaced: (fn) => handle.onReplaced(fn),
        release() {
          letGo()
          handle.release()
        },
      }
    } catch (error) {
      letGo()
      throw error
    }
  }

  readOnly(projectId: string): boolean {
    return isReadOnly(membersService.effectiveRole(projectId))
  }

  status(projectId: string): CollaborationStatus {
    const s = useCrdtStore.getState()
    const pending = s.pendingUpdates
    switch (s.status) {
      case 'unconfigured':
        return { state: 'this-browser', pending: 0, detail: null }
      case 'no-account':
        return { state: 'signed-out', pending, detail: s.detail }
      case 'unauthorized':
        return { state: 'refused', pending, detail: s.detail }
      case 'error':
        return { state: 'error', pending, detail: s.detail }
      case 'offline':
        return { state: 'offline', pending, detail: s.detail }
      case 'connected':
        return s.attachedProjectId === projectId ? { state: 'live', pending, detail: null } : { state: 'connecting', pending, detail: null }
      default:
        return { state: 'connecting', pending, detail: s.detail }
    }
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    if (!this.unsubscribeStore) {
      this.unsubscribeStore = useCrdtStore.subscribe((s, prev) => {
        if (s.status === prev.status && s.pendingUpdates === prev.pendingUpdates && s.attachedProjectId === prev.attachedProjectId) return
        for (const l of [...this.listeners]) l()
      })
    }
    return () => {
      this.listeners.delete(fn)
      if (!this.listeners.size) {
        this.unsubscribeStore?.()
        this.unsubscribeStore = null
      }
    }
  }
}

/** Presence over the project's presence heartbeat: the field every transport already carries. */
const presence: CreativePresenceChannel = {
  publish(state) {
    presenceService.setCreative(state ?? undefined)
  },
  peers() {
    const projectId = useStore.getState().activeProjectId
    return Object.values(useCollabStore.getState().peers)
      .filter((p) => p.sessionId !== SESSION_ID && p.projectId === projectId && p.creative)
      .map((p) => ({ sessionId: p.sessionId, userId: p.userId, name: p.name, initials: initialsOf(p.name), color: p.color, presence: p.creative! }))
  },
  subscribe(fn) {
    return useCollabStore.subscribe((s, prev) => {
      if (s.peers !== prev.peers) fn()
    })
  },
}

/** Comments on creative documents: the comment service's own threads, of the `creative` target type. */
const comments: CreativeCommentChannel = {
  threads: (projectId, documentId) => commentService.threadsForTarget(projectId, 'creative', documentId),
  add: (projectId, documentId, body, anchor) => commentService.add(projectId, 'creative', documentId, body, { creative: anchor }),
  reply: (projectId, threadId, body) => commentService.reply(projectId, threadId, body),
  setResolved: (projectId, threadId, resolved) => commentService.setResolved(projectId, threadId, resolved),
  remove: (projectId, threadId) => commentService.remove(projectId, threadId),
  canAdd: (projectId) => commentService.canAdd(projectId),
  canResolve: (projectId, thread) => commentService.canResolve(projectId, thread),
  canRemove: (projectId, thread) => commentService.canRemove(projectId, thread),
  subscribe: (fn) =>
    useCollabStore.subscribe((s, prev) => {
      if (s.comments !== prev.comments || s.members !== prev.members) fn()
    }),
}

/**
 * Versions of creative documents, on the version history every other kind
 * uses. An open document captures and restores itself through its
 * environment; a closed one is captured from its store — what `AutoSnapshot`
 * takes after somebody has left the environment — and is restored by opening
 * it, never written to behind its shared state's back.
 */
registerVersionTarget('creative', {
  unpack: unpackVersion,
  async capture(documentId) {
    const open = versionSourceFor(documentId)
    if (open) return open.capture()
    const meta = await creativeDocuments.meta(documentId)
    let stored: Awaited<ReturnType<typeof creativeDocuments.payload>>
    try {
      stored = await creativeDocuments.payload(documentId)
    } catch (error) {
      // a damaged document has nothing to take a version of: it is left as it is (26.14)
      if (error instanceof DamagedPayloadError) return null
      throw error
    }
    return meta && stored ? { data: { schema: stored.schema, raw: stored.raw }, title: meta.title } : null
  },
  async restore(documentId, data, label) {
    return (await versionSourceFor(documentId)?.restore(data, label)) ?? false
  },
  // a version's inventory is the environment's to write; it is open whenever a version is compared
  text: (data, documentId) => versionSourceFor(documentId)?.text?.(data) ?? '',
})

const versions: CreativeVersionChannel = {
  list: (projectId, documentId) => versionHistory.versionsForTarget(projectId, documentId),
  save: (projectId, documentId, label) => versionHistory.create(projectId, 'creative', documentId, label),
  restore: (entry) => versionHistory.restore(entry),
  preview: (entry) => versionHistory.previewOf(entry),
  data: (entry) => versionHistory.dataOf(entry),
  due: (_projectId, documentId) => autoSnapshot.markDirty('creative', documentId),
  canSave: (projectId) => can(membersService.effectiveRole(projectId), 'versions.create'),
  canRestore: (projectId) => can(membersService.effectiveRole(projectId), 'versions.restore'),
  subscribe: (fn) =>
    useCollabStore.subscribe((s, prev) => {
      if (s.versions !== prev.versions || s.members !== prev.members) fn()
    }),
}

/**
 * The project's creative libraries — palette, symbols, linked files, styles,
 * presets, fonts and profiles lists — one value each under `creativeRecords`
 * in the content doc, so every machine in the project has an edit as it
 * happens. Opened once the room has loaded this machine's copy of it.
 */
setRecordShare({
  async open(projectId) {
    const room = yjsManager.room(projectId)
    await room.loaded
    const map = room.content.getMap<unknown>('creativeRecords')
    return {
      get: (key) => map.get(key),
      set: (key, value) => room.transactContent(() => map.set(key, value)),
      observe: (fn) => {
        const observer = (event: Y.YMapEvent<unknown>) => {
          for (const key of event.keysChanged) fn(key)
        }
        map.observe(observer)
        return () => map.unobserve(observer)
      },
    }
  },
})

setCreativeSync(new RoomCreativeSync())
setCreativeFiles(async (projectId) => {
  const crdt = useCrdtStore.getState()
  if (!hasRealtimeBackend || crdt.attachedProjectId !== projectId || crdt.status !== 'connected') return null
  return (await import('./liveblocks')).roomFiles(projectId)
})
setCreativePresence(presence)
setCreativeComments(comments)
setCreativeVersions(versions)

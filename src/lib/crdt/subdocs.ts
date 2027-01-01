import * as Y from 'yjs'
import { hasRealtimeBackend } from '@/lib/env'
import { vaultKey } from '@/lib/storage/vaultScope'
import { useCrdtStore } from './crdtStore'
import { persistDoc, type DocPersistence } from './docPersistence'
import { BC_ORIGIN, BroadcastDocRelay, type ProjectRoom } from './ProjectRoom'
import { subdocGuid } from './subdocGuid'
import { yjsManager } from './YjsManager'

/**
 * Subdocuments of a project's room (26.13, 44.2): a drawing's shared state, a
 * deck's.
 *
 * The content doc holds a reference to each, under one map per kind, and no
 * more: a board or a note never loads a drawing or a deck. Opening one loads
 * it and gives it what the room gives its own docs — IndexedDB scoped per
 * account, the cross-tab relay, and the Liveblocks attachment, which syncs a
 * loaded subdocument by its guid in the *same* room, under the same
 * server-enforced ACL. The guid comes from the project and the document
 * (`subdocGuid`), so two clients that open one at once open the same one.
 */

/** A hold on an open subdocument. */
export interface SubdocHandle {
  readonly documentId: string
  /** The doc now: another client creating it at once can replace it (`onReplaced`). */
  readonly doc: Y.Doc
  /** Whether the backend has answered for it within the time given; false with no backend. */
  whenSynced(timeoutMs: number): Promise<boolean>
  onReplaced(fn: (doc: Y.Doc) => void): () => void
  release(): void
}

interface Open {
  room: ProjectRoom
  documentId: string
  doc: Y.Doc
  persistence: DocPersistence | null
  relay: BroadcastDocRelay | null
  loaded: Promise<void>
  holds: number
  replaced: Set<(doc: Y.Doc) => void>
  detach: () => void
}

function attachDoc(entry: Open, doc: Y.Doc, tag: string): void {
  const { room, documentId } = entry
  entry.doc = doc
  entry.persistence = typeof indexedDB !== 'undefined' ? persistDoc(vaultKey(`lattice-yjs-${room.projectId}-${tag}-${documentId}`), doc) : null
  const persistence = entry.persistence
  let attached = true
  // honest pending work, counted the way the room's own queue counts it
  const onUpdate = (_update: Uint8Array, origin: unknown) => {
    if (origin === BC_ORIGIN || origin === 'backend' || (persistence && origin === persistence)) return
    const crdt = useCrdtStore.getState()
    if (crdt.attachedProjectId === room.projectId && crdt.status === 'connected') return
    if (hasRealtimeBackend) crdt.bumpPendingUpdates()
  }
  doc.on('update', onUpdate)
  // let go of while it is read, its persistence never says it is done: whoever waits for it must not wait for ever
  let letGo = () => {}
  const gone = new Promise<void>((done) => (letGo = done))
  entry.loaded = Promise.race([persistence?.whenSynced, gone])
    .then(() => {
      if (entry.doc !== doc || !attached) return
      // announced to the backend only now (45.1): it answers with what this copy lacks and
      // is told what it lacks itself, once. Read later, work saved here offline was neither
      // sent then nor afterwards — and what was built on it reached nobody
      doc.load()
      // the relay too, so its first state vector is real
      entry.relay = new BroadcastDocRelay(doc, vaultKey(`lattice-yjs:${room.projectId}:${tag}:${documentId}`))
    })
    .then(() => undefined)
  entry.detach = () => {
    attached = false
    letGo()
    doc.off('update', onUpdate)
    entry.relay?.destroy()
    entry.relay = null
    void persistence?.destroy()
    entry.persistence = null
  }
}

export class ProjectSubdocs {
  private readonly open_ = new Map<string, Open>()

  /** `mapName`: the content doc's map of references. `tag`: what names the guid and the local stores. */
  constructor(
    private readonly mapName: string,
    private readonly tag: string,
  ) {}

  guidOf(projectId: string, documentId: string): string {
    return subdocGuid(this.tag, projectId, documentId)
  }

  async open(projectId: string, documentId: string): Promise<SubdocHandle> {
    const room = yjsManager.room(projectId)
    await room.loaded
    const key = `${projectId}:${documentId}`
    let entry = this.open_.get(key)
    if (!entry) {
      const map = room.content.getMap<Y.Doc>(this.mapName)
      let doc = map.get(documentId)
      const guid = this.guidOf(projectId, documentId)
      // one named before 45.1 has a name the backend refuses: nothing of it ever left the devices, and they have it under the document's id
      if (!(doc instanceof Y.Doc) || doc.guid !== guid) {
        // loaded by `attachDoc`, like one that was already there
        const fresh = new Y.Doc({ guid, shouldLoad: false })
        room.transactContent(() => map.set(documentId, fresh))
        doc = fresh
      }
      const created: Open = { room, documentId, doc, persistence: null, relay: null, loaded: Promise.resolve(), holds: 0, replaced: new Set(), detach: () => {} }
      attachDoc(created, doc, this.tag)
      // what `attachDoc` set: letting go of the doc alone — its persistence,
      // relay and update listener. Taken now, not read when it is called: by
      // then `created.detach` is the release below, which called itself until
      // the stack ran out the first time a drawing's last hold went (37.23)
      let detachDoc = created.detach
      // two clients created it at once and the other entry won the key: same document, new Y.Doc
      const observer = (event: Y.YMapEvent<Y.Doc>) => {
        if (!event.keysChanged.has(documentId)) return
        const next = map.get(documentId)
        if (!(next instanceof Y.Doc) || next === created.doc) return
        // the doc changes, the map is still followed
        detachDoc()
        attachDoc(created, next, this.tag)
        detachDoc = created.detach
        created.detach = release
        void created.loaded.then(() => {
          for (const fn of [...created.replaced]) fn(next)
        })
      }
      map.observe(observer)
      // the last hold going lets the map go too
      const release = () => {
        map.unobserve(observer)
        detachDoc()
      }
      created.detach = release
      this.open_.set(key, created)
      entry = created
    }
    const held = entry
    held.holds++
    // the doc can be replaced while it is read: what is handed out is the one that took its place, read
    let read: Promise<void>
    do {
      read = held.loaded
      await read
    } while (read !== held.loaded)
    let released = false
    return {
      documentId,
      get doc() {
        return held.doc
      },
      whenSynced: (timeoutMs) => this.whenSynced(projectId, held, timeoutMs),
      onReplaced: (fn) => {
        held.replaced.add(fn)
        return () => held.replaced.delete(fn)
      },
      release: () => {
        if (released) return
        released = true
        if (--held.holds > 0) return
        this.open_.delete(key)
        const doc = held.doc
        held.detach()
        // unloaded: Yjs puts an unloaded placeholder with the same guid in its place
        doc.destroy()
      },
    }
  }

  private async whenSynced(projectId: string, entry: Open, timeoutMs: number): Promise<boolean> {
    const crdt = useCrdtStore.getState()
    if (!hasRealtimeBackend || crdt.attachedProjectId !== projectId) return false
    try {
      const { whenSubdocSynced } = await import('./liveblocks')
      return await whenSubdocSynced(entry.doc.guid, timeoutMs)
    } catch {
      return false
    }
  }
}

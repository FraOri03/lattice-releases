import * as Y from 'yjs'
import type { CreativeDocumentMeta } from '@/lib/creative/core/document'
import { CREATIVE_ENVELOPE_SCHEMA } from '@/lib/creative/core/document'
import { creativeDocuments } from '@/lib/creative/core/persistence'
import { discardDocument } from '@/lib/creative/interop/documentCopies'
import { isSharedKind, shareOf } from '@/lib/creative/modes/shares'
import { hasSeen, stateVectorOf } from '@/lib/creative/services/collaboration'
import { creativeFiles } from '@/lib/creative/services/sharedFiles'
import { detached } from '@/lib/async/detached'
import { creativeIndex, creativeOfKey, forgetCreative, goneCreative, listCreative, readCreative, readTrash, writeCreative, writeTrash, type CreativeEntry } from '@/lib/crdt/creativeIndex'
import { creativeSubdocs, isCreativeOpen } from '@/lib/crdt/creativeDocs'
import { useCrdtStore } from '@/lib/crdt/crdtStore'
import { LOCAL_ORIGIN } from '@/lib/crdt/ProjectRoom'
import { yjsManager } from '@/lib/crdt/YjsManager'
import { hasRealtimeBackend } from '@/lib/env'
import { useStore } from '@/store/useStore'
import { membersService } from './MembersService'
import { isReadOnly } from './permissions'

/**
 * RealtimeCreativeSync — a project's drawings, images and 3D scenes, on every
 * device (45.1).
 *
 * What was shared before was one drawing two people had both opened, and nobody
 * could: a drawing is listed from its own device's storage, and only there. Now
 * the room lists them (`creativeIndex`). One this device has and the list does
 * not is written to its shared state, then listed; one the list has and this
 * device does not is read from there and stored, and so appears in the project,
 * on a tab, in a search, as if it had been made here. Once it is open its editor
 * keeps the two in step (`SharedDocument`, Trace's own binding).
 *
 * The trash is part of the list: whoever deletes or restores one last is right
 * for everybody, and one deleted for good leaves every device (`forgetDrawing`).
 */

const AT_MS = 8_000
const SYNC_MS = 6_000
const AGAIN_MS = 5_000
const TRIES = 6

class RealtimeCreativeSync {
  private offs: (() => void)[] = []
  private offRoom: (() => void) | null = null
  private projectId: string | null = null
  private seq = 0
  private work: Promise<void> = Promise.resolve()
  private times = new Map<string, CreativeDocumentMeta>()
  private timer: ReturnType<typeof setTimeout> | null = null
  /** Put here by this service: storing one is not a change to send. */
  private readonly storing = new Set<string>()

  start(): void {
    if (this.offs.length || !hasRealtimeBackend) return
    void this.bind(useStore.getState().activeProjectId)
    this.offs = [
      useStore.subscribe((s, prev) => {
        if (s.activeProjectId !== prev.activeProjectId) void this.bind(s.activeProjectId)
      }),
      useCrdtStore.subscribe((s, prev) => {
        if (s.lastSyncAt && (s.status !== prev.status || s.attachedProjectId !== prev.attachedProjectId || s.lastSyncAt !== prev.lastSyncAt)) this.reconcile()
      }),
      creativeDocuments.subscribe((change) => {
        if (change.kind === 'put' && change.meta.projectId === this.projectId && !this.storing.has(change.meta.id)) this.stored(change.meta)
      }),
    ]
  }

  stop(): void {
    this.unbind()
    for (const off of this.offs) off()
    this.offs = []
  }

  private unbind(): void {
    this.flush()
    this.seq++
    this.offRoom?.()
    this.offRoom = null
    this.projectId = null
  }

  private async bind(projectId: string): Promise<void> {
    this.unbind()
    const { seq } = this
    const room = yjsManager.room(projectId)
    await room.loaded
    if (seq !== this.seq) return
    this.projectId = projectId
    const index = creativeIndex(room.content)
    const onChange = (event: { keysChanged: Set<string> }, tr: { origin: unknown }) => {
      if (tr.origin === LOCAL_ORIGIN) return
      for (const id of new Set([...event.keysChanged].map(creativeOfKey))) {
        if (readTrash(index, id)?.gone) this.later(() => this.letGo(projectId, id))
        const entry = readCreative(index, id)
        if (entry) this.later(() => this.take(projectId, entry))
      }
    }
    index.observe(onChange as Parameters<typeof index.observe>[0])
    this.offRoom = () => index.unobserve(onChange as Parameters<typeof index.observe>[0])
    this.reconcile()
  }

  /** One at a time: each opens a document, and a project can have hundreds. */
  private later(job: () => Promise<void>): void {
    this.work = this.work.then(job).catch(detached('RealtimeCreativeSync'))
  }

  /** Whether the room has said what it has. Before, a document may look absent that has only not arrived. */
  private answered(projectId: string): boolean {
    const s = useCrdtStore.getState()
    return this.projectId === projectId && s.attachedProjectId === projectId && s.status === 'connected' && !!s.lastSyncAt
  }

  private reconcile(): void {
    const { projectId } = this
    if (!projectId || !this.answered(projectId)) return
    this.later(async () => {
      if (!this.answered(projectId)) return
      const index = creativeIndex(yjsManager.room(projectId).content)
      for (const id of goneCreative(index)) await this.letGo(projectId, id)
      for (const entry of listCreative(index)) await this.take(projectId, entry)
      for (const meta of await creativeDocuments.listProject(projectId)) await this.share(projectId, meta)
    })
  }

  /* ---------------- outgoing ---------------- */

  private canSend(projectId: string): boolean {
    return this.answered(projectId) && !isReadOnly(membersService.effectiveRole(projectId))
  }

  private stored(meta: CreativeDocumentMeta): void {
    const { projectId } = this
    if (!projectId || !this.canSend(projectId)) return
    const index = creativeIndex(yjsManager.room(projectId).content)
    const listed = readCreative(index, meta.id)
    if (!listed) return this.later(() => this.share(projectId, meta))
    if (meta.trash && meta.trash.at > (listed.trash?.at ?? 0)) this.say(projectId, meta.id, meta.trash)
    if (listed.title !== meta.title) this.write(projectId, meta, { title: true })
    this.times.set(meta.id, meta)
    this.timer ??= setTimeout(() => this.flush(), AT_MS)
  }

  private flush(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const metas = [...this.times.values()]
    this.times.clear()
    for (const meta of metas) if (this.canSend(meta.projectId)) this.write(meta.projectId, meta, { at: true })
  }

  private write(projectId: string, meta: CreativeDocumentMeta, what?: { title?: boolean; at?: boolean }): void {
    const room = yjsManager.room(projectId)
    room.transactContent(() => writeCreative(creativeIndex(room.content), meta, what))
  }

  /** Tell the room whether one is in the trash. */
  private say(projectId: string, id: string, trash: NonNullable<CreativeDocumentMeta['trash']>): void {
    const room = yjsManager.room(projectId)
    room.transactContent(() => writeTrash(creativeIndex(room.content), id, trash))
  }

  /** Bring one the list does not have into the room: its content first, so whoever sees it listed can read it. */
  private async share(projectId: string, meta: CreativeDocumentMeta): Promise<void> {
    const index = creativeIndex(yjsManager.room(projectId).content)
    if (!isSharedKind(meta.kind) || meta.trash?.in || !this.canSend(projectId) || readTrash(index, meta.id)?.gone || readCreative(index, meta.id)) return
    const share = await shareOf(meta.kind)
    const payload = await creativeDocuments.payload(meta.id).catch(() => undefined)
    if (!share || !payload) return
    const handle = await creativeSubdocs.open(projectId, meta.id)
    try {
      if (!(await handle.whenSynced(SYNC_MS)) || !this.canSend(projectId)) return
      if (share.isEmpty(handle.doc)) share.seed(handle.doc, payload.raw, payload.schema)
      this.write(projectId, meta)
    } finally {
      handle.release()
    }
    const files = await creativeFiles(projectId).catch(() => null)
    if (!files) return
    const out = new Map<string, Blob>()
    for (const id of new Set(share.files(payload.raw))) {
      const blob = files.has(id) ? null : await share.local(meta.id, id)
      if (blob) out.set(id, blob)
    }
    if (out.size) await files.put(meta.id, out)
  }

  /* ---------------- incoming ---------------- */

  /** One of the list: its content if it is newer than this device's, and whether it is in the trash. */
  private async take(projectId: string, entry: CreativeEntry): Promise<void> {
    await this.adopt(projectId, entry)
    const mine = await creativeDocuments.meta(entry.id)
    if (!mine || mine.projectId !== projectId) return
    const here = mine.trash?.at ?? 0
    const there = entry.trash?.at ?? 0
    // deleted or restored while the project was not open, here or elsewhere: the later one is right
    if (here > there && this.canSend(projectId)) this.say(projectId, mine.id, mine.trash!)
    if (there > here) await this.storingOf(entry.id, () => creativeDocuments.setTrash(entry.id, entry.trash!))
  }

  /** Deleted for good by somebody: this device's copy goes. */
  private async letGo(projectId: string, id: string): Promise<void> {
    const mine = await creativeDocuments.meta(id)
    if (mine?.projectId === projectId) await discardDocument(mine)
  }

  private async storingOf<T>(id: string, work: () => Promise<T>): Promise<T> {
    this.storing.add(id)
    try {
      return await work()
    } finally {
      this.storing.delete(id)
    }
  }

  private async adopt(projectId: string, entry: CreativeEntry, tries = TRIES): Promise<void> {
    // a kind this build does not know is the next build's to show
    if (!isSharedKind(entry.kind) || !this.answered(projectId)) return
    const mine = await creativeDocuments.meta(entry.id)
    if (mine && (mine.projectId !== projectId || isCreativeOpen(projectId, entry.id))) return
    if (mine && mine.title === entry.title && mine.modifiedAt >= entry.modifiedAt) return
    const share = await shareOf(entry.kind)
    if (!share) return
    const handle = await creativeSubdocs.open(projectId, entry.id)
    try {
      await handle.whenSynced(SYNC_MS)
      const read = share.read(handle.doc)
      if (!read) {
        if (tries > 1) setTimeout(() => this.later(() => this.adopt(projectId, entry, tries - 1)), AGAIN_MS)
        return
      }
      // work saved here that never reached the room is not written over: opening it puts it in
      if (mine?.sync && !hasSeen(handle.doc, mine.sync.stateVector)) return
      const meta: CreativeDocumentMeta = {
        assets: [],
        references: [],
        ...mine,
        id: entry.id,
        kind: entry.kind as CreativeDocumentMeta['kind'],
        authoredIn: entry.authoredIn as CreativeDocumentMeta['authoredIn'],
        schema: CREATIVE_ENVELOPE_SCHEMA,
        payloadSchema: read.schema,
        title: entry.title,
        projectId,
        createdAt: entry.createdAt,
        modifiedAt: entry.modifiedAt,
        sync: { stateVector: stateVectorOf(handle.doc) },
        // one that was not here arrives in the trash if that is where it is
        ...(entry.trash ? { trash: entry.trash } : {}),
      }
      await this.storingOf(entry.id, () => creativeDocuments.put({ meta, payload: read.raw }))
    } finally {
      handle.release()
    }
  }
}

/**
 * A document deleted for good: the room keeps only that it was, so every device
 * lets go of its copy, and what it held is emptied. Nothing to do for one the
 * room never had, and nothing said by somebody who may only look: theirs was a
 * copy, and the list gives it back.
 */
export async function forgetDrawing(projectId: string, id: string, kind: string): Promise<void> {
  if (!hasRealtimeBackend || isReadOnly(membersService.effectiveRole(projectId))) return
  const room = yjsManager.room(projectId)
  await room.loaded
  const index = creativeIndex(room.content)
  if (!readCreative(index, id)) return
  room.transactContent(() => forgetCreative(index, id, Date.now()))
  const share = await shareOf(kind)
  if (!share) return
  const handle = await creativeSubdocs.open(projectId, id)
  try {
    await handle.whenSynced(SYNC_MS)
    // reading it is what gives its parts their types
    share.read(handle.doc)
    handle.doc.transact(() => {
      for (const part of handle.doc.share.values()) {
        if (part instanceof Y.Map) part.clear()
        else if (part instanceof Y.Array) part.delete(0, part.length)
      }
    }, LOCAL_ORIGIN)
  } finally {
    handle.release()
  }
}

export const realtimeCreativeSync = new RealtimeCreativeSync()

import type * as Y from 'yjs'
import { detached } from '@/lib/async/detached'
import { copyBody, replaceBody, shareBody } from '@/lib/crdt/fileBodies'
import { useCrdtStore } from '@/lib/crdt/crdtStore'
import { noteText, rewriteText } from '@/lib/crdt/noteText'
import { LOCAL_ORIGIN } from '@/lib/crdt/ProjectRoom'
import { clearSheet, sheetMap } from '@/lib/crdt/SheetCRDT'
import { yjsManager } from '@/lib/crdt/YjsManager'
import { hasRealtimeBackend } from '@/lib/env'
import { storage } from '@/lib/storage/StorageProvider'
import type { AppState } from '@/store/appState'
import { useStore } from '@/store/useStore'
import {
  decidedBetween, digestMoved, digestOf, FILE_KINDS, fileIndex, fileOfKey, forgetFile, listFiles, readFile, recordOf, specOf, writeFile, writeTrash,
  type FileEntry, type FileKind, type FileRecord,
} from './fileIndex'
import { membersService } from './MembersService'
import { isBodyOpen } from './openBodies'
import { isReadOnly } from './permissions'
import { realtimeDocumentSync } from './RealtimeDocumentSync'

/**
 * RealtimeFileSync — a project's documents, notes, code, sheets, files and
 * folders, listed on every device (45.1). The counterpart of
 * `RealtimeBoardSync` and `RealtimeDeckSync` for everything else.
 *
 * Outgoing: a decision — a title, a folder, the trash — at once; the digest an
 * edit moves a few seconds after it, since the others copy the content again
 * when it does. A file the room has never had joins it once the backend has
 * answered, content first and listing second, so a file that is listed can be
 * read. A file deleted for good is taken from the room and from every device;
 * one that went with its whole project only left this one.
 *
 * Incoming: a file this device has never seen is added to the vault and its
 * content copied here, so its card, search and exports work unopened.
 */

const DIGEST_MS = 2_500
const SHARE_MS = 700
const SHARE_AGAIN_MS = 4_000
const SHARE_TRIES = 5

type Records = Record<string, FileRecord>
const recordsOf = (state: AppState, kind: FileKind): Records => state[specOf(kind).collection] as unknown as Records
const hasBody = (kind: FileKind): boolean => kind === 'doc' || kind === 'code' || kind === 'sheet'

const purge = (kind: FileKind, id: string): void => {
  const s = useStore.getState()
  switch (kind) {
    case 'note':
      return s.purgeNote(id)
    case 'doc':
      return s.purgeDoc(id)
    case 'code':
      return s.purgeCode(id)
    case 'sheet':
      return s.purgeSheetDoc(id)
    case 'asset':
      return s.purgeAsset(id)
    case 'folder':
      return s.deleteFolder(id)
    case 'board':
      return // `RealtimeBoardSync` takes a deleted board away
  }
}

class RealtimeFileSync {
  private offStore: (() => void) | null = null
  private offStatus: (() => void) | null = null
  private offRoom: (() => void) | null = null
  private projectId: string | null = null
  private bindSeq = 0
  private applying = false
  private digests = new Set<string>()
  private digestTimer: ReturnType<typeof setTimeout> | null = null
  private shareTimer: ReturnType<typeof setTimeout> | null = null
  private sharing = false
  private tries = new Map<string, number>()
  private notes = new Map<string, () => void>()

  start(): void {
    if (this.offStore) return
    void this.bind(useStore.getState().activeProjectId)
    this.offStore = useStore.subscribe((state, prev) => {
      if (state.activeProjectId !== prev.activeProjectId) void this.bind(state.activeProjectId)
      else if (!this.applying) this.outgoing(state, prev)
    })
    // the digest may say the same of a changed content, and the others copy it when the digest moves
    realtimeDocumentSync.onSaved = (id, kind) => {
      if (kind !== 'present') this.dirty(`saved:${kind}:${id}`)
    }
    this.offStatus = useCrdtStore.subscribe((s, prev) => {
      if (s.lastSyncAt !== prev.lastSyncAt || s.attachedProjectId !== prev.attachedProjectId) this.shareSoon(0)
    })
  }

  stop(): void {
    this.unbind()
    realtimeDocumentSync.onSaved = null
    this.offStore?.()
    this.offStore = null
    this.offStatus?.()
    this.offStatus = null
  }

  private unbind(): void {
    this.flushDigests()
    this.bindSeq++
    this.offRoom?.()
    this.offRoom = null
    for (const off of this.notes.values()) off()
    this.notes.clear()
    if (this.shareTimer) clearTimeout(this.shareTimer)
    this.shareTimer = null
    this.projectId = null
  }

  private async bind(projectId: string): Promise<void> {
    this.unbind()
    const seq = this.bindSeq
    const room = yjsManager.room(projectId)
    await room.loaded
    if (seq !== this.bindSeq) return
    this.projectId = projectId
    const index = fileIndex(room.content)
    const onChange = (event: Y.YMapEvent<unknown>, tx: Y.Transaction) => {
      if (tx.origin === LOCAL_ORIGIN) return
      const files = new Map<string, { kind: FileKind; id: string }>()
      for (const key of event.keysChanged) {
        const file = fileOfKey(key)
        if (file) files.set(`${file.kind}:${file.id}`, file)
      }
      this.adopt(projectId, [...files.values()].flatMap(({ kind, id }) => readFile(index, kind, id) ?? []))
    }
    index.observe(onChange)
    this.offRoom = () => index.unobserve(onChange)

    const theirs: FileEntry[] = []
    for (const entry of listFiles(index)) {
      const mine = recordsOf(useStore.getState(), entry.kind)[entry.id]
      // changed here while this project was not open: renamed or put in the trash from the dashboard
      if (mine && !entry.trash?.gone && this.canWrite() && this.newer(entry, mine)) this.publish(entry.kind, mine, Object.keys(specOf(entry.kind).decided))
      else theirs.push(entry)
    }
    this.adopt(projectId, theirs)
    this.shareSoon(SHARE_MS)
  }

  private newer(entry: FileEntry, mine: FileRecord): boolean {
    const trashedAt = typeof mine.deletedAt === 'number' ? mine.deletedAt : 0
    if (trashedAt > (entry.trash?.at ?? 0)) return true
    return specOf(entry.kind).dated && Number(mine.updatedAt) > Number(entry.digest.updatedAt)
  }

  private canWrite(): boolean {
    return !!this.projectId && !isReadOnly(membersService.effectiveRole(this.projectId))
  }

  /* ---------------- outgoing ---------------- */

  private outgoing(state: AppState, prev: AppState): void {
    const projectId = this.projectId
    if (!projectId) return
    const index = fileIndex(yjsManager.room(projectId).content)
    let fresh = false
    for (const { kind } of FILE_KINDS) {
      const now = recordsOf(state, kind)
      const before = recordsOf(prev, kind)
      if (now === before) continue
      for (const record of Object.values(now)) {
        const was = before[record.id]
        if (was === record || record.projectId !== projectId) continue
        const entry = readFile(index, kind, record.id)
        if (!entry) fresh = true
        // listed by somebody else before it got here another way: a board, for its folder
        else if (!was) this.adopt(projectId, [entry])
        else if (this.canWrite()) this.changed(kind, record, was)
      }
      if (!this.canWrite() || state.projects !== prev.projects) continue
      const gone = Object.values(before).filter((r) => !now[r.id])
      // one at a time is somebody deleting; many at once is a vault replaced or a project leaving this device
      if (gone.length === 1 && gone[0].projectId === projectId) this.forget(kind, gone[0].id)
    }
    if (fresh) this.shareSoon(SHARE_MS)
  }

  private changed(kind: FileKind, now: FileRecord, was: FileRecord): void {
    const decided = decidedBetween(kind, was, now)
    if (decided.length || now.deletedAt !== was.deletedAt) this.publish(kind, now, decided)
    if (kind === 'note' && now.content !== was.content) rewriteText(noteText(yjsManager.room(this.projectId!), now.id), String(now.content), LOCAL_ORIGIN)
    // written by something that is not an editor on the room: an import, a restore, the AI
    if (hasBody(kind) && !decided.length && now.updatedAt !== was.updatedAt && !isBodyOpen(now.id)) this.dirty(`body:${kind}:${now.id}`)
    this.dirty(`${kind === 'note' ? 'saved:' : ''}${kind}:${now.id}`)
  }

  /** `<kind>:<id>`, after `saved:` when its content changed whatever the digest says, or `body:` when the room has to be given it. */
  private dirty(key: string): void {
    this.digests.add(key)
    this.digestTimer ??= setTimeout(() => this.flushDigests(), DIGEST_MS)
  }

  private publish(kind: FileKind, record: FileRecord, decided: readonly string[]): void {
    const room = yjsManager.room(this.projectId!)
    const index = fileIndex(room.content)
    const entry = readFile(index, kind, record.id)
    if (!entry || entry.trash?.gone) return
    room.transactContent(() => {
      writeFile(index, kind, record, { decided })
      const inTrash = typeof record.deletedAt === 'number'
      if (inTrash !== !!entry.trash?.in) {
        writeTrash(index, kind, record.id, { at: inTrash ? Number(record.deletedAt) : Date.now(), in: inTrash, ...(typeof record.deletedBy === 'string' ? { by: record.deletedBy } : {}) })
      }
    })
  }

  private flushDigests(): void {
    if (this.digestTimer) clearTimeout(this.digestTimer)
    this.digestTimer = null
    const keys = [...this.digests]
    this.digests.clear()
    const projectId = this.projectId
    if (!projectId || !keys.length || !this.canWrite()) return
    const room = yjsManager.room(projectId)
    const index = fileIndex(room.content)
    for (const key of keys) {
      if (!key.startsWith('body:')) continue
      const { kind, id } = fileOfKey(key.slice(5))!
      if (isBodyOpen(id)) continue
      void storage
        .getDocument(id)
        .then((body) => (body === undefined ? undefined : replaceBody(room, kind, id, body)))
        .catch(detached('RealtimeFileSync: share a body'))
    }
    room.transactContent(() => {
      for (const key of keys) {
        const file = fileOfKey(key.replace(/^(body|saved):/, ''))
        const record = file && recordsOf(useStore.getState(), file.kind)[file.id]
        const entry = file && readFile(index, file.kind, file.id)
        // what an editor here saves of somebody else's typing says nothing new
        if (record && entry && (key.includes(':', key.indexOf(':') + 1) || digestMoved(entry.digest, digestOf(file.kind, record)))) writeFile(index, file.kind, record, { digest: true })
      }
    })
  }

  private forget(kind: FileKind, id: string): void {
    const room = yjsManager.room(this.projectId!)
    const index = fileIndex(room.content)
    this.notes.get(id)?.()
    this.notes.delete(id)
    const entry = readFile(index, kind, id)
    if (!entry || entry.trash?.gone || kind === 'board') return
    // a document's and a code file's text go with their purge, in the store
    if (kind === 'note') rewriteText(noteText(room, id), '', LOCAL_ORIGIN)
    if (kind === 'sheet') clearSheet(sheetMap(room, id), LOCAL_ORIGIN)
    room.transactContent(() => forgetFile(index, kind, id, Date.now()))
  }

  /* ---------------- files the room has never had ---------------- */

  private shareSoon(ms: number): void {
    if (this.shareTimer) return
    this.shareTimer = setTimeout(() => {
      this.shareTimer = null
      void this.share().catch(detached('RealtimeFileSync: share a file'))
    }, ms)
  }

  /** The room has said all it holds: writing into it now cannot cover what has not arrived. */
  private answered(projectId: string): boolean {
    const { attachedProjectId, status, lastSyncAt } = useCrdtStore.getState()
    return hasRealtimeBackend && this.projectId === projectId && attachedProjectId === projectId && status === 'connected' && !!lastSyncAt
  }

  private async share(): Promise<void> {
    const projectId = this.projectId
    if (!projectId || this.sharing || !this.answered(projectId) || !this.canWrite()) return
    if (useStore.getState().projects[projectId]?.pendingBootstrap) return
    this.sharing = true
    let again = false
    try {
      const room = yjsManager.room(projectId)
      const index = fileIndex(room.content)
      for (const { kind, decided } of FILE_KINDS) {
        for (const id of Object.keys(recordsOf(useStore.getState(), kind))) {
          const record = recordsOf(useStore.getState(), kind)[id]
          if (!record || record.projectId !== projectId || record.deletedAt || readFile(index, kind, id)) continue
          if (!(await shareBody(room, kind, id))) {
            // still being written to this device's storage, or about to be brought by its editor
            const tries = (this.tries.get(id) ?? 0) + 1
            this.tries.set(id, tries)
            if (tries < SHARE_TRIES || isBodyOpen(id)) again = true
            continue
          }
          const now = recordsOf(useStore.getState(), kind)[id]
          if (!this.answered(projectId)) return
          if (!now || readFile(index, kind, id)) continue
          room.transactContent(() => writeFile(index, kind, now, { digest: true, decided: Object.keys(decided) }))
          if (kind === 'note') this.watchNote(projectId, id)
        }
      }
    } finally {
      this.sharing = false
      if (again) this.shareSoon(SHARE_AGAIN_MS)
    }
  }

  /* ---------------- incoming ---------------- */

  private adopt(projectId: string, entries: readonly FileEntry[]): void {
    const copies: FileEntry[] = []
    const changes = new Map<string, Records>()
    const s = useStore.getState()
    for (const entry of entries) {
      const { kind, id } = entry
      const mine = recordsOf(s, kind)[id]
      if (mine && mine.projectId !== projectId) continue
      if (entry.trash?.gone) {
        if (mine) this.apply(() => purge(kind, id))
        continue
      }
      // the board itself is on its way over `RealtimeBoardSync`
      if (!mine && kind === 'board') continue
      let next = recordOf(entry, projectId, mine)
      if (kind === 'note') {
        this.watchNote(projectId, id)
        const content = noteText(yjsManager.room(projectId), id).toString()
        if (next.content !== content) next = { ...next, content }
      }
      if (hasBody(kind) && !isBodyOpen(id) && (!mine || Number(entry.digest.updatedAt) > Number(mine.updatedAt))) {
        copies.push(entry)
        // not newer until its content is here: what draws it reads the content again when this moves
        next = { ...next, updatedAt: mine ? mine.updatedAt : Number(entry.digest.updatedAt) - 1 }
      }
      if (next === mine) continue
      const { collection } = specOf(kind)
      changes.set(collection, { ...changes.get(collection), [id]: next })
    }
    if (changes.size) {
      this.apply(() =>
        useStore.setState((state) => Object.fromEntries([...changes].map(([c, records]) => [c, { ...(state[c as keyof AppState] as object), ...records }])) as Partial<AppState>),
      )
    }
    for (const entry of copies) void this.copy(projectId, entry).catch(detached('RealtimeFileSync: copy a file'))
  }

  private async copy(projectId: string, { kind, id, digest }: FileEntry): Promise<void> {
    if (!(await copyBody(yjsManager.room(projectId), kind, id))) return
    const mine = recordsOf(useStore.getState(), kind)[id]
    if (!mine || isBodyOpen(id)) return
    this.apply(() =>
      useStore.setState((state) => {
        const { collection } = specOf(kind)
        return { [collection]: { ...(state[collection] as object), [id]: { ...mine, updatedAt: digest.updatedAt } } } as Partial<AppState>
      }),
    )
    // an editor that is not on the room: a code file checked out, a card's small one
    realtimeDocumentSync.copied(id, kind as 'doc' | 'code' | 'sheet')
  }

  private watchNote(projectId: string, id: string): void {
    if (this.notes.has(id)) return
    const text = noteText(yjsManager.room(projectId), id)
    const onText = (_e: unknown, tx: Y.Transaction) => {
      if (tx.origin === LOCAL_ORIGIN) return
      const note = useStore.getState().notes[id]
      const content = text.toString()
      if (!note || note.content === content) return
      this.apply(() => useStore.setState((s) => ({ notes: { ...s.notes, [id]: { ...s.notes[id], content } } })))
    }
    text.observe(onText)
    this.notes.set(id, () => text.unobserve(onText))
  }

  private apply(fn: () => void): void {
    this.applying = true
    try {
      fn()
    } finally {
      this.applying = false
    }
  }
}

export const realtimeFileSync = new RealtimeFileSync()

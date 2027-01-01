import { deckIndex, deckOfKey, listEntries, readEntry, writeEntry, type DeckEntry } from '@/lib/pitch/deckIndex'
import { LOCAL_ORIGIN } from '@/lib/crdt/ProjectRoom'
import { useCrdtStore } from '@/lib/crdt/crdtStore'
import { forgetDeck, isEditing, openDeck, roomAnswered, shareDeck } from '@/lib/crdt/pitchDocs'
import { yjsManager } from '@/lib/crdt/YjsManager'
import { detached } from '@/lib/async/detached'
import { hasRealtimeBackend } from '@/lib/env'
import { loadPitchBody } from '@/lib/pitch/load'
import { storage } from '@/lib/storage/StorageProvider'
import { useStore } from '@/store/useStore'
import type { PresentationDocMeta } from '@/types/model'
import { membersService } from './MembersService'
import { isReadOnly } from './permissions'

/**
 * RealtimeDeckSync — a project's decks, listed on every device (44.2).
 *
 * The counterpart of `RealtimeBoardSync` for decks. The list in the room
 * (`lib/pitch/deckIndex`) names the decks the room holds; a deck this device
 * has never seen is added to the project and its content copied here, so its
 * card, its export and the presenter work before anybody opens it. That is
 * also how a deck an agent made appears.
 *
 * Outgoing: a rename, a move to the trash and back, at once; the digest an
 * edit moves, a few seconds after it, since every other device copies the deck
 * again when it does. Decks the room has never had — made before 44.2, imported,
 * never opened since — join it one at a time once the backend is attached, so
 * nobody has to open a deck for others, or an agent, to find it. A deck deleted
 * for good is cleared from the room; one that went with its whole project is
 * not, since that only left this device.
 */

const DIGEST_MS = 8_000
const COPY_RETRY_MS = 4_000
const COPY_TRIES = 6
const SHARE_DELAY_MS = 3_000

class RealtimeDeckSync {
  private unsubscribe: (() => void) | null = null
  private offRoom: (() => void) | null = null
  private boundProjectId: string | null = null
  private bindSeq = 0
  private applying = false
  private digests = new Set<string>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private copying = new Map<string, Promise<void>>()
  private offStatus: (() => void) | null = null
  private sharing: Promise<void> | null = null

  start(): void {
    if (this.unsubscribe) return
    void this.bind(useStore.getState().activeProjectId)
    this.unsubscribe = useStore.subscribe((state, prev) => {
      if (state.activeProjectId !== prev.activeProjectId) {
        void this.bind(state.activeProjectId)
        return
      }
      if (this.applying || state.presentDocs === prev.presentDocs) return
      for (const [id, meta] of Object.entries(state.presentDocs)) {
        const before = prev.presentDocs[id]
        if (before && before !== meta) this.publish(meta, before)
      }
      for (const [id, { projectId }] of Object.entries(prev.presentDocs)) {
        // a deck gone with its project went from this device, not for everybody
        if (state.presentDocs[id] || !projectId || !state.projects[projectId] || isReadOnly(membersService.effectiveRole(projectId))) continue
        void forgetDeck(projectId, id).catch(detached('RealtimeDeckSync: delete a deck'))
      }
      if (Object.keys(state.presentDocs).length > Object.keys(prev.presentDocs).length) this.shareRest()
    })
    this.offStatus = useCrdtStore.subscribe((s, prev) => {
      if (s.status === 'connected' && (prev.status !== 'connected' || prev.attachedProjectId !== s.attachedProjectId)) this.shareRest()
    })
  }

  stop(): void {
    this.unbind()
    this.unsubscribe?.()
    this.unsubscribe = null
    this.offStatus?.()
    this.offStatus = null
  }

  private unbind(): void {
    this.flushDigests()
    this.bindSeq++
    this.offRoom?.()
    this.offRoom = null
    this.boundProjectId = null
  }

  private async bind(projectId: string): Promise<void> {
    this.unbind()
    const seq = this.bindSeq
    const room = yjsManager.room(projectId)
    await room.loaded
    if (seq !== this.bindSeq) return
    this.boundProjectId = projectId
    const index = deckIndex(room.content)
    const onChange = (event: { keysChanged: Set<string> }, tx: { origin: unknown }) => {
      if (tx.origin === LOCAL_ORIGIN) return
      for (const id of new Set([...event.keysChanged].map(deckOfKey))) this.adopt(projectId, readEntry(index, id))
    }
    index.observe(onChange as Parameters<typeof index.observe>[0])
    this.offRoom = () => index.unobserve(onChange as Parameters<typeof index.observe>[0])
    for (const entry of listEntries(index)) {
      const mine = useStore.getState().presentDocs[entry.id]
      // changed here while this project was not open: a rename from the dashboard, a move to the trash
      if (mine && !entry.trash?.gone && mine.updatedAt > entry.updatedAt) this.publish(mine)
      else this.adopt(projectId, entry)
    }
    this.shareRest()
  }

  /** Bring the project's decks the room has never had into it, one at a time. */
  private shareRest(): void {
    const projectId = this.boundProjectId
    if (!projectId || !hasRealtimeBackend || this.sharing) return
    this.sharing = this.shareNow(projectId)
      .catch(detached('RealtimeDeckSync: share a deck'))
      .finally(() => (this.sharing = null))
  }

  private async shareNow(projectId: string): Promise<void> {
    const index = deckIndex(yjsManager.room(projectId).content)
    // a deck just made is still being written to this device's storage
    await new Promise((r) => setTimeout(r, SHARE_DELAY_MS))
    for (const { id } of Object.values(useStore.getState().presentDocs)) {
      const { attachedProjectId, status } = useCrdtStore.getState()
      if (this.boundProjectId !== projectId || attachedProjectId !== projectId || status !== 'connected') return
      if (isReadOnly(membersService.effectiveRole(projectId))) return
      const meta = useStore.getState().presentDocs[id]
      if (!meta || meta.projectId !== projectId || meta.deletedAt || readEntry(index, id) || isEditing(id)) continue
      const raw = await storage.getDocument(id)
      if (!raw) continue
      const deck = await openDeck(projectId, id)
      try {
        if ((await roomAnswered(deck, COPY_RETRY_MS)) && !deck.read() && !isEditing(id)) await shareDeck(projectId, id, deck, loadPitchBody(raw))
      } finally {
        deck.release()
      }
    }
  }

  /* ---------------- outgoing ---------------- */

  /** `before` absent: whatever this device has that the list does not. */
  private publish(meta: PresentationDocMeta, before?: PresentationDocMeta): void {
    const projectId = this.boundProjectId
    if (!projectId || meta.projectId !== projectId || isReadOnly(membersService.effectiveRole(projectId))) return
    const room = yjsManager.room(projectId)
    const index = deckIndex(room.content)
    if (!readEntry(index, meta.id)) return
    const renamed = !before || before.title !== meta.title
    const trashed = !before || before.deletedAt !== meta.deletedAt
    if (renamed || trashed) {
      room.transactContent(() =>
        writeEntry(index, meta.id, {
          ...(renamed ? { title: meta.title } : {}),
          ...(trashed ? { trash: meta.deletedAt ? { at: meta.deletedAt, ...(meta.deletedBy ? { by: meta.deletedBy } : {}) } : null } : {}),
        }),
      )
    }
    this.digests.add(meta.id)
    this.timer ??= setTimeout(() => this.flushDigests(), DIGEST_MS)
  }

  private flushDigests(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const ids = [...this.digests]
    this.digests.clear()
    const projectId = this.boundProjectId
    if (!projectId || !ids.length) return
    const room = yjsManager.room(projectId)
    const index = deckIndex(room.content)
    const docs = useStore.getState().presentDocs
    room.transactContent(() => {
      for (const id of ids) {
        const m = docs[id]
        const entry = readEntry(index, id)
        if (!m || !entry || m.updatedAt <= entry.updatedAt) continue
        writeEntry(index, id, { digest: { createdAt: m.createdAt, updatedAt: m.updatedAt, slideCount: m.slideCount, snippet: m.snippet } })
      }
    })
  }

  /* ---------------- incoming ---------------- */

  private adopt(projectId: string, entry: DeckEntry | null): void {
    if (!entry) return
    const { id } = entry
    const s = useStore.getState()
    const mine = s.presentDocs[id]
    if (mine && mine.projectId !== projectId) return
    if (entry.trash?.gone) {
      if (mine) this.apply(() => s.purgePresentDoc(id))
      return
    }
    const trash = entry.trash ? { deletedAt: entry.trash.at, deletedBy: entry.trash.by } : { deletedAt: undefined, deletedBy: undefined }
    if (!mine) {
      const meta: PresentationDocMeta = {
        id, projectId, title: entry.title, type: 'presentation', createdAt: entry.createdAt, slideCount: entry.slideCount, snippet: entry.snippet, tags: [], metadata: {}, ...trash,
        // before its content is here; what draws it reads the content again when this moves
        updatedAt: entry.updatedAt - 1,
      }
      this.put(meta)
    } else if (mine.title !== entry.title || (mine.deletedAt ?? null) !== (entry.trash?.at ?? null)) {
      this.put({ ...mine, title: entry.title, ...trash })
    }
    if (!mine || entry.updatedAt > mine.updatedAt) void this.copy(projectId, id).catch(detached('RealtimeDeckSync: copy a deck'))
  }

  private put(meta: PresentationDocMeta): void {
    this.apply(() => useStore.setState((s) => ({ presentDocs: { ...s.presentDocs, [meta.id]: meta } })))
  }

  private apply(fn: () => void): void {
    this.applying = true
    try {
      fn()
    } finally {
      this.applying = false
    }
  }

  /** Copy a deck's content to this device, then let the list say it is newer. One copy of a deck at a time. */
  private copy(projectId: string, id: string): Promise<void> {
    const running = this.copying.get(id)
    if (running) return running
    const work = this.copyNow(projectId, id).finally(() => this.copying.delete(id))
    this.copying.set(id, work)
    return work
  }

  private async copyNow(projectId: string, id: string): Promise<void> {
    if (!isEditing(id)) {
      const deck = await openDeck(projectId, id)
      try {
        let body = null
        for (let i = 0; i < COPY_TRIES && this.boundProjectId === projectId; i++) {
          // what is here may be older than what the list has just announced
          await deck.whenSynced(COPY_RETRY_MS)
          body = deck.read()
          if (body) break
          await new Promise((r) => setTimeout(r, COPY_RETRY_MS))
        }
        // not here yet: opening the deck, or the next change to it, asks again
        if (!body || isEditing(id)) return
        await storage.putDocument(id, body)
      } finally {
        deck.release()
      }
    }
    const entry = readEntry(deckIndex(yjsManager.room(projectId).content), id)
    const mine = useStore.getState().presentDocs[id]
    if (entry && mine && entry.updatedAt > mine.updatedAt) this.put({ ...mine, updatedAt: entry.updatedAt, slideCount: entry.slideCount, snippet: entry.snippet })
  }
}

export const realtimeDeckSync = new RealtimeDeckSync()

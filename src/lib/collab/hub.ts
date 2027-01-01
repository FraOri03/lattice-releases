import type {
  AccessChangedPayload,
  CollabMessage,
  CollabMessageType,
} from '@/types/collab'
import { useStore } from '@/store/useStore'
import { yjsManager } from '@/lib/crdt/YjsManager'
import { LOCAL_ORIGIN } from '@/lib/crdt/ProjectRoom'
import { useCollabStore } from './collabStore'
import {
  LocalCollaborationProvider,
  RealtimeCollaborationProvider,
  SESSION_ID,
  type CollaborationProvider,
} from './CollaborationProvider'
import { DrivePollingCollaborationProvider } from './DrivePollingCollaborationProvider'
import { mergeCollabState, type CollabStateSlice } from './ConflictResolverV2'
import {
  isEmptyState,
  keysFor,
  LEGACY_STATE_KEY,
  readState,
} from './collabStateKeys'
import { currentIdentity } from './localIdentity'
import { sameAddress } from './memberRole'

/**
 * CollabHub — routes collaboration traffic between the app services and
 * whatever providers are available in this session.
 *
 *  services ──send──▶ hub ──▶ every running provider
 *  provider ──recv──▶ hub ──▶ subscribed handlers (presence, board sync…)
 *
 * The 'collab-state' channel is handled by the hub itself: incoming
 * durable state is merged (ConflictResolverV2) into the collab store, so
 * every transport — BroadcastChannel or Drive polling — converges through
 * one code path.
 */

type Handler = (msg: CollabMessage) => void

class CollabHub {
  private providers: CollaborationProvider[] = []
  private handlers = new Map<CollabMessageType, Set<Handler>>()
  private started = false
  private offCrdtState: (() => void) | null = null
  private offProjectSwitch: (() => void) | null = null
  /**
   * What this session last wrote to (or read from) each project's collab
   * map, per key, to break echo loops.
   *
   * Per key rather than one blob since 22.22: the write below only touches
   * the records that actually changed, so a comparison against one
   * serialised whole would suppress every write after the first.
   */
  private lastCrdtKeys = new Map<string, Map<string, string>>()

  start(): void {
    if (this.started) return
    this.started = true

    const drive = new DrivePollingCollaborationProvider()
    drive.getLocalState = (projectId) => this.localState(projectId)

    const candidates: CollaborationProvider[] = [
      new LocalCollaborationProvider(),
      drive,
      new RealtimeCollaborationProvider(),
    ]
    this.providers = candidates.filter((p) => p.isAvailable())
    for (const p of this.providers) p.start((msg) => this.dispatch(msg))

    // durable-state merging lives in the hub
    this.on('collab-state', (msg) => this.applyRemoteState(msg))

    // the server's word that somebody's role changed under them (22.15)
    this.on('access-changed', (msg) => this.applyAccessChange(msg))

    // CRDT durability: the active project's collab doc mirrors the
    // durable slices (members/invites/comments/activity/versions), so
    // they reach peers that were offline during the broadcast — and sync
    // across devices whenever the realtime backend is attached.
    this.bindCrdtState(useStore.getState().activeProjectId)
    this.offProjectSwitch = useStore.subscribe((state, prev) => {
      if (state.activeProjectId !== prev.activeProjectId) {
        this.bindCrdtState(state.activeProjectId)
      }
    })
  }

  stop(): void {
    for (const p of this.providers) p.stop()
    this.providers = []
    this.handlers.clear()
    this.offCrdtState?.()
    this.offCrdtState = null
    this.offProjectSwitch?.()
    this.offProjectSwitch = null
    this.lastCrdtKeys.clear()
    this.started = false
  }

  private bindCrdtState(projectId: string): void {
    this.offCrdtState?.()
    this.offCrdtState = null
    const room = yjsManager.room(projectId)
    void room.loaded.then(() => {
      if (!this.started) return
      const map = room.collabState()
      const handler = (
        _events: unknown,
        tx: { origin: unknown },
      ) => {
        if (tx.origin === LOCAL_ORIGIN) return
        /**
         * Read every key rather than one blob (22.22). Records this
         * session wrote itself are skipped by value, which is what stops
         * the write below from being read straight back as remote news.
         */
        const entries: [string, unknown][] = []
        const written = this.lastCrdtKeys.get(projectId) ?? new Map()
        let news = false
        map.forEach((value, key) => {
          entries.push([key, value])
          if (written.get(key) !== value) news = true
        })
        if (!news) return
        for (const [key, value] of entries) {
          if (typeof value === 'string') written.set(key, value)
        }
        this.lastCrdtKeys.set(projectId, written)
        const payload = readState(entries)
        if (isEmptyState(payload)) return
        this.applyRemoteState({
          type: 'collab-state',
          projectId,
          senderId: `crdt:${SESSION_ID}`,
          at: Date.now(),
          payload,
        })
      }
      map.observe(handler as Parameters<typeof map.observe>[0])
      this.offCrdtState = () => map.unobserve(handler as Parameters<typeof map.observe>[0])
      // adopt state that synced while we were away
      handler(undefined, { origin: null })
    })
  }

  /**
   * Mirror the merged local state into the project's collab CRDT doc, one
   * key per record (22.22).
   *
   * Only the records that changed are written, so two peers editing two
   * different members touch two different keys and Yjs has nothing to
   * resolve — which is the whole point. Writing the lot every time would
   * put every record into every concurrent write and bring the blob race
   * back one key at a time.
   *
   * The legacy `state` key is still written alongside, for one release, so
   * a peer on an older build keeps seeing membership changes. It is the
   * only key here that can still lose a concurrent write, and losing it
   * costs nothing a per-record key does not already carry.
   */
  private writeCrdtState(projectId: string): void {
    const room = yjsManager.room(projectId)
    const state = this.localState(projectId)
    const desired = keysFor(state)
    desired.set(LEGACY_STATE_KEY, JSON.stringify(state))

    const written = this.lastCrdtKeys.get(projectId) ?? new Map<string, string>()
    const changed = [...desired].filter(([key, value]) => written.get(key) !== value)
    if (!changed.length) return
    for (const [key, value] of changed) written.set(key, value)
    this.lastCrdtKeys.set(projectId, written)

    const map = room.collabState()
    room.transactCollab(() => {
      for (const [key, value] of changed) map.set(key, value)
    })
  }

  /** Providers currently running (settings UI shows their capabilities). */
  activeProviders(): CollaborationProvider[] {
    return this.providers
  }

  on(type: CollabMessageType, handler: Handler): () => void {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set())
    this.handlers.get(type)!.add(handler)
    return () => this.handlers.get(type)?.delete(handler)
  }

  send(type: CollabMessageType, projectId: string, payload: unknown): void {
    const msg: CollabMessage = {
      type,
      projectId,
      senderId: SESSION_ID,
      at: Date.now(),
      payload,
    }
    for (const p of this.providers) p.send(msg)
  }

  private dispatch(msg: CollabMessage): void {
    const set = this.handlers.get(msg.type)
    if (!set) return
    for (const h of set) {
      try {
        h(msg)
      } catch (err) {
        console.error('[collab] handler failed', msg.type, err)
      }
    }
  }

  /* ---------------- durable state ---------------- */

  private localState(projectId: string): CollabStateSlice {
    const s = useCollabStore.getState()
    return {
      members: s.members[projectId] ?? [],
      invites: s.invites[projectId] ?? [],
      // tombstones travel with the live threads, so a deletion propagates
      comments: [...(s.comments[projectId] ?? []), ...(s.deletedComments[projectId] ?? [])],
      activity: s.activity[projectId] ?? [],
      versions: s.versions[projectId] ?? [],
    }
  }

  /**
   * Called by every service after it mutates durable collab state:
   * fans the fresh state out to other tabs, mirrors it into the collab
   * CRDT doc (durable + cross-device) and marks Drive dirty.
   */
  broadcastState(projectId: string): void {
    this.send('collab-state', projectId, this.localState(projectId))
    this.writeCrdtState(projectId)
  }

  /**
   * The server rewrote an ACL and said whose (22.15).
   *
   * The frame arrives on the collab room with `senderId: 'server'`, which
   * is why the transport's echo guard lets it through. It is acted on only
   * when it names *this* browser's address: everybody else's role change is
   * already carried by the durable member list, and reacting to it here
   * would tear down a session over somebody else's business.
   *
   * What happens next is deliberately the same thing that happens when the
   * owner removes you while you are away: your row goes to `removed`, so
   * `roleInProject` stops answering with a role and every read-only gate in
   * the app closes at once. The addition is that the reason is recorded, so
   * the screen can say "your access was removed" instead of showing a
   * project that has quietly stopped saving.
   *
   * The realtime socket is not torn down from here. The server has already
   * revoked the token; a client that tore itself down would be doing the
   * enforcement's job badly, and one that did not would still be refused.
   */
  private applyAccessChange(msg: CollabMessage): void {
    if (msg.senderId !== 'server') return
    const payload = msg.payload as AccessChangedPayload | null
    if (!payload || typeof payload.email !== 'string') return
    const me = currentIdentity()
    if (!sameAddress(payload.email, me.email)) return

    const projectId = msg.projectId
    const s = useCollabStore.getState()
    s.noteAccessChange(projectId, payload.role)

    const members = s.members[projectId] ?? []
    const mine = members.find(
      (m) => m.userId === me.userId || sameAddress(m.email, me.email),
    )
    if (!mine) return
    // A named role is a grant, so it restores the row as well as setting
    // it: the server has just said you are a member, and leaving a stale
    // `removed` behind would keep the app locked against its own authority.
    const next =
      payload.role === null
        ? { ...mine, status: 'removed' as const, updatedAt: Date.now() }
        : {
            ...mine,
            role: payload.role,
            status: 'active' as const,
            updatedAt: Date.now(),
          }
    if (next.status === mine.status && next.role === mine.role) return
    s.setMembers(
      projectId,
      members.map((m) => (m === mine ? next : m)),
    )
  }

  private applyRemoteState(msg: CollabMessage): void {
    const remote = msg.payload as Partial<CollabStateSlice> | null
    if (!remote) return
    const projectId = msg.projectId
    const merged = mergeCollabState(this.localState(projectId), remote)
    const s = useCollabStore.getState()
    s.setMembers(projectId, merged.members)
    s.setInvites(projectId, merged.invites)
    s.setComments(
      projectId,
      merged.comments.filter((t) => !t.deletedAt),
    )
    s.setDeletedComments(
      projectId,
      merged.comments.filter((t) => t.deletedAt),
    )
    s.setActivity(projectId, merged.activity)
    s.setVersions(projectId, merged.versions)
    // push the merged superset back to the CRDT: deterministic merging
    // makes this converge (identical json stops the echo) and peers that
    // only saw part of the state pick up the rest
    this.writeCrdtState(projectId)
  }
}

/** App-wide singleton; started once from App. */
export const collabHub = new CollabHub()

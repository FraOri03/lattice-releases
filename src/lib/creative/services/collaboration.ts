import * as Y from 'yjs'
import type { Rect } from '../object/bounds'
import type { Point } from '../object/transform'
import { fit, type Viewport } from '../shell/viewport'

/**
 * Collaboration on a creative document (26.13) — the Core's half.
 *
 * `serviceMatrix.ts` records the decision: collaboration is **shared**,
 * presence, awareness and co-editing "on the existing Liveblocks and Yjs
 * stack". So nothing here is a transport. This module is the shape an
 * environment binds to, and the app supplies the implementation over what it
 * already runs — the project's CRDT room, its IndexedDB cache, its cross-tab
 * relay, its Liveblocks attachment, its presence heartbeat and its comment
 * service (`lib/crdt/creativeDocs.ts`). An environment never imports those:
 * it asks for a {@link CreativeSyncProvider} and a {@link CreativePresenceChannel},
 * and a test hands it an in-memory pair instead.
 *
 * ## A creative document is a subdocument of its project's room
 *
 * Every project already has one Yjs content document, synced by every
 * transport the app has. A creative document's shared state lives *under* it,
 * as a Yjs subdocument: the project's other surfaces load a reference to it
 * and never its geometry, and a drawing is loaded when it is opened and
 * released when it is closed. That is what keeps a 50,000-path drawing — tens
 * of megabytes of CRDT state — out of the memory of somebody looking at a
 * board, and it is the split `ProjectRoom` anticipated ("the maps are ready to
 * be split into independently loaded subdocuments"). Being in the same room,
 * it is under the same server-enforced ACL: no creative-specific permission
 * exists anywhere.
 *
 * ## Honest status
 *
 * {@link CollaborationStatus} says what actually carries a change made here
 * right now — the backend, this browser's other tabs only, or nothing until
 * the connection comes back, with the count of changes waiting. Realtime is
 * configuration-gated and alpha in this app (`docs/limitations.md`); a
 * creative document degrades exactly as the rest of the app does, and says so.
 */

/** What carries a change made here to other people, right now. */
export type CollaborationState =
  /** The realtime backend is attached and in sync: collaborators see changes as they happen. */
  | 'live'
  /** Connecting, or reconnecting after a drop. Changes wait here meanwhile. */
  | 'connecting'
  /** The backend was attached and the connection is gone. Changes wait here. */
  | 'offline'
  /** No backend in this build: this browser's other tabs see changes, nobody else does until the document syncs. */
  | 'this-browser'
  /** A backend exists and this person is not signed in to it. */
  | 'signed-out'
  /** The backend refused this person for this project. */
  | 'refused'
  /**
   * A drawing too large to join the shared state for nobody (26.14): joining
   * decodes it all on the main thread, seconds at the 25.7 target. It joins
   * when someone else opens it, and what was done meanwhile is brought in.
   */
  | 'standby'
  | 'error'

export interface CollaborationStatus {
  state: CollaborationState
  /** Changes made here that the backend has not acknowledged. */
  pending: number
  /** The backend's own words, when it gave any. */
  detail: string | null
}

/** A creative document's shared state, loaded. */
export interface CreativeSyncHandle {
  readonly documentId: string
  /** The shared state. Replaced only through {@link onReplaced}. */
  readonly doc: Y.Doc
  /**
   * Resolves `true` once the realtime backend has handed over what it holds
   * for this document, `false` when no backend is attached or `timeoutMs`
   * passed first — the caller decides what a late arrival means.
   */
  whenSynced(timeoutMs: number): Promise<boolean>
  /**
   * Two clients created the shared state at the same moment and the other's
   * won: the document is the same, its `Y.Doc` is not. Bind to the new one.
   */
  onReplaced(fn: (doc: Y.Doc) => void): () => void
  /** This client is done with the document: release what it holds. */
  release(): void
}

export interface CreativeSyncProvider {
  /** Load a creative document's shared state — local persistence first, then whatever the backend holds. */
  open(projectId: string, documentId: string): Promise<CreativeSyncHandle>
  status(projectId: string): CollaborationStatus
  /** This person may look and not change: what they do here is theirs alone. Absent: they may. */
  readOnly?(projectId: string): boolean
  subscribe(fn: () => void): () => void
}

let syncProvider: CreativeSyncProvider | null = null
const syncListeners = new Set<() => void>()

/** The app's provider — `null` until it registers, and in a test that registers none. */
export function creativeSync(): CreativeSyncProvider | null {
  return syncProvider
}

export function setCreativeSync(provider: CreativeSyncProvider | null): void {
  syncProvider = provider
  for (const fn of [...syncListeners]) fn()
}

/** Be told when the provider is registered — a document opened before can bind then. */
export function onCreativeSyncChanged(fn: () => void): () => void {
  syncListeners.add(fn)
  return () => syncListeners.delete(fn)
}

/* ------------------------------------------------------------------ */
/* State vectors, as stored                                            */
/* ------------------------------------------------------------------ */

function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  return btoa(s)
}

function fromBase64(text: string): Uint8Array {
  const s = atob(text)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

/** A document's state vector, as the envelope stores it at a save. */
export function stateVectorOf(doc: Y.Doc): string {
  return toBase64(Y.encodeStateVector(doc))
}

/** The state vector of work no shared state has: a copy saved from it is {@link hasSeen} by none. */
export function unseenVector(): string {
  return toBase64(Y.encodeStateVector(new Map([[new Y.Doc().clientID, 1]])))
}

/**
 * Has `doc` seen everything the stored state vector had seen? True means a
 * document saved from that state holds nothing the shared state lacks — the
 * question a document asks of its shared state when it binds, so that work
 * saved on a device realtime never reached is written in rather than lost.
 */
export function hasSeen(doc: Y.Doc, stored: string): boolean {
  let seen: Map<number, number>
  try {
    seen = Y.decodeStateVector(fromBase64(stored))
  } catch {
    return false
  }
  const now = Y.decodeStateVector(Y.encodeStateVector(doc))
  for (const [client, clock] of seen) if ((now.get(client) ?? 0) < clock) return false
  return true
}

/* ------------------------------------------------------------------ */
/* Presence                                                            */
/* ------------------------------------------------------------------ */

/** The most object ids one person's selection announces; past it, the count and the bounds say the rest. */
export const PRESENCE_SELECTION_CAP = 200

/**
 * What one person shows the others about a creative document: what they have
 * selected, where their pointer is, what they are looking at. Transient —
 * never stored, never part of the document.
 */
export interface CreativePresence {
  modeId: string
  documentId: string
  /** Up to {@link PRESENCE_SELECTION_CAP} ids. */
  selection: string[]
  /** How many objects are selected, which may be more than `selection` holds. */
  selectionCount: number
  /** The selection's bounds in document space, when anything is selected. */
  selectionBounds?: Rect
  cursor?: Point
  /** What they see: the document-space rectangle of their view. */
  view?: Rect
}

/** Another person in a creative document, as the canvas and the people list draw them. */
export interface CreativePeer {
  sessionId: string
  userId: string
  name: string
  /** Up to two letters, for the label that names them without colour. */
  initials: string
  color: string
  presence: CreativePresence
}

/**
 * Presence, as the app carries it — the project's presence heartbeat, which
 * every transport already delivers. One record per session.
 */
export interface CreativePresenceChannel {
  /** Announce this session's presence in a document, or `null` on leaving it. */
  publish(presence: CreativePresence | null): void
  /** Everybody else currently in the project, this session excluded. */
  peers(): CreativePeer[]
  subscribe(fn: () => void): () => void
}

let presenceChannel: CreativePresenceChannel | null = null

export function creativePresence(): CreativePresenceChannel | null {
  return presenceChannel
}

export function setCreativePresence(channel: CreativePresenceChannel | null): void {
  presenceChannel = channel
}

export function initialsOf(name: string): string {
  const words = name.trim().split(/[\s._@-]+/).filter(Boolean)
  if (!words.length) return '?'
  const letters = words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[words.length - 1][0]
  return letters.toUpperCase()
}

/** The people in one document, by name, so the list and the canvas agree on the order. */
export function peersIn(peers: readonly CreativePeer[], documentId: string): CreativePeer[] {
  return peers.filter((p) => p.presence.documentId === documentId).sort((a, b) => a.name.localeCompare(b.name) || a.sessionId.localeCompare(b.sessionId))
}

/**
 * Following somebody: this view fitted to what theirs shows, so everything
 * they see is visible here whatever the two windows' shapes. `null` when they
 * have not said what they see.
 */
export function followView(viewport: Viewport, peer: CreativePeer): Viewport | null {
  const view = peer.presence.view
  if (!view || !(view.width > 0) || !(view.height > 0)) return null
  return fit({ ...viewport, rotation: 0 }, view, 0)
}

/** Selection presence from a selection: capped ids, the full count, the bounds. */
export function selectionPresence(ids: readonly string[], bounds: Rect | null): Pick<CreativePresence, 'selection' | 'selectionCount' | 'selectionBounds'> {
  return {
    selection: ids.slice(0, PRESENCE_SELECTION_CAP),
    selectionCount: ids.length,
    ...(bounds && ids.length ? { selectionBounds: bounds } : {}),
  }
}

/* ------------------------------------------------------------------ */
/* An in-memory network                                                */
/* ------------------------------------------------------------------ */

/**
 * Clients sharing documents in one process: the transports, minus the
 * network. Each client holds its own `Y.Doc` per document, exactly as two
 * browsers would; an online client's updates reach every other online
 * client's copy, and coming back online exchanges state vectors — which is
 * how the real providers reconcile, so the offline tests exercise the merge
 * rather than a shortcut around it.
 */
export interface MemorySyncClient extends CreativeSyncProvider {
  readonly name: string
  online: boolean
  setOnline(online: boolean): void
  /** The client's copy of a document, if it has opened it. */
  docOf(documentId: string): Y.Doc | undefined
}

export interface MemorySyncNetwork {
  client(name: string): MemorySyncClient
  presence(client: MemorySyncClient, identity: { userId: string; name: string; color?: string }): CreativePresenceChannel
}

export function memorySyncNetwork(): MemorySyncNetwork {
  const clients: MemoryClient[] = []
  const presences = new Map<string, { client: MemorySyncClient; peer: CreativePeer | null; listeners: Set<() => void> }>()

  class MemoryClient implements MemorySyncClient {
    online = true
    private readonly docs = new Map<string, Y.Doc>()
    private readonly pending = new Map<string, number>()
    private readonly listeners = new Set<() => void>()
    constructor(readonly name: string) {}

    docOf(documentId: string): Y.Doc | undefined {
      return this.docs.get(documentId)
    }

    async open(_projectId: string, documentId: string): Promise<CreativeSyncHandle> {
      let doc = this.docs.get(documentId)
      if (!doc) {
        doc = new Y.Doc()
        this.docs.set(documentId, doc)
        const own = doc
        doc.on('update', (update: Uint8Array, origin: unknown) => {
          if (origin === network) return
          if (!this.online) {
            this.pending.set(documentId, (this.pending.get(documentId) ?? 0) + 1)
            this.notify()
            return
          }
          for (const other of clients) {
            if (other === this || !other.online) continue
            const theirs = other.docs.get(documentId)
            if (theirs) Y.applyUpdate(theirs, update, network)
          }
          void own
        })
        // a late opener catches up with whoever is online
        if (this.online) this.exchange(documentId)
      }
      const opened = doc
      return {
        documentId,
        doc: opened,
        whenSynced: async () => this.online,
        onReplaced: () => () => {},
        release: () => {},
      }
    }

    private exchange(documentId: string): void {
      const mine = this.docs.get(documentId)
      if (!mine) return
      for (const other of clients) {
        if (other === this || !other.online) continue
        const theirs = other.docs.get(documentId)
        if (!theirs) continue
        Y.applyUpdate(mine, Y.encodeStateAsUpdate(theirs, Y.encodeStateVector(mine)), network)
        Y.applyUpdate(theirs, Y.encodeStateAsUpdate(mine, Y.encodeStateVector(theirs)), network)
      }
    }

    setOnline(online: boolean): void {
      if (this.online === online) return
      this.online = online
      if (online) {
        for (const id of this.docs.keys()) this.exchange(id)
        this.pending.clear()
      }
      this.notify()
      for (const p of presences.values()) for (const fn of p.listeners) fn()
    }

    status(): CollaborationStatus {
      let pending = 0
      for (const n of this.pending.values()) pending += n
      return { state: this.online ? 'live' : 'offline', pending, detail: null }
    }

    subscribe(fn: () => void): () => void {
      this.listeners.add(fn)
      return () => this.listeners.delete(fn)
    }

    private notify(): void {
      for (const fn of [...this.listeners]) fn()
    }
  }

  const network = {}

  return {
    client(name) {
      const c = new MemoryClient(name)
      clients.push(c)
      return c
    },
    presence(client, identity) {
      const sessionId = `${client.name}-session`
      const entry = { client, peer: null as CreativePeer | null, listeners: new Set<() => void>() }
      presences.set(sessionId, entry)
      const others = () => [...presences.entries()].filter(([id, e]) => id !== sessionId && e.peer && e.client.online && client.online).map(([, e]) => e.peer!)
      return {
        publish(presence) {
          entry.peer = presence
            ? { sessionId, userId: identity.userId, name: identity.name, initials: initialsOf(identity.name), color: identity.color ?? '#3e63dd', presence }
            : null
          for (const [id, e] of presences) if (id !== sessionId) for (const fn of [...e.listeners]) fn()
        },
        peers: others,
        subscribe(fn) {
          entry.listeners.add(fn)
          return () => entry.listeners.delete(fn)
        },
      }
    },
  }
}

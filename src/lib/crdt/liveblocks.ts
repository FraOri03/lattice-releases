import { createClient, type Client, type Room } from '@liveblocks/client'
import { LiveblocksYjsProvider } from '@liveblocks/yjs'
import type { CollabMessage, CollabRole, PresencePeer } from '@/types/collab'
import { authService } from '@/lib/auth/AuthService'
import { tokenStateDetail } from '@/lib/auth/tokenStateCopy'
import { sessionClient } from '@/lib/auth/sessionClient'
import { LEGACY_STARTER_ID, STARTER_ID_KEY, validStarterId } from '@/lib/storage/starterRekey'
import { vaultKey } from '@/lib/storage/vaultScope'
import { env } from '@/lib/env'
import { SESSION_ID } from '@/lib/collab/CollaborationProvider'
import { claimOf } from '@/lib/collab/claimStore'
import { collabRoomId, contentRoomId } from '@/lib/collab/roleAccess'
import type { AttachmentCallbacks, RealtimeAttachment } from './YjsManager'
import { letGo } from './letGo'
import type { ProjectRoom } from './ProjectRoom'
import type { RoomFiles } from './roomFiles'

/**
 * Liveblocks transport for a ProjectRoom — loaded lazily so the realtime
 * SDK never weighs down the base bundle.
 *
 * Two Liveblocks rooms per project (content + collab, see roleAccess.ts).
 * Both carry a Yjs doc via LiveblocksYjsProvider; the content room also
 * carries presence (every role may write presence) and the collab room
 * carries CollabMessage broadcast frames (locks, durable-state fan-out).
 *
 * Authentication is delegated to /api/realtime/auth. From 17.2 the caller
 * is identified by the Lattice session cookie, with the Google token kept
 * as a fallback for a browser that has not exchanged one yet; either way
 * the endpoint decides the role from the project's room ACL, and Liveblocks
 * enforces the resulting scopes on every websocket operation — a tampered
 * client cannot exceed its role.
 */

let client: Client | null = null
/** The attached content provider — what a creative document asks whether its subdocument has synced (26.13). */
interface Joined {
  projectId: string
  provider: LiveblocksYjsProvider
  room: Room
  files: Promise<RoomFiles> | null
}

/**
 * The rooms joined and not left, oldest first (45.1). More than one for a moment:
 * a session that settles in the middle of joining starts it again, and the one
 * given up can finish after the one kept. A single "the current one" was then
 * cleared by the one given up, and every subdocument waited for nothing.
 */
const joined: Joined[] = []
const joinedNow = (): Joined | null => joined[joined.length - 1] ?? null

/** The files of the project's room (45.1), opened the first time a document asks for them. */
export function roomFiles(projectId: string): Promise<RoomFiles> | null {
  const now = joinedNow()
  if (!now || now.projectId !== projectId) return null
  now.files ??= import('./roomFiles').then(({ RoomFiles }) => RoomFiles.open(now.room, (file, part) => filePart(projectId, file, part)))
  now.files.catch(() => (now.files = null))
  return now.files
}

/**
 * Resolves once the backend has answered for a loaded subdocument — a
 * creative document's shared state (26.13) — or `false` after `timeoutMs`.
 */
export function whenSubdocSynced(guid: string, timeoutMs: number): Promise<boolean> {
  const provider = joinedNow()?.provider
  if (!provider) return Promise.resolve(false)
  const started = Date.now()
  return new Promise((resolve) => {
    const check = () => {
      if (!joined.some((j) => j.provider === provider)) return resolve(false)
      if (provider.subdocHandlers.get(guid)?.synced) return resolve(true)
      if (Date.now() - started >= timeoutMs) return resolve(false)
      setTimeout(check, 50)
    }
    check()
  })
}

/**
 * The Google token every realtime call is authenticated with.
 *
 * A missing token is reported for what it actually is, in the words every
 * other surface uses for the same condition (22.5). This used to infer the
 * state from `needsReauth()` and phrase it for itself, which is how the
 * sync chip and the realtime chip came to describe one situation in two
 * sentences.
 */
async function requireGoogleToken(): Promise<string> {
  const token = await authService.getAccessToken()
  if (token) return token
  throw new Error(tokenStateDetail(authService.tokenState()))
}

function getClient(): Client {
  if (client) return client
  const baseUrl = import.meta.env.VITE_LIVEBLOCKS_BASE_URL as string | undefined
  client = createClient({
    // `npx liveblocks dev` in place of the service, for the two-person tests (45.1)
    ...(baseUrl ? { baseUrl } : {}),
    authEndpoint: async (roomId?: string) => {
      const res = await sessionClient.post(
        env.realtimeAuthUrl,
        { room: roomId },
        requireGoogleToken,
      )
      const body = (await res.json().catch(() => null)) as
        | { token?: string; error?: string }
        | null
      if (!res.ok || !body?.token) {
        throw new Error(body?.error ?? `Realtime auth failed (HTTP ${res.status})`)
      }
      return { token: body.token }
    },
  })
  return client
}

/** Ask the server to create/refresh this project's rooms and report our role. */
async function ensureServerRooms(
  projectId: string,
  projectName: string,
): Promise<CollabRole> {
  const res = await sessionClient.post(
    env.realtimeRoomsUrl,
    { action: 'ensure', projectId, projectName, claim: claimOf(projectId) },
    requireGoogleToken,
  )
  const body = (await res.json().catch(() => null)) as
    | { role?: CollabRole; error?: string; refusal?: string; starterId?: string }
    | null
  if (body?.refusal === 'starter-id' && projectId === LEGACY_STARTER_ID && validStarterId(body.starterId)) {
    // written down for the next load, which is when the vault can be changed
    localStorage.setItem(vaultKey(STARTER_ID_KEY), body.starterId)
  }
  if (res.status === 403) {
    throw new Error(body?.error ?? 'You are not a member of this project (server check).')
  }
  if (!res.ok || !body?.role) {
    throw new Error(body?.error ?? `Realtime room setup failed (HTTP ${res.status})`)
  }
  return body.role
}

/** Part of a file of the room, by way of the app's own server. */
async function filePart(projectId: string, file: string, part: number): Promise<Blob | null> {
  const res = await sessionClient.post(env.realtimeRoomsUrl, { action: 'file', projectId, file, part }, requireGoogleToken)
  const body = (res.ok ? await res.json().catch(() => null) : null) as { data?: string } | null
  return typeof body?.data === 'string' ? new Blob([Uint8Array.from(atob(body.data), (c) => c.charCodeAt(0))]) : null
}

export async function attachLiveblocks(
  projectRoom: ProjectRoom,
  cb: AttachmentCallbacks,
): Promise<RealtimeAttachment | null> {
  const { projectId } = projectRoom
  const projectName = `Project ${projectId}`

  // 1. server-side room + ACL bootstrap (throws on 403/unconfigured)
  const role = await ensureServerRooms(projectId, projectName)
  // another project was opened, or joining started again, while the server answered
  if (!cb.wanted()) return null
  cb.onServerRole(role)

  // 2. join both rooms
  const lb = getClient()
  const content = lb.enterRoom(contentRoomId(projectId))
  const collab = lb.enterRoom(collabRoomId(projectId))
  const unsubscribers: (() => void)[] = []

  // 3. Yjs sync on both docs
  const contentProvider = new LiveblocksYjsProvider(content.room, projectRoom.content)
  const collabProvider = new LiveblocksYjsProvider(collab.room, projectRoom.collab)
  cb.registerRemoteOrigin(contentProvider)
  cb.registerRemoteOrigin(collabProvider)
  // the providers apply the server's updates with this origin, not themselves
  cb.registerRemoteOrigin('backend')
  const here: Joined = { projectId, provider: contentProvider, room: content.room, files: null }
  joined.push(here)
  // creative documents opened before the attachment (26.13): the provider only
  // picks up a subdocument as it loads, so the ones already loaded are announced
  const loadedSubdocs = [...projectRoom.content.subdocs].filter((d) => d.shouldLoad)
  if (loadedSubdocs.length) {
    projectRoom.content.emit('subdocs', [{ loaded: new Set(loadedSubdocs), added: new Set(), removed: new Set() }, projectRoom.content, null as never])
  }

  let contentSynced = false
  let collabSynced = false
  const refreshSynced = () => {
    if (contentSynced && collabSynced) cb.onSynced()
    else cb.onUnsynced()
  }
  const onContentSync = (synced: boolean) => {
    contentSynced = synced
    refreshSynced()
  }
  const onCollabSync = (synced: boolean) => {
    collabSynced = synced
    refreshSynced()
  }
  contentProvider.on('sync', onContentSync)
  collabProvider.on('sync', onCollabSync)

  // 4. connection state → honest UI status
  const room = content.room
  unsubscribers.push(
    room.subscribe('status', (status) => {
      switch (status) {
        case 'connected':
          cb.onStatus('connected')
          break
        case 'connecting':
          cb.onStatus('connecting')
          break
        case 'reconnecting':
          cb.onStatus(navigator.onLine ? 'reconnecting' : 'offline')
          break
        case 'disconnected':
          cb.onStatus('offline', 'Realtime connection lost.')
          break
        default:
          break
      }
    }),
    room.subscribe('lost-connection', (event) => {
      if (event === 'lost') cb.onStatus('reconnecting', 'Reconnecting…')
      if (event === 'failed')
        cb.onStatus('offline', 'Could not reach the realtime backend.')
      if (event === 'restored') cb.onStatus('connected')
    }),
  )

  const peerOf = (presence: unknown): PresencePeer | null => {
    const peer = (presence as { peer?: PresencePeer } | null)?.peer
    return peer && typeof peer.sessionId === 'string' ? peer : null
  }

  // 5. presence: others' peer states → CollabMessage 'presence' frames
  unsubscribers.push(
    room.subscribe('others', (others, event) => {
      if (event.type === 'leave') {
        const peer = peerOf(event.user.presence)
        if (peer) {
          cb.onMessage({
            type: 'presence-bye',
            projectId,
            senderId: peer.sessionId,
            at: Date.now(),
            payload: { sessionId: peer.sessionId },
          })
        }
        return
      }
      const users =
        event.type === 'reset' ? [...others] : 'user' in event ? [event.user] : []
      for (const u of users) {
        const peer = peerOf(u.presence)
        if (peer && peer.sessionId !== SESSION_ID) {
          cb.onMessage({
            type: 'presence',
            projectId,
            senderId: peer.sessionId,
            at: Date.now(),
            payload: peer,
          })
        }
      }
    }),
  )

  // 6. CollabMessage broadcast frames (locks, collab-state, board fallback)
  const collabRoom = collab.room
  unsubscribers.push(
    collabRoom.subscribe('event', ({ event }) => {
      const msg = event as unknown as CollabMessage
      if (msg?.type && msg.senderId && msg.senderId !== SESSION_ID) {
        cb.onMessage(msg)
      }
    }),
  )

  return {
    send(msg: CollabMessage): void {
      try {
        collabRoom.broadcastEvent(JSON.parse(JSON.stringify(msg)))
      } catch {
        // read-only roles can't broadcast; server enforcement is the point
      }
    },
    updatePresence(peer: PresencePeer): void {
      try {
        room.updatePresence({ peer: JSON.parse(JSON.stringify(peer)) })
      } catch {
        // presence rejected — never crash the caller
      }
    },
    contentAwareness(): unknown {
      return contentProvider.awareness
    },
    detach(): void {
      contentProvider.off('sync', onContentSync)
      collabProvider.off('sync', onCollabSync)
      for (const u of unsubscribers) u()
      if (joined.includes(here)) joined.splice(joined.indexOf(here), 1)
      void here.files?.then((f) => f.close(), () => undefined)
      letGo(contentProvider)
      letGo(collabProvider)
      content.leave()
      collab.leave()
      cb.onStatus('inactive')
    },
  }
}

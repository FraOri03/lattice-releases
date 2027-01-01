import type { StorageProvider } from '@/lib/storage/StorageProvider'
import { carryOver, changedKeys, type Records } from '../../../services/sharedRecords'
import { SharedDocument } from '../../../services/sharedDocument'
import { creativePresence, peersIn, type CollaborationStatus, type CreativePeer } from '../../../services/collaboration'
import { applyForgePatch, type ForgePatch } from '../model/patch'
import { buildForge, FORGE_RECORDS, flattenForge, tileBlobKey, tilesIn } from '../model/shared'
import { FORGE_MODE_ID, type ForgeLayer, type ForgePayload } from '../model/types'
import { parseTileId } from '../raster/tiles'
import { encodeTile, type TileStore } from '../raster/tileStore'

/**
 * The image open in the editor, shared (45.1): Forge's side of
 * `SharedDocument`. The editor says what is on screen and shows what arrives;
 * pixels are read from its tiles, and kept where its own are.
 */
export interface SharedImage {
  /** The document may have changed, or a gesture may have ended. */
  notice(): void
  /** What the shared state has seen, for the envelope a save writes. */
  readonly doc: SharedDocument<ForgePayload>['doc']
  readonly arriving: number
  /** Who else has the image open. */
  readonly peers: readonly CreativePeer[]
  /** Whether this person is at the image, for the others to see: not while its environment is hidden. */
  present(here: boolean): void
  release(): void
}

export interface SharedImageHost {
  projectId: string
  documentId: string
  store: TileStore
  storage: StorageProvider | null
  current(): ForgePayload | null
  take(next: ForgePayload): void
  onStatus(status: CollaborationStatus): void
  onPeers(): void
}

export function shareImage(host: SharedImageHost, opened: ForgePayload, seen?: string): SharedImage {
  const { store, storage, documentId } = host
  const key = (id: string) => tileBlobKey(documentId, id)
  let last: ForgePayload | null = opened
  const shared = new SharedDocument<ForgePayload>(
    {
      projectId: host.projectId,
      documentId,
      name: FORGE_RECORDS,
      current: host.current,
      flatten: flattenForge,
      build: buildForge,
      take: (next) => {
        last = next
        host.take(next)
      },
      onStatus: host.onStatus,
      letsGo: true,
      contentOf: tilesIn,
      has: async (id) => {
        if (store.isReady(id)) return true
        if (!(await storage?.getBlob(key(id)))) return false
        store.arrived(id)
        return true
      },
      async local(id) {
        const info = parseTileId(id)
        const pixels = store.isReady(id) ? store.pixels(id) : null
        if (info && pixels) return encodeTile(pixels, info.depth, info.channels)
        return (await storage?.getBlob(key(id))) ?? null
      },
      async keep(id, blob) {
        await storage?.putBlob(key(id), blob)
        store.arrived(id)
      },
    },
    opened,
    seen,
  )
  let busy = false
  const channel = creativePresence()
  let peers: CreativePeer[] = []
  let shown = true
  const say = () => {
    const now = shown ? host.current() : null
    // while a gesture decides, what was last said stands
    if (shown && !now) return
    const id = now?.activeLayerId
    channel?.publish(now ? { modeId: FORGE_MODE_ID, documentId, selection: id ? [id] : [], selectionCount: id ? 1 : 0 } : null)
  }
  const look = () => {
    const next = channel ? peersIn(channel.peers(), documentId) : []
    if (next.map((p) => p.sessionId + p.name).join() === peers.map((p) => p.sessionId + p.name).join()) return
    peers = next
    host.onPeers()
  }
  const offPeers = channel?.subscribe(look)
  say()
  look()
  void shared.start().catch(() => undefined)
  return {
    notice() {
      const now = host.current()
      if (!now) busy = true
      else if (now !== last || busy) {
        busy = false
        if (now.activeLayerId !== last?.activeLayerId) say()
        last = now
        shared.changed()
      }
    },
    get doc() {
      return shared.doc
    },
    get arriving() {
      return shared.arriving
    },
    get peers() {
      return peers
    },
    present(here) {
      shown = here
      say()
    },
    release() {
      offPeers?.()
      channel?.publish(null)
      shared.release()
    },
  }
}

/**
 * An undo step on an image others change too. A step holds whole layers, before
 * and after; put back whole, it would take back what somebody else did to them
 * since. Only what the step changed is changed back.
 */
export function applyShared(payload: ForgePayload, patch: ForgePatch): ForgePayload {
  if (patch.op === 'batch') return patch.patches.reduce(applyShared, payload)
  let from: Records
  let to: Records
  if (patch.op === 'update') {
    const of = (layers: readonly ForgeLayer[]) => flattenForge({ ...payload, tree: { ...payload.tree, objects: Object.fromEntries(layers.map((l) => [l.id, l])) } })
    // a layer somebody deleted stays deleted
    from = of(patch.before.filter((l) => payload.tree.objects[l.id]))
    to = of(patch.after.filter((l) => payload.tree.objects[l.id]))
  } else if (patch.op === 'replace') {
    from = flattenForge(patch.before)
    to = flattenForge(patch.after)
  } else return applyForgePatch(payload, patch)
  const now = flattenForge(payload)
  const next = carryOver(now, from, to)
  const built = buildForge(next, payload, new Set(changedKeys(now, next)))
  if (!built) return applyForgePatch(payload, patch)
  return patch.op === 'replace' ? { ...built, selection: patch.after.selection, activeLayerId: patch.after.activeLayerId } : built
}

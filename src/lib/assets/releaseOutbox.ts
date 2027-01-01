import { detached } from '@/lib/async/detached'
import type { AssetDoc } from '@/types/model'
import { vaultLocal } from '@/lib/storage/vaultLocal'
import { vaultKey } from '@/lib/storage/vaultScope'

/**
 * Releases the bucket has not heard yet (27.3.8, #570).
 *
 * A purge is local and immediate; telling the server is neither. The tab can
 * close, the connection can drop, the session can be out of date. A release
 * that was lost on the way would leave its object held for ever by an asset
 * that no longer exists, and nothing could ever infer otherwise, since the
 * server does not read vaults. So a release is written down here first,
 * synchronously, and sent when there is a chance: at once, when the
 * connection comes back, and when somebody signs in. It is crossed off only
 * when the server has answered, or has refused it for a reason no later try
 * could change.
 *
 * Eager and small on purpose: it is what a purge calls. The network half,
 * `remoteCopy.ts`, is loaded only when there is something to send.
 */

const KEY = vaultKey('lattice-storage-releases')

export type PendingRelease =
  /** An asset purged from the trash lets go of its copy. */
  | {
      readonly id: string
      readonly kind: 'asset'
      readonly projectId: string
      readonly key: string
      readonly assetId: string
      readonly at: number
    }
  /** A project deleted by its owner lets go of everything. Refused for anybody else. */
  | { readonly id: string; readonly kind: 'project'; readonly projectId: string; readonly at: number }

type Request = { kind: 'asset'; projectId: string; key: string; assetId: string } | { kind: 'project'; projectId: string }

function read(): PendingRelease[] {
  try {
    const raw = vaultLocal.getItem(KEY)
    const list = raw ? (JSON.parse(raw) as unknown) : []
    return Array.isArray(list) ? (list as PendingRelease[]) : []
  } catch {
    return []
  }
}

function write(list: readonly PendingRelease[]): void {
  try {
    if (list.length) vaultLocal.setItem(KEY, JSON.stringify(list))
    else vaultLocal.removeItem(KEY)
  } catch {
    // storage full or blocked: the release is sent now or not at all
  }
}

export function pendingReleases(): PendingRelease[] {
  return read()
}

/** Write a release down. The same release twice is one entry. */
export function queueRelease(request: Request, now = Date.now()): void {
  const id =
    request.kind === 'asset'
      ? `asset:${request.projectId}:${request.key}:${request.assetId}`
      : `project:${request.projectId}`
  const list = read()
  if (list.some((item) => item.id === id)) return
  write([...list, { ...request, id, at: now } as PendingRelease])
}

/** Cross a release off: answered, or refused for good. */
export function settleRelease(id: string): void {
  write(read().filter((item) => item.id !== id))
}

/** Send what is written down, if anything is. Never throws, and never waits. */
export function flushPendingReleases(): void {
  if (!read().length) return
  void import('./remoteCopy').then(({ flushReleases }) => flushReleases()).catch(detached('remoteCopy'))
}

/**
 * Whether this is the asset's own copy, under its project's `assets/` prefix:
 * the only kind of object an asset holds a reference to. The server checks
 * the key again, by its grammar.
 */
export function isOwnCopy(asset: Pick<AssetDoc, 'projectId' | 'remote'>): boolean {
  return !!asset.projectId && !!asset.remote?.objectKey.startsWith(`p/${asset.projectId}/assets/`)
}

/** A purged asset lets go of its copy, if it had one. */
export function releaseCopyOf(asset: Pick<AssetDoc, 'id' | 'projectId' | 'remote'>): void {
  if (!isOwnCopy(asset)) return
  queueRelease({ kind: 'asset', projectId: asset.projectId as string, key: asset.remote!.objectKey, assetId: asset.id })
  flushPendingReleases()
}

/**
 * A purged project lets go of everything it holds. Only an asset's copy needs
 * a release, since a job's objects are kept by their retention floors, so a
 * project with no copies asks nothing of the server.
 */
export function releaseProjectCopies(projectId: string, assets: readonly Pick<AssetDoc, 'projectId' | 'remote'>[]): void {
  if (!assets.some(isOwnCopy)) return
  queueRelease({ kind: 'project', projectId })
  flushPendingReleases()
}

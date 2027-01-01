import '@/lib/storage/onceShared'
import { toast } from '@/components/ui/Toaster'
import { detached } from '@/lib/async/detached'
import { remoteCopyMessages } from '@/lib/i18n/remoteCopyMessages'
import { storage } from '@/lib/storage/StorageProvider'
import {
  TransferError,
  downloadObject,
  releaseProjectStored,
  releaseStored,
  uploadObject,
} from '@/lib/storage/objectTransfer'
import { useStore } from '@/store/useStore'
import type { AssetRemote } from '@/types/model'
import type { AssetFacts, AssetFactsSource, MissingBytes } from './AssetRegistry'
import { isOwnCopy, pendingReleases, queueRelease, settleRelease } from './releaseOutbox'

/**
 * An asset's copy in the deployment's bucket (27.3.8, #570): fetched for a
 * device that does not have the bytes, stored for one that will need them,
 * and let go of when the asset or its project is deleted.
 *
 * Loaded only when one of those is happening, so the first load does not
 * carry it (`check:bundle`).
 *
 * ## Local first
 *
 * The vault is the primary copy and stays so. The bucket's copy is a source:
 * read only when the vault does not have the bytes, checked against the
 * digest the asset records, and then kept locally, so the next read never
 * leaves the device.
 *
 * ## Drive and the bucket
 *
 * Neither is canonical; the digest is. Drive is the user's own mirror, laid
 * out by asset id so a person can read the folder, and the sync engine pulls
 * from it in the background. The bucket is the project's copy, keyed by
 * digest, and fetched when an asset is drawn. Either copy is the file when
 * its SHA-256 is the one the asset records, and is refused when it is not.
 * The same digest is never stored twice in one project's part of the bucket:
 * the key is the digest, a second upload is answered "it is already there",
 * and an asset whose locator already names its digest is not uploaded again.
 */

/** Fetch an asset's copy, checked against the size and the digest its locator records. */
export async function fetchRemoteCopy(projectId: string, remote: AssetRemote, signal?: AbortSignal): Promise<Blob> {
  const blob = await downloadObject({ projectId, key: remote.objectKey, sha256: remote.sha256, signal })
  if (blob.size !== remote.size) {
    throw new TransferError('size-mismatch', 'What came back is not the size this asset records.')
  }
  return blob
}

/**
 * The registry's fallback (`AssetRegistry.getAssetUrl`), for an asset whose
 * bytes are not in this browser and that records a copy: the copy, fetched,
 * checked and kept locally, or the reason it cannot be had.
 */
export async function copyFromBucket(
  id: string,
  asset: AssetFacts,
  facts: AssetFactsSource | null,
): Promise<{ readonly blob: Blob } | { readonly missing: MissingBytes }> {
  const remote = asset.remote
  // A locator to other bytes than the asset's is no copy of this asset.
  if (!remote || !asset.projectId || (asset.sha256 && asset.sha256 !== remote.sha256)) return { missing: 'absent' }
  if (remote.retainedUntil !== undefined && remote.retainedUntil <= Date.now()) return { missing: 'expired' }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { missing: 'offline' }
  let blob: Blob
  try {
    blob = await fetchRemoteCopy(asset.projectId, remote)
  } catch (err) {
    if (err instanceof TransferError && (err.reason === 'checksum-mismatch' || err.reason === 'size-mismatch')) {
      return { missing: 'mismatch' }
    }
    return { missing: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'unavailable' }
  }
  // The vault stays primary: the copy becomes local, and the next read never leaves the device.
  await storage.putBlob(id, blob).catch(notKept)
  if (!asset.sha256) facts?.noteSha256(id, remote.sha256)
  return { blob }
}

/** Whether this session has already been told the browser is too full to keep a copy (#647). */
let toldFull = false

/**
 * A fetched copy the vault would not keep. Logged, always; and when the reason
 * is that the browser is full — the one the user can act on, and the one that
 * costs a download every session after — said once a session, naming the
 * browser's storage, as `docs/limitations.md` asks of every limit hit under
 * pressure. Nothing is evicted to make room: the vault is the primary copy.
 */
function notKept(err: unknown): void {
  detached('remoteCopy: keep the fetched copy')(err)
  const name = typeof err === 'object' && err !== null && 'name' in err ? String(err.name) : ''
  if (toldFull || (name !== 'QuotaExceededError' && name !== 'NS_ERROR_DOM_QUOTA_REACHED')) return
  toldFull = true
  const said = remoteCopyMessages[useStore.getState().locale]
  toast.warning(said.notKeptTitle, said.notKept)
}

/** A new session, for the tests: the notice may be said again. */
export function resetRemoteCopyNoticeForTests(): void {
  toldFull = false
}

/**
 * Put an asset's bytes in its project's part of the bucket, held by the asset,
 * and record where on it.
 *
 * Storing somebody's file on the deployment needs their consent, as 27.3.4's
 * inputs do. Remote storage's upload confirmation (39.2) is the surface that
 * asks for it, and the one caller: nothing stores a copy on its own.
 */
export async function storeRemoteCopy(
  assetId: string,
  signal?: AbortSignal,
  /** Bytes the bucket has acknowledged, of the total — Remote storage's transfer list (39.2). */
  onProgress?: (sent: number, total: number) => void,
): Promise<AssetRemote> {
  const asset = useStore.getState().assets[assetId]
  if (!asset?.projectId) throw new Error('Only an asset in a project has a copy in its storage.')
  // Never twice: a locator that already names these bytes is the copy.
  if (asset.remote && asset.sha256 === asset.remote.sha256 && isOwnCopy(asset)) return asset.remote
  const blob = await storage.getBlob(assetId)
  if (!blob) throw new Error('This file is not on this device, so there is nothing to store.')
  const stored = await uploadObject({ projectId: asset.projectId, kind: 'asset', blob, assetId, name: asset.name, signal, onProgress })
  const remote: AssetRemote = { objectKey: stored.key, sha256: stored.sha256, size: stored.size }
  useStore.getState().patchAsset(assetId, { remote, sha256: stored.sha256 })
  // A copy of bytes this asset no longer holds is let go of, not left held for ever.
  if (asset.remote && asset.remote.objectKey !== remote.objectKey && isOwnCopy(asset)) {
    queueRelease({ kind: 'asset', projectId: asset.projectId, key: asset.remote.objectKey, assetId })
    void flushReleases()
  }
  return remote
}

/** Refusals no later try could change: crossed off rather than sent again. */
const FINAL = new Set<string>([
  'not-configured',
  'not-a-member',
  'role',
  'wrong-project',
  'invalid',
  'not-found',
  'project-deleted',
])

let flushing: Promise<void> | null = null

/**
 * Send every release written down, one at a time, crossing each off once it
 * is answered. One flush at a time; a second call joins the first.
 */
export function flushReleases(): Promise<void> {
  // Cleared in a `.finally`, which runs after the assignment even when there was nothing to send.
  flushing ??= sendAll().finally(() => {
    flushing = null
  })
  return flushing
}

async function sendAll(): Promise<void> {
  for (const item of pendingReleases()) {
    try {
      if (item.kind === 'asset') {
        await releaseStored({ projectId: item.projectId, key: item.key, assetId: item.assetId })
      } else {
        await releaseProjectStored(item.projectId)
      }
      settleRelease(item.id)
    } catch (err) {
      if (err instanceof TransferError && FINAL.has(err.reason)) settleRelease(item.id)
      // anything else (offline, signed out, switched off for a while) waits for the next chance
    }
  }
}

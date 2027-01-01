import { collectTrash, trashedBytes, type TrashSources } from '@/lib/dashboard/trash'
import type { Workspace } from '@/types/model'
import type { StorageEstimate } from './useStorageEstimate'

/**
 * What this device's vault is made of.
 *
 * Lifted out of the dashboard's status bar so the settings screen can report
 * the same figures from the same arithmetic. Two surfaces computing "how much
 * storage" separately is exactly how the old bar came to show a local total
 * under a "Drive" label, and how "124.3 MB · 131 files" came to price 111
 * things at 131.
 *
 * The readings deliberately disagree, and the disagreement is the
 * information:
 *
 * - **`onDisk`** is the origin's own accounting — IndexedDB, caches, indexes,
 *   everything. It is the only figure that counts what a *document* costs,
 *   and it is `null` when the browser will not answer rather than being
 *   quietly replaced by a sum that means something else.
 * - **`assetBytes`** is the one part with a byte size of its own, because an
 *   `AssetDoc` records the size of its payload and a document does not.
 * - **`trashBytes`** is real because a soft delete leaves the payload where
 *   it is: those bytes are genuinely still occupied, and they are excluded
 *   from `assetBytes` so nothing is counted twice.
 * - **`freeSpace`** is the origin's remaining allowance, not the disk's. A
 *   browser cannot read the disk's, and this module does not pretend to.
 *
 * Pure: no React, no store, no clock of its own — `now` is passed in, the way
 * `collectTrash` takes it.
 */
export interface VaultUsage {
  /** The origin's own reading, or `null` when the browser declined. */
  onDisk: number | null
  /** Allowance left for this origin. `null` travels with `onDisk`. */
  freeSpace: number | null
  /** The whole allowance, for the "x of y" line. */
  quota: number | null
  assetBytes: number
  assetFiles: number
  docFiles: number
  trashBytes: number
  trashCount: number
  /** The one-line figure: the measured total, falling back to the asset sum. */
  headline: number
}

const liveCount = (m: Record<string, { deletedAt?: number }>) =>
  Object.values(m).filter((e) => !e.deletedAt).length

export function vaultUsage(
  src: TrashSources & { assets: Record<string, { size?: number; deletedAt?: number }> },
  workspaces: Record<string, Workspace>,
  estimate: StorageEstimate | null,
  now: number,
): VaultUsage {
  const trash = collectTrash(src, workspaces, now)
  const trashBytes = trashedBytes(trash)

  // the live vault excludes what is waiting to be purged — those bytes are
  // reported on their own line rather than counted twice
  const assetBytes = Object.values(src.assets)
    .filter((a) => !a.deletedAt)
    .reduce((sum, a) => sum + (a.size ?? 0), 0)

  /*
   * Counted apart from the assets, because they are not measured the same
   * way: an AssetDoc knows its own byte size, a document's cost is whatever
   * its serialised body takes in IndexedDB and is only visible in the origin
   * estimate. Adding the two counts while summing only asset bytes is what
   * produced the old "124.3 MB · 131 files" — a size for 111 things
   * attributed to 131.
   */
  const docFiles =
    liveCount(src.notes) +
    liveCount(src.docs) +
    liveCount(src.sheetDocs) +
    liveCount(src.presentDocs) +
    liveCount(src.codeDocs)

  const onDisk = estimate ? estimate.usage : null

  return {
    onDisk,
    freeSpace: estimate ? Math.max(0, estimate.quota - estimate.usage) : null,
    quota: estimate ? estimate.quota : null,
    assetBytes,
    assetFiles: liveCount(src.assets),
    docFiles,
    trashBytes,
    trashCount: trash.length,
    headline: onDisk ?? assetBytes,
  }
}

export type UsageSegmentKey = 'assets' | 'documents' | 'trash'

export interface UsageSegment {
  key: UsageSegmentKey
  bytes: number
  /** Share of the vault, 0–100. */
  percent: number
}

/**
 * The vault split three ways, for the bar the dashboard shows instead of the
 * table it used to.
 *
 * Deliberately **not** a used-versus-free meter. 195 KB against a 10 GB
 * allowance draws one invisible sliver and answers a question nobody is
 * asking; what a reader wants from a glance is what is taking the room, and
 * that only shows when the vault itself is the whole bar. The allowance is a
 * separate line, where a near-empty reading is the reassurance rather than
 * the graphic.
 *
 * `null` when the origin declined to be measured: assets alone would draw a
 * bar that claims documents cost nothing, which is the one thing about this
 * vault that is definitely false.
 *
 * The remainder is documents *and indexes*, never documents alone — it is
 * whatever the origin holds that is neither a live asset nor trash, and
 * IndexedDB's own overhead lives in there too. The label says so.
 */
export function usageSegments(u: VaultUsage): UsageSegment[] | null {
  if (u.onDisk === null) return null
  // an estimate is allowed to be padded and may lag a just-added asset, so
  // the total is taken from whichever is larger; that keeps every share
  // non-negative and the three of them summing to the whole
  const total = Math.max(u.onDisk, u.assetBytes + u.trashBytes)
  if (total <= 0) return null

  const parts: { key: UsageSegmentKey; bytes: number }[] = [
    { key: 'assets', bytes: u.assetBytes },
    { key: 'documents', bytes: total - u.assetBytes - u.trashBytes },
    { key: 'trash', bytes: u.trashBytes },
  ]
  return parts.map((p) => ({ ...p, percent: (p.bytes / total) * 100 }))
}

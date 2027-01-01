import type { SceneDoc } from './model'
import { sceneAssetIds } from './sceneDocument'
import type { SceneFileAsset } from './sceneFile'

/**
 * A scene's restorable backup (28.16.4, #730): 28.16.2's native scene file
 * with every asset the scene uses bundled — its bytes and its record — so it
 * restores into a clean browser, a wiped vault, or another project: the scene
 * and its models and images come back together, editable.
 *
 * The asset side is given as functions so the backup and its restore are
 * tested without a store or IndexedDB; the studio passes the app's.
 */

/** The project's assets as a backup sees them. */
export interface BackupAssetSource {
  record(id: string): (Record<string, unknown> & { name: string; mime?: string }) | undefined
  bytes(id: string): Promise<Blob | undefined>
}

/** The project's assets as a restore writes them. */
export interface BackupAssetTarget {
  /** A live asset with this id is already here: it is kept, not duplicated. */
  has(id: string): boolean
  add(record: Record<string, unknown>, bytes: Blob): Promise<void>
}

/** The assets a scene uses, with their bytes and records, for the backup file; the ones whose bytes are not here are listed without. */
export async function backupAssets(doc: SceneDoc, source: BackupAssetSource): Promise<SceneFileAsset[]> {
  const out: SceneFileAsset[] = []
  for (const id of sceneAssetIds(doc)) {
    const record = source.record(id)
    if (!record) continue
    const blob = await source.bytes(id)
    const base = { id, name: record.name, mime: record.mime ?? '' }
    out.push(blob ? { ...base, blob, record } : base)
  }
  return out
}

/**
 * The bundled assets, back in the project: each that is not here already is
 * recreated with its own id — the scene names it by that id — in the project
 * restored into. Returns how many came back and how many the file names
 * without carrying.
 */
export async function restoreBackupAssets(projectId: string, assets: readonly SceneFileAsset[], target: BackupAssetTarget): Promise<{ restored: number; absent: number }> {
  let restored = 0
  let absent = 0
  for (const asset of assets) {
    if (target.has(asset.id)) continue
    if (!asset.blob || !asset.record) {
      absent++
      continue
    }
    const { deletedAt: _deleted, folderId: _folder, starred: _starred, remote: _remote, ...record } = asset.record
    await target.add({ ...record, id: asset.id, projectId }, asset.blob)
    restored++
  }
  return { restored, absent }
}

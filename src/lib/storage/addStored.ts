import { primeAssetUrl } from '@/lib/assets/AssetRegistry'
import { detectKind, extOf } from '@/lib/assets/detect'
import { parseObjectKey, storedAssetId } from '@/lib/infra/objectKeys'
import { entryName, type LibraryEntry } from '@/lib/infra/resourceLibrary'
import { downloadObject, uploadObject } from '@/lib/storage/objectTransfer'
import { storage } from '@/lib/storage/StorageProvider'
import { useStore } from '@/store/useStore'
import type { AssetDoc } from '@/types/model'

/**
 * An image a project's storage holds and the project does not (41.9, #863): one
 * a ComfyUI Pod filed. A program cannot write to a project itself, whose record
 * is the vault on its members' devices, so a person adds it, here.
 */

const IMAGE = /^image\/(png|jpeg|webp)$/

/** The images in the bucket that no asset of the project is, the bin included. */
export function imagesToAdd(entries: readonly LibraryEntry[], projectId: string, assets: Readonly<Record<string, AssetDoc>>): LibraryEntry[] {
  const held = new Set(Object.values(assets).flatMap((a) => (a.projectId === projectId ? [a.sha256, a.remote?.sha256] : [])))
  return entries.filter((e) => {
    const key = parseObjectKey(e.key)
    return (
      e.state === 'registered' &&
      key?.kind === 'asset' &&
      key.projectId === projectId &&
      !held.has(key.sha256) &&
      /\.(png|jpe?g|webp)$/i.test(entryName(e))
    )
  })
}

/** Make a stored image an asset of its project: fetched, checked, kept on this device, and held in the bucket by it. */
export async function addStored(projectId: string, entry: LibraryEntry): Promise<void> {
  const key = parseObjectKey(entry.key)
  if (key?.kind !== 'asset' || key.projectId !== projectId) throw new Error('That file is not this project’s.')
  const blob = await downloadObject({ projectId, key: entry.key, sha256: key.sha256 })
  if (!IMAGE.test(blob.type)) throw new Error('That file is not an image.')
  const id = storedAssetId(projectId, key.sha256)
  const name = entryName(entry)
  // The same bytes, so nothing travels: what this adds is the asset's own hold on them.
  const stored = await uploadObject({ projectId, kind: 'asset', blob, assetId: id, name })
  // Added meanwhile, by another tab or a member.
  if (imagesToAdd([entry], projectId, useStore.getState().assets).length === 0) return
  await storage.putBlob(id, blob)
  primeAssetUrl(id, blob)
  const ext = extOf(name)
  useStore.getState().addAsset({
    id,
    name: name.replace(/\.[^.]+$/, ''),
    kind: detectKind(name, blob.type),
    ext,
    mime: blob.type,
    size: blob.size,
    sha256: stored.sha256,
    originalName: name,
    importedAt: Date.now(),
    assetPath: `assets/${id}.${ext}`,
    importPath: `imports/${name.replace(/[\\/]/g, '_')}`,
    projectId,
    remote: { objectKey: stored.key, sha256: stored.sha256, size: stored.size },
  })
}

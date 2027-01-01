import { useStore } from '@/store/useStore'
import { toast } from '@/components/ui/Toaster'
import { downloadBlob } from '@/lib/download'
import type { SceneDoc } from '@/lib/studio3d/model'
import { starterScene } from '@/lib/studio3d/persist'
import { createSceneDocument, freeSceneTitle, renameSceneDocument, sceneAssetIds } from '@/lib/studio3d/sceneDocument'
import { readSceneFile, sceneFileName, SceneFileError, writeSceneFile, type SceneFileAsset } from '@/lib/studio3d/sceneFile'
import type { StudioWords } from './words'
import { storage } from '@/lib/storage/StorageProvider'
import { announceAssetBytes } from '@/lib/assets/AssetRegistry'
import type { AssetDoc } from '@/types/model'
import { backupAssets, restoreBackupAssets, type BackupAssetTarget } from '@/lib/studio3d/sceneBackup'

/**
 * The project's scenes as documents (28.16.2): create, import, export and
 * rename — what the 3D Studio's File menu and its empty state offer. Each new
 * scene opens in a tab of its own.
 */

const FORGE = 'forge'

function sceneTitles(projectId: string): string[] {
  return Object.values(useStore.getState().drawings)
    .filter((d) => d.projectId === projectId && d.kind === 'scene')
    .map((d) => d.title)
}

function open(id: string): void {
  useStore.getState().openCreativeDocument(FORGE, id, 'scene')
}

/** A new scene — a cube, a light and a camera — in its own tab. */
export async function createScene(projectId: string, words: StudioWords): Promise<string> {
  const doc = starterScene({ cube: words.names.cube, light: words.names.light, camera: words.names.camera, material: words.names.material })
  const meta = await createSceneDocument(projectId, freeSceneTitle(sceneTitles(projectId), words.scenes.defaultTitle), doc)
  open(meta.id)
  return meta.id
}

/**
 * A scene file into the project, as a new scene in its own tab. Assets a
 * backup bundles (28.16.4) come back first, under their own ids; assets the
 * scene names that neither the file nor this project holds are counted and said.
 */
export async function importSceneFromFile(projectId: string, file: File, words: StudioWords): Promise<string | null> {
  try {
    const read = await readSceneFile(file)
    // a backup (28.16.4) carries its assets: they come back first, under their own ids, so the scene finds them
    const { restored } = await restoreBackupAssets(projectId, read.assets, appAssetTarget())
    const meta = await createSceneDocument(projectId, freeSceneTitle(sceneTitles(projectId), read.title), read.doc)
    open(meta.id)
    toast.success(words.notices.sceneImported(meta.title))
    if (restored) toast.info(words.notices.assetsRestored(restored))
    if (read.missing.length) toast.warning(words.notices.missingMeshes(read.missing.length))
    const assets = useStore.getState().assets
    const absent = sceneAssetIds(read.doc).filter((id) => !assets[id] || assets[id].deletedAt)
    if (absent.length) toast.warning(words.notices.missingAssets(absent.length))
    return meta.id
  } catch (error) {
    if (error instanceof SceneFileError) {
      toast.error(error.problem === 'newer' ? words.notices.sceneFileNewer : error.problem === 'damaged' ? words.notices.sceneFileDamaged : words.notices.notASceneFile(file.name))
    } else {
      toast.error(words.notices.importFailed(file.name))
    }
    return null
  }
}

/** What the project knows of the assets a scene uses: names and types, never their bytes (a backup bundles those). */
export function describeAssets(doc: SceneDoc): SceneFileAsset[] {
  const assets = useStore.getState().assets
  return sceneAssetIds(doc).flatMap((id) => {
    const asset = assets[id]
    return asset ? [{ id, name: asset.name, mime: asset.mime ?? '' }] : []
  })
}

/** The scene, downloaded as its native file. */
export async function exportScene(title: string, doc: SceneDoc, words: StudioWords): Promise<void> {
  try {
    const blob = await writeSceneFile({ title, doc, assets: describeAssets(doc) })
    const name = sceneFileName(title)
    downloadBlob(name, blob)
    toast.success(words.notices.sceneExported(name))
  } catch {
    toast.error(words.notices.exportFailed)
  }
}

/** The scene's backup: the native file with every asset it uses bundled, bytes and records (28.16.4). */
export async function backupScene(title: string, doc: SceneDoc, words: StudioWords): Promise<void> {
  try {
    const assets = await backupAssets(doc, {
      record: (id) => {
        const asset = useStore.getState().assets[id]
        return asset && !asset.deletedAt ? (asset as unknown as Record<string, unknown> & { name: string; mime?: string }) : undefined
      },
      bytes: (id) => storage.getBlob(id),
    })
    const blob = await writeSceneFile({ title, doc, assets })
    const name = sceneFileName(`${title} backup`)
    downloadBlob(name, blob)
    toast.success(words.notices.backupWritten(name))
  } catch {
    toast.error(words.notices.exportFailed)
  }
}

/** The app's assets as a restore writes them: the record in the store, the bytes in the vault. */
function appAssetTarget(): BackupAssetTarget {
  return {
    has: (id) => {
      const asset = useStore.getState().assets[id]
      return !!asset && !asset.deletedAt
    },
    add: async (record, bytes) => {
      await storage.putBlob(String(record.id), bytes)
      useStore.getState().addAsset(record as unknown as AssetDoc)
      announceAssetBytes(String(record.id))
    },
  }
}

export async function renameScene(sceneId: string, title: string): Promise<void> {
  const name = title.trim()
  if (name) await renameSceneDocument(sceneId, name)
}

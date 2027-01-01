import { creativeAssets } from '../../../services/assets'
import { creativeImages, ImageError, type ImageStore } from '../../../services/images'
import { exportRaster } from '../io/exportRun'
import { FORGE_DOCUMENT_KIND } from '../model/types'
import type { ForgeEditor } from '../editor/editor'
import { rgbSpaceName } from './renderProvider'

/**
 * Publishing a picture to the project's library (28.14, 25.5): the way another
 * environment links a Forge composition **today**, through the one thing every
 * environment already links — a file of the library, with its versions, its status
 * and its update. The picture is written as a PNG at its own depth, in its own
 * colour profile, at its own resolution (`exportRaster`, 28.13), and kept as the next
 * *version* of one library asset for this document; a drawing that has placed the asset
 * sees it change, as it sees any file change, and updates it in one step.
 *
 * What the library record carries is what the picture is, not what a reader could
 * infer from the file: its pixels, its profile by name, its resolution (25.6), and the
 * document it was made from, so a placement can offer to edit its original.
 *
 * Publishing is an action and never a side effect of saving: the library holds what was
 * published, and a document with unpublished changes is not what its asset shows. A
 * picture that has not changed since it was last published makes no new version — a
 * placement is not made stale by nothing.
 *
 * It is the **flattened composite**: layers, live text and shapes become pixels, as in
 * any raster export. A link that keeps the layers, and the comp chosen, is not built: the
 * contract's request carries no state to choose with.
 */

export type PublishResult =
  | { status: 'ok'; assetId: string; version: number; name: string; /** False when the picture is what the last version already is. */ changed: boolean }
  | { status: 'too-large' | 'failed' }

export interface PublishDeps {
  images?: Pick<ImageStore, 'put'>
  now?: () => number
  signal?: AbortSignal
}

/** The library asset a document is published as: one per document, so each publish is the next version of it. */
export const publishedAssetId = (documentId: string): string => `asset-forge-${documentId}`

type Source = Pick<ForgeEditor, 'payload' | 'store' | 'documentId' | 'projectId' | 'title'>

export async function publishToLibrary(editor: Source, deps: PublishDeps = {}): Promise<PublishResult> {
  const payload = editor.payload
  const documentId = editor.documentId
  if (!payload || !documentId) return { status: 'failed' }
  let bytes: Uint8Array
  try {
    // copyright and author, the policy's default: a file in a library carries its credit and nothing of a camera or a place
    bytes = await exportRaster({ payload, store: editor.store }, { format: 'png', policy: 'copyright', background: 'transparent', quality: 1, signal: deps.signal ?? new AbortController().signal })
  } catch {
    return { status: 'failed' }
  }
  let stored
  try {
    stored = await (deps.images ?? creativeImages).put(bytes, 'image/png')
  } catch (error) {
    return { status: error instanceof ImageError && error.reason === 'too-large' ? 'too-large' : 'failed' }
  }
  await creativeAssets.activate(editor.projectId).catch(() => undefined)
  const id = publishedAssetId(documentId)
  const name = `${editor.title || 'Image'}.png`
  const latest = creativeAssets.latestVersion(id)
  if (latest && latest.hash === stored.hash) return { status: 'ok', assetId: id, version: latest.version, name, changed: false }
  const now = deps.now?.() ?? Date.now()
  const facts = {
    name,
    mimeType: 'image/png',
    intrinsic: { width: payload.canvas.width, height: payload.canvas.height },
    colorProfile: rgbSpaceName(payload.color.rgb),
    ppi: payload.canvas.ppi,
    origin: { documentId, kind: FORGE_DOCUMENT_KIND },
  }
  const existing = creativeAssets.get(id)
  if (existing) {
    creativeAssets.register({ ...existing, ...facts })
    creativeAssets.addVersion(id, { hash: stored.hash, bytes: stored.bytes, createdAt: now })
  } else {
    creativeAssets.register({ id, projectId: editor.projectId, versions: [{ version: 1, hash: stored.hash, bytes: stored.bytes, createdAt: now }], ...facts })
  }
  const version = creativeAssets.latestVersion(id)?.version
  return version ? { status: 'ok', assetId: id, version, name, changed: true } : { status: 'failed' }
}

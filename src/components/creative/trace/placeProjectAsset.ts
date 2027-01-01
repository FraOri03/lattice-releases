import { useStore } from '@/store/useStore'
import { storage } from '@/lib/storage/StorageProvider'
import { creativeImages } from '@/lib/creative/services/images'
import { nextOrderIn } from '@/lib/creative/object/tree'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import { importEdit, placedImage, type ImportedArtwork } from '@/lib/creative/modes/trace/editor/importOps'
import { drawingParent } from '@/lib/creative/modes/trace/editor/pathOps'
import { fileBytes } from '../paint/fileBytes'

/**
 * Place a file of the project in the drawing (36.26): the Project panel's
 * Place, or a drag onto the canvas from that panel or from the sidebar. An
 * image comes in **linked**, through the project's creative library — so the
 * Links panel can say where it is and update it — at the point it was let go
 * (or the middle of the view); an SVG comes in as editable artwork, as an
 * import of it does. One step to undo. False when there is nothing to place:
 * no such file, its bytes not here, nothing it could be placed in.
 */
export async function placeProjectAsset(
  editor: TraceEditor,
  assetId: string,
  at?: { x: number; y: number },
  readBlob: (id: string) => Promise<Blob | undefined> = (id) => storage.getBlob(id),
): Promise<boolean> {
  const asset = useStore.getState().assets[assetId]
  const payload = editor.payload
  if (!asset || !payload) return false
  const blob = await readBlob(assetId).catch(() => undefined)
  if (!blob) return false
  const bytes = new Uint8Array(await fileBytes(blob))
  const parentId = drawingParent(payload, editor.selection)
  if (!parentId) return false
  const name = asset.name.replace(/\.[A-Za-z0-9]+$/, '') || asset.name
  let imported: ImportedArtwork
  try {
    if (asset.mime === 'image/svg+xml' || /\.svg$/i.test(asset.name)) {
      const { importSvg } = await import('@/lib/creative/modes/trace/io/svgImport')
      imported = await importSvg(new TextDecoder().decode(bytes), { name, parentId, order: nextOrderIn(payload.tree, parentId), images: creativeImages })
    } else {
      imported = await placedImage(payload, { bytes, name: asset.name, type: asset.mime }, { parentId, projectId: editor.projectId, documentId: editor.documentId, linked: true, images: creativeImages })
    }
  } catch {
    // not an image this browser reads, or not an SVG the importer takes
    return false
  }
  const where = at ?? editor.toDocument(editor.viewport.width / 2, editor.viewport.height / 2)
  // the document may have moved on while the file was read: the edit is made against what it is now
  const now = editor.payload
  if (!now) return false
  return editor.applyEdit(importEdit(now, imported, where), editor.text.links.history.place)
}

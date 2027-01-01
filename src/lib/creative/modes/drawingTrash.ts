import { detached } from '@/lib/async/detached'
import { forgetDrawing } from '@/lib/collab/RealtimeCreativeSync'
import type { CreativeDocumentMeta } from '../core/document'
import { creativeDocuments, isCopyScope } from '../core/persistence'
import { discardDocument } from '../interop/documentCopies'
import { creativeSnapshots } from '../services/snapshots'

/**
 * The trash for the creative files: drawings, images, 3D scenes, publications
 * and films.
 *
 * Every other kind is a record of the store, and its trash is two fields on it.
 * These are the Creative Core's documents, and the store holds a mirror: so the
 * word is written on the document's envelope, and the mirror follows
 * (`drawingIndex`). Read when it is asked for — the first load carries none of
 * the Core's storage.
 */

export async function moveDrawing(id: string, inside: boolean, by?: string): Promise<void> {
  const at = Date.now()
  const was = (await creativeDocuments.meta(id))?.trash?.at ?? 0
  // after whatever was said before, even by a device whose clock runs ahead
  await creativeDocuments.setTrash(id, { at: Math.max(at, was + 1), in: inside, ...(by ? { by } : {}) })
}

async function destroy(meta: CreativeDocumentMeta): Promise<void> {
  await discardDocument(meta)
  // the pictures of its parts, which the Board draws
  await creativeSnapshots.records.load(meta.projectId)
  if (creativeSnapshots.list(meta.projectId).some((s) => s.documentId === meta.id)) {
    await creativeSnapshots.writeDocument(meta.projectId, meta.id, [], { documentTitle: meta.title, modeId: meta.authoredIn, now: Date.now() })
  }
}

/** Delete one for good: here, and for everybody in the project. */
export async function purgeDrawing(id: string): Promise<void> {
  const meta = await creativeDocuments.meta(id)
  if (!meta) return
  await destroy(meta)
  await forgetDrawing(meta.projectId, id, meta.kind).catch(detached('drawingTrash: forget'))
}

/** A project leaving this device takes its creative files with it. Nobody else is told: it left this device, not the project. */
export async function purgeDrawingsOf(projectId: string): Promise<void> {
  for (const meta of await creativeDocuments.listAll()) {
    if (meta.projectId === projectId || (isCopyScope(meta.projectId) && meta.projectId.startsWith(`${projectId}~`))) await discardDocument(meta)
  }
}

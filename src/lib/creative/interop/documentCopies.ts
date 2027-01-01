import { nid } from '@/lib/id'
import type { CreativeDocumentMeta } from '../core/document'
import { copyScope, creativeDocuments, type CreativeDocumentStore } from '../core/persistence'
import { ensureProvider } from './liveRenders'
import { renderContract } from './renderContract'

/**
 * Copies of documents, kept by another document (30.11, 30.12).
 *
 * A placement points at its source and shows it as it is now. A copy is the
 * source as it was: made once, whole, under an id of its own, and filed under
 * the document that keeps it — so it is not a second drawing in anybody's list,
 * and nothing done to it or to the source reaches the other.
 *
 * It is drawn as any document is, by the environment that owns its kind, through
 * the render contract.
 */

/** Copy a document as it was last saved. Null when it is not on this device. */
export async function copyDocument(kind: string, documentId: string, projectId: string, ownerId: string, store: CreativeDocumentStore = creativeDocuments, copyId: string = nid('cdoc')): Promise<{ copyId: string; seenAt: number } | null> {
  const [meta, stored] = await Promise.all([store.meta(documentId), store.payload(documentId)])
  if (!meta || !stored) return null
  await ensureProvider(kind)
  await renderContract.belongings(kind)?.copy(documentId, copyId)
  // what it was shared as, and whether it is in the trash, are the source's own
  const { sync: _sync, trash: _trash, ...rest } = meta
  await store.put({ meta: { ...rest, id: copyId, projectId: copyScope(projectId, ownerId), payloadSchema: stored.schema }, payload: stored.raw })
  return { copyId, seenAt: meta.modifiedAt }
}

export async function discardCopy(kind: string, copyId: string, store: CreativeDocumentStore = creativeDocuments): Promise<void> {
  if (renderContract.has(kind) || (await ensureProvider(kind))) await renderContract.belongings(kind)?.discard(copyId)
  await store.delete(copyId)
}

/** Delete a document from this device, with what is stored under its id and the copies it keeps. */
export async function discardDocument(meta: CreativeDocumentMeta, store: CreativeDocumentStore = creativeDocuments): Promise<void> {
  await sweepCopies(meta.projectId, meta.id, new Set(), store)
  await discardCopy(meta.kind, meta.id, store)
}

/** Delete the copies a document keeps and no longer names. For when it is opened: while it is, undoing may name one again. */
export async function sweepCopies(projectId: string, ownerId: string, named: ReadonlySet<string>, store: CreativeDocumentStore = creativeDocuments): Promise<number> {
  const gone = (await store.listProject(copyScope(projectId, ownerId))).filter((m) => !named.has(m.id))
  for (const m of gone) await discardCopy(m.kind, m.id, store).catch(() => undefined)
  return gone.length
}

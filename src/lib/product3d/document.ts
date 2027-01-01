import { createDocumentMeta, type CreativeDocumentMeta, type CreativeReference } from '@/lib/creative/core/document'
import { creativeDocuments, type CreativeDocumentStore } from '@/lib/creative/core/persistence'
import { normalizeProduct, sourcesOf, type ProductDoc } from './model'
import { PRODUCT_DOCUMENT_KIND } from './workspace'

/**
 * A product as a document of the project (28.18): its own id, its own tab,
 * renamed, trashed and shared like a 3D scene (`studio3d/sceneDocument.ts`),
 * and opened by both of the environments it joins.
 */

export const PRODUCT_PAYLOAD_SCHEMA = 1
const OWNER = 'forge'

/** What the envelope says it hangs on, for Find Usages and the project graph. */
function references(doc: ProductDoc, seenAt: number): CreativeReference[] {
  return sourcesOf(doc).map(({ documentId }) => ({ id: `source-${documentId}`, target: { type: 'document', documentId }, seenAt, mode: 'link' }))
}

export async function createProductDocument(projectId: string, title: string, doc: ProductDoc, store: CreativeDocumentStore = creativeDocuments, now = Date.now()): Promise<CreativeDocumentMeta> {
  const meta = { ...createDocumentMeta({ kind: PRODUCT_DOCUMENT_KIND, modeId: OWNER, projectId, title, payloadSchema: PRODUCT_PAYLOAD_SCHEMA }, now), references: references(doc, now) }
  await store.put({ meta, payload: doc })
  return meta
}

export async function writeProductDocument(id: string, doc: ProductDoc, store: CreativeDocumentStore = creativeDocuments, now = Date.now()): Promise<CreativeDocumentMeta> {
  const meta = await store.meta(id)
  if (!meta || meta.kind !== PRODUCT_DOCUMENT_KIND) throw new Error(`no product ${id}`)
  const next = { ...meta, modifiedAt: Math.max(now, meta.modifiedAt + 1), references: references(doc, now) }
  await store.put({ meta: next, payload: doc })
  return next
}

export type ProductRead = { ok: true; meta: CreativeDocumentMeta; doc: ProductDoc } | { ok: false; reason: 'not-found' | 'newer' | 'damaged' }

export async function readProductDocument(id: string, store: CreativeDocumentStore = creativeDocuments): Promise<ProductRead> {
  const meta = await store.meta(id)
  if (!meta || meta.kind !== PRODUCT_DOCUMENT_KIND || meta.trash?.in) return { ok: false, reason: 'not-found' }
  try {
    const payload = await store.payload(id)
    if (payload && payload.schema > PRODUCT_PAYLOAD_SCHEMA) return { ok: false, reason: 'newer' }
    const doc = normalizeProduct(payload?.raw)
    return doc ? { ok: true, meta, doc } : { ok: false, reason: 'damaged' }
  } catch {
    return { ok: false, reason: 'damaged' }
  }
}

/** The project's products, newest change first; those of one publication when it is given. */
export async function listProducts(projectId: string, sourceId?: string, store: CreativeDocumentStore = creativeDocuments): Promise<CreativeDocumentMeta[]> {
  const metas = (await store.listProject(projectId)).filter((m) => m.kind === PRODUCT_DOCUMENT_KIND)
  return sourceId ? metas.filter((m) => m.references.some((r) => r.target.type === 'document' && r.target.documentId === sourceId)) : metas
}

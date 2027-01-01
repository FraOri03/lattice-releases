import type * as Y from 'yjs'
import { SharedRecords } from '@/lib/creative/services/sharedRecords'
import type { DocumentShare } from '@/lib/creative/services/sharedFiles'
import { creativeImages } from '@/lib/creative/services/images'
import { PRODUCT_PAYLOAD_SCHEMA } from './document'
import { normalizeProduct, picturesOf } from './model'
import { buildProduct, flattenProduct, PRODUCT_RECORDS } from './records'

export async function pictureFile(id: string): Promise<Blob | null> {
  const file = await creativeImages.original(id)
  return file && new Blob([file.bytes as BlobPart], { type: file.mimeType })
}

/** A product shared from its stored copy, with no editor on it (45.2): `records.ts` is what it is shared as. */
export const productShare: DocumentShare = {
  isEmpty: (doc: Y.Doc) => doc.getMap(PRODUCT_RECORDS).size === 0,
  seed(doc, raw) {
    const product = normalizeProduct(raw)
    if (product) new SharedRecords(doc, PRODUCT_RECORDS, {}).write(null, flattenProduct(product))
  },
  read(doc) {
    const product = buildProduct(new Map(doc.getMap(PRODUCT_RECORDS).entries()))
    return product && { raw: product, schema: PRODUCT_PAYLOAD_SCHEMA }
  },
  files: (raw) => {
    const product = normalizeProduct(raw)
    return product ? picturesOf(product) : []
  },
  local: (_documentId, id) => pictureFile(id),
}

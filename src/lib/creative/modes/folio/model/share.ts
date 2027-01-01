import { creativeImages } from '../../../services/images'
import type { DocumentShare } from '../../../services/sharedFiles'
import { FolioCrdt } from './crdt'
import { createFolioDocument } from './document'
import { loadFolio, saveFolio } from './serialize'
import { FOLIO_PAYLOAD_SCHEMA, isFrame, type FolioPayload } from './types'

/** The picture files a publication shows: its own, the linked ones, and what a placed drawing looked like last. */
export function filesNamed(p: FolioPayload): Set<string> {
  const ids = new Set<string>()
  for (const o of Object.values(p.tree.objects)) if (isFrame(o) && o.domain.image) ids.add(o.domain.image.source.blobId)
  ids.delete('')
  return ids
}

/** A publication shared from its stored copy, with no editor on it (45.2): `crdt.ts` is what it is shared as. */
export const folioShare: DocumentShare = {
  isEmpty(doc) {
    const crdt = new FolioCrdt(doc)
    const { isEmpty } = crdt
    crdt.destroy()
    return isEmpty
  },
  seed(doc, raw, schema) {
    const crdt = new FolioCrdt(doc)
    crdt.seed(loadFolio(raw, schema))
    crdt.destroy()
  },
  read(doc) {
    const crdt = new FolioCrdt(doc)
    try {
      return crdt.isEmpty ? null : { raw: saveFolio(crdt.project(createFolioDocument())), schema: FOLIO_PAYLOAD_SCHEMA }
    } finally {
      crdt.destroy()
    }
  },
  files: (raw) => filesNamed(loadFolio(raw, FOLIO_PAYLOAD_SCHEMA)),
  async local(_documentId, id) {
    const file = await creativeImages.original(id)
    return file && new Blob([file.bytes as BlobPart], { type: file.mimeType })
  },
}

import { creativeDocuments, type CreativeDocumentStore } from '../../../core/persistence'
import type { CreativeDocumentMeta } from '../../../core/document'
import { storage as defaultStorage, type StorageProvider } from '@/lib/storage/StorageProvider'
import { loadForge } from '../model/serialize'
import type { ForgePayload } from '../model/types'
import { TileStore } from '../raster/tileStore'

/**
 * A Forge picture as it was last saved, opened for reading without an editor (28.14):
 * its envelope, its payload, and a tile store over the tiles it names — the document's
 * own, in the storage the editor wrote them to. What a render for another environment
 * and a native link (`nativeRendition.ts`) both read from.
 *
 * It is what was *saved*: a picture open in an editor with work not yet written is read
 * as it was last stored, and `meta.modifiedAt` is the moment that was.
 */

/** What a render may hold of the source's tiles at once: a window of the picture, not the picture. */
const READ_TILE_BUDGET = 96 * 1024 * 1024

export interface StoredPictureOptions {
  documents?: CreativeDocumentStore
  /** Where the tiles are: the editor's own storage by default; `null` for a document whose tiles are all uniform. */
  storage?: StorageProvider | null
}

export interface StoredPicture {
  payload: ForgePayload
  meta: CreativeDocumentMeta | undefined
  tiles: TileStore
}

/** Open a stored picture, or null when no such document is stored. The caller disposes `tiles`. */
export async function openStoredPicture(documentId: string, options: StoredPictureOptions = {}): Promise<StoredPicture | null> {
  const docs = options.documents ?? creativeDocuments
  const stored = await docs.payload(documentId)
  if (!stored) return null
  const payload = loadForge(stored.raw, stored.schema)
  const meta = await docs.meta(documentId)
  const tiles = new TileStore({ storage: options.storage === undefined ? defaultStorage : options.storage, budgetBytes: READ_TILE_BUDGET })
  tiles.setNamespace(documentId)
  return { payload, meta, tiles }
}

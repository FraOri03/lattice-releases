import { IndexeddbPersistence } from 'y-indexeddb'
import type * as Y from 'yjs'
import { vaultSeal } from '@/lib/storage/seal/session'

/** What keeps a shared document on this device. It is the origin of what it replays. */
export interface DocPersistence {
  /** Resolves once what was kept is in the document. Never, when it cannot be read or was let go of first. */
  readonly whenSynced: Promise<unknown>
  destroy(): Promise<void>
}

/** y-indexeddb has no place for a cipher: an encrypted vault has a keeper of its own (`seal/sealedUpdates.ts`). */
export const persistDoc = (name: string, doc: Y.Doc): DocPersistence => vaultSeal()?.persist(name, doc) ?? new IndexeddbPersistence(name, doc)

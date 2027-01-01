import type { Doc } from 'yjs'
import type { DocPersistence } from '../../crdt/docPersistence.js'
import type { FileBytes } from '../fileBytes.js'
import type { LocalStorageProvider } from '../localStore.js'
import type { Place, SealedRecord } from './record.js'

/** One save of the vault, and the same as an encrypted vault keeps it. */
export interface Save {
  at: number
  text: string
}
export interface SealedSave {
  at: number
  sealed: SealedRecord
}

/**
 * The encryption of this page's vault, or none.
 *
 * What the stores ask, and all they load for it: the ciphers are in
 * `vaultSeal.ts`, which only an encrypted vault needs. It is put in place by
 * `installVaultSeal` (`vaultLocal.ts`), before any store is imported, because they
 * read what they keep as they load.
 */
export interface VaultSeal {
  /** The vault itself, whose time stays in clear. */
  sealSave(at: Place, save: Save): Promise<SealedSave>
  openSave(at: Place, kept: Save | SealedSave): Promise<Save>
  sealDocument(at: Place, body: unknown): Promise<SealedRecord>
  openDocument(at: Place, kept: unknown): Promise<unknown>
  sealBlob(at: Place, blob: Blob): Promise<Blob>
  openBlob(at: Place, kept: Blob): Promise<Blob>
  /** The same, and a large one read in parts. */
  openRanged(at: Place, kept: Blob): Promise<FileBytes>
  /** What keeps a shared document on this device. */
  persist(name: string, doc: Doc): DocPersistence
  /** The store of documents and files, sealing what goes through it. */
  over(db: string, store: LocalStorageProvider): LocalStorageProvider
  /** The half of `starterRekey` that an encrypted vault needs done its own way. */
  rekeyDocuments(db: IDBDatabase, id: string): Promise<void>
  /** A localStorage entry. At once, as localStorage is, so also while the page closes. */
  sealLocal(name: string, text: string): string
  openLocal(name: string, kept: string): string
}

/** What a sealed localStorage entry begins with. */
export const SEALED_LOCAL = 'lattice-sealed/1/'

export const vaultClosed = () => new Error('the vault is encrypted, and not open')

/** What a sealed file calls itself, so that it is told apart without being read. */
export const SEALED_TYPE = 'application/x-lattice-sealed'

/**
 * Something this page has no key for. A document in clear is plain JSON and holds
 * no bytes. Handed on as it is, it would be read as a document with nothing in it.
 */
export function refuseSealed<T>(kept: T): T {
  if (current) return kept
  const sealed = kept instanceof Blob ? kept.type === SEALED_TYPE : ArrayBuffer.isView((kept as { iv?: unknown } | null | undefined)?.iv)
  if (sealed) throw vaultClosed()
  return kept
}

let current: VaultSeal | null = null
let windows = false

export const vaultSeal = (): VaultSeal | null => current

/** Open, and by a password. What Windows opens (48.6) would open again at once: there is nothing to lock. */
export const vaultLocks = (): boolean => current !== null && !(__DESKTOP__ && windows)

export function setVaultSeal(seal: VaultSeal | null, byWindows = false): void {
  current = seal
  if (__DESKTOP__) windows = byWindows
}

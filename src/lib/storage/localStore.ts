import type { FileBytes } from './fileBytes.js'

/**
 * Pluggable persistence for the vault. Small metadata lives in the Zustand
 * store; heavy payloads live behind this interface:
 *   - blobs:     imported asset binaries
 *   - documents: rich text document bodies (Tiptap JSON), lazy-loaded so
 *                the app never holds every document in memory
 *
 * Today: IndexedDB. Phase 5: a FileSystemStorageProvider writing real files
 * into /assets, /imports and /documents via the File System Access API —
 * nothing above this interface has to change.
 */
export interface StorageProvider {
  putBlob(id: string, blob: Blob): Promise<void>
  getBlob(id: string): Promise<Blob | undefined>
  /** The same, for who reads it in parts (`openFrom`). Only where a `Blob` would be the whole of it in memory. */
  openBlob?(id: string): Promise<FileBytes | undefined>
  deleteBlob(id: string): Promise<void>

  putDocument(id: string, body: unknown): Promise<void>
  getDocument(id: string): Promise<unknown | undefined>
  deleteDocument(id: string): Promise<void>

  /** Wipe everything (used when importing a whole project file). */
  clear(): Promise<void>
}

/**
 * The local half of the contract: a store backed by a handle this browser
 * holds open. Drive implements {@link StorageProvider} and not this — there
 * is no connection on the other end to let go of.
 */
export interface LocalStorageProvider extends StorageProvider {
  /** The names of everything kept in one of the two: what a project's file is made from (`lib/ocs`). */
  keys(of: 'blobs' | 'docs'): Promise<string[]>

  /**
   * Drop the connection to the database.
   *
   * Only "forget this device" needs it: `indexedDB.deleteDatabase` fires
   * `blocked` and waits while any connection is still open, so a wipe that
   * did not close this one would report success over a vault that is still
   * there. Every method reopens lazily, so calling it early is merely
   * wasteful rather than wrong.
   */
  close(): void
}

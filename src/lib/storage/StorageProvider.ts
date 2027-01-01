import type { LocalStorageProvider } from './localStore'
import { openDatabase } from './openDatabase'
import { refuseSealed, vaultSeal } from './seal/session'
import { vaultKey } from './vaultScope'

export type { LocalStorageProvider, StorageProvider } from './localStore'

/**
 * One database per account, not per browser (see `vaultScope`). Document
 * bodies and asset binaries are the heaviest thing Lattice holds, and until
 * this was scoped the next person to sign in on this machine inherited all
 * of it.
 */
const DB_NAME = vaultKey('lattice-vault-blobs')
const DB_VERSION = 2
const BLOBS = 'blobs'
const DOCS = 'docs'

function asPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

class IndexedDbStorageProvider implements LocalStorageProvider {
  private dbPromise?: Promise<IDBDatabase>

  private open(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = openDatabase(DB_NAME, DB_VERSION, (db) => {
        // v1 databases only have 'blobs'; create whatever is missing
        if (!db.objectStoreNames.contains(BLOBS)) db.createObjectStore(BLOBS)
        if (!db.objectStoreNames.contains(DOCS)) db.createObjectStore(DOCS)
      }).then((db) => {
        // Another tab is encrypting the vault, and waits for this one to let go.
        // The next request opens it again, and is refused. Not for a deletion:
        // "forget this device" says which tabs are in its way.
        db.onversionchange = (e) => {
          if (e.newVersion === null) return
          db.close()
          this.dbPromise = undefined
        }
        return db
      })
    }
    return this.dbPromise
  }

  private async store(name: string, mode: IDBTransactionMode): Promise<IDBObjectStore> {
    const db = await this.open()
    return db.transaction(name, mode).objectStore(name)
  }

  async putBlob(id: string, blob: Blob): Promise<void> {
    await asPromise((await this.store(BLOBS, 'readwrite')).put(blob, id))
  }

  async getBlob(id: string): Promise<Blob | undefined> {
    return refuseSealed(await asPromise<Blob | undefined>((await this.store(BLOBS, 'readonly')).get(id)))
  }

  async deleteBlob(id: string): Promise<void> {
    await asPromise((await this.store(BLOBS, 'readwrite')).delete(id))
  }

  async putDocument(id: string, body: unknown): Promise<void> {
    await asPromise((await this.store(DOCS, 'readwrite')).put(body, id))
  }

  async getDocument(id: string): Promise<unknown | undefined> {
    return refuseSealed(await asPromise<unknown | undefined>((await this.store(DOCS, 'readonly')).get(id)))
  }

  async deleteDocument(id: string): Promise<void> {
    await asPromise((await this.store(DOCS, 'readwrite')).delete(id))
  }

  async keys(of: 'blobs' | 'docs'): Promise<string[]> {
    return (await asPromise((await this.store(of, 'readonly')).getAllKeys())).map(String)
  }

  async clear(): Promise<void> {
    await asPromise((await this.store(BLOBS, 'readwrite')).clear())
    await asPromise((await this.store(DOCS, 'readwrite')).clear())
  }

  close(): void {
    const pending = this.dbPromise
    this.dbPromise = undefined
    // the handle may still be opening: close it when it lands, not before
    void pending?.then((db) => db.close()).catch(() => {})
  }
}

const inClear = new IndexedDbStorageProvider()
/** An encrypted vault seals what goes through (`seal/sealedStore.ts`). */
export const storage: LocalStorageProvider = vaultSeal()?.over(DB_NAME, inClear) ?? inClear

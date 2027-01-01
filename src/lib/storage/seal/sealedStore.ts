import { LEGACY_STARTER_ID, rekeyKey } from '../starterRekey'
import type { FileBytes } from '../fileBytes'
import type { LocalStorageProvider } from '../localStore'
import type { Place } from './record'
import type { VaultSeal } from './session'

/**
 * The documents and files of an encrypted vault: the store in clear, with
 * everything sealed on its way in and opened on its way out.
 *
 * In clear the browser keeps the order: a transaction opened after another sees
 * what that one wrote. Sealing takes a time of its own before the transaction
 * opens, so without a turn for each record a document read right after it was made
 * would not be there, and of two saves the first could be the one that stays.
 */
export class SealedStore implements LocalStorageProvider {
  /** The writes on their way, by record. */
  private readonly writes = new Map<string, Promise<void>>()

  constructor(
    private readonly seal: VaultSeal,
    private readonly db: string,
    private readonly under: LocalStorageProvider,
  ) {}

  private at(store: string, name: string): Place {
    return { db: this.db, store, name }
  }

  private inTurn(store: string, id: string, write: () => Promise<void>): Promise<void> {
    const key = `${store} ${id}`
    const mine = (this.writes.get(key) ?? Promise.resolve()).then(write, write)
    this.writes.set(key, mine)
    const done = () => {
      if (this.writes.get(key) === mine) this.writes.delete(key)
    }
    mine.then(done, done)
    return mine
  }

  /** Whatever became of the writes before it, a read comes after them. */
  private async settled(store: string, id: string): Promise<void> {
    await this.writes.get(`${store} ${id}`)?.catch(() => {})
  }

  putBlob(id: string, blob: Blob): Promise<void> {
    return this.inTurn('blobs', id, async () => this.under.putBlob(id, await this.seal.sealBlob(this.at('blobs', id), blob)))
  }

  async getBlob(id: string): Promise<Blob | undefined> {
    await this.settled('blobs', id)
    const kept = await this.under.getBlob(id)
    return kept && this.seal.openBlob(this.at('blobs', id), kept)
  }

  async openBlob(id: string): Promise<FileBytes | undefined> {
    await this.settled('blobs', id)
    const kept = await this.under.getBlob(id)
    return kept && this.seal.openRanged(this.at('blobs', id), kept)
  }

  deleteBlob(id: string): Promise<void> {
    return this.inTurn('blobs', id, () => this.under.deleteBlob(id))
  }

  async putDocument(id: string, body: unknown): Promise<void> {
    // as it is now: the caller may go on changing it while its turn comes
    const now = structuredClone(body)
    return this.inTurn('docs', id, async () => this.under.putDocument(id, await this.seal.sealDocument(this.at('docs', id), now)))
  }

  async getDocument(id: string): Promise<unknown | undefined> {
    await this.settled('docs', id)
    const kept = await this.under.getDocument(id)
    return kept === undefined ? undefined : this.seal.openDocument(this.at('docs', id), kept)
  }

  deleteDocument(id: string): Promise<void> {
    return this.inTurn('docs', id, () => this.under.deleteDocument(id))
  }

  /** Names are in clear. The writes on their way come first, as they do for a read. */
  async keys(of: 'blobs' | 'docs'): Promise<string[]> {
    await Promise.allSettled(this.writes.values())
    return this.under.keys(of)
  }

  async clear(): Promise<void> {
    await Promise.allSettled(this.writes.values())
    return this.under.clear()
  }

  close(): void {
    this.under.close()
  }
}

/** The envelopes of the drawings: the records that carry a `projectId`, by name, since what a sealed one holds is not to be seen. */
const ENVELOPE = 'creative:meta:'

/**
 * `rekeyDocuments` in an encrypted vault. A record is bound to its name, so one
 * that moves is opened and sealed again; and that takes longer than a transaction
 * stays open, so each is read, made, and written on its own.
 */
export async function rekeySealed(seal: VaultSeal, db: IDBDatabase, id: string): Promise<void> {
  const run = <T>(work: (store: IDBObjectStore) => IDBRequest<T>, write = false) =>
    new Promise<T>((resolve, reject) => {
      const tx = db.transaction('docs', write ? 'readwrite' : 'readonly')
      const req = work(tx.objectStore('docs'))
      tx.oncomplete = () => resolve(req.result)
      tx.onabort = () => reject(tx.error)
    })
  const at = (name: string) => ({ db: db.name, store: 'docs', name })
  const known = new Set((await run((store) => store.getAllKeys())).map(String))
  for (const key of known) {
    const nextKey = rekeyKey(key, id)
    if (nextKey === key ? !key.startsWith(ENVELOPE) : known.has(nextKey)) continue
    const value = await seal.openDocument(at(key), await run<unknown>((store) => store.get(key)))
    const owned = (value as { projectId?: unknown } | null)?.projectId === LEGACY_STARTER_ID
    if (nextKey === key && !owned) continue
    const next = await seal.sealDocument(at(nextKey), owned ? { ...(value as object), projectId: id } : value)
    await run((store) => store.put(next, nextKey), true)
  }
}

import * as Y from 'yjs'
import type { DocPersistence } from '@/lib/crdt/docPersistence'
import { openDatabase } from '../openDatabase'
import { vaultLocal } from '../vaultLocal'
import type { Place } from './record'

/**
 * The shared state of a document in an encrypted vault: what `y-indexeddb` does,
 * in the same database and the same two stores, with every update sealed.
 *
 * A transaction does not stay open for a cipher, so updates are sealed first and
 * written in order, one batch at a time; what came in meanwhile is one update by
 * the next. That is a moment in which an edit is nowhere on the disk. A page that
 * goes in it leaves the rest in localStorage, sealed at once, and the next load
 * takes it from there.
 */

const UPDATES = 'updates'
/** From this many updates on they are made into one, once it is quiet. */
export const TRIM_FROM = 500
const QUIET_MS = 1000

export interface UpdateCipher {
  seal(at: Place, bytes: Uint8Array): Promise<unknown>
  open(at: Place, kept: unknown): Promise<Uint8Array>
}

/** Those let go of and not finished writing: who opens the same one again waits for it. */
const closing = new Map<string, Promise<void>>()

const toText = (bytes: Uint8Array): string => {
  let text = ''
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(text)
}
/** What was left in localStorage, as an update again. */
export const toBytes = (text: string): Uint8Array => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))

export class SealedUpdates implements DocPersistence {
  readonly whenSynced: Promise<void>
  private readonly opening: Promise<IDBDatabase>
  /** Not yet handed to the cipher; `flying` is, and is not on the disk. */
  private waiting: Uint8Array[] = []
  private flying: Uint8Array | null = null
  /** One thing at a time: the reading, then each batch, and the trimming between them. */
  private turn: Promise<void>
  /** What this left in localStorage, or found there. */
  private left: string | null = null
  /** Every update up to this key is in the document. Null until they have been read. */
  private seen: number | null = null
  private count = 0
  private quiet: ReturnType<typeof setTimeout> | undefined
  private over: Promise<void> | null = null

  constructor(
    private readonly cipher: UpdateCipher,
    private readonly name: string,
    private readonly doc: Y.Doc,
  ) {
    // what the document held before it was given to this
    const already = Y.encodeStateAsUpdate(doc)
    if (already.length > 2) this.waiting.push(already)
    this.opening = (closing.get(name) ?? Promise.resolve()).then(() =>
      openDatabase(name, 1, (db) => {
        if (!db.objectStoreNames.contains(UPDATES)) db.createObjectStore(UPDATES, { autoIncrement: true })
        // y-indexeddb asks for both, should the vault be in clear again
        if (!db.objectStoreNames.contains('custom')) db.createObjectStore('custom')
      }),
    )
    const loaded = this.load()
    // with an update that does not open, the document is not what was kept: nobody is told that it is
    this.whenSynced = new Promise((done) => void loaded.then(() => !this.over && done(), (err: unknown) => console.error('[vault] the shared state could not be read', err)))
    this.turn = loaded.then(
      () => this.write(),
      () => this.write(),
    )
    doc.on('update', this.keep)
    doc.on('destroy', this.destroy)
    if (typeof window !== 'undefined') window.addEventListener('pagehide', this.leave)
  }

  private async load(): Promise<void> {
    const db = await this.opening
    // as y-indexeddb: "forget this device" is not kept waiting
    db.onversionchange = () => db.close()
    this.left = this.leftBehind()
    const rest = this.left === null ? null : toBytes(this.left)
    // to be written before it is taken away, whatever becomes of the reading
    if (rest) this.waiting.unshift(rest)
    const { updates, last } = await this.read(0)
    if (this.over) return
    this.apply(rest ? [...updates, rest] : updates)
    this.count = updates.length
    this.seen = last
  }

  private leftBehind(): string | null {
    try {
      return vaultLocal.getItem(this.name)
    } catch {
      return null
    }
  }

  private apply(updates: readonly Uint8Array[]): void {
    Y.transact(this.doc, () => updates.forEach((update) => Y.applyUpdate(this.doc, update)), this, false)
  }

  /** The updates after a key, opened, and the last key there is. */
  private async read(after: number): Promise<{ updates: Uint8Array[]; last: number }> {
    const db = await this.opening
    const [keys, kept] = await new Promise<[number[], unknown[]]>((resolve, reject) => {
      const tx = db.transaction(UPDATES)
      const range = IDBKeyRange.lowerBound(after, true)
      const keys = tx.objectStore(UPDATES).getAllKeys(range)
      const kept = tx.objectStore(UPDATES).getAll(range) as IDBRequest<unknown[]>
      tx.oncomplete = () => resolve([keys.result as number[], kept.result])
      tx.onabort = () => reject(tx.error)
    })
    // the database numbers these itself, once they are sealed: the number is not part of it
    const updates = await Promise.all(kept.map((one) => this.cipher.open(this.at, one)))
    return { updates, last: keys.at(-1) ?? after }
  }

  private get at(): Place {
    return { db: this.name, store: UPDATES, name: null }
  }

  /** Put one in; `upTo` goes in the same transaction, being part of it. */
  private async add(update: Uint8Array, upTo?: number): Promise<void> {
    const sealed = await this.cipher.seal(this.at, update)
    const db = await this.opening
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(UPDATES, 'readwrite')
      tx.objectStore(UPDATES).add(sealed)
      if (upTo !== undefined) tx.objectStore(UPDATES).delete(IDBKeyRange.upperBound(upTo))
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
  }

  private readonly keep = (update: Uint8Array, origin: unknown): void => {
    if (origin === this) return
    this.waiting.push(update)
    // one batch is on its way behind this turn already
    if (this.waiting.length === 1) this.turn = this.turn.then(() => this.write())
  }

  private async write(): Promise<void> {
    if (!this.waiting.length) return
    const batch = (this.flying = this.waiting.length === 1 ? this.waiting[0] : Y.mergeUpdates(this.waiting))
    this.waiting = []
    try {
      await this.add(batch)
      this.flying = null
      this.count++
      this.forgetLeft()
    } catch (err) {
      // no room, or closed under it: tried again shortly, and when the page goes
      this.flying = null
      this.waiting.unshift(batch)
      console.error('[vault] the shared state could not be saved', err)
      // `keep` starts a turn for the first one waiting, and this is it
      if (!this.over) this.retry()
      return
    }
    if (this.count >= TRIM_FROM && !this.over) {
      clearTimeout(this.quiet)
      this.quiet = setTimeout(() => (this.turn = this.turn.then(() => this.trim()).catch((err: unknown) => console.error('[vault] trim', err))), QUIET_MS)
    }
  }

  private retry(): void {
    clearTimeout(this.quiet)
    this.quiet = setTimeout(() => (this.turn = this.turn.then(() => this.write())), QUIET_MS * 5)
  }

  /** Make one of them all. Another tab writes here too: only what this one has read goes. */
  private async trim(): Promise<void> {
    if (this.seen === null || this.over) return
    const { updates, last } = await this.read(this.seen)
    if (this.over) return
    this.apply(updates)
    await this.add(Y.encodeStateAsUpdate(this.doc), last)
    this.seen = last
    this.count = 1
  }

  /** The page is going, perhaps for good: what is not on the disk goes where writing is at once. */
  private readonly leave = (): void => {
    if (!this.flying && !this.waiting.length) return
    try {
      const there = this.leftBehind()
      if (there !== null && there !== this.left) {
        // another tab went first: its edits go into the database with ours, should this page come back
        this.waiting.unshift(toBytes(there))
        if (!this.over) this.turn = this.turn.then(() => this.write())
      }
      const text = toText(Y.mergeUpdates(this.flying ? [this.flying, ...this.waiting] : this.waiting))
      vaultLocal.setItem(this.name, text)
      this.left = text
    } catch (err) {
      console.error('[vault] the last edits could not be kept', err)
    }
  }

  private forgetLeft(): void {
    if (this.left === null || this.waiting.length) return
    // another tab may have left more since
    if (this.leftBehind() === this.left) vaultLocal.removeItem(this.name)
    this.left = null
  }

  readonly destroy = (): Promise<void> => {
    if (this.over) return this.over
    clearTimeout(this.quiet)
    this.doc.off('update', this.keep)
    this.doc.off('destroy', this.destroy)
    this.over = this.turn
      .then(() => this.write())
      .then(async () => {
        // it could not be written: as when the page goes
        this.leave()
        if (typeof window !== 'undefined') window.removeEventListener('pagehide', this.leave)
        ;(await this.opening).close()
      })
      .catch(() => {})
      .then(() => {
        if (closing.get(this.name) === this.over) closing.delete(this.name)
      })
    closing.set(this.name, this.over)
    return this.over
  }
}

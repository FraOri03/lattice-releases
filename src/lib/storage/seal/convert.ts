import { bytesOf } from '@/lib/assets/contentHash'
import type { FileBytes } from '../fileBytes'
import { databasesNamed, kindOf, sealedEntriesOf, type DatabaseKind } from '../slotNames'
import { bootSlot, vaultKey } from '../vaultScope'
import type { Work } from '../vaultWork'
import { isSealedFile, PIECE_BYTES } from './file'
import { isSealed, openBytes, sealBytes, type Place } from './record'
import { toBytes } from './sealedUpdates'
import { SEALED_LOCAL, type Save, type SealedSave } from './session'
import { storeKey, type VaultKey } from './vaultKey'
import { openVaultSeal } from './vaultSeal'

/**
 * A whole vault, from clear to encrypted and back (48.5).
 *
 * Record by record, each put back in its own place in one transaction, so at any
 * moment a record is whole and is of one kind or the other, and says which. Done
 * again from the start it passes over what is done: that is how it goes on after a
 * page that closed. No app may be running on the vault meanwhile (`vaultWork.ts`).
 *
 * What is sealed is opened again and compared before it takes the place of the
 * original, which may be the only copy there is.
 */

export interface Telling {
  progress(done: number, total: number): void
  /** Another tab holds a database open, and this waits for it; or it no longer does. */
  inTheWay(yes: boolean): void
}

/** `openDatabase.ts` keeps an encrypted vault's one above these. */
const CLEAR_VERSION: Record<DatabaseKind, number> = { state: 1, blobs: 2, yjs: 1 }
const STORES: Record<DatabaseKind, readonly [string, IDBObjectStoreParameters?][]> = {
  state: [['vault']],
  blobs: [['blobs'], ['docs']],
  yjs: [['updates', { autoIncrement: true }], ['custom']],
}

function openRaised(name: string, kind: DatabaseKind, tell?: Telling): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, CLEAR_VERSION[kind] + 1)
    req.onupgradeneeded = () => {
      for (const [store, how] of STORES[kind]) if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store, how)
    }
    req.onblocked = () => tell?.inTheWay(true)
    req.onsuccess = () => {
      tell?.inTheWay(false)
      resolve(req.result)
    }
    req.onerror = () => reject(req.error)
  })
}

const ours = async (): Promise<{ name: string; kind: DatabaseKind }[]> => {
  const found = (await databasesNamed(bootSlot())).flatMap((name) => {
    const kind = kindOf(name)
    if (!kind) console.warn('[vault] not a database this build knows, left as it is', name)
    return kind ? [{ name, kind }] : []
  })
  // the vault first: with it sealed, or the key record beside it, no build takes the rest for a vault in clear
  return found.sort((a, b) => Number(b.kind === 'state') - Number(a.kind === 'state'))
}

/** Put every database at the version an older build refuses. Waits for the tabs that hold one. */
export async function raiseDatabases(tell: Telling): Promise<void> {
  for (const { name, kind } of await ours()) (await openRaised(name, kind, tell)).close()
}

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  })

const read = async <T>(db: IDBDatabase, store: string, ask: (on: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const tx = db.transaction(store)
  const req = ask(tx.objectStore(store))
  await done(tx)
  return req.result
}

/** Is there a vault to encrypt? Not in a browser that keeps it in localStorage. */
export async function vaultIsInIdb(): Promise<boolean> {
  const state = (await ours()).find((d) => d.kind === 'state')
  if (!state) return false
  const db = await openRaised(state.name, 'state')
  try {
    return (await read<unknown>(db, 'vault', (s) => s.get('state') as IDBRequest<unknown>)) !== undefined
  } finally {
    db.close()
  }
}

/** Read this many at a time, or this many bytes. */
const AT_ONCE = 16
const BYTES_AT_ONCE = 8 * PIECE_BYTES
/** What a record weighs beside a file's bytes, for the bar. */
const RECORD_WEIGHT = 20_000
const weightOf = (value: unknown) => RECORD_WEIGHT + (value instanceof Blob ? value.size : 0)

/** The same record of the other kind, or undefined for one that stays as it is. */
type Turn = (name: IDBValidKey, value: unknown) => Promise<unknown>

/** Returns how many were turned. */
async function walk(db: IDBDatabase, store: string, turn: Turn, step: (weight: number) => void): Promise<number> {
  const keys = await read(db, store, (s) => s.getAllKeys())
  let turned = 0
  for (let i = 0; i < keys.length; i += AT_ONCE) {
    const tx = db.transaction(store)
    const asked = keys.slice(i, i + AT_ONCE).map((key) => [key, tx.objectStore(store).get(key) as IDBRequest<unknown>] as const)
    await done(tx)
    const rows = asked.map(([key, req]) => ({ key, value: req.result }))
    while (rows.length) {
      const some = rows.splice(0, 1)
      for (let bytes = weightOf(some[0].value); rows.length && (bytes += weightOf(rows[0].value)) <= BYTES_AT_ONCE; ) some.push(rows.shift()!)
      const made = await Promise.all(some.map(async ({ key, value }) => ({ key, value: await turn(key, value) })))
      const changed = made.filter((one) => one.value !== undefined)
      if (changed.length) {
        const write = db.transaction(store, 'readwrite')
        for (const { key, value } of changed) write.objectStore(store).put(value, key)
        await done(write)
      }
      turned += changed.length
      step(some.reduce((sum, { value }) => sum + weightOf(value), 0))
    }
  }
  return turned
}

const differs = () => new Error('what was encrypted does not open to what it was')

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, i) => byte === b[i])

async function sameFile(a: Blob, b: FileBytes): Promise<boolean> {
  if (a.size !== b.size || a.type !== b.type) return false
  for (let at = 0; at < a.size; at += PIECE_BYTES) {
    const end = Math.min(a.size, at + PIECE_BYTES)
    if (!sameBytes(await bytesOf(a.slice(at, end)), b instanceof Blob ? await bytesOf(b.slice(at, end)) : await b.read(at, end))) return false
  }
  return true
}

/** How each kind of record is turned, by database and store. */
async function turns(vault: VaultKey, work: Work): Promise<(db: string, store: string) => Turn> {
  const seal = await openVaultSeal(vault)
  const yjs = await storeKey(vault, 'yjs')
  const at = (db: string, store: string, name: IDBValidKey): Place => ({ db, store, name: String(name) })

  const on: Record<string, (db: string) => Turn> = {
    vault: (db) => async (name, value) => {
      if (name !== 'state' || 'sealed' in (value as Save | SealedSave)) return undefined
      const made = await seal.sealSave(at(db, 'vault', name), value as Save)
      if ((await seal.openSave(at(db, 'vault', name), made)).text !== (value as Save).text) throw differs()
      return made
    },
    docs: (db) => async (name, value) => {
      if (value === undefined || isSealed(value)) return undefined
      const made = await seal.sealDocument(at(db, 'docs', name), value)
      if (JSON.stringify(await seal.openDocument(at(db, 'docs', name), made)) !== JSON.stringify(value)) throw differs()
      return made
    },
    blobs: (db) => async (name, value) => {
      if (value === undefined || (value instanceof Blob && isSealedFile(value))) return undefined
      if (!(value instanceof Blob)) throw new TypeError(`${String(name)} is not a file`)
      const made = await seal.sealBlob(at(db, 'blobs', name), value)
      if (!(await sameFile(value, await seal.openRanged(at(db, 'blobs', name), made)))) throw differs()
      return made
    },
    updates: (db) => async (_, value) => {
      if (isSealed(value)) return undefined
      const place: Place = { db, store: 'updates', name: null }
      const made = await sealBytes(yjs, place, value as Uint8Array)
      if (!sameBytes(await openBytes(yjs, place, made), value as Uint8Array)) throw differs()
      return made
    },
  }
  const off: typeof on = {
    vault: (db) => async (name, value) => (name === 'state' && 'sealed' in (value as Save | SealedSave) ? seal.openSave(at(db, 'vault', name), value as SealedSave) : undefined),
    docs: (db) => async (name, value) => (isSealed(value) ? seal.openDocument(at(db, 'docs', name), value) : undefined),
    blobs: (db) => async (name, value) => (value instanceof Blob && isSealedFile(value) ? seal.openBlob(at(db, 'blobs', name), value) : undefined),
    updates: (db) => async (_, value) => (isSealed(value) ? openBytes(yjs, { db, store: 'updates', name: null }, value) : undefined),
  }
  return (db, store) => (work === 'on' ? on : off)[store](db)
}

/** y-indexeddb writes nothing of its own there, and neither do we. */
const storesOf = (kind: DatabaseKind) => STORES[kind].map(([store]) => store).filter((store) => store !== 'custom')

/**
 * The first move into IndexedDB leaves the whole vault twice in clear until a later
 * load, the entry in localStorage and `copied` (`vaultStorage.ts`). Here the vault
 * has been read back, so they go; an entry that a tab of an older build has written
 * since is kept, and sealed with the others.
 */
async function dropCopies(db: IDBDatabase): Promise<void> {
  const copied = await read<unknown>(db, 'vault', (s) => s.get('copied') as IDBRequest<unknown>)
  if (copied === undefined) return
  const old = vaultKey('lattice-vault-v1')
  if (localStorage.getItem(old) === copied) localStorage.removeItem(old)
  const tx = db.transaction('vault', 'readwrite')
  tx.objectStore('vault').delete('copied')
  await done(tx)
}

/** The edits an encrypted vault left in localStorage as a page closed. In clear nobody looks for them there. */
async function takeIn(name: string, update: Uint8Array): Promise<void> {
  const db = await openRaised(name, 'yjs')
  try {
    const tx = db.transaction('updates', 'readwrite')
    tx.objectStore('updates').add(update)
    await done(tx)
  } finally {
    db.close()
  }
}

async function turnEntries(vault: VaultKey, work: Work): Promise<number> {
  const seal = await openVaultSeal(vault)
  let turned = 0
  for (const name of sealedEntriesOf(bootSlot())) {
    const kept = localStorage.getItem(name)
    if (kept === null) continue
    const isSealedText = kept.startsWith(SEALED_LOCAL)
    if (work === 'on') {
      if (isSealedText) continue
      const made = seal.sealLocal(name, kept)
      if (seal.openLocal(name, made) !== kept) throw differs()
      localStorage.setItem(name, made)
    } else if (kindOf(name) === 'yjs') {
      await takeIn(name, toBytes(isSealedText ? seal.openLocal(name, kept) : kept))
      localStorage.removeItem(name)
    } else {
      if (!isSealedText) continue
      localStorage.setItem(name, seal.openLocal(name, kept))
    }
    turned++
  }
  return turned
}

/** Until a whole pass finds nothing to do. */
export async function convertVault(vault: VaultKey, work: Work, tell: Telling): Promise<void> {
  const turnOf = await turns(vault, work)
  let total = 0
  let sofar = 0
  for (const { name, kind } of await ours()) {
    const db = await openRaised(name, kind, tell)
    for (const store of storesOf(kind)) {
      total += (await read(db, store, (s) => s.count())) * RECORD_WEIGHT
      // a file is not read for its size
      if (store === 'blobs') total += (await read<unknown[]>(db, store, (s) => s.getAll() as IDBRequest<unknown[]>)).reduce<number>((sum, file) => sum + weightOf(file) - RECORD_WEIGHT, 0)
    }
    db.close()
  }
  const step = (weight: number) => tell.progress((sofar = Math.min(total, sofar + weight)), total)
  step(0)

  for (let pass = 0; pass < 10; pass++) {
    let turned = work === 'off' ? await turnEntries(vault, work) : 0
    for (const { name, kind } of await ours()) {
      const db = await openRaised(name, kind, tell)
      try {
        for (const store of storesOf(kind)) turned += await walk(db, store, turnOf(name, store), pass ? () => {} : step)
        if (kind === 'state' && work === 'on') await dropCopies(db)
      } finally {
        db.close()
      }
    }
    if (work === 'on') turned += await turnEntries(vault, work)
    if (!turned) return
  }
  throw new Error('something goes on writing to this vault')
}

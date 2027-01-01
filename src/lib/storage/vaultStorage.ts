import type { StateStorage } from 'zustand/middleware'
import { openDatabase } from './openDatabase'
import type { Place } from './seal/record'
import { vaultClosed, vaultSeal, type Save, type SealedSave } from './seal/session'
import { rekeyJson } from './starterRekey'
import { vaultLocal } from './vaultLocal'
import { starterId, vaultHasKey, vaultKey } from './vaultScope'
import { holdVault } from './vaultWork'

/**
 * Where the vault is written, and whether it was (40.9, 40.10).
 *
 * The vault is one JSON text, rewritten whole on every change. It used to be a
 * `localStorage` entry, which holds a few MB; it is a record in IndexedDB now.
 *
 * The store still reads it synchronously, because half the app reads the store
 * as it is imported: this module awaits the text as it loads, and everything
 * that imports the store waits with it. Without IndexedDB (a test, a browser
 * that refuses it) the vault stays in `localStorage` and nothing waits.
 *
 * ## The move
 *
 * The first load copies the entry into IndexedDB, reads it back, and only then
 * uses it. The old entry stays until a LATER load has read the new one. A tab
 * of the previous build still open meanwhile goes on writing the old entry:
 * what it wrote is merged in by `crossTabVault`, never taken as a deletion.
 *
 * Once the vault has moved, IndexedDB that cannot be opened is not an empty
 * vault: {@link vaultUnreadable} says so and the app does not start, because
 * an app running on the starter project would sync that.
 *
 * ## A save that fails
 *
 * …is a state, not an exception: the edit stays in memory, the app carries on,
 * and `VaultSafety` says so until a write succeeds.
 *
 * ## In an encrypted vault (48.2)
 *
 * The text is sealed on its way to the database and to localStorage, and its time
 * is not. IndexedDB or nothing: there is no falling back to a text in clear, and
 * a vault that has a key and no record is one that was lost, not a new one.
 */

type Saved = Save
type Kept = Saved | SealedSave

const NAME = vaultKey('lattice-vault-v1')
const DB = vaultKey('lattice-vault-state')
/** Set once IndexedDB holds the vault. */
const MOVED = vaultKey('lattice-vault-moved')
/** A save that was still on its way when the page closed. */
const LAST = vaultKey('lattice-vault-last')
const STORE = 'vault'
const OPEN_MS = 10_000
const STATE: Place = { db: DB, store: STORE, name: 'state' }

const local = {
  get(key: string): string | null {
    try {
      return vaultLocal.getItem(key)
    } catch {
      return null
    }
  },
  set(key: string, value: string): void {
    try {
      vaultLocal.setItem(key, value)
    } catch {
      // full, or blocked: every caller has the same thing somewhere better
    }
  },
  drop(key: string): void {
    try {
      localStorage.removeItem(key)
    } catch {
      // as above
    }
  },
}

/* ---------------- is it saved? ---------------- */

let failed = false
const listeners = new Set<() => void>()

/** Is the vault in this tab newer than anything on this device? */
export function vaultUnsaved(): boolean {
  return failed
}

export function subscribeVaultSave(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function noteVaultSave(ok: boolean): void {
  if (failed === !ok) return
  failed = !ok
  for (const fn of [...listeners]) fn()
}

function refused(err: unknown): void {
  console.error('[vault] could not be saved on this device', err)
  noteVaultSave(false)
}

/* ---------------- the database ---------------- */

let db: IDBDatabase | null = null
let forgotten = false

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let late = false
    const timer = setTimeout(() => {
      late = true
      reject(new Error('IndexedDB did not answer'))
    }, OPEN_MS)
    const refuse = (err: unknown) => {
      clearTimeout(timer)
      reject(err)
    }
    const create = (made: IDBDatabase) => void (made.objectStoreNames.contains(STORE) || made.createObjectStore(STORE))
    openDatabase(DB, 1, create).then((opened) => {
      clearTimeout(timer)
      if (late || forgotten) {
        opened.close()
        reject(new Error('too late'))
        return
      }
      const lost = () => {
        opened.close()
        if (db === opened) db = null
      }
      // another tab is deleting it ("forget this device"), or the browser closed it
      opened.onversionchange = lost
      opened.onclose = lost
      resolve(opened)
    }, refuse)
  })
}

/** One transaction, done when it is on disk. */
function run<T>(on: IDBDatabase, work: (store: IDBObjectStore) => IDBRequest<T> | void, write = false): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = on.transaction(STORE, write ? 'readwrite' : 'readonly')
    const req = work(tx.objectStore(STORE))
    tx.oncomplete = () => resolve((req ? req.result : undefined) as T)
    tx.onerror = tx.onabort = () => reject(tx.error)
  })
}

/** Awaited only where there is something to seal. */
const toKeep = (save: Saved): Kept | Promise<Kept> => vaultSeal()?.sealSave(STATE, save) ?? save

async function readState(on: IDBDatabase): Promise<Saved | undefined> {
  const kept = await run<Kept | undefined>(on, (s) => s.get('state') as IDBRequest<Kept | undefined>)
  const seal = vaultSeal()
  if (kept && seal) return seal.openSave(STATE, kept)
  if (kept && ('sealed' in kept || vaultHasKey())) {
    // its key record is gone from localStorage, or it was never opened, or only some of it is sealed
    closed = true
    throw vaultClosed()
  }
  return kept
}

/* ---------------- loading ---------------- */

let inIdb = false
let unreadable = false
/** Sealed, and nothing here to open it with. */
let closed = false
let loaded: string | null = null
let leftover: string | null = null

/** The vault is in IndexedDB and IndexedDB will not open: the app must not start. */
export function vaultUnreadable(): boolean {
  return unreadable
}

export function vaultInIdb(): boolean {
  return inIdb
}

/** What a tab of the build before the move wrote to the old entry, once. */
export function takeLeftover(): string | null {
  const text = leftover
  leftover = null
  if (text !== null) local.drop(NAME)
  return text
}

/** The save the page closed on, where it is newer than what reached the database. */
function closedOn(saved: Saved | undefined): Saved | null {
  try {
    const last = JSON.parse(local.get(LAST) ?? 'null') as Saved | null
    return last && typeof last.text === 'string' && last.at > (saved?.at ?? 0) ? last : null
  } catch {
    return null
  }
}

async function load(): Promise<void> {
  const encrypted = vaultSeal() !== null || vaultHasKey()
  if (typeof indexedDB === 'undefined') {
    unreadable = encrypted
    return
  }
  const old = local.get(NAME)
  try {
    const opened = await open()
    db = opened
    const saved = await readState(opened)
    const last = closedOn(saved)
    if (saved || last) {
      const newest = (last ?? saved) as Saved
      loaded = newest.text
      if (last) {
        const kept = await toKeep(last)
        await run(opened, (s) => void s.put(kept, 'state'), true)
      }
      local.drop(LAST)
      const copied = await run<string | undefined>(opened, (s) => s.get('copied') as IDBRequest<string | undefined>)
      // the copy has been read back on a load of its own: the original may go
      if (old !== null && old === copied) local.drop(NAME)
      else leftover = old
      if (copied !== undefined) await run(opened, (s) => void s.delete('copied'), true)
    } else if (encrypted) {
      throw new Error('the vault has a key, and nothing it opens')
    } else if (old !== null) {
      await run(
        opened,
        (s) => {
          s.put({ at: Date.now(), text: old } satisfies Saved, 'state')
          s.put(old, 'copied')
        },
        true,
      )
      const back = await run<Saved>(opened, (s) => s.get('state') as IDBRequest<Saved>)
      if (back.text !== old) throw new Error('the copy does not read back')
      loaded = old
    }
    if (loaded !== null) local.set(MOVED, '1')
    inIdb = true
  } catch (err) {
    console.error('[vault] IndexedDB could not be read', err)
    db?.close()
    db = null
    // never moved: the entry in localStorage is still the vault
    unreadable = encrypted || closed || local.get(MOVED) !== null
    if (unreadable) noteVaultSave(false)
  }
  const starter = starterId()
  if (loaded !== null && starter) loaded = rekeyJson(loaded, starter)
}

/** The vault as it is on this device now, whichever tab wrote it. */
export async function readVault(): Promise<string | null> {
  if (!inIdb) return local.get(vaultKey('lattice-vault-v1'))
  db ??= await open()
  return (await readState(db))?.text ?? null
}

/* ---------------- saving ---------------- */

/** Not yet handed to the database; `flying` is, and has not landed. */
let pending: Saved | null = null
let flying: Saved | null = null
let channel: BroadcastChannel | null = null

/** One save at a time, always the newest text: a drag saves every frame. */
async function pump(): Promise<void> {
  while (pending && !forgotten) {
    const save = (flying = pending)
    pending = null
    try {
      const kept = await toKeep(save)
      db ??= await open()
      await run(db, (s) => void s.put(kept, 'state'), true)
      noteVaultSave(true)
      local.set(MOVED, '1')
      local.drop(LAST)
      channel?.postMessage('saved')
    } catch (err) {
      if (!forgotten) refused(err)
    }
  }
  flying = null
}

function saveToIdb(text: string): void {
  if (forgotten) return
  pending = { at: Date.now(), text }
  if (!flying) void pump()
}

/**
 * The page is closing. A transaction already under way normally lands; the
 * newest text also goes where writing is synchronous, for when it does not.
 */
function onPageHide(): void {
  const newest = pending ?? flying
  if (forgotten || !newest) return
  local.set(LAST, JSON.stringify(newest))
  // sealed, this one would be late for a page that reloads
  if (pending && db && !vaultSeal()) void run(db, (s) => void s.put(newest, 'state'), true).catch(() => {})
}

/** Told when ANOTHER tab has saved. Only where the vault is in IndexedDB. */
export function onSavedElsewhere(listener: () => void): () => void {
  channel?.addEventListener('message', listener)
  return () => channel?.removeEventListener('message', listener)
}

/** "Forget this device": let go of the database, and write nothing more. */
export function closeVault(): void {
  forgotten = true
  pending = null
  db?.close()
  db = null
}

export const vaultStorage: StateStorage = {
  getItem: (name) => {
    if (inIdb || unreadable) {
      const text = loaded
      loaded = null // several MB, and nothing asks twice
      return text
    }
    return localStorage.getItem(name)
  },
  setItem: (name, value) => {
    if (unreadable) return
    if (inIdb) return saveToIdb(value)
    try {
      localStorage.setItem(name, value)
      noteVaultSave(true)
    } catch (err) {
      refused(err)
    }
  },
  removeItem: (name) => localStorage.removeItem(name),
}

// before anything is read: another tab may be about to encrypt it
holdVault()
await load()

if (inIdb) {
  if (typeof BroadcastChannel !== 'undefined') channel = new BroadcastChannel(NAME)
  window.addEventListener('pagehide', onPageHide)
}

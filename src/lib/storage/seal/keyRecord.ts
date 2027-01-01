import { KEY_RECORD, vaultKey } from '../vaultScope'
import { WORK, type Work } from '../vaultWork'

/**
 * The key record is kept twice, in localStorage and beside the vault: without it
 * nobody opens the vault, the right password included. Beside the vault there is
 * also what is being done to it, because a browser puts localStorage on the disk
 * some seconds late, and a power cut would lose it.
 */

const DB = vaultKey('lattice-vault-state')
const STORE = 'vault'
const NAME = 'key'
const WORK_NAME = 'work'
const PATIENCE_MS = 3000
/** After a crash a browser puts its databases right before it opens them. */
const LONG_PATIENCE_MS = 20_000
/** An encrypted vault's (`openDatabase.ts`), and that of one about to be, or that was. */
const VERSION = 2

export const recordHere = (): string | null => localStorage.getItem(vaultKey(KEY_RECORD))

/** On the disk when it resolves, and not only on its way: the work is sealed after it. */
async function write(put: (store: IDBObjectStore) => void): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION)
    req.onupgradeneeded = () => void (req.result.objectStoreNames.contains(STORE) || req.result.createObjectStore(STORE))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite', { durability: 'strict' })
      put(tx.objectStore(STORE))
      tx.oncomplete = () => resolve()
      // an error aborts it, and only then does it say which
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

export interface Beside {
  readonly record: string | null
  readonly work: Work | null
}

/**
 * What is beside the vault, or an error if that cannot be known: "nothing is being
 * done to it" would start the app on a vault that is half of one kind. The database
 * is taken as it is: one that is not there is not made.
 */
export function readBeside(patience = LONG_PATIENCE_MS): Promise<Beside> {
  return new Promise<Beside>((resolve, reject) => {
    setTimeout(() => reject(new Error('the vault did not open in time')), patience)
    let made = false
    const req = indexedDB.open(DB)
    req.onupgradeneeded = () => {
      made = true
      req.transaction?.abort()
    }
    req.onerror = () => (made ? resolve({ record: null, work: null }) : reject(req.error))
    req.onsuccess = () => {
      const db = req.result
      try {
        const tx = db.transaction(STORE)
        const record = tx.objectStore(STORE).get(NAME) as IDBRequest<unknown>
        const work = tx.objectStore(STORE).get(WORK_NAME) as IDBRequest<unknown>
        tx.oncomplete = () =>
          resolve({
            record: typeof record.result === 'string' ? record.result : null,
            work: work.result === 'on' || work.result === 'off' ? work.result : null,
          })
        tx.onabort = () => reject(tx.error)
      } catch (err) {
        reject(err)
      } finally {
        db.close()
      }
    }
  })
}

/** The copy of the record, if there is one to be had. */
export const recordBeside = (): Promise<string | null> => readBeside(PATIENCE_MS).then((found) => found.record, () => null)

/** Keep it in both places. */
export async function keepRecord(text: string): Promise<void> {
  localStorage.setItem(vaultKey(KEY_RECORD), text)
  await write((store) => void store.put(text, NAME))
}

/** The work begins, or goes the other way: from here on, a page that opens this vault finishes it first. */
export async function beginWork(work: Work, record: string): Promise<void> {
  await write((store) => {
    store.put(record, NAME)
    store.put(work, WORK_NAME)
  })
  const kept = await readBeside()
  if (kept.record !== record || kept.work !== work) throw new Error('the key record does not read back')
  localStorage.setItem(vaultKey(WORK), work)
  localStorage.setItem(vaultKey(KEY_RECORD), record)
  if (recordHere() !== record) throw new Error('the key record does not read back')
}

/** All of it is done. In clear, the record goes too: beside the vault first, since the one here can finish this again. */
export async function endWork(work: Work): Promise<void> {
  await write((store) => {
    if (work === 'off') store.delete(NAME)
    store.delete(WORK_NAME)
  })
  if (work === 'off') localStorage.removeItem(vaultKey(KEY_RECORD))
  localStorage.removeItem(vaultKey(WORK))
}

/** localStorage lost it and the vault did not: put it back. The next load asks for the password. */
export async function restoreRecord(): Promise<boolean> {
  const text = recordHere() === null ? await recordBeside() : null
  if (text === null) return false
  localStorage.setItem(vaultKey(KEY_RECORD), text)
  return true
}

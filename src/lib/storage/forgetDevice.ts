import { storage } from './StorageProvider'
import { closeVault, readVault } from './vaultStorage'
import { canListDatabases, databasesNamed } from './slotNames'
import { bootSlot, vaultKey } from './vaultScope'
import { wipeVault, type ForgetResult } from './wipe'

/**
 * forgetDevice — take this vault off this machine (#257).
 *
 * Namespacing keeps two accounts from reading each other's work, but it
 * never removes anything: sign out and every byte you wrote is still in
 * `localStorage` and IndexedDB, under a slot nothing on screen mentions, for
 * as long as the browser profile lives. On a shared or borrowed machine that
 * is the whole problem restated — the next person cannot open it through the
 * app, and can open it through devtools.
 *
 * This is the delete that was missing. It is deliberately about the CURRENT
 * slot only: a page load is keyed to one scope (see `vaultScope`), and
 * reaching into another account's bytes from inside their neighbour's session
 * is the operation this file exists to prevent, not to provide.
 */

/**
 * Names IndexedDB holds for this slot, when the browser will not enumerate.
 *
 * `indexedDB.databases()` is unimplemented in Firefox, and a wipe that
 * quietly skipped every Yjs room there would be the worst kind of half-done.
 * So the fallback reconstructs the names from the same two facts the app
 * builds them from: the blob store, and one room per project per doc kind
 * (`crdt/ProjectRoom`). The project ids come from the persisted vault, read
 * directly — this runs before anything is deleted, and going through the
 * store would import the entire app to list some strings.
 */
async function guessDatabaseNames(): Promise<string[]> {
  const names = [vaultKey('lattice-vault-blobs'), vaultKey('lattice-vault-state')]
  try {
    const raw = await readVault()
    if (raw) {
      const state = (
        JSON.parse(raw) as { state?: { projects?: Record<string, unknown>; presentDocs?: Record<string, { projectId?: string }> } }
      ).state
      for (const id of Object.keys(state?.projects ?? {})) {
        names.push(vaultKey(`lattice-yjs-${id}-content`), vaultKey(`lattice-yjs-${id}-collab`))
      }
      // a deck's shared state has a database of its own (44.2)
      for (const [id, d] of Object.entries(state?.presentDocs ?? {})) {
        if (d?.projectId) names.push(vaultKey(`lattice-yjs-${d.projectId}-pitch-${id}`))
      }
    }
  } catch {
    // an unreadable vault still gets its blob store deleted
  }
  return names
}

/** Every IndexedDB database that belongs to `slot`. */
async function databasesOf(slot: string): Promise<string[]> {
  if (typeof indexedDB === 'undefined') return []
  try {
    if (canListDatabases()) return await databasesNamed(slot)
  } catch {
    // enumeration refused (some privacy modes): fall through to the guess
  }
  return guessDatabaseNames()
}

/**
 * Delete this slot's vault: every namespaced `localStorage` key, every
 * IndexedDB database, and the map entry that pointed at them.
 *
 * The open connections go first. `deleteDatabase` waits on `blocked` for as
 * long as anything holds the database, so closing the blob store and
 * destroying the CRDT rooms is not tidiness — it is the difference between
 * deleting the vault and reporting that we did.
 *
 * The CRDT layer is imported dynamically on purpose: this module is reached
 * from Settings, and a static edge would pull Yjs into every bundle that
 * touches storage.
 *
 * The caller reloads afterwards. Everything still in memory belongs to the
 * vault that just stopped existing, and `vaultScope` resolves once per page
 * load, so there is no honest way to carry on without one.
 */
export async function forgetThisDevice(): Promise<ForgetResult> {
  const slot = bootSlot()

  const names = await databasesOf(slot)

  storage.close()
  closeVault()
  try {
    const { yjsManager } = await import('@/lib/crdt/YjsManager')
    yjsManager.stop()
    yjsManager.destroyRooms()
  } catch {
    // no CRDT layer loaded in this session: nothing of its to close
  }

  return wipeVault(names)
}

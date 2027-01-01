import { dropKey } from './seal/handover'
import { canListDatabases, databasesNamed, entriesOf, kindOf } from './slotNames'
import { bootScope, bootSlot, KEY_RECORD, releaseSlot, vaultKey } from './vaultScope'

/** Deleting this page's vault, for whoever has let go of it: the app (`forgetDevice.ts`), or a page that could not open it. */

/** What went, so the caller can say it rather than claim it. */
export interface ForgetResult {
  keys: number
  databases: number
  /**
   * Databases whose deletion was still blocked when we stopped waiting.
   *
   * A connection nobody told us about (a second tab on the same profile) is
   * enough. The request stays queued and completes when that connection
   * closes, so this is "not yet", not "never" — but it is not a guarantee,
   * and the UI says so instead of reporting a clean wipe.
   */
  blocked: string[]
}

/** How long a blocked deletion is given before we stop waiting on it. */
const BLOCKED_GRACE_MS = 2_000

function deleteDatabase(name: string): Promise<'deleted' | 'blocked'> {
  return new Promise((resolve) => {
    let settled = false
    const settle = (outcome: 'deleted' | 'blocked') => {
      if (settled) return
      settled = true
      resolve(outcome)
    }
    let req: IDBOpenDBRequest
    try {
      req = indexedDB.deleteDatabase(name)
    } catch {
      settle('blocked')
      return
    }
    req.onsuccess = () => settle('deleted')
    // a database that was never there is not a failure to report
    req.onerror = () => settle('deleted')
    req.onblocked = () => setTimeout(() => settle('blocked'), BLOCKED_GRACE_MS)
  })
}

/**
 * Every database named, every `localStorage` key of this slot, and the map entry
 * that pointed at them.
 */
export async function wipeVault(names: string[]): Promise<ForgetResult> {
  const slot = bootSlot()
  try {
    // an encrypted vault's key goes first, here and beside the vault: without it the
    // rest is noise, should this stop halfway
    localStorage.removeItem(vaultKey(KEY_RECORD))
  } catch {
    // storage blocked, as below
  }
  const blocked: string[] = []
  let databases = 0
  for (const name of [...names].sort((a, b) => Number(kindOf(b) === 'state') - Number(kindOf(a) === 'state'))) {
    if ((await deleteDatabase(name)) === 'blocked') blocked.push(name)
    else databases++
  }

  let keys = 0
  try {
    const doomed = entriesOf(slot)
    for (const key of doomed) localStorage.removeItem(key)
    keys = doomed.length
  } catch {
    // storage blocked: the databases above are still gone
  }

  // last, and only now: while the map still pointed here, a failure halfway
  // through left a vault that could be found again and finished off
  releaseSlot(bootScope())

  return { keys, databases, blocked }
}

/**
 * The same from the page that asks for the password, for who has lost it and the
 * code (48.5). Nobody is signed out: with the vault gone, this is a device on which
 * the account is new, and what is on Drive comes back.
 *
 * @returns how many databases another tab still holds; the browser deletes them once it lets go.
 */
export async function eraseLockedVault(): Promise<number> {
  const names = canListDatabases() ? await databasesNamed(bootSlot()) : [vaultKey('lattice-vault-state'), vaultKey('lattice-vault-blobs')]
  // the program's list of folders on this PC is by workspace, and the next vault may have one of the same name
  if (__DESKTOP__) await import('@/desktop/program').then(forgetFoldersOf).catch(console.error)
  const { blocked } = await wipeVault(names)
  await dropKey()
  return blocked.length
}

async function forgetFoldersOf({ askProgram, callProgram }: typeof import('@/desktop/program')): Promise<void> {
  const { links } = await askProgram<{ links: Record<string, { path: string }> }>('folders')
  const slot = bootSlot()
  // the files of its projects, too: they stay, and are opened again by picking them
  for (const { path } of await askProgram<{ path: string }[]>('ocs')) await callProgram('ocs/forget', 'POST', { path })
  for (const [workspace, { path }] of Object.entries(links)) {
    if (slot ? !workspace.endsWith(`::${slot}`) : workspace.includes('::')) continue
    await callProgram('folders/none', 'POST', { workspace })
    await callProgram('folders/forget', 'POST', { path })
  }
}

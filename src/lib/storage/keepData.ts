import { downloadText } from '@/lib/download'
import { exportVaultFull } from '@/store/useStore'
import { vaultLocal } from './vaultLocal'
import { vaultKey } from './vaultScope'

/**
 * Asking the browser to keep the vault, and the person to keep a copy (40.9).
 *
 * A browser may drop a site's data when the disk is short unless the site asked
 * it not to. Chromium and Safari decide by themselves; Firefox asks the person.
 * So the question waits until there is something to lose, and is asked once.
 */

export type Kept = 'kept' | 'not-kept' | 'unknown'

export async function keptByBrowser(): Promise<Kept> {
  try {
    if (!navigator.storage?.persisted) return 'unknown'
    return (await navigator.storage.persisted()) ? 'kept' : 'not-kept'
  } catch {
    return 'unknown'
  }
}

/** Ask, and answer what the browser said. */
export async function askBrowserToKeep(): Promise<Kept> {
  try {
    if (!navigator.storage?.persist) return 'unknown'
    return (await navigator.storage.persist()) ? 'kept' : 'not-kept'
  } catch {
    return 'unknown'
  }
}

const ASKED = () => vaultKey('lattice-asked-to-keep')

/** Ask on the person's behalf, the first time this vault holds something of theirs. */
export async function askOnce(): Promise<void> {
  try {
    if (vaultLocal.getItem(ASKED())) return
    vaultLocal.setItem(ASKED(), String(Date.now()))
  } catch {
    return
  }
  if ((await keptByBrowser()) === 'not-kept') await askBrowserToKeep()
}

/* ---------------- a copy now and then ---------------- */

const DAY = 24 * 60 * 60 * 1000
export const BACKUP_EVERY_MS = 14 * DAY
const BACKUP = () => vaultKey('lattice-backup-at')

/**
 * Is it time to offer a copy? Never on the first visit: the clock starts the
 * first time this is asked, and restarts whenever a copy is taken or declined.
 */
export function backupDue(now = Date.now()): boolean {
  try {
    const at = Number(vaultLocal.getItem(BACKUP()))
    if (at > 0) return now - at >= BACKUP_EVERY_MS
    restartBackupClock(now)
  } catch {
    // storage blocked: there is no clock to keep
  }
  return false
}

export function restartBackupClock(now = Date.now()): void {
  try {
    vaultLocal.setItem(BACKUP(), String(now))
  } catch {
    // as above
  }
}

/** The whole vault, as a file. */
export async function downloadVault(): Promise<void> {
  downloadText('vault.lattice.json', JSON.stringify(await exportVaultFull()), 'application/json')
  restartBackupClock()
}

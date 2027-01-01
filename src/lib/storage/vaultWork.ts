import { staysOpen } from './stayOpen'
import { KEY_RECORD, vaultHasKey, vaultKey } from './vaultScope'

/**
 * Turning encryption on or off, as the rest of Lattice needs to know of it (48.5).
 *
 * It is done by a page that has not started the app (`seal/setup.ts`), because
 * nothing may write while records change from one kind to the other. This module
 * is how that page is asked for, and how the others make room for it. It is in the
 * first load, and small for that.
 */

/** What Settings asks the next page for. */
export type Wish = 'on' | 'off' | 'password' | 'code' | 'windows'
/** What is being done to the vault, and is not finished. */
export type Work = 'on' | 'off'

/** In sessionStorage: this tab only, and once. */
const WISH = 'lattice-vault-wish'
/** In localStorage, so that the other tabs hear of it. `seal/keyRecord.ts` keeps another beside the vault. */
export const WORK = 'lattice-vault-work'

const oneOf = <T extends string>(value: string | null, known: readonly T[]): T | null => known.find((one) => one === value) ?? null

export const workHere = (): Work | null => oneOf(localStorage.getItem(vaultKey(WORK)), ['on', 'off'])

/** Leave the app for the page that does it. What is not saved yet is, as on any reload. */
export function wishFor(wish: Wish): void {
  sessionStorage.setItem(WISH, wish)
  window.location.reload()
}

/** Taken once: a page that is reloaded goes back to the app. */
export function takeWish(): Wish | null {
  const wish = oneOf(sessionStorage.getItem(WISH), ['on', 'off', 'password', 'code', 'windows'])
  sessionStorage.removeItem(WISH)
  return wish
}

/** Does something come before the app? */
export function vaultComesFirst(): boolean {
  try {
    return vaultHasKey() || workHere() !== null || sessionStorage.getItem(WISH) !== null
  } catch {
    // storage blocked: there is nothing here to open
    return false
  }
}

/** Reload once another tab is about to change the vault. Returns how to stop listening. */
export function giveWay(): () => void {
  const heard = (e: StorageEvent) => {
    // a call, or a film being made, is not cut short for it: the page that waits asks for this tab to be closed
    if (e.key === vaultKey(WORK) && e.newValue !== null && !staysOpen()) window.location.reload()
    // it is in clear again, or deleted: this tab has the key of nothing
    if (e.key === vaultKey(KEY_RECORD) && e.newValue === null) window.location.reload()
  }
  window.addEventListener('storage', heard)
  return () => window.removeEventListener('storage', heard)
}

const TURN = vaultKey('lattice-vault-turn')
const locks = (): LockManager | undefined => (typeof navigator === 'undefined' ? undefined : navigator.locks)

/**
 * This page runs the app on this vault, for as long as it is open. One that comes
 * while another tab waits to change the vault, and did not know, starts again.
 */
export function holdVault(): void {
  if (typeof window === 'undefined') return
  giveWay()
  void locks()
    ?.request(TURN, { mode: 'shared', ifAvailable: true }, (lock) => (lock ? new Promise(() => {}) : window.location.reload()))
    .catch(() => {})
}

/** Run with no app on this vault in any tab, and nobody else changing it. */
export function aloneWithVault<T>(run: () => Promise<T>): Promise<T> {
  return locks()?.request(TURN, run) ?? run()
}

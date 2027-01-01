import { SEALED_LOCAL, setVaultSeal, vaultClosed, vaultSeal, type VaultSeal } from './seal/session'
import { rekeyStarter, vaultHasKey } from './vaultScope'

/**
 * localStorage, for everything that belongs to one account's vault.
 *
 * The same three calls, as synchronous as they were. In a vault that is not
 * encrypted they are localStorage's own; in one that is, what is kept is sealed.
 * Whatever is named with `vaultKey` goes through here (`vaultLocal.test.ts` holds
 * every file to it); what is not, a tool's habits, stays with localStorage.
 *
 * A vault that is encrypted and not open is not an empty one: it reads as an
 * error, and nothing is written over it.
 */
export const vaultLocal = {
  getItem(name: string): string | null {
    const kept = localStorage.getItem(name)
    if (kept === null) return null
    const seal = vaultSeal()
    if (seal) return seal.openLocal(name, kept)
    if (kept.startsWith(SEALED_LOCAL)) throw vaultClosed()
    return kept
  },
  setItem(name: string, text: string): void {
    const seal = vaultSeal()
    if (!seal && vaultHasKey()) throw vaultClosed()
    localStorage.setItem(name, seal ? seal.sealLocal(name, text) : text)
  },
  removeItem(name: string): void {
    localStorage.removeItem(name)
  },
}

/**
 * For zustand's `createJSONStorage`, which keeps nothing where asking for the
 * storage throws. That is what a browser with storage blocked does.
 */
export function storeInVault(): typeof vaultLocal {
  void localStorage.length
  return vaultLocal
}

/**
 * From here on, this page's vault is an encrypted one, open. Before any store is
 * imported: they read what they keep as they load.
 */
export function installVaultSeal(seal: VaultSeal, byWindows = false): void {
  setVaultSeal(seal, byWindows)
  rekeyStarter(() => ({
    ...vaultLocal,
    get length() {
      return localStorage.length
    },
    key: (i) => localStorage.key(i),
  }))
}

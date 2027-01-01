import { vaultLocal } from './vaultLocal'
import { bootSlot, readMap, SLOT_SEPARATOR } from './vaultScope'

/**
 * Entries that were one for the whole browser until 48.2, though they hold what
 * somebody made or name their projects: an account saw the other's, and "forget
 * this device" left them. Nobody can say whose they are, so every vault here gets
 * a copy, once, and the shared one goes.
 *
 * Imported by who reads them, before they do, and not by the first load. A vault
 * that is about to be encrypted calls it first: the copies are in clear.
 */
const ONCE_SHARED: Readonly<Record<string, string>> = {
  'lattice.creative.flux.library': 'lattice-flux-looks',
  'lattice.creative.flux.easings': 'lattice-flux-easings',
  'lattice.storage.releases.v1': 'lattice-storage-releases',
}

export function shareOut(): void {
  try {
    for (const [shared, base] of Object.entries(ONCE_SHARED)) {
      const kept = localStorage.getItem(shared)
      if (kept === null) continue
      const mine = bootSlot()
      for (const slot of new Set([mine, ...Object.values(readMap())])) {
        const own = slot ? `${base}${SLOT_SEPARATOR}${slot}` : base
        if (localStorage.getItem(own) !== null) continue
        // this page's own vault may be an encrypted one
        if (slot === mine) vaultLocal.setItem(own, kept)
        else localStorage.setItem(own, kept)
      }
      localStorage.removeItem(shared)
    }
  } catch {
    // blocked, or out of room: the shared one is still there for the next time
  }
}

shareOut()

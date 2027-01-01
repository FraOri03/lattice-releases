import { vaultLocal } from '@/lib/storage/vaultLocal'
import { vaultKey } from '@/lib/storage/vaultScope'
import { cityKey, validBrowserKey } from './runtime/cityKey.js'

/**
 * The map studio's provider keys (#965): Google's browser key for the
 * photorealistic 3D city, MapTiler's public key for its satellite.
 *
 * The studio first kept them in the tab — Google's in `sessionStorage`,
 * MapTiler's in component state — so every new tab, and every reload for
 * MapTiler, asked again. The audit left "keep them with Lattice's settings"
 * open. They follow the rules `lib/ai/byok.ts` keeps for an AI key:
 *
 *  - **per account**: the name goes through `vaultKey`, so another account
 *    on this browser reads nothing, and "forget this device" takes them;
 *  - **never synced**: the vault's `localStorage` is not what Drive moves;
 *  - **only to its vendor**: Google's goes to the Maps script, MapTiler's in
 *    its tile URLs, and an export never carries either: whoever plays an
 *    exported deck types their own, as before;
 *  - **removable**: "Disconnect" clears it here and in the tab.
 *
 * The player still reads Google's key from the tab (`runtime/worldCity`),
 * because an exported deck has no vault. So reading the key here also puts
 * it in this tab, where the studio, the preview frame and an audience window
 * opened from it (which copies the tab's session) find it.
 */

export type MapKeyId = 'google' | 'maptiler'

const BASE: Readonly<Record<MapKeyId, string>> = {
  google: 'lattice-pitch-google-maps-key',
  maptiler: 'lattice-pitch-maptiler-key',
}

/** Google's browser keys have one shape; MapTiler's are an opaque token, so only its alphabet is checked. */
export const validMapKey = (id: MapKeyId, key: string): boolean => (id === 'google' ? validBrowserKey(key) : /^[\w-]{8,128}$/.test(key))

function read(id: MapKeyId): string {
  try {
    return vaultLocal.getItem(vaultKey(BASE[id])) ?? ''
  } catch {
    return ''
  }
}

/** The account's key for a provider, or '' — and Google's, also in this tab for the player. */
export function mapKey(id: MapKeyId): string {
  let key = read(id)
  // a key typed before this build lived in the tab alone: the first read keeps it
  if (!key && id === 'google' && typeof window !== 'undefined') {
    const tab = cityKey(window)
    if (tab) key = setMapKey('google', tab)
  }
  if (!validMapKey(id, key)) return ''
  if (id === 'google' && typeof window !== 'undefined') cityKey(window, key)
  return key
}

/** Keep a key for the account, or clear it with ''; returns what is now kept ('' for a key of the wrong shape). */
export function setMapKey(id: MapKeyId, key: string): string {
  const value = key.trim()
  const ok = validMapKey(id, value)
  try {
    if (ok) vaultLocal.setItem(vaultKey(BASE[id]), value)
    else vaultLocal.removeItem(vaultKey(BASE[id]))
  } catch {
    // private mode: the key still works in this tab
  }
  if (id === 'google' && typeof window !== 'undefined') cityKey(window, ok ? value : '')
  return ok ? value : ''
}

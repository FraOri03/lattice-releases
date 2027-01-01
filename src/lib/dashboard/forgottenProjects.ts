import { vaultLocal } from '@/lib/storage/vaultLocal'
import { vaultKey } from '@/lib/storage/vaultScope'

/**
 * Projects this vault deleted forever (#769).
 *
 * The account index keeps a row for every project a device ever published —
 * a publish never deletes, by design (see `api/tree.ts`) — so a project
 * purged here came straight back on Home under *Not on this device yet*, and
 * opening it failed: there was nothing left to fetch it from. Nobody but this
 * account had ever held it, which is exactly the `unverified` footing.
 *
 * So the purge is written down here, and Home leaves out an `unverified` row
 * for a project this vault deleted. A row the server vouches for through a
 * membership is still shown: somebody else holds that project, and it can
 * genuinely be brought back.
 *
 * Local and per account on purpose: telling the server to drop a row by id
 * would let anyone who knows an id remove it from somebody else's tree.
 */

const MAX = 500

const key = () => vaultKey('lattice-forgotten-projects')

function read(): string[] {
  try {
    const raw = vaultLocal.getItem(key())
    const parsed = raw ? (JSON.parse(raw) as unknown) : []
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** Record that this vault deleted a project for good. */
export function rememberForgottenProject(id: string): void {
  try {
    const ids = read().filter((x) => x !== id)
    ids.push(id)
    vaultLocal.setItem(key(), JSON.stringify(ids.slice(-MAX)))
  } catch {
    // storage full or blocked: the row may come back, nothing is lost
  }
}

/** Did this vault delete the project for good? */
export function isForgottenProject(id: string): boolean {
  return read().includes(id)
}

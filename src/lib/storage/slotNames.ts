import { STARTER_ID_KEY } from './starterRekey'
import { KEY_RECORD, keyBelongsToSlot, SLOT_SEPARATOR } from './vaultScope'
import { WORK } from './vaultWork'

/**
 * What one vault has on this device, by name: for encrypting all of it, and for
 * deleting all of it.
 */

/** When somebody last did something here (`seal/idle.ts`). A time, and nothing else. */
export const SEEN = 'lattice-vault-seen'

/** Read before the vault is open. */
const BEFORE_IT_OPENS: readonly string[] = [KEY_RECORD, WORK, STARTER_ID_KEY, SEEN]

/**
 * The device's, though their names are those of the one vault that has no suffix.
 * Whoever reads them speaks to localStorage itself (`vaultLocal.test.ts`).
 */
export const OF_THE_DEVICE: readonly string[] = [
  'lattice-pc-meters',
  'lattice-library-uploads',
  'lattice-material-editor-view',
  'lattice-material-editor-split',
  'lattice-studio3d-renderer',
]

const baseOf = (name: string): string => name.split(SLOT_SEPARATOR)[0]

/** Every localStorage entry of a vault. */
export function entriesOf(slot: string): string[] {
  return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((key): key is string => key !== null && keyBelongsToSlot(key, slot))
}

/** Those that an encrypted vault keeps sealed. */
export const sealedEntriesOf = (slot: string): string[] =>
  entriesOf(slot).filter((key) => !BEFORE_IT_OPENS.includes(baseOf(key)) && !OF_THE_DEVICE.includes(key))

/** Can this browser say which databases there are? Without that, some would stay in clear and nobody would know. */
export const canListDatabases = (): boolean => typeof indexedDB !== 'undefined' && typeof indexedDB.databases === 'function'

export async function databasesNamed(slot: string): Promise<string[]> {
  return (await indexedDB.databases()).map((d) => d.name).filter((name): name is string => !!name && keyBelongsToSlot(name, slot))
}

export type DatabaseKind = 'state' | 'blobs' | 'yjs'

/** Which of ours it is, or null. */
export function kindOf(name: string): DatabaseKind | null {
  const base = baseOf(name)
  if (base === 'lattice-vault-state') return 'state'
  if (base === 'lattice-vault-blobs') return 'blobs'
  return base.startsWith('lattice-yjs-') ? 'yjs' : null
}

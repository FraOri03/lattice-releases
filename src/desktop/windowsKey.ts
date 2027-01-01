import { callProgram } from './program'
import type { WindowsSeal } from '@/lib/storage/seal/vaultKey'

/**
 * The key of an encrypted vault, with the program (`desktop/src/vault.rs`, 48.6).
 * Keys go and come in hexadecimal, under the name the vault's key has.
 */
const ask = async (what: string, id: string, body?: string): Promise<string | null> =>
  ((await (await callProgram(`vault-key/${what}`, 'POST', { id }, body)).json()) as { key: string | null } | null)?.key ?? null

const given = async (key: Promise<string | null>): Promise<string> => {
  const found = await key
  if (found === null) throw new Error('the program gave no key')
  return found
}

/** Windows seals a key for this user of this PC, and opens it for nobody else. */
export const windows: WindowsSeal = {
  seal: (id, key) => given(ask('seal', id, key)),
  open: (id, sealed) => given(ask('open', id, sealed)),
}

/**
 * An open key is kept in the program's memory for the page that is reloaded. On the
 * site the service worker does it (`seal/handover.ts`), and the program has none.
 */
export const heldKey = (id: string): Promise<string | null> => ask('held', id)
export const holdKey = (id: string, key: string): void => void ask('hold', id, key).catch((err: unknown) => console.error('[vault] a reload will ask for the password', err))
export const forgetKey = (id: string): Promise<unknown> => ask('drop', id)

/** What Edge remembers of the fields filled before the vault was encrypted, titles among them. It is in clear, in the program's folder. */
export const forgetTyped = (): Promise<unknown> => callProgram('typed/forget', 'POST')

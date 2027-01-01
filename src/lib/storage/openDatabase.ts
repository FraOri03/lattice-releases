import { vaultSeal } from './seal/session'
import { vaultHasKey } from './vaultScope'

/**
 * Open one of the vault's databases, at the version its vault calls for.
 *
 * An encrypted vault keeps its databases one version up. A build from before
 * encryption, a rollback or a tab nobody closed, asks for the old version, is
 * refused by the browser, and says it could not open the vault. Without that it
 * would take a sealed record for a missing one, start from an empty vault and
 * sync that.
 *
 * A database does not come down again. A vault that was encrypted and is not any
 * more stays one up, in clear, and there is no key record beside it.
 */
export async function openDatabase(name: string, clearVersion: number, upgrade: (db: IDBDatabase) => void): Promise<IDBDatabase> {
  const ask = (version: number) =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(name, version)
      req.onupgradeneeded = () => upgrade(req.result)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  if (vaultSeal()) return ask(clearVersion + 1)
  try {
    return await ask(clearVersion)
  } catch (err) {
    if ((err as { name?: string } | null)?.name !== 'VersionError' || vaultHasKey()) throw err
    return ask(clearVersion + 1)
  }
}

import { showUnlock } from '@/components/account/unlockScreen'
import { windows } from '@/desktop/windowsKey'
import type { Work } from '../vaultWork'
import type { waitForKey } from './handover'
import { recordBeside, recordHere } from './keyRecord'
import { SealError } from './record'
import { changeOpener, opensWithWindows, readKeyRecord, roundsForThisDevice, unlockVault, type KeyRecord, type Opener, type VaultKey } from './vaultKey'

/** How long another tab, or the worker, may take to answer before the password is asked for. An answer is taken after that too. */
const ANSWER_MS = 300

/** The record, from beside the vault where localStorage's is damaged. */
async function findRecord(): Promise<KeyRecord> {
  try {
    return readKeyRecord(recordHere() ?? '')
  } catch (err) {
    if (!(err instanceof SealError) || err.problem !== 'damaged') throw err
    const text = await recordBeside()
    if (text === null) throw err
    return readKeyRecord(text)
  }
}

const erase = async () => (await import('../wipe')).eraseLockedVault()

/** The vault's record. One that cannot be used says so, and this never resolves. */
export async function usableRecord(): Promise<KeyRecord> {
  try {
    return await findRecord()
  } catch (err) {
    showUnlock({ broken: err instanceof SealError && err.problem === 'newer' ? 'newer' : 'damaged', erase })
    return new Promise(() => {})
  }
}

/** localStorage's, read again: while this page waited, another may have changed the password. */
function latest(opened: KeyRecord): KeyRecord {
  try {
    return readKeyRecord(recordHere() ?? '')
  } catch {
    return opened
  }
}

/** The key that another page has, or that somebody opens here; and the record as it is by then. */
export async function askKey(record: KeyRecord, waiting: ReturnType<typeof waitForKey>, unfinished?: Work): Promise<{ key: VaultKey; record: KeyRecord }> {
  const byWindows = __DESKTOP__ && opensWithWindows(record)
  if (byWindows) {
    try {
      const key = await unlockVault(record, { windows })
      waiting.stop()
      return { key, record }
    } catch (err) {
      // on another PC, or after an administrator has set the Windows password
      console.error('[vault] Windows does not open it any more', err)
    }
  }
  const quick = await Promise.race([waiting.key, new Promise<null>((resolve) => setTimeout(() => resolve(null), ANSWER_MS))])
  let changedHere: KeyRecord | null = null
  const key = quick ?? (await asked(record, waiting.key, (changed) => (changedHere = changed), byWindows, unfinished))
  waiting.stop()
  return { key, record: changedHere ?? latest(record) }
}

/** Ask for the password, or for the code and a new password, until one opens it or another tab does. Where Windows opened it, for the code. */
function asked(record: KeyRecord, elsewhere: Promise<VaultKey>, onChanged: (record: KeyRecord) => void, byWindows: boolean, unfinished?: Work): Promise<VaultKey> {
  return new Promise((resolve) => {
    const withCode = async (code: string, by: Opener) => {
      const changed = await changeOpener(record, { code }, by)
      const key = await unlockVault(changed, { code })
      onChanged(changed)
      resolve(key)
    }
    const screen = showUnlock({
      erase,
      unfinished,
      async withPassword(password) {
        resolve(await unlockVault(record, { password }))
      },
      withCode: async (code, password) => withCode(code, { password, rounds: await roundsForThisDevice() }),
      backToWindows: byWindows ? (code) => withCode(code, { windows }) : undefined,
    })
    void elsewhere.then((key) => {
      screen.opening()
      resolve(key)
    })
  })
}

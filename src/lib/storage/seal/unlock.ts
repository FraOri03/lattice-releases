import { closeGate } from '@/components/account/gate'
import { holdKey } from '@/desktop/windowsKey'
import { installVaultSeal } from '../vaultLocal'
import { vaultHasKey } from '../vaultScope'
import { giveWay, takeWish, workHere } from '../vaultWork'
import { askKey, usableRecord } from './askKey'
import { shareKey, waitForKey } from './handover'
import { lockWhenIdle } from './idle'
import { keepRecord, readBeside, recordHere } from './keyRecord'
import { rememberNothingTyped } from './typed'
import { opensWithWindows, readKeyRecord, whenOpened, type VaultKey } from './vaultKey'
import { openVaultSeal } from './vaultSeal'

/**
 * What comes before the app: finishing what was begun on the vault, or doing what
 * Settings asked for, and opening the vault with a key that another page has or by
 * asking. Returns when the app may start; a vault that cannot be opened says so and
 * stays there.
 */
export async function openThisVault(): Promise<void> {
  giveWay()
  if (__DESKTOP__) whenOpened(holdKey)
  const wish = takeWish()
  let key: VaultKey | null = null
  if (workHere() || (vaultHasKey() && (await readBeside()).work)) key = await (await import('./setup')).finishWork()
  else if (wish) {
    // the page before this one handed the key on, and not for long: taken now, for who changes their mind
    const early = vaultHasKey() ? waitForKey((await usableRecord()).id) : null
    key = await (await import('./setup')).setUp(wish)
    if (key) early?.stop()
    else if (early) key = await openedWith(early)
  }
  if (!key && vaultHasKey()) key = await openedWith()
  closeGate()
  // in clear, or in clear again
  if (!key) return

  const byWindows = __DESKTOP__ && opensWithWindows(readKeyRecord(recordHere() ?? ''))
  installVaultSeal(await openVaultSeal(key), byWindows)
  shareKey(key)
  rememberNothingTyped()
  if (!byWindows) lockWhenIdle()
}

async function openedWith(early?: ReturnType<typeof waitForKey>): Promise<VaultKey> {
  const found = await usableRecord()
  const { key, record } = await askKey(found, early ?? waitForKey(found.id))
  // both places have it, and a failure there is not one of opening the vault
  await keepRecord(JSON.stringify(record)).catch((err: unknown) => console.error('[vault] the key record could not be copied', err))
  return key
}

import { showSetup, type SetupScreen } from '@/components/account/setupScreen'
import { forgetTyped, windows } from '@/desktop/windowsKey'
import { vaultHasKey, vaultKey } from '../vaultScope'
import { aloneWithVault, WORK, workHere, type Wish, type Work } from '../vaultWork'
import { askKey } from './askKey'
import { convertVault, raiseDatabases, vaultIsInIdb } from './convert'
import { dropKey, shareKey, waitForKey } from './handover'
import { beginWork, endWork, keepRecord, readBeside, recordHere } from './keyRecord'
import { SealError } from './record'
import { changeCode, changeOpener, createVaultKey, opensWithWindows, readKeyRecord, roundsForThisDevice, unlockVault, type KeyRecord, type Opener, type Secret, type VaultKey } from './vaultKey'

/**
 * What Settings → Security asks for, done before the app starts (48.5): encryption
 * on and off, another password, another recovery code; and in the Windows program,
 * Windows in the place of the password, or back (48.6).
 *
 * Changing what opens the vault writes the key record again. Turning encryption
 * on or off goes through the whole vault (`convert.ts`), and has three moments: the
 * other tabs are told (`WORK` in localStorage) and let go; the databases go up a
 * version and the key record is written, with what is being done, on the disk; the
 * records are turned. A page closed in the first leaves the vault as it was. After
 * that, the next page that opens this vault goes on from where it stopped.
 */

const never = () => new Promise<never>(() => {})
const reload = () => {
  window.location.reload()
  return never()
}
const written = () => readKeyRecord(recordHere() ?? '')
/** Windows, if that is what opens this vault. */
const byWindows = () => (__DESKTOP__ && opensWithWindows(written()) ? windows : undefined)
const byPassword = async (password: string) => ({ password, rounds: await roundsForThisDevice() })

/** The vault's key, once it is encrypted and open; null where the app starts, or the password is asked, as if nothing had been asked for. */
export async function setUp(wish: Wish): Promise<VaultKey | null> {
  // asked for in one tab, and done in another meanwhile
  if ((wish === 'on') === vaultHasKey()) return null
  const screen = showSetup()
  if (wish === 'on') return turnOn(screen)
  if (__DESKTOP__ && wish === 'windows') return toWindows(screen)
  if (wish === 'off') return turnOff(screen)
  if (wish === 'password') return newPassword(screen)
  return newCode(screen)
}

async function turnOn(screen: SetupScreen): Promise<VaultKey | null> {
  const withWindows = __DESKTOP__ ? await screen.chooseOpener(() => createVaultKey({ windows })) : 'password'
  const made = withWindows === 'password' ? await screen.choosePassword(async (password) => createVaultKey(await byPassword(password))) : withWindows
  if (!made) return null
  const daily = opensWithWindows(made.record) ? 'windows' : 'password'
  if (!(await screen.keepCode(made.code, daily))) return null
  await whenAlone(screen, 'on', async () => {
    if (recordHere() !== null || (await readBeside()).work) return reload()
    if (!(await vaultIsInIdb())) throw new Error('there is no vault in IndexedDB')
    // three names all the accounts shared: each vault gets its copy, and this one's is sealed with the rest
    await import('../onceShared')
    await begin(screen, 'on', made.key, made.record)
  })
  await screen.done(daily)
  return made.key
}

async function turnOff(screen: SetupScreen): Promise<VaultKey | null> {
  const record = written()
  const key = await screen.askSecret('off', (secret) => unlockVault(record, secret), byWindows())
  if (!key) return null
  await whenAlone(screen, 'off', async () => {
    if (!vaultHasKey() || (await readBeside()).work) return reload()
    // as it is now: another tab may have changed the password
    await begin(screen, 'off', key, written())
  })
  return key
}

async function newPassword(screen: SetupScreen): Promise<VaultKey | null> {
  const seal = byWindows()
  return screen.changePassword(async (now, next) => replaceOpener(now === null ? { windows: seal! } : { password: now }, await byPassword(next)), seal ? 'the first' : undefined)
}

const toWindows = (screen: SetupScreen): Promise<VaultKey | null> => screen.askSecret('windows', (secret) => replaceOpener(secret, { windows }))

/** Kept once it has been seen to open the vault. */
async function replaceOpener(now: Secret, by: Opener): Promise<VaultKey> {
  const changed = await changeOpener(written(), now, by)
  const key = await unlockVault(changed, by)
  await keepRecord(JSON.stringify(changed))
  return key
}

async function newCode(screen: SetupScreen): Promise<VaultKey | null> {
  let secret: Secret | null = null
  const made = await screen.askSecret('code', async (given) => {
    secret = given
    return changeCode(written(), given)
  }, byWindows())
  if (!made || !secret || !(await screen.keepCode(made.code, byWindows() ? 'windows' : 'password', 'of the old one'))) return null
  // the old one opens the vault until here, should the new one not have been copied
  await keepRecord(JSON.stringify(made.record))
  return unlockVault(made.record, 'code' in secret ? { code: made.code } : secret)
}

/** Tell the other tabs, and wait for them to be gone. Nothing is changed yet, so this can still be given up. */
async function whenAlone(screen: SetupScreen, work: Work, run: () => Promise<void>): Promise<void> {
  const giveUp = () => {
    localStorage.removeItem(vaultKey(WORK))
    void reload()
  }
  localStorage.setItem(vaultKey(WORK), work)
  screen.waiting(giveUp)
  await aloneWithVault(async () => {
    // a page that found nothing begun may have taken it away
    localStorage.setItem(vaultKey(WORK), work)
    try {
      await run()
    } catch (err) {
      console.error('[vault] it could not begin', err)
      await screen.notBegun()
      giveUp()
      await never()
    }
  })
}

async function begin(screen: SetupScreen, work: Work, key: VaultKey, record: KeyRecord): Promise<void> {
  await raiseDatabases(screen.telling(work))
  await beginWork(work, JSON.stringify(record))
  await convert(screen, work, key, record)
}

/** To the end, or back to where it began. In clear again, the page starts anew: this one has read the vault as an encrypted one. */
async function convert(screen: SetupScreen, asked: Work, key: VaultKey, record: KeyRecord): Promise<void> {
  // a page that is reloaded goes on without asking for the password
  shareKey(key)
  for (let work = asked; ; ) {
    try {
      await convertVault(key, work, screen.telling(work))
      await endWork(work)
      if (work === 'on') {
        if (__DESKTOP__) await forgetTyped().catch((err: unknown) => console.error('[vault] what was typed before is still remembered', err))
        return
      }
      await dropKey()
      return await reload()
    } catch (err) {
      console.error(`[vault] turning encryption ${work} stopped`, err)
      const why = (err as { name?: string } | null)?.name === 'QuotaExceededError' ? 'full' : err instanceof SealError ? 'damaged' : 'other'
      if (await screen.stopped(work, why)) continue
      work = work === 'on' ? 'off' : 'on'
      await beginWork(work, JSON.stringify(record))
    }
  }
}

/**
 * A page closed in the middle of it, or another tab is doing it now. When that one
 * is done there is nothing left here, and the vault opens as any other.
 */
export async function finishWork(): Promise<VaultKey | null> {
  const screen = showSetup()
  const slow = setTimeout(() => screen.elsewhere(), 500)
  return aloneWithVault(async () => {
    clearTimeout(slow)
    const { record: text, work } = await readBeside()
    if (!work || text === null) {
      // never begun, or over
      if (workHere()) localStorage.removeItem(vaultKey(WORK))
      return null
    }
    const found = readKeyRecord(text)
    const { key, record } = await askKey(found, waitForKey(found.id), work)
    await beginWork(work, JSON.stringify(record.id === found.id ? record : found))
    await convert(showSetup(), work, key, record)
    return key
  })
}

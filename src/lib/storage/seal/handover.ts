import { forgetKey, heldKey } from '@/desktop/windowsKey'
import { stillThisVault, vaultKey } from '../vaultScope'
import { openedFrom, type VaultKey } from './vaultKey'

/**
 * An open vault's key, from one page to the next, and never written down.
 *
 * Another tab gets it from an open one, over a `BroadcastChannel`. A reload gets it
 * from the service worker (`public/sw.js`), which is given it as the page goes,
 * keeps it in memory for some seconds, and gives it once. In the Windows program,
 * which has no worker, the program keeps it, as long as it runs and the vault is
 * open (48.6). A page that finds none asks for the password.
 */

type Message = { ask: string } | { give: VaultKey } | { lock: string }

const NAME = vaultKey('lattice-vault-open')
const channelOf = () => (typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(NAME))
/** A browser that will not carry the key only means that the password is asked. */
function say(channel: BroadcastChannel | null, message: Message): void {
  try {
    channel?.postMessage(message)
  } catch (err) {
    console.info('[vault] the key does not go to other tabs here', err)
  }
}
/** Absent in a private window of some browsers, and where the page is not served safely. */
const workers = (): ServiceWorkerContainer | undefined => (typeof navigator === 'undefined' ? undefined : navigator.serviceWorker)

/** Wait for a key, from the worker or from a tab that has it, now or when somebody unlocks one. */
export function waitForKey(id: string): { key: Promise<VaultKey>; stop(): void } {
  const channel = channelOf()
  const ports = new MessageChannel()
  let found: (key: VaultKey) => void
  const key = new Promise<VaultKey>((resolve) => (found = resolve))
  const take = (given: VaultKey | null | undefined) => {
    if (given?.id === id) found(given)
  }
  if (channel) {
    channel.onmessage = (e: MessageEvent<Message>) => 'give' in e.data && take(e.data.give)
    say(channel, { ask: id })
  }
  ports.port1.onmessage = (e: MessageEvent<VaultKey | null>) => take(e.data)
  if (__DESKTOP__)
    void heldKey(id)
      .then(async (kept) => take(kept === null ? null : await openedFrom(id, kept)))
      .catch((err: unknown) => console.error('[vault] the program did not say whether it has the key', err))
  const asked = workers()
    ?.getRegistration()
    .then((there) => {
      there?.active?.postMessage({ vault: 'take', id }, [ports.port2])
      return there?.active
    })
    .catch(() => null)
  return {
    key,
    stop() {
      channel?.close()
      ports.port1.close()
      void asked?.then((active) => active?.postMessage({ vault: 'found' }))
    },
  }
}

let held: { key: VaultKey; channel: BroadcastChannel | null } | null = null
let locking = false
/** Asked for its worker each time: a page left open sees more than one. */
let registration: ServiceWorkerRegistration | null = null

/** This page's vault is open: from here on, others may have the key from it. */
export function shareKey(key: VaultKey): void {
  if (held) return
  const channel = channelOf()
  held = { key, channel }
  if (channel) {
    channel.onmessage = (e: MessageEvent<Message>) => {
      if (locking) return
      if ('ask' in e.data && e.data.ask === key.id) say(channel, { give: key })
      if ('lock' in e.data && e.data.lock === key.id) closeThisPage()
    }
    // for the tabs that are asking for the password
    say(channel, { give: key })
  }
  void workers()
    ?.ready.then((ready) => (registration = ready))
    .catch(() => {})
  window.addEventListener('pagehide', () => {
    // signed out, or in with another account: what comes next is not this vault
    if (!locking && stillThisVault()) registration?.active?.postMessage({ vault: 'hold', key })
    else if (__DESKTOP__) void forgetKey(key.id).catch(() => {})
  })
}

/** The next page is not to have it. The program says when that is so, and is to be waited for: a reload would be quicker. */
export function dropKey(): Promise<unknown> | null {
  locking = true
  registration?.active?.postMessage({ vault: 'drop' })
  return __DESKTOP__ && held ? forgetKey(held.key.id).catch((err: unknown) => console.error('[vault] the program still has the key', err)) : null
}

/** What was not saved yet is sealed as the page goes, with the key it still has. */
function closeThisPage(before = () => {}): void {
  const go = () => {
    before()
    window.location.reload()
  }
  const dropped = dropKey()
  if (dropped) void dropped.then(go)
  else go()
}

/** Lock now: every tab of this vault reloads, and none has the key. */
export function lockVault(): void {
  if (!held) return
  const { channel, key } = held
  closeThisPage(() => say(channel, { lock: key.id }))
}

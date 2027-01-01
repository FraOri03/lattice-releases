import { preferredLocale } from '@/lib/i18n/localePreference'
import { gateMessages, unlockMessages } from '@/lib/i18n/unlockMessages'
import type { Work } from '@/lib/storage/vaultWork'
import { openGate } from './gate'

/** The page that opens an encrypted vault (48.4). */

export type Unlock = (
  | {
      withPassword(password: string): Promise<void>
      withCode(code: string, password: string): Promise<void>
      /** Windows opened it, and no longer does: with the code, it is Windows' again (48.6). There is no password. */
      backToWindows?(code: string): Promise<void>
    }
  /** There is nothing to type: the key record cannot be used. */
  | { broken: 'damaged' | 'newer' }
) & {
  /** What was being done to the vault, and goes on once it is open (48.5). */
  unfinished?: Work
  /** Delete what cannot be opened any more. Resolves with how many databases another tab still holds. */
  erase(): Promise<number>
}

export function showUnlock(how: Unlock): { opening(): void } {
  const t = { ...gateMessages[preferredLocale()], ...unlockMessages[preferredLocale()] }
  const gate = openGate(t.title)

  const forWindows = 'backToWindows' in how && !!how.backToWindows
  const theCode = () => gate.field(t.code, { type: 'text', autocomplete: 'off', autocapitalize: 'characters', className: 'field font-mono' })

  /** The way out for who has neither the password nor the code (48.5). */
  const erase = (back: () => void) =>
    gate.form({
      title: t.eraseTitle,
      body: forWindows ? t.eraseBodyWindows : t.eraseBody,
      rows: [],
      action: t.erase,
      danger: true,
      working: t.erasing,
      others: [{ label: t.eraseBack, go: back }],
      async run() {
        const held = await how.erase()
        if (held) gate.say(t.eraseTitle, t.eraseHeld, gate.button(t.reload, () => window.location.reload(), true))
        else window.location.reload()
      },
    })

  if ('broken' in how) {
    const { broken } = how
    const show = () => {
      const reload = gate.button(t.reload, () => window.location.reload(), true)
      // a newer build opens it: there is nothing to give up
      gate.say(t.title, t[broken], reload, ...(broken === 'damaged' ? [gate.button(t.lost, () => erase(show))] : []))
      document.querySelector('main h1')?.parentElement?.setAttribute('role', 'alert')
    }
    show()
    return { opening: () => {} }
  }

  const byPassword = () => {
    const password = gate.field(t.password, { type: 'password', autocomplete: 'current-password' })
    gate.form({
      title: t.title,
      body: how.unfinished ? t.unfinished[how.unfinished] : t.body,
      rows: [password],
      action: t.unlock,
      others: [{ label: t.useCode, go: byCode }],
      run: () => how.withPassword(password.box.value),
      wrong: t.wrongPassword,
    })
  }
  /** Where Windows opened it: the code, and nothing new to remember. */
  const byCodeAlone = () => {
    const code = theCode()
    gate.form({
      title: t.windowsTitle,
      body: t.windowsBody,
      rows: [code],
      action: t.unlock,
      others: [
        { label: t.usePassword, go: byCode },
        { label: t.lostCode, go: () => erase(byCodeAlone) },
      ],
      run: () => how.backToWindows!(code.box.value),
      wrong: t.wrongCode,
    })
  }
  const byCode = () => {
    const code = theCode()
    const passwords = gate.newPassword()
    gate.form({
      title: t.codeTitle,
      body: t.codeBody,
      rows: [code, ...passwords],
      action: t.change,
      others: [
        forWindows ? { label: t.backToCode, go: byCodeAlone } : { label: t.back, go: byPassword },
        { label: forWindows ? t.lostCode : t.lost, go: () => erase(byCode) },
      ],
      run: () => how.withCode(code.box.value, passwords[0].box.value),
      wrong: t.wrongCode,
    })
  }
  if (forWindows) byCodeAlone()
  else byPassword()
  return { opening: () => gate.busy() }
}

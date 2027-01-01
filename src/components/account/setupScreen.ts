import { downloadText } from '@/lib/download'
import { preferredLocale } from '@/lib/i18n/localePreference'
import { setupMessages } from '@/lib/i18n/setupMessages'
import type { Telling } from '@/lib/storage/seal/convert'
import type { Secret, WindowsSeal } from '@/lib/storage/seal/vaultKey'
import type { Work } from '@/lib/storage/vaultWork'
import { el, openGate, Refused } from './gate'

/** The pages that turn encryption on and off, and change what opens it (48.5). Whoever answers null has changed their mind. */
export interface SetupScreen {
  /** In the Windows program: Windows, or a password (48.6). */
  chooseOpener<T>(withWindows: () => Promise<T>): Promise<T | 'password' | null>
  choosePassword<T>(make: (password: string) => Promise<T>): Promise<T | null>
  /** Show the code, and have some of it typed back. */
  keepCode(code: string, daily: Daily, instead?: 'of the old one'): Promise<boolean>
  /** The password, or the code. Where Windows opens the vault it is Windows that is asked, and the person only says yes. */
  askSecret<T>(to: 'off' | 'code' | 'windows', then: (secret: Secret) => Promise<T>, windows?: WindowsSeal): Promise<T | null>
  /** `now` is null where Windows opened the vault until here. */
  changePassword<T>(then: (now: string | null, next: string) => Promise<T>, itIs?: 'the first'): Promise<T | null>
  /** Other tabs are to be gone first. Said when they take a moment. */
  waiting(giveUp: () => void): void
  /** Another tab is doing it. */
  elsewhere(): void
  telling(work: Work): Telling
  notBegun(): Promise<void>
  /** True to try again, false to go back to how it was. */
  stopped(work: Work, why: 'full' | 'damaged' | 'other'): Promise<boolean>
  done(daily: Daily): Promise<void>
}

/** What opens the vault from day to day. */
type Daily = 'windows' | 'password'

/** As a person reads it: the letters a code leaves out are the digits they look like. */
const plain = (typed: string) => typed.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')

const SOON_MS = 400

export function showSetup(): SetupScreen {
  const t = setupMessages[preferredLocale()]
  const gate = openGate(t.onTitle)
  let later: ReturnType<typeof setTimeout> | undefined
  let giveUp: (() => void) | null = null

  const sayWaiting = () => gate.say(t.waitTitle, t.waitBody, ...(giveUp ? [gate.button(t.cancel, giveUp)] : []))
  const titled = (title: string) => {
    clearTimeout(later)
    document.title = title
    return title
  }

  return {
    chooseOpener: (withWindows) =>
      new Promise((resolve) => {
        const about = (words: string) => el('p', { className: 'text-xs text-muted', textContent: words })
        const problem = el('p', { className: 'text-xs text-danger empty:hidden' })
        problem.setAttribute('role', 'alert')
        const all = (off: boolean) => [windows, password].forEach((one) => (one.disabled = off))
        const windows = gate.button(t.withWindows, () => {
          all(true)
          withWindows().then(resolve, (err: unknown) => {
            console.error('[vault] Windows did not take the key', err)
            problem.textContent = t.windowsRefused
            all(false)
          })
        }, true)
        const password = gate.button(t.withPassword, () => resolve('password'))
        const one = (...of: HTMLElement[]) => el('div', { className: 'flex flex-col gap-1.5' }, ...of)
        gate.say(titled(t.onTitle), t.chooseBody, one(windows, about(t.withWindowsWhy)), one(password, about(t.withPasswordWhy)), problem, gate.button(t.cancel, () => resolve(null)))
      }),

    choosePassword: (make) =>
      new Promise((resolve) => {
        const passwords = gate.newPassword()
        gate.form({
          title: titled(t.onTitle),
          body: t.onBody,
          rows: passwords,
          action: t.next,
          working: t.working,
          others: [{ label: t.cancel, go: () => resolve(null) }],
          run: async () => resolve(await make(passwords[0].box.value)),
        })
      }),

    keepCode: (code, daily, instead) =>
      new Promise((resolve) => {
        const groups = code.split('-')
        // the same two while this page lasts: looking again is not a new question
        const first = Math.floor(Math.random() * groups.length)
        const asked = [first, (first + 1 + Math.floor(Math.random() * (groups.length - 1))) % groups.length].sort((a, b) => a - b)
        const others = [{ label: t.cancel, go: () => resolve(false) }]

        const show = () => {
          const shown = el('p', { className: 'select-all rounded-lg border border-bord bg-panel2 p-3 text-center font-mono text-base leading-7' })
          // whole groups, wherever the line breaks
          groups.forEach((group, i) => shown.append(el('span', { className: 'whitespace-nowrap', textContent: i ? `-${group}` : group }), el('wbr')))
          const copy = gate.button(t.copy, () => void navigator.clipboard?.writeText(code).then(() => (copy.textContent = t.copied), () => {}))
          copy.setAttribute('aria-live', 'polite')
          const save = gate.button(t.save, () => downloadText('lattice-recovery-code.txt', t.file[daily](code), 'text/plain'))
          gate.form({
            title: t.codeTitle,
            body: t.codeBody[daily],
            rows: [],
            under: [shown, el('div', { className: 'flex flex-wrap gap-2' }, copy, save)],
            action: t.kept,
            others,
            run: async () => check(),
          })
        }
        const check = () => {
          const rows = asked.map((i) => gate.field(t.group(i + 1), { type: 'text', autocomplete: 'off', autocapitalize: 'characters', className: 'field font-mono' }))
          gate.form({
            title: t.checkTitle,
            body: instead ? t.checkBodyNew : t.checkBody,
            rows,
            action: instead ? t.use : t.start,
            working: t.working,
            others: [{ label: t.seeAgain, go: show }, ...others],
            run: async () => {
              rows.forEach(({ box }, i) => {
                if (plain(box.value) !== groups[asked[i]]) throw new Refused(box, t.wrongGroup)
              })
              resolve(true)
            },
          })
        }
        show()
      }),

    askSecret: (to, then, windows) =>
      new Promise((resolve) => {
        const words = {
          off: { title: t.offTitle, body: __DESKTOP__ ? t.offBodyProgram : t.offBody, action: t.off },
          code: { title: t.newCodeTitle, body: t.newCodeBody, action: t.newCode },
          windows: { title: t.toWindowsTitle, body: t.toWindowsBody, action: t.toWindows },
        }[to]
        const cancel = { label: t.cancel, go: () => resolve(null) }
        titled(words.title)
        const by = (kind: 'password' | 'code') => {
          const secret =
            kind === 'password'
              ? gate.field(t.password, { type: 'password', autocomplete: 'current-password' })
              : gate.field(t.code, { type: 'text', autocomplete: 'off', autocapitalize: 'characters', className: 'field font-mono' })
          gate.form({
            ...words,
            rows: [secret],
            working: t.working,
            others: [kind === 'password' ? { label: t.useCode, go: () => by('code') } : { label: t.usePassword, go: () => by('password') }, cancel],
            run: async () => resolve(await then(kind === 'password' ? { password: secret.box.value } : { code: secret.box.value })),
            wrong: kind === 'password' ? t.wrongPassword : t.wrongCode,
          })
        }
        if (windows) gate.form({ ...words, rows: [], working: t.working, others: [cancel], run: async () => resolve(await then({ windows })) })
        else by('password')
      }),

    changePassword: (then, itIs) =>
      new Promise((resolve) => {
        const now = itIs === 'the first' ? null : gate.field(t.currentPassword, { type: 'password', autocomplete: 'current-password' })
        const passwords = gate.newPassword()
        gate.form({
          title: titled(now ? t.changeTitle : t.firstTitle),
          body: now ? t.changeBody : t.firstBody,
          rows: now ? [now, ...passwords] : passwords,
          action: now ? t.change : t.first,
          working: t.working,
          others: [{ label: t.cancel, go: () => resolve(null) }],
          run: async () => resolve(await then(now?.box.value ?? null, passwords[0].box.value)),
          wrong: t.wrongPassword,
        })
      }),

    waiting(instead) {
      giveUp = instead
      later = setTimeout(sayWaiting, SOON_MS)
    },

    elsewhere: () => gate.say(titled(t.elsewhereTitle), t.elsewhereBody),

    telling(work) {
      let bar: HTMLProgressElement | null = null
      return {
        progress(done, total) {
          clearTimeout(later)
          if (!bar) {
            bar = el('progress', { className: 'h-1.5 w-full accent-accent', max: 100 })
            bar.setAttribute('aria-label', t.doing[work])
            gate.say(t.doing[work], t.doingBody, bar)
          }
          const percent = total ? Math.floor((done / total) * 100) : 100
          bar.value = percent
          titled(`${percent}% · ${t.doing[work]}`)
        },
        inTheWay: (yes) => {
          clearTimeout(later)
          if (yes) sayWaiting()
        },
      }
    },

    notBegun: () => new Promise((resolve) => gate.say(titled(t.notBegunTitle), t.notBegun, gate.button(t.toLattice, resolve, true))),

    stopped: (work, why) =>
      new Promise((resolve) =>
        gate.say(titled(t.stoppedTitle[work]), `${t.why[why]}\n${t.nothingLost}`, el('div', { className: 'flex flex-wrap gap-2' }, gate.button(t.again, () => resolve(true), true), gate.button(t.back[work], () => resolve(false)))),
      ),

    done: (daily) =>
      new Promise((resolve) => {
        const open = gate.button(t.open, () => {
          open.disabled = true
          resolve()
        }, true)
        gate.say(titled(t.doneTitle), t.doneBody[daily], open)
      }),
  }
}

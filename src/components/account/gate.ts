import { preferredLocale } from '@/lib/i18n/localePreference'
import { gateMessages } from '@/lib/i18n/unlockMessages'
import { SealError } from '@/lib/storage/seal/record'
import { MIN_PASSWORD, passwordLongEnough } from '@/lib/storage/seal/vaultKey'

/**
 * What the pages before the app are made of (48.4, 48.5). Written on the document
 * itself: React and the stores come with the app, and the app comes after.
 */

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const made = Object.assign(document.createElement(tag), props)
  made.append(...children)
  return made
}

export interface Field {
  readonly box: HTMLInputElement
  readonly all: HTMLElement
}

export interface Other {
  readonly label: string
  go(): void
}

export interface Form {
  readonly title: string
  readonly body: string
  readonly rows: readonly Field[]
  /** Shown above the button. */
  readonly under?: readonly HTMLElement[]
  readonly action: string
  readonly danger?: boolean
  readonly others?: readonly Other[]
  /** What the button says meanwhile. */
  readonly working?: string
  run(): Promise<void>
  /** Said of the first field when the secret in it is not the right one. */
  readonly wrong?: string
}

/** Something typed that is not right, and what to say of it. */
export class Refused extends Error {
  constructor(
    readonly box: HTMLInputElement,
    readonly why: string,
  ) {
    super(why)
  }
}

export interface Gate {
  field(label: string, input: Partial<HTMLInputElement>, hint?: string): Field
  /** A new password, twice. */
  newPassword(): readonly [Field, Field]
  form(form: Form): void
  /** Words, and what goes under them. The first button gets the focus, or else the title. */
  say(title: string, body: string, ...under: HTMLElement[]): void
  button(label: string, go: () => void, main?: boolean): HTMLButtonElement
  /** The vault is being opened, whoever opens it: the form on screen says so. */
  busy(): void
}

let titleBefore: string | null = null

/** The app comes: the tab has its own name again. What is drawn stays until the app draws over it. */
export function closeGate(): void {
  if (titleBefore !== null) document.title = titleBefore
  titleBefore = null
}

export function openGate(title: string): Gate {
  const locale = preferredLocale()
  const t = gateMessages[locale]
  document.documentElement.lang = locale
  titleBefore ??= document.title
  document.title = title
  // the landing page drawn in its place is for who has no vault here
  document.documentElement.setAttribute('data-landing', 'off')

  const root = document.getElementById('root')!
  const panel = el('main', { className: 'flex w-full max-w-90 flex-col gap-4' })
  root.replaceChildren(el('div', { className: 'flex min-h-dvh items-center justify-center bg-bg p-6 text-ink' }, panel))

  const heading = (title: string, body: string) => {
    const words = body.split('\n').map((line) => el('p', { className: 'text-[13px] text-muted', textContent: line }))
    return [
      el('img', { src: '/favicon.svg', alt: '', width: 40, height: 40 }),
      el('div', { className: 'flex flex-col gap-1.5' }, el('h1', { className: 'text-lg font-semibold outline-none', textContent: title, tabIndex: -1 }), ...words),
    ]
  }

  let fields = 0
  let busy: () => void = () => {}

  const gate: Gate = {
    field(label, input, hint) {
      const id = `gate-${++fields}`
      const box = el('input', { id, className: 'field', required: true, spellcheck: false, ...input })
      const row = el('div', { className: 'flex items-center gap-1.5' }, box)
      if (input.type === 'password') {
        const eye = el('button', { type: 'button', className: 'btn', textContent: t.show })
        eye.setAttribute('aria-controls', id)
        eye.setAttribute('aria-label', `${t.show}: ${label}`)
        eye.onclick = () => {
          const shown = box.type === 'password'
          box.type = shown ? 'text' : 'password'
          eye.textContent = shown ? t.hide : t.show
          eye.setAttribute('aria-label', `${shown ? t.hide : t.show}: ${label}`)
          box.focus()
        }
        row.append(eye)
      }
      const all = el('div', { className: 'flex flex-col gap-1' }, el('label', { htmlFor: id, className: 'text-xs font-medium', textContent: label }), row)
      if (hint) {
        all.append(el('p', { id: `${id}-hint`, className: 'text-[11px] text-muted', textContent: hint }))
        box.setAttribute('aria-describedby', `${id}-hint`)
      }
      return { box, all }
    },

    newPassword: () => [
      gate.field(t.newPassword, { type: 'password', autocomplete: 'new-password' }, t.length(MIN_PASSWORD)),
      gate.field(t.repeat, { type: 'password', autocomplete: 'new-password' }),
    ],

    form({ title, body, rows, under = [], action, danger, others = [], working = t.opening, run, wrong }) {
      const problem = el('p', { className: 'text-xs text-danger empty:hidden' })
      problem.setAttribute('role', 'alert')
      const send = el('button', { type: 'submit', className: danger ? 'btn border-danger text-danger' : 'btn border-accent', textContent: action })
      const links = others.map(({ label, go }) => el('button', { type: 'button', className: 'cursor-pointer self-start text-left text-xs text-muted underline hover:text-ink', textContent: label, onclick: go }))
      const settle = (on: boolean) => {
        for (const button of [send, ...links]) button.disabled = on
        send.textContent = on ? working : action
        send.setAttribute('aria-busy', String(on))
      }
      busy = () => settle(true)
      const refuse = (box: HTMLInputElement | undefined, why: string) => {
        problem.textContent = why
        box?.focus()
        box?.select()
      }
      const made = el('form', { className: 'flex flex-col gap-3', noValidate: true }, ...rows.map((r) => r.all), ...under, problem, send, ...links)
      made.onsubmit = (e) => {
        e.preventDefault()
        if (send.disabled) return
        problem.textContent = ''
        const empty = rows.find((r) => !r.box.value)
        if (empty) return empty.box.focus()
        const at = rows.findIndex((r) => r.box.autocomplete === 'new-password')
        if (at >= 0) {
          const [first, second] = [rows[at].box, rows[at + 1].box]
          if (!passwordLongEnough(first.value)) return refuse(first, t.short(MIN_PASSWORD))
          if (first.value.normalize('NFKC') !== second.value.normalize('NFKC')) return refuse(second, t.different)
        }
        settle(true)
        run().catch((err: unknown) => {
          settle(false)
          if (err instanceof Refused) return refuse(err.box, err.why)
          const mistyped = wrong !== undefined && err instanceof SealError && err.problem === 'wrong-secret'
          if (!mistyped) console.error('[vault] it did not go through', err)
          refuse(rows[0]?.box, mistyped ? wrong : t.failed)
        })
      }
      panel.replaceChildren(...heading(title, body), made)
      ;(rows[0]?.box ?? panel.querySelector('h1'))?.focus()
    },

    say(title, body, ...under) {
      busy = () => {}
      panel.replaceChildren(...heading(title, body), ...under)
      ;(under.map((one) => (one instanceof HTMLButtonElement ? one : one.querySelector('button'))).find(Boolean) ?? panel.querySelector('h1'))?.focus()
    },

    button: (label, go, main) => el('button', { type: 'button', className: main ? 'btn border-accent' : 'btn', textContent: label, onclick: go }),
    busy: () => busy(),
  }
  return gate
}

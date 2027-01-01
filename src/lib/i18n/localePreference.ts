import type { Locale } from '@/types/model'

/**
 * The language chosen before there is an account to store it against (23.9).
 *
 * The vault holds `locale` like it holds the theme, and that is the right home
 * for it — for somebody who has a vault. The portal is seen by visitors who do
 * not: no account, and therefore no scope for the persisted store to be keyed
 * to beyond the guest slot, which a sign-in may or may not adopt.
 *
 * So the choice is mirrored here, in a key that is deliberately **outside** the
 * vault namespace, for the same reason `lattice-login-skipped` is: it is a fact
 * about this browser rather than about an account. It is a fallback and never
 * an override — a vault that carries its own `locale` wins, because that is a
 * choice made by somebody who was signed in.
 *
 * Nothing else in the app reads it. `useI18n` keeps reading the store.
 */

export const LOCALE_KEY = 'lattice-locale'

/**
 * Every locale the product ships, in the order a switch offers them. A list of
 * its own because `Object.keys` of the catalogues hands back `string[]`, which
 * is how a picker ends up able to set a locale that has no catalogue.
 */
export const LOCALES: readonly Locale[] = ['en', 'it']

/** First-run default: honour an Italian browser, else fall back to English. */
export function detectLocale(): Locale {
  if (typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('it')) {
    return 'it'
  }
  return 'en'
}

const isLocale = (v: string | null): v is Locale => v === 'en' || v === 'it'

/**
 * The language an address asks for: `/en/` and `/it/` are the landing page's
 * (`lib/nav/landing.ts`), and the root, which follows the browser, is null.
 */
export function localeOfPath(pathname: string): Locale | null {
  return (/^\/(en|it)\/?$/.exec(pathname)?.[1] as Locale | undefined) ?? null
}

/**
 * The locale a fresh store should start in: the one the address names (`/it/`),
 * then the visitor's own choice if this browser has one, otherwise what the
 * browser's language suggests.
 */
export function preferredLocale(): Locale {
  const asked = localeOfPath(globalThis.location?.pathname)
  if (asked) return asked
  try {
    const stored = localStorage.getItem(LOCALE_KEY)
    if (isLocale(stored)) return stored
  } catch {
    // storage blocked: the browser language is still an honest answer
  }
  return detectLocale()
}

/** Remember a choice for the next page load, signed in or not. */
export function rememberLocale(locale: Locale): void {
  try {
    localStorage.setItem(LOCALE_KEY, locale)
  } catch {
    // the store still holds it for this session, which is all that is lost
  }
}

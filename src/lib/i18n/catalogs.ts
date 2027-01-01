import type { Locale } from '@/types/model'
import type { Catalog } from './messages'
import { preferredLocale } from './localePreference'

/**
 * The words of the language in use, and only those (45.3).
 *
 * `messages.ts` and the files it gathers hold both languages side by side,
 * which is the right way to write them and the wrong way to send them: every
 * visit downloaded the language it was not going to show. The build makes one
 * copy per language (`localePlugin.ts`) and this module loads the one wanted.
 *
 * It waits for that copy as it is evaluated, so whatever imports it — the
 * store builds a new vault's starter project the moment it loads — can read
 * the words at once, as before.
 *
 * App code reads `messages` from here, never from `./messages`: a value
 * imported from there brings both languages back into the first load.
 */

const SOURCES: Record<Locale, () => Promise<{ default: Catalog }>> = {
  en: () => import('virtual:catalog/en'),
  it: () => import('virtual:catalog/it'),
}

const loaded: Partial<Record<Locale, Catalog>> = {}
const loading: Partial<Record<Locale, Promise<void>>> = {}
const extensions: { locale: Locale; extend: (catalog: Catalog) => void }[] = []
const listeners = new Set<() => void>()
let version = 0

export function isLoaded(locale: Locale): boolean {
  return !!loaded[locale]
}

export function registerCatalog(locale: Locale, catalog: Catalog): void {
  loaded[locale] = catalog
  for (const e of extensions) if (e.locale === locale) e.extend(catalog)
  version++
  for (const listener of [...listeners]) listener()
}

/** Fetch a language. A failure is forgotten, so the next request tries again. */
export function loadLocale(locale: Locale): Promise<void> {
  if (loaded[locale]) return Promise.resolve()
  return (loading[locale] ??= SOURCES[locale]()
    .then((m) => registerCatalog(locale, m.default))
    .finally(() => {
      delete loading[locale]
    }))
}

/** Add an environment's own words to a language: now, or when it is loaded. */
export function onCatalog(locale: Locale, extend: (catalog: Catalog) => void): void {
  extensions.push({ locale, extend })
  const catalog = loaded[locale]
  if (catalog) extend(catalog)
}

function read(locale: Locale): Catalog {
  const catalog = loaded[locale]
  if (catalog) return catalog
  // asked for before it is here (a vault that keeps another language): the
  // words on hand for now, and whoever reads through `useI18n` is told
  loadLocale(locale).catch((error) => console.warn('[i18n] could not load', locale, error))
  return (loaded.en ?? loaded.it)!
}

export const messages: Readonly<Record<Locale, Catalog>> = {
  get en() {
    return read('en')
  },
  get it() {
    return read('it')
  },
}

export function subscribeCatalogs(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const catalogsVersion = (): number => version

/** Localised relative time, shared by every surface that shows timestamps. */
export function timeAgo(locale: Locale, ts: number | null | undefined): string {
  const t = messages[locale].time
  if (!ts) return t.never
  const s = Math.floor((Date.now() - ts) / 1000)
  if (s < 10) return t.justNow
  if (s < 60) return t.seconds(s)
  if (s < 3600) return t.minutes(Math.floor(s / 60))
  if (s < 86400) return t.hours(Math.floor(s / 3600))
  return t.days(Math.floor(s / 86400))
}

const first = preferredLocale()
await loadLocale(first)
  // one file missing is not a reason for a white page
  .catch(() => loadLocale(first === 'en' ? 'it' : 'en'))

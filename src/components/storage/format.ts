import type { Locale } from '@/lib/i18n'

/**
 * Sizes and moments as the Remote storage frames write them (39.2): "8,4 MB"
 * and "Oggi, 10:42" in Italian, "8.4 MB" and "Today, 10:42" in English.
 *
 * Binary units, as `formatBytes` uses everywhere else in the app, so the same
 * file is the same number on every screen; but one decimal always, and the
 * locale's own separator — which is what `formatBytes` does not do.
 */

const tag = (locale: Locale) => (locale === 'it' ? 'it-IT' : 'en-GB')

const KB = 1024
const MB = KB * 1024
const GB = MB * 1024

export function formatSize(bytes: number, locale: Locale): string {
  const one = new Intl.NumberFormat(tag(locale), { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  if (bytes < KB) return `${Math.max(0, Math.round(bytes))} B`
  if (bytes < MB) return `${Math.round(bytes / KB)} KB`
  if (bytes < GB) return `${one.format(bytes / MB)} MB`
  return `${one.format(bytes / GB)} GB`
}

/** A ceiling: "50 GB", with a decimal only when it has one. */
export function formatLimit(bytes: number, locale: Locale): string {
  const n = new Intl.NumberFormat(tag(locale), { maximumFractionDigits: 1 })
  if (bytes < GB) return `${n.format(bytes / MB)} MB`
  return `${n.format(bytes / GB)} GB`
}

export function formatTime(at: number, locale: Locale): string {
  return new Intl.DateTimeFormat(tag(locale), { hour: '2-digit', minute: '2-digit' }).format(at)
}

/** Midnight of the day `at` falls in, in the reader's zone. */
const dayOf = (at: number) => {
  const d = new Date(at)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/**
 * "Today, 10:42", "Yesterday, 18:30", or "28 Oct, 16:22". Calendar days, not
 * multiples of 24 h, so the answer stays right across a clock change.
 */
export function formatWhen(
  at: number,
  locale: Locale,
  words: { today: (time: string) => string; yesterday: (time: string) => string },
  now = Date.now(),
): string {
  const time = formatTime(at, locale)
  const today = dayOf(now)
  const day = dayOf(at)
  if (day === today) return words.today(time)
  const yesterday = new Date(today)
  yesterday.setDate(yesterday.getDate() - 1)
  if (day === yesterday.getTime()) return words.yesterday(time)
  const date = new Intl.DateTimeFormat(tag(locale), { day: 'numeric', month: 'short' }).format(at).replace('.', '')
  return `${date}, ${time}`
}

/** "$12.40", "$12,40": the dollar sign first in both languages, as the frames write it, and the locale's own decimals. */
export function formatUsd(amount: number, locale: Locale): string {
  return `$${new Intl.NumberFormat(tag(locale), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount)}`
}

export const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0)

/**
 * "75%", and "<1%" for a share that exists but rounds to nothing: a project's
 * few megabytes against a bucket of model weights is not "0%", which reads as
 * an empty project.
 */
export function percentLabel(part: number, whole: number): string {
  if (whole <= 0 || part <= 0) return '0%'
  const pct = (part / whole) * 100
  return pct < 1 ? '<1%' : `${Math.round(pct)}%`
}

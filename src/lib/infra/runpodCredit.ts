/**
 * What the account behind the deployment's RunPod key has left, and how fast
 * it is going (the sidebar's "RunPod credit", reserved since 13.3).
 *
 * Shared by the endpoint, which reads RunPod and answers, and the sidebar,
 * which draws the answer. Nothing here knows an address or a variable name:
 * the browser never reaches RunPod, and `trustBoundary.test.ts` holds `src/`
 * to that.
 *
 * ## Only what was read
 *
 * 13.3 shipped this row "reserved and named": no key, so no balance, and a
 * balance invented from nothing would be the one thing the row exists to
 * avoid. That rule stays. Each figure is a number RunPod reported, or `null`
 * when it did not — never a guess from the other figures. A reading that
 * could not be taken says why, in one of three words, and carries no number
 * at all.
 *
 * ## Whose figure it is
 *
 * The deployment's. It is the balance of the operator's account, so only an
 * administrator is shown it ({@link RunPodCreditReading} travels on
 * `/api/admin`), and the sidebar tells everyone else that, rather than that
 * the integration does not exist.
 */

/** Why there is no figure: no key, a key RunPod turned down, or RunPod not answering. */
export type RunPodCreditFailure = 'not-configured' | 'refused' | 'unavailable'

export type RunPodCreditReading =
  | {
      readonly state: 'ok'
      /** When it was read. A cached answer keeps the time it was read at. */
      readonly at: number
      /** What the account holds, in US dollars. */
      readonly balanceUsd: number | null
      /** What RunPod billed since midnight UTC, across every resource. */
      readonly spentTodayUsd: number | null
      /** What the account is spending per hour right now. */
      readonly spendPerHourUsd: number | null
    }
  | { readonly state: RunPodCreditFailure; readonly at: number }

/**
 * Hours the balance lasts at the rate it is being spent now.
 *
 * `null` unless both figures were read and money is actually leaving: a rate
 * of nothing would make an infinite runway, which is a claim about the
 * future, and an empty balance has none left to count.
 */
export function runwayHours(balanceUsd: number | null, spendPerHourUsd: number | null): number | null {
  if (balanceUsd === null || spendPerHourUsd === null) return null
  if (!(spendPerHourUsd > 0)) return null
  return Math.max(0, balanceUsd) / spendPerHourUsd
}

/** A figure RunPod sent, as a number — or `null`: an absent field, a word or a NaN is not one. */
export function dollars(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  return Number.isFinite(n) ? n : null
}

/**
 * US dollars, to the cent — and to four places below one, where two would read
 * as "0.00" and a rate of a hundredth of a cent an hour as nothing at all.
 *
 * The same rule as `formatMoney` in `ai/cost.ts`, written again on purpose: that
 * file sits beside the AI price list and the token tables, and the sidebar that
 * shows this figure is on the first load, where importing one function from it
 * would carry the whole list along.
 */
export function formatDollars(locale: string, usd: number): string {
  const digits = usd > 0 && usd < 0.01 ? 4 : 2
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(usd)
}

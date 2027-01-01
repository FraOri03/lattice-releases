import { vaultLocal } from '@/lib/storage/vaultLocal'
import { vaultKey } from '@/lib/storage/vaultScope'
import type { AiUsageProviderId } from './usage.js'

/**
 * A ceiling the user declares, because the vendor publishes none Lattice can
 * read.
 *
 * ## Why this exists at all
 *
 * `usage.ts` refuses to draw a bar against a limit nobody published — it knows
 * what it spent on a key the user pasted and nothing about that key's balance
 * at the vendor. That refusal is right, and it leaves somebody who *does* know
 * their own limit with no way to say so. This is that way: a number the user
 * types, stored on their machine, and used for one thing — the denominator of
 * a bar that would otherwise have none.
 *
 * It is never a control. Nothing here refuses a job, throttles anything or
 * warns a vendor: a declared limit is a way of looking at your own spend, and
 * a surface that let it *stop* work would be enforcing a number Lattice made
 * no promise about.
 *
 * ## Why the windows are five hours and seven days
 *
 * They are the two windows a Claude subscription is rationed on, and therefore
 * the two windows somebody who uses Claude already thinks in. Rolling rather
 * than calendar: "since some Monday" is not what anybody is asking when they
 * ask how much is left, and a rolling window needs no timezone to be right in.
 *
 * Worth saying once, and the settings section does: an API **key** is not
 * metered on these windows at all — Anthropic rations a subscription that way,
 * not the API. What this buys is the same way of reasoning about spend, on
 * numbers the user chose.
 *
 * ## Per account, via `vaultKey`
 *
 * Same namespacing as every other thing kept on the machine (`vaultScope`,
 * and #257 for what happens when it is skipped). Two accounts on one browser
 * must not read each other's numbers.
 */

/** The vault name, before namespacing. */
export const AI_LIMITS_STORAGE_BASE = 'lattice-ai-declared-limits'

export function aiLimitsStorageKey(): string {
  return vaultKey(AI_LIMITS_STORAGE_BASE)
}

/** The two windows a bar can be drawn against. Rolling, and in that order. */
export type AiUsageWindow = 'rolling-5h' | 'rolling-7d'

export const AI_USAGE_WINDOWS = ['rolling-5h', 'rolling-7d'] as const satisfies readonly AiUsageWindow[]

export const AI_USAGE_WINDOW_MS: Readonly<Record<AiUsageWindow, number>> = {
  'rolling-5h': 5 * 60 * 60 * 1000,
  'rolling-7d': 7 * 24 * 60 * 60 * 1000,
}

type Stored = Partial<Record<AiUsageProviderId, Partial<Record<AiUsageWindow, number>>>>

function readAll(): Stored {
  try {
    const raw = vaultLocal.getItem(aiLimitsStorageKey())
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Stored) : {}
  } catch {
    // A vault that cannot be read is a vault with no limits declared, which
    // is a state the surface already renders. Throwing while a panel opens
    // is not.
    return {}
  }
}

function writeAll(value: Stored): void {
  try {
    const empty = Object.values(value).every(
      (windows) => !windows || Object.keys(windows).length === 0,
    )
    if (empty) vaultLocal.removeItem(aiLimitsStorageKey())
    else vaultLocal.setItem(aiLimitsStorageKey(), JSON.stringify(value))
  } catch {
    /* quota, or a private-mode store: the number just will not persist */
  }
}

/**
 * The ceiling declared for this provider and window, in USD.
 *
 * `null` for "none declared", which is a different answer from zero and gets
 * a different bar: no declared limit leaves the track empty and the spend
 * stated on its own, where a declared zero would read as *you have used all
 * of it*.
 */
export function declaredLimit(
  provider: AiUsageProviderId,
  window: AiUsageWindow,
): number | null {
  const value = readAll()[provider]?.[window]
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

/** Store a ceiling, or clear it when the value is not a usable number. */
export function setDeclaredLimit(
  provider: AiUsageProviderId,
  window: AiUsageWindow,
  usd: number | null,
): void {
  const all = readAll()
  const windows = { ...all[provider] }
  if (usd !== null && Number.isFinite(usd) && usd > 0) windows[window] = usd
  else delete windows[window]
  writeAll({ ...all, [provider]: windows })
}

/** Drop every declared limit. "Forget this device", and the tests. */
export function clearDeclaredLimits(): void {
  writeAll({})
}

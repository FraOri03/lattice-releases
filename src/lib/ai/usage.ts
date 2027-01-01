import {
  BYOK_PROVIDERS,
  byokVendorLabel,
  hasByokKey,
  HOSTED_VENDOR_ID,
  type ByokProviderId,
} from './byok.js'
import type { AiHistoryEntry } from './history.js'
import {
  AI_USAGE_WINDOWS,
  AI_USAGE_WINDOW_MS,
  declaredLimit,
  type AiUsageWindow,
} from './declaredLimits.js'

/**
 * What has been spent, per provider, from the record that survived the reload.
 *
 * The panel over the workspace answers "where are my credits going" with one
 * bar a provider, so this is the arithmetic behind those bars — kept out of
 * the component because a sum that decides what a user believes about their
 * own bill deserves tests, and a component cannot be given a history without
 * a DOM.
 *
 * ## Where the numbers come from
 *
 * `history.ts` only, and deliberately: it is written when a job *ends*, it
 * survives a refresh, and it already carries the two things this needs —
 * `vendor`, the stable recipient id a job's disclosure named, and the cost in
 * whichever unit that job was billed in. The live job store is this page
 * load's list and would double-count everything in it.
 *
 * ## What it does not invent
 *
 * There is no ceiling here. Lattice knows what it spent on a key the user
 * pasted; it has no idea what that key's balance is at the vendor, and a bar
 * drawn against a limit nobody published would be a number the user cannot
 * check. So the fill is a **share** — of the money when any of it is priced,
 * of the tokens when none of it is — and {@link AiUsageTotals.basis} says
 * which, so the surface can label the bars rather than leave a reader to
 * guess what full means.
 */

/** The four meters the panel draws, hosted backend included. */
export type AiUsageProviderId = ByokProviderId | 'runpod'

export interface AiUsageProvider {
  readonly id: AiUsageProviderId
  /** The name on screen. A company and a product, so proper nouns, not i18n. */
  readonly label: string
  /**
   * The vendor's own brand colour.
   *
   * A hex literal rather than a theme token: these identify a third party and
   * must stay the same in both themes, which is exactly what a token is for
   * NOT doing. Contrast is not carried by the fill — the value is in words
   * beside every bar — so a brand colour here costs the reader nothing.
   */
  readonly colour: string
  /** The id a job's `disclosure.vendor` carries, and what history is matched on. */
  readonly vendorId: string
  /** The key that enables it, when it is a key the user holds. */
  readonly byokId?: ByokProviderId
  /**
   * Windows this provider is shown in rather than as one lifetime total.
   *
   * Only Anthropic has any, and that is not favouritism: five hours and seven
   * days are the two windows a Claude subscription is rationed on, so they are
   * the two windows somebody who uses Claude already thinks in. Nothing else
   * here rations anything on a clock the user watches, and giving all four two
   * bars would double the panel to say nothing new about three of them.
   *
   * A window only becomes a *bar* once the user has declared a ceiling for it
   * (`declaredLimits.ts`) — see {@link AiUsageWindowRow.fraction}.
   */
  readonly windows?: readonly AiUsageWindow[]
}

/**
 * The vendor id `RunPodAiProvider` puts on every hosted job's disclosure.
 *
 * Defined in `byok.ts` now that RunPod is also a key the user can hold, and
 * re-exported here because this is where every reader already looks for it:
 * it is the join between a history row and a bar, and a rename on one side
 * that missed the other would silently produce a meter that always reads
 * zero.
 */
export { HOSTED_VENDOR_ID }

/**
 * Render order: the deployment's own engine first, then the keys the user
 * holds in the order the settings section lists them. Two surfaces that
 * order the same three vendors differently is a small, constant tax on
 * anybody looking something up in both.
 */
export const AI_USAGE_PROVIDERS: readonly AiUsageProvider[] = [
  { id: 'runpod', label: 'RunPod', colour: '#7A50F2', vendorId: HOSTED_VENDOR_ID },
  {
    id: 'gemini',
    label: byokVendorLabel(BYOK_PROVIDERS.gemini),
    colour: '#4796E3',
    vendorId: BYOK_PROVIDERS.gemini.vendorId,
    byokId: 'gemini',
  },
  {
    id: 'openai',
    label: byokVendorLabel(BYOK_PROVIDERS.openai),
    colour: '#13B48B',
    vendorId: BYOK_PROVIDERS.openai.vendorId,
    byokId: 'openai',
  },
  {
    id: 'anthropic',
    label: byokVendorLabel(BYOK_PROVIDERS.anthropic),
    colour: '#DE7356',
    vendorId: BYOK_PROVIDERS.anthropic.vendorId,
    byokId: 'anthropic',
    windows: AI_USAGE_WINDOWS,
  },
  {
    id: 'qwen',
    label: byokVendorLabel(BYOK_PROVIDERS.qwen),
    colour: '#615CED',
    vendorId: BYOK_PROVIDERS.qwen.vendorId,
    byokId: 'qwen',
  },
]

/**
 * One provider's spend inside one rolling window, against the ceiling the
 * user declared for it.
 *
 * `fraction` is `null` — not zero — when nothing has been declared. The two
 * render differently on purpose: an undeclared window is an empty track and a
 * bare figure, where a zero fraction against a real ceiling means *you have
 * spent none of it*, and a surface that drew those the same way would be
 * inviting the reader to believe a limit exists.
 */
export interface AiUsageWindowRow {
  readonly window: AiUsageWindow
  readonly costUsd: number
  readonly tokens: number
  /** What the user typed in Settings → API keys, in USD. Never read from a vendor. */
  readonly ceilingUsd: number | null
  /** 0–1 of the declared ceiling, or `null` when there is none to divide by. */
  readonly fraction: number | null
}

export interface AiUsageRow {
  readonly provider: AiUsageProvider
  /**
   * Something could run on this right now: a key is stored, or — for the
   * hosted engine, whose credential belongs to the deployment rather than to
   * the user — this build has a backend at all.
   *
   * Independent of the numbers. A key removed after a month of work leaves a
   * row with real spend on it and no way to add more, and both halves of that
   * are worth showing.
   */
  readonly enabled: boolean
  /** What Lattice was able to price. Not what the vendor billed the user. */
  readonly costUsd: number
  /** Input plus output. `cachedInput` is part of `input`, never added twice. */
  readonly tokens: number
  readonly gpuSeconds: number
  /** Jobs that ended on this provider, however they ended. */
  readonly jobs: number
  /** 0–1 of whatever {@link AiUsageTotals.basis} names. */
  readonly share: number
  /**
   * Per-window spend, for a provider that declares windows.
   *
   * Empty for the other three, and a row with any entries here is rendered as
   * those bars *instead of* the share bar rather than as well as: three bars
   * for one vendor is not what anybody asked to see, and the windows are the
   * more specific answer.
   */
  readonly windows: readonly AiUsageWindowRow[]
}

export interface AiUsageTotals {
  readonly rows: readonly AiUsageRow[]
  readonly costUsd: number
  readonly tokens: number
  /**
   * What the bars are a share OF.
   *
   * `cost` whenever anything on a share bar could be priced, `tokens` when
   * work has run there and none of it could be, and `none` when nothing has —
   * which is empty tracks and a sentence, rather than bars whose fill means
   * nothing. Providers drawn in windows are not part of this: their bars are
   * a fraction of a declared ceiling and answer a different question.
   */
  readonly basis: 'cost' | 'tokens' | 'none'
}

/** Money and tokens off one history row, with the units kept apart. */
function add(
  into: { costUsd: number; tokens: number; gpuSeconds: number; jobs: number },
  entry: AiHistoryEntry,
): void {
  into.costUsd += entry.costUsd ?? 0
  // `cachedInput` is part of `input`, not a third bucket: adding it would
  // inflate every cached prompt by the size of its own cache hit.
  into.tokens += (entry.tokens?.input ?? 0) + (entry.tokens?.output ?? 0)
  into.gpuSeconds += entry.gpuSeconds ?? 0
  into.jobs += 1
}

/**
 * Fold a history into one row per provider.
 *
 * Rows with no matching provider are dropped rather than bucketed into an
 * "other": everything that runs on this device (`design-set` on the offline
 * templates) costs nothing and belongs on no bill, and a vendor this build
 * does not know about cannot be given a colour or a name honestly.
 *
 * `now` is a parameter so a window can be asserted without waiting five hours
 * for one to close.
 */
export function aiUsageTotals(
  history: readonly AiHistoryEntry[],
  hostedConfigured: boolean,
  now: number = Date.now(),
): AiUsageTotals {
  const byVendor = new Map<string, { costUsd: number; tokens: number; gpuSeconds: number; jobs: number }>()
  for (const entry of history) {
    if (!entry.vendor) continue
    const bucket = byVendor.get(entry.vendor) ?? { costUsd: 0, tokens: 0, gpuSeconds: 0, jobs: 0 }
    add(bucket, entry)
    byVendor.set(entry.vendor, bucket)
  }

  const measured = AI_USAGE_PROVIDERS.map((provider) => {
    const bucket = byVendor.get(provider.vendorId)
    return {
      provider,
      enabled: provider.byokId ? hasByokKey(provider.byokId) : hostedConfigured,
      costUsd: bucket?.costUsd ?? 0,
      tokens: bucket?.tokens ?? 0,
      gpuSeconds: bucket?.gpuSeconds ?? 0,
      jobs: bucket?.jobs ?? 0,
      windows: (provider.windows ?? []).map((window) =>
        windowRow(history, provider, window, now),
      ),
    }
  })

  const costUsd = measured.reduce((sum, row) => sum + row.costUsd, 0)
  const tokens = measured.reduce((sum, row) => sum + row.tokens, 0)

  /*
   * The share is between the providers that are DRAWN as shares.
   *
   * A provider shown in windows renders those bars instead of a share bar, so
   * counting its spend in the denominator would shrink every other bar towards
   * nothing to make room for one that is not there — a month of Claude leaves
   * a real RunPod bill rendering as an empty track. The account-wide `costUsd`
   * and `tokens` above stay complete: those are the totals, and this is the
   * scale of a picture.
   */
  const shared = measured.filter((row) => row.windows.length === 0)
  const sharedCost = shared.reduce((sum, row) => sum + row.costUsd, 0)
  const sharedTokens = shared.reduce((sum, row) => sum + row.tokens, 0)
  const basis: AiUsageTotals['basis'] =
    sharedCost > 0 ? 'cost' : sharedTokens > 0 ? 'tokens' : 'none'
  const total = basis === 'cost' ? sharedCost : basis === 'tokens' ? sharedTokens : 0

  return {
    rows: measured.map((row) => ({
      ...row,
      share:
        total > 0 && row.windows.length === 0
          ? (basis === 'cost' ? row.costUsd : row.tokens) / total
          : 0,
    })),
    costUsd,
    tokens,
    basis,
  }
}

/**
 * What this provider has spent since the window opened, and how much of the
 * declared ceiling that is.
 *
 * Rolling from `now` rather than from a calendar boundary: "since some Monday"
 * is not what anybody means when they ask how much is left, and a rolling
 * window is right in every timezone without knowing which one it is in.
 *
 * Filed by `endedAt`, which is when the row was written and therefore the only
 * timestamp that is certainly inside the window it is counted in — a job
 * submitted before the window opened and finished inside it was billed inside
 * it.
 */
function windowRow(
  history: readonly AiHistoryEntry[],
  provider: AiUsageProvider,
  window: AiUsageWindow,
  now: number,
): AiUsageWindowRow {
  const since = now - AI_USAGE_WINDOW_MS[window]
  const bucket = { costUsd: 0, tokens: 0, gpuSeconds: 0, jobs: 0 }
  for (const entry of history) {
    if (entry.vendor !== provider.vendorId) continue
    if (entry.endedAt < since || entry.endedAt > now) continue
    add(bucket, entry)
  }

  const ceilingUsd = declaredLimit(provider.id, window)
  return {
    window,
    costUsd: bucket.costUsd,
    tokens: bucket.tokens,
    ceilingUsd,
    // `null` and not zero: nothing to divide by is a different answer from
    // "none of it used", and the surface draws them differently.
    fraction: ceilingUsd === null ? null : Math.min(1, bucket.costUsd / ceilingUsd),
  }
}

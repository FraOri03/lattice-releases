import type { StoredObjectRecord } from '../../types/storageObject.js'
import { GC_GRACE_MS, STALE_UPLOAD_MS } from './storageRetention.js'
import type { StorageDay } from './storageAccounting.js'

/**
 * Storage reconciliation (27.4.5, #575): where what this deployment recorded
 * about its bucket and what the bucket's provider bills come apart.
 *
 * The job ledger's reconciliation (`src/lib/ai/reconcile.ts`, 21.11) finds
 * jobs the two sides disagree about. This finds the same three shapes for
 * bytes:
 *
 * | Kind | Means |
 * |---|---|
 * | `transfer-never-landed` | an upload was signed and counted, towards its quota among other things, and its bytes were never verified. With the provider's listing, also a row recorded complete that the provider does not have |
 * | `billed-never-recorded` | the provider's listing has an object under `p/` that no ledger row holds |
 * | `egress-disagrees` | the bytes the provider billed as sent on a day are not the bytes this deployment counted for that day |
 *
 * The last two need **the provider's usage report**, and not every provider
 * exposes one. Without a report they are not checked, and the answer says so
 * (`providerReport: false`) rather than reporting that nothing disagrees.
 *
 * ## It reports. It does not repair.
 *
 * Phase 21's rule, and the sweeper's (27.4.3): every repair is a guess about
 * money, and the output is a report, with {@link StorageReconciliation.repaired}
 * a literal `false`. Removing an object nothing records is the sweeper's plan
 * to propose and an operator's to apply. A gap in egress is a question for
 * whoever reads the invoice.
 *
 * ## Pure
 *
 * No clock, no database, no network. The caller supplies the ledger rows, the
 * day rollups, the provider's report and the time.
 */

export type StorageDiscrepancyKind = 'transfer-never-landed' | 'billed-never-recorded' | 'egress-disagrees'

export const STORAGE_DISCREPANCY_KINDS: readonly StorageDiscrepancyKind[] = [
  'transfer-never-landed',
  'billed-never-recorded',
  'egress-disagrees',
]

/**
 * What the provider says it holds and sent, when it says anything. Read from
 * the provider's own usage export by the operator, never fetched by a
 * request: a report is an invoice's evidence, and it arrives the way an
 * invoice does.
 */
export interface ProviderStorageReport {
  /** The provider's listing: every object it bills for, by key and size. */
  readonly objects?: readonly { readonly key: string; readonly size: number }[]
  /** Bytes the provider billed as sent, per UTC day (`YYYY-MM-DD`). */
  readonly egressByDay?: Readonly<Record<string, number>>
}

export interface StorageDiscrepancy {
  readonly kind: StorageDiscrepancyKind
  /** The object, for the two kinds about one. */
  readonly key?: string
  /** The day, for egress. */
  readonly day?: string
  /** One sentence a person can act on. English. */
  readonly detail: string
  /**
   * The bytes the disagreement is about. For egress, signed: what the
   * provider billed less what was counted, so a day that sent more than was
   * signed does not look like a day that sent less.
   */
  readonly bytes: number
}

export interface StorageReconciliation {
  readonly checked: { readonly rows: number; readonly days: number; readonly reportedObjects: number }
  /** Whether a provider report was given, so the two kinds that need one were checked. */
  readonly providerReport: boolean
  readonly discrepancies: readonly StorageDiscrepancy[]
  readonly byKind: Readonly<Record<StorageDiscrepancyKind, number>>
  /** Always false. Repairing is a person's decision. */
  readonly repaired: false
}

export interface StorageReconcileInput {
  readonly rows: readonly StoredObjectRecord[]
  readonly days?: readonly StorageDay[]
  readonly report?: ProviderStorageReport
  readonly now: number
  /** How long a signed upload may stay unverified before it is reported. Default: a stale upload's age plus the sweeper's grace. */
  readonly staleAfterMs?: number
  /** Relative tolerance for egress. A tenth: a signed URL fetched twice, or not at all, is ordinary. */
  readonly tolerance?: number
  /** Absolute floor for egress, so a quiet day's rounding is not drift. */
  readonly floorBytes?: number
}

const DEFAULT_TOLERANCE = 0.1
const DEFAULT_FLOOR_BYTES = 1024 * 1024

export function reconcileStorage(input: StorageReconcileInput): StorageReconciliation {
  const staleAfter = input.staleAfterMs ?? STALE_UPLOAD_MS + GC_GRACE_MS
  const tolerance = input.tolerance ?? DEFAULT_TOLERANCE
  const floor = input.floorBytes ?? DEFAULT_FLOOR_BYTES
  const report = input.report
  const listed = report?.objects ? new Map(report.objects.map((o) => [o.key, o.size])) : null
  const discrepancies: StorageDiscrepancy[] = []

  for (const row of input.rows) {
    if (!row.key.startsWith('p/')) continue
    if (row.state === 'pending' && input.now - row.createdAt > staleAfter) {
      const hours = Math.round((input.now - row.createdAt) / 3_600_000)
      discrepancies.push({
        kind: 'transfer-never-landed',
        key: row.key,
        detail:
          `Signed for upload ${hours} h ago and never verified: counted as a transfer and towards its quota, ` +
          'with no bytes the server checked.',
        bytes: row.size,
      })
    } else if (listed && row.state === 'complete' && !listed.has(row.key)) {
      discrepancies.push({
        kind: 'transfer-never-landed',
        key: row.key,
        detail: 'Recorded as complete, and the provider’s listing does not have it: accounted for, and not billed.',
        bytes: row.size,
      })
    }
  }

  if (listed) {
    const held = new Set(input.rows.filter((r) => r.state !== 'deleted').map((r) => r.key))
    for (const [key, size] of listed) {
      // Model revisions and staging are the operator's, recorded by the registry and expired by lifecycle.
      if (!key.startsWith('p/') || held.has(key)) continue
      discrepancies.push({
        kind: 'billed-never-recorded',
        key,
        detail: 'The provider bills for this object and no ledger row holds it: bytes nothing here accounts for.',
        bytes: size,
      })
    }
  }

  if (report?.egressByDay) {
    const counted = new Map<string, number>()
    for (const day of input.days ?? []) counted.set(day.day, (counted.get(day.day) ?? 0) + day.egressBytes)
    for (const [day, billed] of Object.entries(report.egressByDay).sort(([a], [b]) => a.localeCompare(b))) {
      const ours = counted.get(day) ?? 0
      const gap = billed - ours
      if (Math.abs(gap) <= floor || Math.abs(gap) <= tolerance * Math.max(billed, ours)) continue
      discrepancies.push({
        kind: 'egress-disagrees',
        day,
        detail:
          gap > 0
            ? `The provider billed ${mib(billed)} sent on ${day}, and this deployment counted ${mib(ours)}: bytes left that no signing accounts for.`
            : `This deployment counted ${mib(ours)} on ${day}, and the provider billed ${mib(billed)}: URLs were signed and not fetched, or the provider has not finished counting the day.`,
        bytes: gap,
      })
    }
  }

  return {
    checked: { rows: input.rows.length, days: input.days?.length ?? 0, reportedObjects: listed?.size ?? 0 },
    providerReport: report !== undefined,
    discrepancies,
    byKind: {
      'transfer-never-landed': discrepancies.filter((d) => d.kind === 'transfer-never-landed').length,
      'billed-never-recorded': discrepancies.filter((d) => d.kind === 'billed-never-recorded').length,
      'egress-disagrees': discrepancies.filter((d) => d.kind === 'egress-disagrees').length,
    },
    repaired: false,
  }
}

const mib = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MiB`


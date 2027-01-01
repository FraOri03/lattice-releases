import type { StorageQuota, WindowedCeiling } from './resources.js'

/**
 * How much a project, an account and the whole deployment may keep in the
 * bucket, and send out of it (27.4.4, #574): operational limits, never a plan.
 *
 * Pure and shared, like `src/lib/ai/limits.ts`. The endpoint refuses with
 * {@link quotaRefusal} in the same step that writes the object's row, and the
 * browser predicts the same answer from the same function before it hashes a
 * byte. The shapes are the phase-27 contract's (`resources.ts`), built out.
 *
 * ## What counts
 *
 * - **Stored bytes and objects** are the rows that hold space: `pending`
 *   (signed, not yet verified), `complete` and `deleting`. A deleted row holds
 *   nothing. A pending row counts because a quota that waited for completion
 *   would let a burst of signed uploads all fit.
 * - A **project's and an account's** quotas count what members upload: job
 *   inputs and assets' copies. A job's result is the deployment's own output,
 *   already paid for and kept for a week, so it counts towards the
 *   deployment's total and never refuses a member.
 * - An object is counted once, against the account that **first** stored it:
 *   the key is the digest, so two members storing the same bytes store one
 *   object. A removed object stored again keeps its first uploader (the
 *   project's claim never moves, 27.3.2), so a member reviving somebody else's
 *   object is not checked against their own account, which it does not grow.
 * - The **deployment's** total counts everything under `p/`. Model revisions
 *   and staging are the operator's, and the operator meters them.
 * - **Egress** is what the deployment signs for download in a window: a
 *   member's copy, a collected result, a job's input sent to the worker. A URL
 *   is counted when it is signed, because that is the last moment the server
 *   can still say no. It is counted twice, against the account that asked and
 *   against the deployment, so one account cannot spend the window everybody
 *   shares (27.5.1, F12).
 *
 * `off` is the only way to remove a quota. A value that cannot be read is the
 * default, never "no limit".
 */

const GiB = 1024 ** 3
const DAY = 24 * 60 * 60 * 1000

export interface StorageQuotas {
  readonly project: StorageQuota
  readonly account: StorageQuota
  /** Everything under `p/`. A level, not a rate: it has no window. */
  readonly storedBytes: number | null
  /** What the deployment signs for download, per window. */
  readonly egressBytes: WindowedCeiling
  /** What one account may have signed for download in the same window: its share of the one above. */
  readonly accountEgressBytes: number | null
}

/**
 * Chosen for an alpha: a few gigabytes is a working project's inputs and
 * shared files many times over, and the deployment's total is what a small
 * bucket costs a month without anybody noticing. They are decisions, not
 * measurements, and every one is an environment variable
 * (`docs/storage/object-store.md` § Quotas).
 */
export const DEFAULT_STORAGE_QUOTAS: StorageQuotas = {
  project: { bytes: 5 * GiB, objects: 10_000 },
  account: { bytes: 20 * GiB, objects: 50_000 },
  storedBytes: 200 * GiB,
  egressBytes: { limit: 100 * GiB, windowMs: DAY },
  // A tenth of the window, as an account's AI budget is a tenth of the deployment's.
  accountEgressBytes: 10 * GiB,
}

/** How long the egress ledger keeps a signing: a week of windows, then it is pruned. */
export const EGRESS_LEDGER_KEEP_MS = 7 * DAY

/** Which quota refused: each owes its reader a different sentence. */
export type StorageQuotaCounter =
  | 'project-bytes'
  | 'project-objects'
  | 'account-bytes'
  | 'account-objects'
  | 'deployment-bytes'
  | 'account-egress'
  | 'deployment-egress'

/** What is held now, as the ledger counts it. */
export interface StorageUsage {
  readonly projectBytes: number
  readonly projectObjects: number
  readonly accountBytes: number
  readonly accountObjects: number
  readonly deploymentBytes: number
}

export interface QuotaRefusal {
  readonly counter: StorageQuotaCounter
  readonly used: number
  readonly limit: number
}

/** What one reservation would add, and to which counters. */
export interface QuotaAddition {
  readonly bytes: number
  /** Counted towards the project's quota: a member's input or asset copy. */
  readonly project: boolean
  /** Counted towards the uploader's account: a member's object, stored first by them. */
  readonly account: boolean
}

/**
 * Whether storing one more object of `bytes` crosses a quota: the first that
 * would, in the order a reader can act on (their project, their account, the
 * deployment), or null.
 */
export function quotaRefusal(usage: StorageUsage, quotas: StorageQuotas, adding: QuotaAddition): QuotaRefusal | null {
  const checks: [StorageQuotaCounter, number, number | null, number][] = []
  if (adding.project) {
    checks.push(['project-bytes', usage.projectBytes, quotas.project.bytes, adding.bytes])
    checks.push(['project-objects', usage.projectObjects, quotas.project.objects, 1])
  }
  if (adding.account) {
    checks.push(['account-bytes', usage.accountBytes, quotas.account.bytes, adding.bytes])
    checks.push(['account-objects', usage.accountObjects, quotas.account.objects, 1])
  }
  checks.push(['deployment-bytes', usage.deploymentBytes, quotas.storedBytes, adding.bytes])
  for (const [counter, used, limit, more] of checks) {
    if (limit !== null && used + more > limit) return { counter, used, limit }
  }
  return null
}

/** What a member's upload adds: to their project, and to their account unless the object is somebody else's revived. */
export function memberAddition(bytes: number, firstStoredBy: string | null, subject: string): QuotaAddition {
  return { bytes, project: true, account: firstStoredBy === null || firstStoredBy === subject }
}

/** Whether signing `bytes` more for download crosses the deployment's egress quota for its window. */
export function egressRefusal(usedBytes: number, limit: number | null, bytes: number): QuotaRefusal | null {
  return limit !== null && usedBytes + bytes > limit ? { counter: 'deployment-egress', used: usedBytes, limit } : null
}

/** Whether signing `bytes` more crosses the asking account's share of the same window. */
export function accountEgressRefusal(usedBytes: number, limit: number | null, bytes: number): QuotaRefusal | null {
  return limit !== null && usedBytes + bytes > limit ? { counter: 'account-egress', used: usedBytes, limit } : null
}

/** `usage` after one more object: how the browser keeps predicting through a batch it has not sent yet. */
export function usageAfter(usage: StorageUsage, adding: QuotaAddition): StorageUsage {
  return {
    projectBytes: usage.projectBytes + (adding.project ? adding.bytes : 0),
    projectObjects: usage.projectObjects + (adding.project ? 1 : 0),
    accountBytes: usage.accountBytes + (adding.account ? adding.bytes : 0),
    accountObjects: usage.accountObjects + (adding.account ? 1 : 0),
    deploymentBytes: usage.deploymentBytes + adding.bytes,
  }
}

/**
 * A quota from configuration: unset is the default, `off` is no quota, and
 * anything unreadable is the default too. A typo must not be a way to remove
 * a quota. `unit` scales a number written in, say, gigabytes.
 */
export function parseQuota(raw: string | undefined, fallback: number | null, unit = 1): number | null {
  if (raw === undefined || raw.trim() === '') return fallback
  const value = raw.trim().toLowerCase()
  if (value === 'off') return null
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0) return fallback
  return Math.floor(parsed * unit)
}

export const QUOTA_UNIT_GB = GiB

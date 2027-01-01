import type { StoredObjectRecord } from '../../types/storageObject.js'

/**
 * What the bucket costs, accounted per day, project and account (27.4.5,
 * #575): bytes held, objects, egress and operations by billing class.
 *
 * Pure, so a scripted month is a fixture and every number here is a line in a
 * test. Two sources, because the two kinds of fact are kept differently:
 *
 * - **Levels** (bytes held, objects) come from the ledger's own history. A row
 *   in `storage_objects` records when its bytes were verified and when they
 *   left, and is never deleted (27.3.3), so what a project held at the end of
 *   any past day can be computed for that day. A snapshot taken by a job
 *   would only be as good as how often the job ran, and nothing runs one on a
 *   schedule.
 * - **Counters** (egress, operations) are facts only a request can count, so
 *   the transfer operations and the sweeper add them to `storage_usage_daily`
 *   as they happen ({@link StorageUsageCount}).
 *
 * ## What counts as held
 *
 * Bytes the bucket bills for: from the moment they were verified
 * (`completedAt`) to the moment they left (`deletedAt`). A pending upload holds
 * quota space (27.4.4) but no billed bytes yet. Model revisions and staging
 * are the operator's and are not accounted per project; only keys under `p/`
 * are. A day is UTC, and a level is the one held at the day's last instant.
 *
 * ## Operations by class
 *
 * Named by what they do rather than by any provider's billing letter: a
 * `write` stores (a PUT, a part, the start or the end of a multipart upload),
 * a `read` fetches or inspects (a GET, a HEAD), a `list` enumerates, and a
 * `delete` removes or abandons. Every S3-compatible provider bills some of
 * these and not others, and `cost.ts` prices them as ranges.
 */

const GiB = 1024 ** 3
const DAY = 24 * 60 * 60 * 1000

export type StorageOpClass = 'write' | 'read' | 'list' | 'delete'

export const STORAGE_OP_CLASSES: readonly StorageOpClass[] = ['write', 'read', 'list', 'delete']

/** What one request moved, as the operation that served it counts it. */
export interface StorageUsageCount {
  readonly projectId: string
  /** Who asked: a member's subject, or the operator for the sweeper's own work. */
  readonly subject: string
  readonly at: number
  /** Bytes that left the bucket: a signed download, a worker's input, the server reading an upload back. */
  readonly egressBytes?: number
  readonly ops?: Partial<Readonly<Record<StorageOpClass, number>>>
}

/** One day of one project and account. */
export interface StorageDay {
  /** `YYYY-MM-DD`, UTC. */
  readonly day: string
  readonly projectId: string
  readonly subject: string
  /** Billed bytes held at the day's last instant, from the ledger. */
  readonly storedBytes: number
  readonly objects: number
  readonly egressBytes: number
  readonly ops: Readonly<Record<StorageOpClass, number>>
}

/** The day an instant falls on, in UTC. */
export function utcDay(at: number): string {
  return new Date(at).toISOString().slice(0, 10)
}

/** The days of a `YYYY-MM` month, in order. */
export function daysOf(month: string): string[] {
  const [year, m] = month.split('-').map(Number)
  const count = new Date(Date.UTC(year, m, 0)).getUTCDate()
  return Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)
}

const noOps = (): Record<StorageOpClass, number> => ({ write: 0, read: 0, list: 0, delete: 0 })

const keyOf = (day: string, projectId: string, subject: string) => `${day}\u0000${projectId}\u0000${subject}`

/** One day's counts for one project and account: a row of `storage_usage_daily`. */
export interface StorageDayCount {
  readonly day: string
  readonly projectId: string
  readonly subject: string
  readonly egressBytes: number
  readonly ops: Readonly<Record<StorageOpClass, number>>
}

/** Counts summed by day, project and account: what `storage_usage_daily` holds after them. */
export function sumCounts(counts: readonly StorageUsageCount[]): StorageDayCount[] {
  const out = new Map<string, { day: string; projectId: string; subject: string; egressBytes: number; ops: Record<StorageOpClass, number> }>()
  for (const count of counts) {
    const day = utcDay(count.at)
    const key = keyOf(day, count.projectId, count.subject)
    const entry = out.get(key) ?? { day, projectId: count.projectId, subject: count.subject, egressBytes: 0, ops: noOps() }
    entry.egressBytes += Math.max(0, count.egressBytes ?? 0)
    for (const op of STORAGE_OP_CLASSES) entry.ops[op] += Math.max(0, count.ops?.[op] ?? 0)
    out.set(key, entry)
  }
  return [...out.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, entry]) => entry)
}

/** The facts of a ledger row the levels are computed from. */
export type HeldFacts = Pick<StoredObjectRecord, 'key' | 'projectId' | 'createdBy' | 'size' | 'completedAt' | 'deletedAt'>

/** Whether a row's bytes were in the bucket, billed, at an instant. */
export function heldAt(row: HeldFacts, at: number): boolean {
  if (!row.key.startsWith('p/') || row.completedAt === null) return false
  return row.completedAt <= at && (row.deletedAt === null || row.deletedAt > at)
}

/**
 * Every day of a month for every project and account with something held or
 * counted: levels from the rows, counters from the counts.
 */
export function rollUpMonth(
  rows: readonly HeldFacts[],
  dayCounts: readonly StorageDayCount[],
  month: string,
): StorageDay[] {
  const counts = new Map(dayCounts.map((c) => [keyOf(c.day, c.projectId, c.subject), c]))
  const out: StorageDay[] = []
  for (const day of daysOf(month)) {
    const end = Date.parse(`${day}T00:00:00.000Z`) + DAY - 1
    const levels = new Map<string, { projectId: string; subject: string; storedBytes: number; objects: number }>()
    for (const row of rows) {
      if (!heldAt(row, end)) continue
      const key = keyOf(day, row.projectId, row.createdBy)
      const level = levels.get(key) ?? { projectId: row.projectId, subject: row.createdBy, storedBytes: 0, objects: 0 }
      level.storedBytes += row.size
      level.objects += 1
      levels.set(key, level)
    }
    const keys = new Set([...levels.keys(), ...[...counts.keys()].filter((k) => k.startsWith(`${day}\u0000`))])
    for (const key of [...keys].sort()) {
      const level = levels.get(key)
      const counted = counts.get(key)
      const [, projectId, subject] = key.split('\u0000')
      out.push({
        day,
        projectId,
        subject,
        storedBytes: level?.storedBytes ?? 0,
        objects: level?.objects ?? 0,
        egressBytes: counted?.egressBytes ?? 0,
        ops: counted ? { ...counted.ops } : noOps(),
      })
    }
  }
  return out
}

export interface StorageMonthTotals {
  readonly month: string
  /** Billed byte-days: each day's end-of-day level, summed. */
  readonly byteDays: number
  /** The month's average held, in GiB: what a provider bills per GB-month. */
  readonly gbMonths: number
  readonly peakStoredBytes: number
  readonly egressBytes: number
  readonly ops: Readonly<Record<StorageOpClass, number>>
}

/**
 * A month's days, totalled, optionally for one project or one account. A
 * GB-month is the month's average held in GiB, as S3-compatible providers bill
 * it: byte-days over the month's days.
 */
export function monthTotals(
  days: readonly StorageDay[],
  month: string,
  only: { readonly projectId?: string; readonly subject?: string } = {},
): StorageMonthTotals {
  const chosen = days.filter(
    (d) =>
      d.day.startsWith(`${month}-`) &&
      (only.projectId === undefined || d.projectId === only.projectId) &&
      (only.subject === undefined || d.subject === only.subject),
  )
  const perDay = new Map<string, number>()
  let egressBytes = 0
  const ops = noOps()
  for (const d of chosen) {
    perDay.set(d.day, (perDay.get(d.day) ?? 0) + d.storedBytes)
    egressBytes += d.egressBytes
    for (const op of STORAGE_OP_CLASSES) ops[op] += d.ops[op]
  }
  const byteDays = [...perDay.values()].reduce((n, b) => n + b, 0)
  return {
    month,
    byteDays,
    gbMonths: byteDays / (GiB * daysOf(month).length),
    peakStoredBytes: Math.max(0, ...perDay.values()),
    egressBytes,
    ops,
  }
}

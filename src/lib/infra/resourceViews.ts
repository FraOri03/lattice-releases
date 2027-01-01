import type { AiJobRecord } from '../../types/aiJob.js'
import type { GpuClass } from '../ai/actions.js'
import type { StorageCostEstimate } from '../ai/cost.js'
import type { AiLimits } from '../ai/limits.js'
import type { AiReconciliation } from '../ai/reconcile.js'
import type { JobTotals } from './jobAccounting.js'
import { daysOf, type StorageDay, type StorageMonthTotals } from './storageAccounting.js'
import type { StorageQuotas } from './storageQuotas.js'
import type { StorageReconciliation } from './storageReconcile.js'

/**
 * The operator's view of the deployment's resources (27.4.6, #576): what the
 * `resources-*` operations on `/api/admin` answer, and the pure arithmetic
 * they answer with.
 *
 * Shared by the endpoint, which computes the answers, and the Resources pane,
 * which reads their types. Aggregated in TypeScript over bounded reads rather
 * than in SQL views: a month of an alpha's jobs and objects is hundreds of
 * rows, and the reads say when they stopped short (`truncated`). A view pays
 * once a month is tens of thousands, and the memory adapter would pin it then,
 * as phase 32 pinned `admin_project_overview`.
 *
 * ## What it discloses
 *
 * Counts, money, bytes, account and project ids, object keys at most. Never a
 * prompt, an input, a result or anybody's content, and no customer-facing
 * billing: these are what an operator needs to keep a bill and a bucket from
 * running away.
 */

/** A `YYYY-MM` month, or null. */
export function monthOf(value: unknown): string | null {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : null
}

/** The month an instant falls in, in UTC. */
export function monthAt(at: number): string {
  return new Date(at).toISOString().slice(0, 7)
}

/** `[start, end)` of a month, in epoch milliseconds. */
export function monthBounds(month: string): { readonly since: number; readonly until: number } {
  const [year, m] = month.split('-').map(Number)
  return { since: Date.UTC(year, m - 1, 1), until: Date.UTC(year, m, 1) }
}

/** The first and last days of a month, `YYYY-MM-DD`. */
export function monthDays(month: string): { readonly first: string; readonly last: string } {
  const days = daysOf(month)
  return { first: days[0], last: days[days.length - 1] }
}

/* ---------------- who spent it ---------------- */

export interface SpendShare {
  readonly id: string
  readonly spentUsd: number
  /** Of the window's spend, from 0 to 1. */
  readonly share: number
  readonly jobs: number
}

/** What a job holds against the ceilings: its cost once measured, its quote until then. Nothing on a member's own key. */
const heldBy = (record: AiJobRecord) => (record.onUserKey ? 0 : (record.costUsd ?? record.estimatedUsd))

/**
 * The accounts or projects that spent the most, largest first: where a runaway
 * shows, by its share of everybody's spend.
 */
export function topSpenders(records: readonly AiJobRecord[], by: 'subject' | 'projectId', limit = 5): SpendShare[] {
  const per = new Map<string, { spentUsd: number; jobs: number }>()
  let total = 0
  for (const record of records) {
    const spent = heldBy(record)
    total += spent
    const entry = per.get(record[by]) ?? { spentUsd: 0, jobs: 0 }
    entry.spentUsd += spent
    entry.jobs += 1
    per.set(record[by], entry)
  }
  return [...per.entries()]
    .map(([id, entry]) => ({
      id,
      spentUsd: round6(entry.spentUsd),
      share: total > 0 ? entry.spentUsd / total : 0,
      jobs: entry.jobs,
    }))
    .sort((a, b) => b.spentUsd - a.spentUsd || b.jobs - a.jobs || a.id.localeCompare(b.id))
    .slice(0, limit)
}

/* ---------------- jobs, by GPU class ---------------- */

export type ColdStartCause = 'queue' | 'worker-boot' | 'model-staging'

export interface ClassActivity {
  readonly jobs: number
  readonly gpuSeconds: number
  readonly actualUsd: number
  readonly estimatedUsd: number
  readonly coldStarts: Readonly<Record<ColdStartCause, number>>
  /**
   * Of the jobs whose worker said why it waited, the share that waited for a
   * worker to boot or a model to stage rather than for the queue. Null when no
   * job of the class said.
   */
  readonly coldStartRate: number | null
}

export const GPU_CLASSES: readonly GpuClass[] = ['light', 'standard', 'heavy']

export function activityByClass(records: readonly AiJobRecord[]): Record<GpuClass, ClassActivity> {
  const out = {} as Record<GpuClass, ClassActivity>
  for (const gpuClass of GPU_CLASSES) {
    const mine = records.filter((r) => r.gpuClass === gpuClass)
    const coldStarts = { queue: 0, 'worker-boot': 0, 'model-staging': 0 }
    for (const r of mine) if (r.coldStartCause) coldStarts[r.coldStartCause] += 1
    const said = coldStarts.queue + coldStarts['worker-boot'] + coldStarts['model-staging']
    out[gpuClass] = {
      jobs: mine.length,
      gpuSeconds: Math.round(mine.reduce((n, r) => n + (r.executionMs ?? 0), 0)) / 1000,
      actualUsd: round6(mine.reduce((n, r) => n + (r.onUserKey ? 0 : (r.costUsd ?? 0)), 0)),
      estimatedUsd: round6(mine.reduce((n, r) => n + (r.onUserKey ? 0 : r.estimatedUsd), 0)),
      coldStarts,
      coldStartRate: said === 0 ? null : (coldStarts['worker-boot'] + coldStarts['model-staging']) / said,
    }
  }
  return out
}

/* ---------------- storage, by project ---------------- */

export interface ProjectStorageShare {
  readonly projectId: string
  readonly byteDays: number
  readonly gbMonths: number
  readonly peakBytes: number
  readonly egressBytes: number
  /** Of the month's byte-days, from 0 to 1. */
  readonly share: number
}

const GiB = 1024 ** 3

/** The projects that held the most over a month, largest first. */
export function topProjectsByStorage(days: readonly StorageDay[], month: string, limit = 5): ProjectStorageShare[] {
  const per = new Map<string, { byteDays: number; egressBytes: number; perDay: Map<string, number> }>()
  let total = 0
  for (const d of days) {
    if (!d.day.startsWith(`${month}-`)) continue
    const entry = per.get(d.projectId) ?? { byteDays: 0, egressBytes: 0, perDay: new Map<string, number>() }
    entry.byteDays += d.storedBytes
    entry.egressBytes += d.egressBytes
    entry.perDay.set(d.day, (entry.perDay.get(d.day) ?? 0) + d.storedBytes)
    per.set(d.projectId, entry)
    total += d.storedBytes
  }
  const dayCount = daysOf(month).length
  return [...per.entries()]
    .map(([projectId, entry]) => ({
      projectId,
      byteDays: entry.byteDays,
      gbMonths: entry.byteDays / (GiB * dayCount),
      peakBytes: Math.max(0, ...entry.perDay.values()),
      egressBytes: entry.egressBytes,
      share: total > 0 ? entry.byteDays / total : 0,
    }))
    .sort((a, b) => b.byteDays - a.byteDays || b.egressBytes - a.egressBytes || a.projectId.localeCompare(b.projectId))
    .slice(0, limit)
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6

/* ---------------- the four answers ---------------- */

export interface ResourcesOverview {
  readonly at: number
  readonly providers: {
    readonly gpu: { readonly key: boolean; readonly classes: Readonly<Record<GpuClass, boolean>> }
    readonly language: Readonly<Record<'openai' | 'anthropic', { readonly key: boolean; readonly disabled: boolean }>>
    readonly storage: { readonly configured: boolean; readonly disabled: boolean; readonly operatorKey: boolean }
  }
  /** The kill switches, as the deployment reads them now. */
  readonly switches: {
    readonly aiDisabled: boolean
    readonly withdrawnActions: readonly string[]
    readonly storageDisabled: boolean
  }
  readonly limits: { readonly ai: AiLimits; readonly storage: StorageQuotas }
  /** The spend window as the circuit breaker counts it (27.4.4). */
  readonly spend: {
    readonly windowMs: number
    readonly spentUsd: number
    readonly ceilingUsd: number | null
    readonly topAccounts: readonly SpendShare[]
    readonly topProjects: readonly SpendShare[]
    readonly truncated: boolean
  }
  readonly storage: {
    readonly deploymentBytes: number
    readonly egressUsed: number
    readonly egressLimit: number | null
    readonly egressWindowMs: number
  }
}

export interface ResourcesJobs {
  readonly month: string
  readonly totals: JobTotals
  readonly byClass: Readonly<Record<GpuClass, ClassActivity>>
  readonly truncated: boolean
}

export interface ResourcesStorage {
  readonly month: string
  readonly totals: StorageMonthTotals
  readonly estimate: StorageCostEstimate
  readonly topProjects: readonly ProjectStorageShare[]
  readonly truncated: boolean
}

export interface ResourcesFindings {
  /** The job ledger against the clock: reservations no provider answered, lines open past their deadline. */
  readonly ai: AiReconciliation
  readonly storage: StorageReconciliation
  readonly truncated: boolean
}

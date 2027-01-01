import type { AiJobRecord } from '../../types/aiJob.js'

/**
 * What the job ledger says the GPU and the vendors cost, estimates and actuals
 * side by side (27.4.5, #575).
 *
 * A ledger line carries what a job was quoted when it was reserved and, once
 * it closed with a measurement, what it cost. Both are kept apart here, never
 * summed into one figure: an estimate is a ceiling the deployment held money
 * against, and an actual is arithmetic on the worker time the provider
 * reported (`cost.ts`). A closed line with no measurement is counted as
 * **unpriced**, with its estimate still standing, rather than as free.
 *
 * A job on a member's own key was billed to them, so it is counted apart and
 * adds nothing to this deployment's money.
 */

export interface JobTotals {
  readonly jobs: number
  readonly open: number
  readonly onUserKey: number
  /** What the deployment's own jobs were quoted, open ones included: what the ceilings held. */
  readonly estimatedUsd: number
  /** What the closed ones that were measured cost. */
  readonly actualUsd: number
  /** The estimates of those closed ones, so the two can be compared like for like. */
  readonly estimatedForActualUsd: number
  /** Closed with no measurement: their estimates still stand in for a cost nobody reported. */
  readonly unpriced: number
  readonly unpricedEstimateUsd: number
  /** Worker seconds the provider reported. */
  readonly gpuSeconds: number
  /** Bytes the worker reported moving through the bucket, and its model cache's hits and misses. */
  readonly transferBytes: number
  readonly cacheHits: number
  readonly cacheMisses: number
  /** Why jobs waited, as their workers said; a job that never said is not counted. */
  readonly coldStarts: Readonly<Record<'queue' | 'worker-boot' | 'model-staging', number>>
}

export function jobTotals(records: readonly AiJobRecord[]): JobTotals {
  let open = 0
  let onUserKey = 0
  let estimatedUsd = 0
  let actualUsd = 0
  let estimatedForActualUsd = 0
  let unpriced = 0
  let unpricedEstimateUsd = 0
  let gpuMs = 0
  let transferBytes = 0
  let cacheHits = 0
  let cacheMisses = 0
  const coldStarts = { queue: 0, 'worker-boot': 0, 'model-staging': 0 }
  for (const record of records) {
    if (record.closedAt === null) open += 1
    if (record.coldStartCause) coldStarts[record.coldStartCause] += 1
    gpuMs += record.executionMs ?? 0
    transferBytes += record.transferBytes ?? 0
    cacheHits += record.cacheHits ?? 0
    cacheMisses += record.cacheMisses ?? 0
    if (record.onUserKey) {
      onUserKey += 1
      continue
    }
    estimatedUsd += record.estimatedUsd
    if (record.closedAt === null) continue
    if (record.costUsd === null) {
      unpriced += 1
      unpricedEstimateUsd += record.estimatedUsd
    } else {
      actualUsd += record.costUsd
      estimatedForActualUsd += record.estimatedUsd
    }
  }
  const usd = (n: number) => Math.round(n * 1e6) / 1e6
  return {
    jobs: records.length,
    open,
    onUserKey,
    estimatedUsd: usd(estimatedUsd),
    actualUsd: usd(actualUsd),
    estimatedForActualUsd: usd(estimatedForActualUsd),
    unpriced,
    unpricedEstimateUsd: usd(unpricedEstimateUsd),
    gpuSeconds: Math.round(gpuMs) / 1000,
    transferBytes,
    cacheHits,
    cacheMisses,
    coldStarts,
  }
}

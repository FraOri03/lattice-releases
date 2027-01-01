import type { AiActionId } from './actions.js'
import { actualCost } from './cost.js'
import { isTerminal, type AiJobState } from './jobModel.js'

/**
 * Ledger reconciliation (21.11) — finding the jobs the two sides disagree
 * about.
 *
 * The ledger is written by us and the work is done by somebody else, and
 * every place those two facts are joined is a place they can come apart. A
 * process that dies between committing the money and hearing back leaves a
 * reservation for a job that may never have run. A webhook that never
 * arrives, on a deployment whose browser was already shut, leaves a row
 * open forever — and an open row counts against the ceiling for as long as
 * its window lasts. A close that priced a job from an execution time the
 * provider later revised leaves a number nobody can defend on an invoice.
 *
 * This module finds all three and says so. It is also, and not incidentally,
 * the cheapest cost-safety net in the phase: **the fastest way to discover
 * a leak is a ledger row that never closed.**
 *
 * ## It reports. It does not repair.
 *
 * Deliberately, and the reason is that every repair is a guess about money.
 * Closing an unconfirmed reservation could abandon a job that is running.
 * Overwriting a cost with a recomputed one could hide the very drift the
 * check exists to surface. Both are decisions a person makes with an
 * invoice in front of them, so the output is a report and
 * {@link AiReconciliation.repaired} is a literal `false` — a type, not a
 * promise, so a future caller cannot quietly start repairing without
 * changing this file.
 *
 * ## Pure, so it can be tested against fixtures
 *
 * Nothing here reads a clock, a database or a network. The caller supplies
 * the ledger lines, whatever the provider said about each of them, and the
 * time — which is what makes each discrepancy class reproducible from a
 * fixture instead of from a production incident.
 */

export type AiDiscrepancyKind =
  /** The ledger recorded a job the backend never ran. */
  | 'recorded-never-ran'
  /** The backend ran a job the ledger never closed. */
  | 'ran-never-closed'
  /** The recorded cost disagrees with what the provider's numbers imply. */
  | 'cost-disagrees'

export const AI_DISCREPANCY_KINDS: readonly AiDiscrepancyKind[] = [
  'recorded-never-ran',
  'ran-never-closed',
  'cost-disagrees',
]

/**
 * The ledger row, narrowed to what reconciliation reads.
 *
 * Structural rather than an import of `AiJobRecord`, so this module stays
 * on the browser side of the trust boundary and can be exercised from a
 * fixture that is not a database row. `AiJobRecord` satisfies it.
 */
export interface AiLedgerLine {
  /** Ours — the reservation handle. */
  readonly id: string
  /** The provider's, or null on a reservation it never answered for. */
  readonly providerJobId: string | null
  readonly traceId?: string | null
  readonly actionId: AiActionId
  readonly state: AiJobState
  readonly estimatedUsd: number
  readonly costUsd: number | null
  readonly executionMs: number | null
  readonly submittedAt: number
  readonly deadlineAt: number
  readonly closedAt: number | null
}

/**
 * What the provider says about one job.
 *
 * `unknown` is a real answer and the most important one: it means the
 * backend has never heard of a job the ledger has a row for. Absent from
 * the map altogether means the provider was not asked — a different thing,
 * and one that must not be read as "it never ran".
 */
export interface AiProviderView {
  readonly state: AiJobState | 'unknown'
  /** Worker milliseconds the provider reported, when it reported any. */
  readonly executionMs?: number | null
}

export interface AiDiscrepancy {
  readonly kind: AiDiscrepancyKind
  /** Our ledger id — the handle a human uses to look the row up. */
  readonly jobId: string
  readonly providerJobId: string | null
  /** The correlation id, so a discrepancy joins the rest of the story. */
  readonly traceId: string | null
  readonly actionId: AiActionId
  /** One sentence a person can act on. English; never a status code. */
  readonly detail: string
  /**
   * The money the disagreement is about, in USD.
   *
   * For an unconfirmed reservation, what is being held against the ceiling.
   * For an open row, the same. For a cost disagreement, the size of the
   * gap — signed, so an under-recorded job and an over-recorded one do not
   * look alike. Null when no number can honestly be put on it.
   */
  readonly amountUsd: number | null
}

export interface AiReconciliation {
  /** How many ledger lines were examined. */
  readonly checked: number
  /** How many of those the provider was asked about. */
  readonly confirmed: number
  readonly discrepancies: readonly AiDiscrepancy[]
  readonly byKind: Readonly<Record<AiDiscrepancyKind, number>>
  /** Always false. See the note above: repairing is a human decision. */
  readonly repaired: false
}

export interface AiReconcileInput {
  readonly lines: readonly AiLedgerLine[]
  /** What the provider said, keyed by the ledger line's own id. */
  readonly views?: Readonly<Record<string, AiProviderView>>
  readonly now: number
  /**
   * How long past its deadline an open row is allowed to sit before it is
   * reported.
   *
   * Not zero: the deadline is what the provider was given as an execution
   * timeout, and the webhook that closes the row travels afterwards. A
   * grace shorter than that round trip would report every job that ended
   * normally in the last minute.
   */
  readonly graceMs?: number
  /**
   * How far two costs may differ before it is called a disagreement.
   *
   * Relative, because the rates are per GPU-second and a rounding
   * difference on a two-minute job is not the same size as one on a
   * two-second job. A cent either way on a job that cost pennies is
   * arithmetic, not drift.
   */
  readonly costTolerance?: number
  /** Absolute floor for the same comparison, so tiny jobs are not noise. */
  readonly costFloorUsd?: number
}

const DEFAULT_GRACE_MS = 5 * 60_000
const DEFAULT_TOLERANCE = 0.05
const DEFAULT_FLOOR_USD = 0.0005

/**
 * Compare the ledger against what the backend says, and report what does
 * not line up.
 */
export function reconcileAiLedger(input: AiReconcileInput): AiReconciliation {
  const views = input.views ?? {}
  const graceMs = input.graceMs ?? DEFAULT_GRACE_MS
  const tolerance = input.costTolerance ?? DEFAULT_TOLERANCE
  const floor = input.costFloorUsd ?? DEFAULT_FLOOR_USD

  const discrepancies: AiDiscrepancy[] = []
  let confirmed = 0

  for (const line of input.lines) {
    const view = views[line.id]
    if (view) confirmed += 1

    const found =
      neverRan(line, view) ??
      neverClosed(line, view, input.now, graceMs) ??
      costDisagrees(line, view, tolerance, floor)
    if (found) discrepancies.push(found)
  }

  return {
    checked: input.lines.length,
    confirmed,
    discrepancies,
    byKind: countByKind(discrepancies),
    repaired: false,
  }
}

/**
 * A row for work the backend never did.
 *
 * Two shapes, and they are not the same evidence. A reservation with no
 * provider id is a submission whose outcome is genuinely unknown — the
 * request may have reached RunPod and the answer may have been lost — so it
 * is reported while it is still open, and left alone once something has
 * closed it, because closing it is what `/api/ai/submit` does when the call
 * demonstrably failed. A row that HAS a provider id the provider does not
 * recognise is the stronger claim: we recorded an id nothing ran.
 */
function neverRan(line: AiLedgerLine, view: AiProviderView | undefined): AiDiscrepancy | null {
  if (line.providerJobId === null) {
    if (line.closedAt !== null) return null
    return {
      ...identity(line),
      kind: 'recorded-never-ran',
      detail:
        'A reservation was written and the provider never returned a job id. ' +
        'Whether it reached the backend is unknown, and it is still holding its estimate against the ceiling.',
      amountUsd: line.estimatedUsd,
    }
  }
  if (view?.state === 'unknown') {
    return {
      ...identity(line),
      kind: 'recorded-never-ran',
      detail: `The ledger holds provider job ${line.providerJobId}, and the backend does not recognise it.`,
      amountUsd: line.costUsd ?? line.estimatedUsd,
    }
  }
  return null
}

/**
 * A row still open for work that has ended.
 *
 * The provider saying "terminal" while the row is open is the plain case —
 * a webhook that never arrived, or arrived at a deployment with no database
 * yet.
 *
 * The second case is the stuck one, and it does not need a provider answer
 * to be a discrepancy: the deadline is what reached the provider as an
 * execution timeout, so a row still open long after it cannot describe
 * something that is still running. A backend that answers `queued` for such
 * a row makes the case stronger rather than weaker — `mapStatus` reports an
 * unrecognised status as `queued`, so "still queued, an hour past its
 * timeout" is what a job the provider has quietly lost looks like.
 */
function neverClosed(
  line: AiLedgerLine,
  view: AiProviderView | undefined,
  now: number,
  graceMs: number,
): AiDiscrepancy | null {
  if (line.closedAt !== null) return null

  if (view && view.state !== 'unknown' && isTerminal(view.state)) {
    return {
      ...identity(line),
      kind: 'ran-never-closed',
      detail: `The backend reports this job as ${view.state} and the ledger line is still open.`,
      amountUsd: line.costUsd ?? line.estimatedUsd,
    }
  }

  if (now > line.deadlineAt + graceMs) {
    const lateBy = Math.round((now - line.deadlineAt) / 60_000)
    const said = view ? `the backend still reports it as ${view.state}` : 'the backend was not asked'
    return {
      ...identity(line),
      kind: 'ran-never-closed',
      detail:
        `Still open ${lateBy} minute(s) past its deadline, and ${said}. ` +
        'The deadline is the provider’s execution timeout, so it cannot still be running.',
      amountUsd: line.costUsd ?? line.estimatedUsd,
    }
  }
  return null
}

/**
 * A closed row whose price does not follow from the provider's numbers.
 *
 * The provider does not send a bill per job; what it reports is worker
 * time, and the price is `actualCost` applied to it. So the comparison is
 * between the number stored and the number the provider's own measurement
 * implies — which is the only version of "the provider's cost" that exists
 * from here.
 *
 * A closed row with no recorded cost at all is included, and it is the
 * common one: the poll that closed it saw no execution time, so the
 * estimate is still standing in for a job whose real cost the provider has
 * since reported.
 */
function costDisagrees(
  line: AiLedgerLine,
  view: AiProviderView | undefined,
  tolerance: number,
  floor: number,
): AiDiscrepancy | null {
  if (line.closedAt === null) return null
  const executionMs = view?.executionMs ?? null
  if (executionMs === null || executionMs === undefined) return null

  const implied = actualCost(line.actionId, executionMs)
  if (!implied) return null

  if (line.costUsd === null) {
    return {
      ...identity(line),
      kind: 'cost-disagrees',
      detail:
        `Closed with no measured cost, still counted at its ${money(line.estimatedUsd)} estimate; ` +
        `the backend reports ${Math.round(executionMs)} ms of worker time, which prices at ${money(implied.amount)}.`,
      amountUsd: round6(implied.amount - line.estimatedUsd),
    }
  }

  const gap = implied.amount - line.costUsd
  const scale = Math.max(Math.abs(implied.amount), Math.abs(line.costUsd))
  if (Math.abs(gap) <= floor || Math.abs(gap) <= scale * tolerance) return null

  return {
    ...identity(line),
    kind: 'cost-disagrees',
    detail:
      `Recorded at ${money(line.costUsd)}; the backend reports ${Math.round(executionMs)} ms of worker time, ` +
      `which prices at ${money(implied.amount)}.`,
    amountUsd: round6(gap),
  }
}

function identity(line: AiLedgerLine) {
  return {
    jobId: line.id,
    providerJobId: line.providerJobId,
    traceId: line.traceId ?? null,
    actionId: line.actionId,
  }
}

function countByKind(
  discrepancies: readonly AiDiscrepancy[],
): Record<AiDiscrepancyKind, number> {
  const counts: Record<AiDiscrepancyKind, number> = {
    'recorded-never-ran': 0,
    'ran-never-closed': 0,
    'cost-disagrees': 0,
  }
  for (const item of discrepancies) counts[item.kind] += 1
  return counts
}

const money = (usd: number): string => `$${usd.toFixed(4)}`
const round6 = (n: number): number => Math.round(n * 1e6) / 1e6

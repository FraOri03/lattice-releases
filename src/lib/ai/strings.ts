import type { Catalog } from '@/lib/i18n/messages'
import { formatMoney, type AiCostActual } from './cost.js'
import { AI_FAILURES, failureBilled, type AiFailure, type AiJobState } from './jobModel.js'

/**
 * Turning a job into sentences.
 *
 * The seam carries codes, not prose: `AiFailure` holds a machine-readable
 * reason and an English detail meant for a bug report. Everything a person
 * reads is looked up here, in EN and IT, so a new failure branch cannot
 * reach the screen without a translation — the compiler refuses a `Catalog`
 * that is missing a key.
 *
 * The pairing of *what happened* with *is it worth trying again* is the
 * whole point. A message that says only "the job failed" leaves the user
 * with one option, refreshing, and no idea whether it will help.
 */

const STATE_KEY = {
  queued: 'queued',
  'cold-start': 'coldStart',
  running: 'running',
  persisting: 'persisting',
  succeeded: 'succeeded',
  failed: 'failed',
  cancelled: 'cancelled',
  'timed-out': 'timedOut',
} as const satisfies Record<AiJobState, keyof Catalog['ai']['state']>

export function aiStateLabel(t: Catalog, state: AiJobState): string {
  return t.ai.state[STATE_KEY[state]]
}

/** What happened, in the reader's language. Never a status code. */
export function aiFailureSentence(t: Catalog, failure: AiFailure): string {
  /*
   * A placement refusal names what is missing (27.2.2): "too large to send"
   * and "would have to be stored on this deployment" are different remedies,
   * and the reason alone could only say that the job cannot run as asked.
   */
  if (failure.reason === 'unsupported-placement' && failure.refusal) {
    // The job-level refusals have sentences of their own; the others are the
    // ones a surface shows before the button, and say the same thing here.
    const named =
      (t.ai.placement as Record<string, string>)[failure.refusal] ??
      (t.ai.blocked as Record<string, string>)[failure.refusal]
    if (named) return named
  }
  /*
   * A limit names its counter, and a policy its rule (27.4.4): "the project
   * has used its allowance" and "the deployment has" are different remedies
   * with different people to ask.
   */
  if (failure.refusal) {
    const limit = (t.ai.limits as Record<string, string>)[failure.refusal]
    if (limit) return limit
  }
  return t.ai.failure[failure.reason]
}

/** Whether retrying is sensible, and why not when it is not. */
export function aiRetrySentence(t: Catalog, failure: AiFailure): string {
  return t.ai.retryStance[AI_FAILURES[failure.reason].retry]
}

/**
 * The two together, plus the warning that matters most: a failure that may
 * already have been billed is never retried on the user's behalf.
 */
export function aiFailureMessage(t: Catalog, failure: AiFailure): string {
  const parts = [aiFailureSentence(t, failure), aiRetrySentence(t, failure)]
  // The failure's own answer first: a worker that ran was billed whatever it is called (#639).
  if (failureBilled(failure)) parts.push(t.ai.billedWarning)
  return parts.join(' ')
}

/**
 * What a finished job cost, in the unit it was actually billed in (21.8).
 *
 * One function rather than the same ternary in three components, and it
 * exists because the phase now buys two different things: "$0.02 — 15 GPU
 * seconds" is the right sentence for a diffusion job and a wrong one for a
 * summary, which cost tokens and no GPU time at all. Reporting the second as
 * "0 GPU-seconds" would read as free.
 */
export function aiCostSentence(
  t: Catalog,
  locale: string,
  cost: AiCostActual | null,
): string {
  if (!cost) return t.ai.notifyNoWorkerTime
  const money = formatMoney(locale, cost.amount)
  if (cost.unit === 'tokens') {
    const tokens = cost.tokens
    return tokens ? t.ai.actualCostTokens(money, tokens.input, tokens.output) : money
  }
  return t.ai.actualCost(money, Math.round(cost.gpuSeconds ?? 0))
}

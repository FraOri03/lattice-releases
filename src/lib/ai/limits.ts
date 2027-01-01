/**
 * The ceilings — what they are, and the arithmetic that applies them.
 *
 * Pure and dependency-free, so it is shared VERBATIM with `/api/ai/*` the
 * same way `actions.ts` and `jobModel.ts` are. The browser can then say
 * *this would go over your daily budget* before the request, using the same
 * function the endpoint will use to refuse it — one definition of a limit,
 * checked on both sides, with nothing to drift.
 *
 * The **server is the authority**, always. Everything here is enforced in
 * `api/_lib/aiLimits.ts` against the ledger; the browser only ever gets to
 * predict what that enforcement will say.
 *
 * ## Five ceilings, because they stop five different things
 *
 *  - **Spend per account** — the bill one person can run up in a day.
 *  - **Spend per project** — the bill a shared project can run up, which is
 *    not the same number: five members each under their own cap can still
 *    empty a project's budget together.
 *  - **Spend per deployment** (27.4.4) — the bill the whole deployment can
 *    run up, which nothing else bounds: two hundred accounts each under their
 *    own cap still add up. It is the circuit breaker. A breach refuses new
 *    jobs for everybody, as `AI_DISABLED` does, and leaves running ones alone.
 *  - **Submissions per window** — a retry loop. Cheap to write by accident,
 *    expensive on a paid endpoint.
 *  - **Jobs in flight** — twenty submissions fired at once pass every
 *    time-window limiter ever written, and cost twenty times. This is the
 *    only ceiling that catches them, which is why it is separate rather
 *    than folded into the rate limit.
 *
 * ## The seam phase 27 keeps
 *
 * These are **operational limits**: how a deployment protects itself.
 * Commercial billing was dropped from the roadmap (#103–#106 are closed as
 * not planned), so nothing will ever price these numbers. 27.4.4 (#574)
 * removed the per-person seam that was kept for it: the deployment's numbers
 * are everybody's, because a ceiling that differs by person is the shape a
 * price list takes. Deliberately nothing here ranks one account above
 * another.
 */

export interface AiLimits {
  /** USD an account may spend in {@link windowMs}. `null` disables the cap. */
  readonly budgetUsdPerAccount: number | null
  /** USD a project may spend in {@link windowMs}. `null` disables the cap. */
  readonly budgetUsdPerProject: number | null
  /** USD the whole deployment may spend in {@link windowMs} (27.4.4). `null` disables the cap. */
  readonly budgetUsdPerDeployment: number | null
  /** The rolling window both budgets are measured over. */
  readonly windowMs: number
  /** Submissions one account may make in {@link rateWindowMs}. */
  readonly maxSubmitsPerAccount: number
  /** Submissions one project may receive in {@link rateWindowMs}. */
  readonly maxSubmitsPerProject: number
  /** Submissions from one source address in {@link rateWindowMs}. */
  readonly maxSubmitsPerSource: number
  readonly rateWindowMs: number
  /** Jobs one account may have open at once. */
  readonly maxInFlight: number
}

/**
 * What a deployment gets before anybody configures anything.
 *
 * Chosen to be generous for a person and firm against a loop. At the phase's
 * own price table a text-to-image costs well under a cent, so five dollars a
 * day is several hundred generations — a number a working user will not
 * meet and a runaway client will meet in seconds. That asymmetry is the
 * whole design: a default that has to be raised by real users is a default
 * that was set wrong.
 *
 * They are **decisions, not measurements**, in the same sense as the price
 * table and the deployment numbers, and every one is overridable from the
 * environment (`docs/architecture/ai.md`).
 */
export const DEFAULT_AI_LIMITS: AiLimits = {
  budgetUsdPerAccount: 5,
  budgetUsdPerProject: 20,
  // Ten people at their own ceiling: an alpha's whole audience on its busiest day.
  budgetUsdPerDeployment: 50,
  windowMs: 24 * 60 * 60_000,
  maxSubmitsPerAccount: 60,
  maxSubmitsPerProject: 120,
  maxSubmitsPerSource: 90,
  rateWindowMs: 10 * 60_000,
  maxInFlight: 3,
}

/** Which ceiling refused, so the caller can be told something actionable. */
export type AiLimitScope = 'account' | 'project' | 'source' | 'deployment'

export interface SpendCheck {
  /** What the principal has already spent in the window. */
  readonly spentUsd: number
  /** The ceiling, or null when this deployment sets none. */
  readonly ceilingUsd: number | null
  readonly remainingUsd: number | null
  /** Whether adding `costUsd` would cross the ceiling. */
  readonly wouldExceed: boolean
}

/**
 * Whether one more job of this cost fits under the ceiling.
 *
 * The **high end** of the estimate is what is checked, not the low end and
 * not the midpoint: a ceiling that admits a job it might not be able to pay
 * for is not a ceiling. It is the same reasoning as the deadline — the
 * number that protects the bill has to assume the expensive case.
 */
export function spendCheck(
  spentUsd: number,
  ceilingUsd: number | null,
  costUsd: number,
): SpendCheck {
  if (ceilingUsd === null) {
    return { spentUsd, ceilingUsd: null, remainingUsd: null, wouldExceed: false }
  }
  const remainingUsd = Math.max(0, ceilingUsd - spentUsd)
  return {
    spentUsd,
    ceilingUsd,
    remainingUsd,
    wouldExceed: spentUsd + costUsd > ceilingUsd,
  }
}

/**
 * Parse a budget from configuration.
 *
 * Three answers rather than two, and the third is the point. An unset
 * variable means *use the default*; `off` means *this deployment has
 * deliberately chosen no ceiling*, which is a decision somebody made and
 * can be read back; anything unparseable falls back to the default rather
 * than to no limit, because a typo in an environment variable must not be
 * a way to remove a spend cap.
 */
export function parseBudget(raw: string | undefined, fallback: number | null): number | null {
  if (raw === undefined || raw.trim() === '') return fallback
  const value = raw.trim().toLowerCase()
  if (value === 'off' || value === 'none' || value === 'unlimited') return null
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0) return fallback
  return parsed
}

/** Parse a positive integer setting, falling back rather than to zero. */
export function parseCount(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback
  const parsed = Number(raw.trim())
  if (!Number.isFinite(parsed) || parsed < 0) return fallback
  return Math.floor(parsed)
}

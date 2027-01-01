import { AI_ACTIONS, type AiActionId } from './actions.js'
import { isTerminal, type AiJobSnapshot, type AiJobTimings } from './jobModel.js'

/**
 * What a generation in flight can honestly say about itself: how long it has
 * been going, how much longer it has, and where what it makes will land.
 *
 * Split out of the surface because all three answers are arithmetic with a
 * right and a wrong result, and a queue that guesses is worse than one that
 * says it does not know. Everything here is pure except the mark registry
 * below, which exists for exactly one reason the snapshot cannot cover.
 *
 * ## Why a job needs a mark at all
 *
 * {@link AiJobSnapshot} carries `submittedAt` and `progress` and nothing
 * between them. Projecting a finish from those two alone divides the wait
 * for a *worker* into the work — sixty seconds of cold start at 5% predicts
 * twenty minutes, which is a number nobody should be shown. So the moment a
 * job is first seen `running` is recorded here, on the way through
 * `jobsStore`, and the projection is made from that.
 *
 * It sits in a module map rather than in the store for the same reason the
 * job handles do: it is not state anything renders from, and rewriting the
 * entries array once a second to keep a clock in it would re-render every
 * surface subscribed to jobs whether or not anyone is watching a timer.
 */

/** Where a finished action puts what it made. */
export type AiOutputHome =
  /** A file in the project's asset library — see `persistResult.ts`. */
  | 'assets'
  /** Structure Photo mode consumes directly. No file is written. */
  | 'scene'
  /** An answer that goes back to whatever asked for it. No file either. */
  | 'inline'

export function outputHome(actionId: AiActionId): AiOutputHome {
  switch (AI_ACTIONS[actionId].output) {
    case 'image':
    case 'mask':
      return 'assets'
    case 'scene':
      return 'scene'
    case 'text':
      return 'inline'
  }
}

/**
 * How much progress a job has to have reported before its own rate is worth
 * extrapolating from.
 *
 * Under this, one poll's worth of noise dominates: a job that says 1% four
 * seconds in projects six and a half minutes, and the same job at the next
 * poll projects two. The ceiling below is shown instead, which is a true
 * statement about the same job.
 */
export const ETA_MIN_PROGRESS = 0.05

export interface AiJobTiming {
  /** Wall-clock since the click, which is what "elapsed" means to a user. */
  readonly elapsedMs: number
  /** Null when neither a projection nor a ceiling can be stated. */
  readonly remainingMs: number | null
  /**
   * Which of the two figures `remainingMs` is, because they are different
   * claims: `projected` is this job's own rate extrapolated, `ceiling` is
   * only the deadline it will be abandoned at. A surface must not render
   * them with the same words.
   */
  readonly remainingKind: 'projected' | 'ceiling' | null
  /** 0..1, or null for a bar that must be drawn indeterminate. */
  readonly percent: number | null
}

const clamp01 = (n: number): number => (n > 1 ? 1 : n < 0 || Number.isNaN(n) ? 0 : n)

export function jobTiming(
  snapshot: AiJobSnapshot,
  mark: AiJobMark | undefined,
  now: number,
): AiJobTiming {
  const progress = clamp01(snapshot.progress)
  const elapsedMs = Math.max(0, (mark?.endedAt ?? now) - snapshot.submittedAt)

  if (isTerminal(snapshot.state)) {
    return {
      elapsedMs,
      remainingMs: null,
      remainingKind: null,
      // A job that succeeded is complete whatever its last poll said; one
      // that failed stopped where it stopped, and filling that bar would
      // claim work that was never done.
      percent: snapshot.state === 'succeeded' ? 1 : progress || null,
    }
  }

  const ceiling = snapshot.deadlineAt - now
  const percent = progress > 0 ? progress : null
  // Past its own deadline and still running: the deadline is no longer a
  // statement about this job, and there is nothing else to put in its place.
  if (ceiling <= 0) return { elapsedMs, remainingMs: null, remainingKind: null, percent }

  if (mark?.runningSince !== undefined && progress >= ETA_MIN_PROGRESS) {
    const worked = Math.max(0, now - mark.runningSince)
    const projected = (worked * (1 - progress)) / progress
    // Never longer than the deadline: a projection that outran the timeout
    // would promise time the job will not be given.
    return {
      elapsedMs,
      remainingMs: Math.min(projected, ceiling),
      remainingKind: 'projected',
      percent,
    }
  }
  return { elapsedMs, remainingMs: ceiling, remainingKind: 'ceiling', percent }
}

/* ---------------- the marks ---------------- */

export interface AiJobMark {
  /** When it was first seen waiting for a worker (27.2.4). */
  readonly coldStartSince?: number
  /** Why it waited, the strongest cause any snapshot gave (27.4.2). */
  readonly coldStartCause?: NonNullable<AiJobSnapshot['coldStartCause']>
  /** When the job was first seen doing work, not when it was submitted. */
  readonly runningSince?: number
  /** When the backend finished and collecting the result began (27.2.4). */
  readonly persistingSince?: number
  /** When it reached a terminal state, so a finished row can state a total. */
  readonly endedAt?: number
}

const marks = new Map<string, AiJobMark>()

/**
 * Record what a snapshot says about the clock. Called from `jobsStore` for
 * every snapshot it folds in, so the timings are right whether or not the
 * queue was open when the job started.
 *
 * Both fields are written once. A job that reports `running` on twenty polls
 * started once, and a terminal state that arrives twice — a webhook racing a
 * poll — must not move the end.
 */
export function noteAiJob(snapshot: AiJobSnapshot, now: number = Date.now()): void {
  const prev = marks.get(snapshot.jobId)
  const cause = strongerCause(prev?.coldStartCause, snapshot.coldStartCause)
  const next: AiJobMark = { ...prev, ...(cause ? { coldStartCause: cause } : {}) }
  // A cause can arrive on a snapshot that changes nothing else: the worker says why it waited once it starts.
  if (prev !== undefined && cause !== prev.coldStartCause) marks.set(snapshot.jobId, next)

  if (isTerminal(snapshot.state)) {
    if (next.endedAt !== undefined) return
    marks.set(snapshot.jobId, { ...next, endedAt: now })
    return
  }
  if (snapshot.state === 'cold-start' && next.coldStartSince === undefined) {
    marks.set(snapshot.jobId, { ...next, coldStartSince: prev === undefined ? snapshot.submittedAt : now })
    return
  }
  if (snapshot.state === 'persisting' && next.persistingSince === undefined) {
    marks.set(snapshot.jobId, { ...next, persistingSince: now })
    return
  }
  if (snapshot.state === 'running' && next.runningSince === undefined) {
    marks.set(snapshot.jobId, {
      ...next,
      /*
       * A job this page has never seen before is already under way — it was
       * restored from a previous load — and its work did not begin at this
       * instant. Submission is the only earlier anchor that exists, and it
       * errs towards a longer estimate, which is the direction to be wrong
       * in when the alternative is promising a finish that has passed.
       */
      runningSince: prev === undefined ? snapshot.submittedAt : now,
    })
    return
  }
  if (prev === undefined) marks.set(snapshot.jobId, next)
}

export function aiJobMark(jobId: string): AiJobMark | undefined {
  return marks.get(jobId)
}

/**
 * Staging is stronger than a boot, and a boot than the queue: a job that
 * waited for a worker to boot and then for a model was, in the end, waiting
 * for the model, and that is what the record keeps.
 */
const CAUSE_STRENGTH = { queue: 1, 'worker-boot': 2, 'model-staging': 3 } as const

function strongerCause(
  a: AiJobMark['coldStartCause'],
  b: AiJobSnapshot['coldStartCause'],
): AiJobMark['coldStartCause'] {
  if (!a) return b
  if (!b) return a
  return CAUSE_STRENGTH[b] > CAUSE_STRENGTH[a] ? b : a
}

/**
 * Where a finished job's time went, from its marks (27.2.4).
 *
 * Each phase runs from the instant it was first seen to the instant the next
 * one was, and a phase the job never passed through is absent rather than
 * zero: "no cold start" and "a cold start of no length" are different claims,
 * and only the first is what a local engine can make. A job restored from a
 * previous page load has marks from this one only, so its earlier phases are
 * folded into the first one this page saw — the error is in the direction of
 * a longer wait, never of a shorter one.
 */
export function timingsOf(
  snapshot: AiJobSnapshot,
  mark: AiJobMark | undefined,
  now: number,
): AiJobTimings {
  const ended = mark?.endedAt ?? now
  const coldStart = mark?.coldStartSince
  const running = mark?.runningSince
  const persisting = mark?.persistingSince
  const after = (...instants: (number | undefined)[]) =>
    instants.find((t): t is number => t !== undefined) ?? ended
  const span = (from: number, to: number) => Math.max(0, to - from)
  return {
    queueMs: span(snapshot.submittedAt, after(coldStart, running, persisting)),
    ...(coldStart !== undefined ? { coldStartMs: span(coldStart, after(running, persisting)) } : {}),
    // Beside the wait it explains, never alone: a cause with no wait would claim a cold start that was not seen.
    ...(coldStart !== undefined && mark?.coldStartCause ? { coldStartCause: mark.coldStartCause } : {}),
    ...(running !== undefined ? { runMs: span(running, after(persisting)) } : {}),
    ...(persisting !== undefined ? { transferMs: span(persisting, ended) } : {}),
  }
}

/** Forget one job's clock. Called when its row is dismissed. */
export function forgetAiJob(jobId: string): void {
  marks.delete(jobId)
}

export function forgetAiJobs(): void {
  marks.clear()
}

/* ---------------- formatting ---------------- */

const two = (n: number): string => (n < 10 ? `0${n}` : String(n))

/**
 * A duration as a clock reads it: `0:07`, `4:31`, `1:02:40`.
 *
 * Digits rather than words, and the same shape for every row, because these
 * numbers are read as a column that changes once a second — "about 2
 * minutes" turning into "about 1 minute" is less information, later, and it
 * moves the layout while it does it.
 */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const seconds = total % 60
  const minutes = Math.floor(total / 60) % 60
  const hours = Math.floor(total / 3600)
  return hours > 0
    ? `${hours}:${two(minutes)}:${two(seconds)}`
    : `${minutes}:${two(seconds)}`
}

import type { AiActionId, AiAssetKind } from './actions.js'

/**
 * The AI job lifecycle and the failure taxonomy.
 *
 * Shared VERBATIM by the browser and the endpoints, the same
 * dependency-free arrangement `src/lib/collab/acl.ts` uses and for the same
 * reason: the two must not be able to drift. The client can only ever
 * *predict* what the server reports; `/api/ai/status` is the authority.
 *
 * ## Why cold start is a state
 *
 * A serverless GPU worker can take tens of seconds to come up. During that
 * time RunPod says `IN_QUEUE`, which is also what it says when a job is
 * waiting behind other work — and neither is distinguishable from a hung
 * job if all the UI has is a spinner. So the wait is split: {@link
 * COLD_START_AFTER_MS} of queueing with no worker assigned is reported as
 * `cold-start`, which the surface can say out loud ("waiting for a GPU")
 * rather than leaving as silence.
 *
 * ## Why the machine is monotone
 *
 * Every legal transition moves forward. A poll that arrives out of order,
 * or a webhook that lands while a poll is in flight, must not be able to
 * drag a finished job back to `running` — {@link canTransition} is what
 * makes "terminal" mean terminal, and it is the reason the reducer can be
 * applied to whatever arrives first without a sequence number.
 *
 * ## Why collecting the result is a state (27.2.4)
 *
 * When the backend says "done", nothing is done yet: the bytes still have to
 * be fetched, checked and written into the vault, and the result link they
 * come from expires. That step used to have no state, so a slow or failed
 * collection was invisible until it became `result-lost`. It is `persisting`
 * now, between the backend's success and the job's, and it is a state rather
 * than a sub-status of `running` because three things race through it — the
 * webhook closing the ledger line, the poll, and the collector — and the
 * monotone machine is what settles a race. `succeeded` means the bytes are
 * kept; the store, not the provider, is what says so.
 */

export type AiJobState =
  /** Accepted by the backend, waiting for capacity that already exists. */
  | 'queued'
  /** Waiting for a worker to be started. Distinct, and displayed. */
  | 'cold-start'
  | 'running'
  /**
   * The backend finished, and the result is being collected, checked and kept
   * (27.2.4). Cancellable, and bounded by its own deadline.
   */
  | 'persisting'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'timed-out'

export const AI_TERMINAL_STATES: readonly AiJobState[] = [
  'succeeded',
  'failed',
  'cancelled',
  'timed-out',
]

export function isTerminal(state: AiJobState): boolean {
  return AI_TERMINAL_STATES.includes(state)
}

/** How long a job may sit in `queued` before the wait is called a cold start. */
export const COLD_START_AFTER_MS = 10_000

const LEGAL: Readonly<Record<AiJobState, readonly AiJobState[]>> = {
  queued: ['cold-start', 'running', 'persisting', 'succeeded', 'failed', 'cancelled', 'timed-out'],
  // No way back to `queued`: the wait only ever gets longer, and a
  // transition that undid the cold-start message would make the UI flicker
  // between two descriptions of the same silence.
  'cold-start': ['running', 'persisting', 'succeeded', 'failed', 'cancelled', 'timed-out'],
  running: ['persisting', 'succeeded', 'failed', 'cancelled', 'timed-out'],
  // Collection ends one way or another, and never goes back to the backend:
  // a poll that arrives late saying `running` must not reopen a finished job.
  persisting: ['succeeded', 'failed', 'cancelled', 'timed-out'],
  succeeded: [],
  failed: [],
  cancelled: [],
  'timed-out': [],
}

/** Whether the machine allows this move. A no-op (`from === to`) is legal. */
export function canTransition(from: AiJobState, to: AiJobState): boolean {
  return from === to || LEGAL[from].includes(to)
}

/* ---------------- the failure taxonomy ---------------- */

/**
 * Every way a job can end badly, named once.
 *
 * The list is closed because the surface has to have a sentence for each
 * one: a raw upstream error or a bare status code is not a message, and
 * `docs/limitations.md` asks for the opposite of that everywhere else in
 * the app.
 */
export type AiFailureReason =
  /** No hosted backend on this deployment. Nothing the user can fix. */
  | 'not-configured'
  /** The endpoint refused the caller: not signed in, or not a member. */
  | 'unauthorized'
  /** A binary input would have been uploaded and consent was not given. */
  | 'consent-required'
  | 'input-too-large'
  /**
   * The document is longer than the model will read (21.8).
   *
   * Its own reason and not `input-too-large`, which is about the 3 MB a
   * serverless function's body will carry. This is about a *context window*,
   * the remedy is different (select less, not compress more), and the issue
   * that added it names it as one of the two failures that must never
   * collapse into "something went wrong" — because it is the one the user
   * can actually fix.
   */
  | 'context-too-long'
  | 'invalid-parameters'
  /** The deployment's account with its compute provider is out of credit. */
  | 'no-credit'
  /**
   * This account or project has spent its allowance for the window.
   *
   * Distinct from `no-credit`, and the distinction is who has run out: one
   * is the deployment's bill, the other is a ceiling the deployment set on
   * a principal. A user told "we are out of credit" when they have simply
   * hit their own daily cap has been told about somebody else's problem.
   */
  | 'over-budget'
  /**
   * This account may not spend the deployment's AI budget (40.2): its address
   * is not on the list whoever runs the deployment keeps. A key of the user's
   * own is not asked.
   */
  | 'not-admitted'
  /** Too many requests in the window. Ours, not the provider's. */
  | 'rate-limited'
  /**
   * A storage quota has no room (27.4.4): what this project, this account or
   * the whole deployment may keep in the bucket, or send out of it in the
   * window. `AiFailure.refusal` names the quota. Nothing ran and nothing was
   * billed; a removal, or the window, makes room.
   */
  | 'over-quota'
  /**
   * The project's own AI policy does not allow this (27.4.4): the action, a
   * hosted backend, or storing the project's files on the deployment, as
   * `AiFailure.refusal` says. Set by whoever may change the project's
   * settings, and theirs to change.
   */
  | 'project-policy'
  /**
   * Too many of this principal's jobs are already running.
   *
   * Not the same ceiling as `rate-limited`, and not covered by it: twenty
   * jobs launched at once pass any time-window limiter and cost twenty
   * times. Waiting does not help until one of them ends, which is why it is
   * a different sentence with a different remedy.
   */
  | 'too-many-running'
  /**
   * The backend has nothing free to run this on — capacity, not a fault.
   *
   * Named for the shortage rather than for a GPU worker: the same state is
   * a queued serverless endpoint, a rate-limited vendor API, and a local
   * ComfyUI already busy with another job. The first version of this list
   * called it `no-worker`, which was a RunPod word in a file that is
   * supposed to outlive RunPod.
   */
  | 'no-capacity'
  /**
   * The model this action pins is not being served.
   *
   * Two shapes, one remedy, and the remedy is an operator's: a container
   * without the checkpoint an image action needs, and a vendor model id
   * retired on the vendor's schedule. Both mean the pinned artefact is gone
   * and no amount of retrying brings it back.
   */
  | 'model-missing'
  /**
   * The credential a job was to run on was rejected (21.8).
   *
   * The OTHER failure that must never become "something went wrong". It is
   * separate from `not-configured` because the two have different owners: a
   * deployment key that is missing is an administrator's problem, and a key
   * the *user* pasted being wrong is theirs — most often because they pasted
   * a subscription login where an API key was asked for.
   */
  | 'key-rejected'
  /**
   * The vendor's own filter refused the request or the answer (21.8).
   *
   * Not our judgement and not reported as one. Naming it separately is what
   * lets the surface say a third party declined rather than implying Lattice
   * did, which is both more accurate and the only version a user can act on.
   */
  | 'content-filtered'
  /**
   * **Lattice** refused to ask for this (21.9).
   *
   * The counterpart to `content-filtered`, and they must never collapse into
   * each other: one says a third party declined, the other says we did. A
   * user told "the vendor's filter declined this" about our own refusal has
   * been pointed at somebody else's policy and given nothing to act on, and
   * the reverse makes us answer for a decision we did not take.
   *
   * Never billed, and it cannot be: nothing was submitted anywhere. The
   * retry stance is `after-change` rather than `no` because the change is
   * the user's and it is an ordinary one — ask for something else.
   */
  | 'content-refused'
  /**
   * The job ran, was paid for, and its output could not be kept (21.5).
   *
   * Its own reason because it is its own event: nothing upstream failed,
   * the money is gone, and the remedy is local — free some space, or try
   * again while the provider's short-lived result URL is still alive.
   * Reporting it as `upstream-error` would blame the backend for a disk.
   */
  | 'result-lost'
  /**
   * The job ran, was paid for, and its result is kept on the deployment — but
   * it could not be brought into the project yet (27.3.5).
   *
   * What `result-lost` was whenever a download failed, before results had
   * somewhere to wait: a dropped connection, a closed tab, a full disk, a
   * signed link that expired on a slow line. The result is still in the
   * deployment's bucket, so collecting it again spends nothing — and only a
   * result that is gone, or that is not what the worker said it filed, is
   * `result-lost`.
   */
  | 'result-pending'
  /**
   * The engine that was running it no longer has it (27.2.4).
   *
   * What a reload finds when it goes looking for a local job: a ComfyUI keeps
   * its queue and its history in memory, so one that was restarted — or
   * whose history was cleared, or which is not the address the job was sent
   * to — has nothing to reconnect to and nothing to collect. Said as that,
   * and never answered by running the job again: re-submitting is a decision
   * about the user's machine, and it is theirs.
   */
  | 'run-lost'
  /**
   * An input passed by reference is not the bytes it was said to be (27.3.4).
   *
   * Its digest or its size disagrees with the object the deployment verified
   * when it was stored — found by `/api/ai/submit` before anything is
   * reserved, or by the worker before it writes a byte for the graph. Never
   * run on, because a job on bytes nobody checked is a job on somebody else's
   * bytes. Not billed: the endpoint refuses before the provider is called,
   * and the worker before it samples.
   */
  | 'input-mismatch'
  /**
   * An input passed by reference could not be reached (27.3.4).
   *
   * It never finished uploading, the bucket no longer has it, storage was
   * switched off between the upload and the submission, or the worker could
   * not fetch it. Nothing ran on it, and the remedy is to send it again — or
   * later, when the store is back.
   */
  | 'input-unavailable'
  /**
   * Placement refused this job (27.2.2), and `AiFailure.refusal` says why.
   *
   * Mostly the refusals only a job can produce — an input that could only
   * travel by being stored on the deployment when the user has not chosen
   * that, a model revision that is not where the job would run. The others
   * (AI switched off, no network, the local engine not answering) are shown
   * before the button is pressed and reach a job only when one is submitted
   * anyway.
   *
   * One reason with the refusal attached rather than a reason per refusal: the
   * taxonomy is about what a caller should do, and for all of them it is the
   * same — nothing was sent, change something and ask again — while the
   * sentence a user reads names which. An input that is simply too large keeps
   * `input-too-large`, and nothing-here-runs-it keeps `not-configured`, which
   * they had long before placement existed.
   */
  | 'unsupported-placement'
  /** Anything the upstream reported that is none of the above. */
  | 'upstream-error'
  | 'cancelled'
  | 'timed-out'
  /** The browser lost the network, or the request was aborted locally. */
  | 'network-lost'

/**
 * What the surface should tell the user about trying again.
 *
 * `later` and `after-change` are separate on purpose: "the GPUs are busy"
 * and "your image is too big" both mean *not now*, but only one of them is
 * the user's move.
 */
export type AiRetryStance =
  /** Retrying the same request is reasonable right now. */
  | 'yes'
  /** Retrying will fail the same way until something is changed first. */
  | 'after-change'
  /** Worth trying again, but not immediately. */
  | 'later'
  /** Retrying cannot help; the user needs a different route entirely. */
  | 'no'

export interface AiFailureShape {
  readonly retry: AiRetryStance
  /**
   * Whether GPU time was (or may have been) spent before the failure.
   *
   * The retry policy hangs off this: a bounded automatic retry is fine for
   * a request that never reached a worker, and is never acceptable for one
   * that did. Money makes retrying a user decision.
   */
  readonly billed: boolean
}

export const AI_FAILURES: Readonly<Record<AiFailureReason, AiFailureShape>> = {
  'not-configured': { retry: 'no', billed: false },
  unauthorized: { retry: 'after-change', billed: false },
  'consent-required': { retry: 'after-change', billed: false },
  'input-too-large': { retry: 'after-change', billed: false },
  // Nothing ran: the request is refused before a token is spent, and the
  // change that fixes it is the user's — select less.
  'context-too-long': { retry: 'after-change', billed: false },
  'invalid-parameters': { retry: 'after-change', billed: false },
  'no-credit': { retry: 'no', billed: false },
  // The window rolls, so later is a real answer rather than a polite no.
  'over-budget': { retry: 'later', billed: false },
  'rate-limited': { retry: 'later', billed: false },
  // The operator's list decides; pressing again asks it the same question.
  'not-admitted': { retry: 'no', billed: false },
  // Room comes back as the window rolls or retention removes what was kept.
  'over-quota': { retry: 'later', billed: false },
  // The project's owner decides; pressing again asks the same policy the same question.
  'project-policy': { retry: 'no', billed: false },
  // Waiting alone does not clear it: something has to finish or be cancelled.
  'too-many-running': { retry: 'after-change', billed: false },
  'no-capacity': { retry: 'later', billed: false },
  'model-missing': { retry: 'no', billed: false },
  // A rejected credential fails before the vendor does any work.
  'key-rejected': { retry: 'after-change', billed: false },
  /*
   * Billed, and that is the uncomfortable part. A vendor that filters the
   * ANSWER has already read the input and charged for it, so this cannot
   * claim to be free — and a client that retried it automatically would pay
   * again for the same refusal.
   */
  'content-filtered': { retry: 'no', billed: true },
  // Nothing was sent, so nothing was spent, and the remedy is a different
  // request rather than the same one again.
  'content-refused': { retry: 'after-change', billed: false },
  // Refused before anything was sent: the job, not the moment, has to change.
  'unsupported-placement': { retry: 'after-change', billed: false },
  // The upstream already had the job when it broke, so some of it may have
  // run. Retrying is the user's call, never the client's.
  'upstream-error': { retry: 'later', billed: true },
  // Paid for, and the bytes did not survive. Worth trying again only while
  // the provider still holds the result, which is minutes rather than hours.
  'result-lost': { retry: 'later', billed: true },
  // Paid for, and waiting in the bucket: collecting it again is free, and the user's to start.
  'result-pending': { retry: 'yes', billed: true },
  // A local engine bills nobody, and running it again costs nothing but time.
  'run-lost': { retry: 'yes', billed: false },
  // The bytes have to be chosen and stored again: the same request meets the same digest.
  'input-mismatch': { retry: 'after-change', billed: false },
  // Nothing ran on it; the store, or the upload, has to come back first.
  'input-unavailable': { retry: 'later', billed: false },
  cancelled: { retry: 'yes', billed: true },
  'timed-out': { retry: 'later', billed: true },
  // The job may well still be running on the backend — the browser simply stopped
  // hearing about it. `reattach` is the cure, retrying is the fallback.
  'network-lost': { retry: 'yes', billed: true },
}

/**
 * Where a job's time went (27.2.4): waiting behind other work, waiting for a
 * worker, working, and collecting the result. Each is absent when the job
 * never passed through that phase — a local job is not cold-started, and a
 * failed one has no transfer.
 */
export interface AiJobTimings {
  readonly queueMs?: number
  readonly coldStartMs?: number
  /** Why it waited for a worker, when the backend said (27.4.2). */
  readonly coldStartCause?: 'queue' | 'worker-boot' | 'model-staging'
  readonly runMs?: number
  readonly transferMs?: number
}

/**
 * What a job is recorded with, whichever provider ran it (27.2.4).
 *
 * One shape for the facts every record of a job carries — the live row, the
 * history a reload still has, and (where money is involved) the server's
 * ledger line — so "which engine ran it, how its inputs travelled, with which
 * graph and models, and where the time went" has one answer, not three.
 */
export interface AiJobFacts {
  /** The adapter that ran it: an `AiProviderId`, a plain string here so the server shares the type. */
  readonly providerId?: string
  /** How its inputs travelled, from the placement decision (27.2.2). */
  readonly transport?: 'none' | 'inline' | 'by-reference' | 'local-upload'
  /** The workflow manifest's hash, as the backend that resolved it reported it (27.2.3). */
  readonly manifestHash?: string
  /** `registryId@revision` of every model it loaded; filled from the registry by 27.3.6. */
  readonly modelRevisions?: readonly string[]
  readonly timings?: AiJobTimings
}

export interface AiFailure {
  readonly reason: AiFailureReason
  /**
   * Which refusal, by name, so the sentence on screen can say what is missing:
   * for `unsupported-placement` the `PlacementRefusal` (27.2.2); for
   * `over-budget`, `rate-limited` and `too-many-running` the counter that
   * refused (`budget-deployment`, `rate-project`…); for `over-quota` the quota;
   * for `project-policy` the rule (27.4.4).
   */
  readonly refusal?: string
  /**
   * Whether GPU time may already have been paid for, when where the failure
   * happened says more than its name (#639). A worker that ran and then
   * failed was billed for the time it ran, whatever reason it gives — a full
   * model cache is `no-capacity` either way. The server sets it; absent, the
   * reason's own answer in {@link AI_FAILURES} stands. Read it through
   * {@link failureBilled}.
   */
  readonly billed?: boolean
  /**
   * English detail for logs and bug reports — never rendered on its own.
   * The surface shows the localised sentence for `reason`; this is what a
   * developer needs when the sentence is not enough.
   */
  readonly detail: string
}

/** Whether GPU time may already have been paid for: the failure's own answer, else its reason's (#639). */
export function failureBilled(failure: Pick<AiFailure, 'reason' | 'billed'>): boolean {
  return failure.billed ?? AI_FAILURES[failure.reason].billed
}

/** Whether this failure may be retried without asking the user first. */
export function mayRetryAutomatically(reason: AiFailureReason): boolean {
  const shape = AI_FAILURES[reason]
  return !shape.billed && shape.retry === 'yes'
}

/** The terminal state a failure reason lands the job in. */
export function stateForFailure(reason: AiFailureReason): AiJobState {
  if (reason === 'cancelled') return 'cancelled'
  if (reason === 'timed-out') return 'timed-out'
  return 'failed'
}

/* ---------------- what a caller observes ---------------- */

export interface AiJobSnapshot {
  readonly jobId: string
  /**
   * The correlation id (21.11), on every snapshot the surface renders.
   *
   * Here rather than only on the handle because the surface is what has to
   * show it: a failed row that cannot be identified is a bug report that
   * says "it failed". The job id is the provider's and does not exist until
   * the provider has accepted; this one exists from the click.
   */
  readonly traceId: string
  readonly actionId: AiActionId
  readonly state: AiJobState
  /** 0..1 where the backend reports it; otherwise 0 until the job ends. */
  readonly progress: number
  /** Where the job sits in the queue, when the backend says. */
  readonly queuePosition?: number
  /**
   * A partial image emitted during sampling, as a data or blob URL.
   *
   * On a job of thirty to sixty seconds this moves perceived latency more
   * than any optimisation of the job itself, which is why it is part of the
   * snapshot rather than an extra channel a surface has to opt into.
   */
  readonly previewUrl?: string
  readonly submittedAt: number
  readonly deadlineAt: number
  readonly failure?: AiFailure
  /**
   * Why the job waited for a worker, once the backend has said (27.4.2): the
   * queue, a worker booting, or a model being staged. During the wait it is
   * known only for staging, which the worker reports as it happens; a boot
   * and a queue look alike until the worker picks the job up and says which.
   */
  readonly coldStartCause?: 'queue' | 'worker-boot' | 'model-staging'
}

/**
 * One thing a job produced.
 *
 * Two shapes, because the catalogue holds two kinds of work. A GPU worker
 * writes bytes somewhere and hands back a `url`; a language model answering
 * with a structured layout has no bytes to write, and its answer IS the
 * result — so it comes back in `value`.
 *
 * `value` is `unknown` on purpose, and it is the one deliberately untyped
 * field in the seam. The alternative is the catalogue importing the model
 * types of every consumer that might ever receive an output, which is the
 * coupling this file exists to prevent — pointing the other way. The
 * action's declared `output` kind is what tells a caller how to narrow it,
 * and the adapter that asked for the action is the only code that should.
 */
export interface AiJobOutput {
  readonly kind: AiAssetKind
  /**
   * Where the result can be fetched, when the backend handed it over itself —
   * a local engine's history, or a deployment that stores nothing, which
   * inlines it. 21.5 decides where it then lives.
   */
  readonly url?: string
  /**
   * The result's object in the deployment's bucket (27.3.5): filed there by
   * the worker, checked by the endpoint when the job closed, and fetched by
   * the collector through a URL it asks for — never one carried here.
   */
  readonly key?: string
  /** The SHA-256 the worker reported for a stored result; the collector checks the bytes against it. */
  readonly sha256?: string
  readonly contentType?: string
  /** The result itself, for an output that is structure rather than bytes. */
  readonly value?: unknown
  readonly bytes?: number
}

export interface AiJobResult {
  readonly jobId: string
  /** The correlation id, carried onto the asset's provenance (21.11). */
  readonly traceId: string
  readonly actionId: AiActionId
  readonly outputs: readonly AiJobOutput[]
  /** Wall-clock, submission to terminal state — queue time included. */
  readonly durationMs: number
  /** Execution time the backend reported, when it reported any. 21.4 prices these. */
  readonly executionMs?: number
  /** The seed actually used, for the actions that are reproducible. */
  readonly seed?: number
  /**
   * SHA-256 of the workflow manifest and its graph (27.2.3): one value that
   * names exactly one graph and one model set. Reported by the backend that
   * resolved it — the hosted worker and the local engine compute the same one.
   */
  readonly manifestHash?: string
}

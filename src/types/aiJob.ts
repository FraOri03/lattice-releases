import type { AiActionId, GpuClass } from '../lib/ai/actions.js'
import type { AiFailureReason, AiJobState } from '../lib/ai/jobModel.js'

/**
 * The server's record of one AI job (Phase 21.1, #100; extended by 21.4, #262).
 *
 * It began as the cure for one problem: a generation that costs money and
 * ends while the tab is shut would otherwise leave nothing behind at all.
 * 21.4 made it the thing spending is decided on, which changed two things
 * about its shape.
 *
 * ## The row exists before the job does
 *
 * A ledger written *after* the provider accepts is a ledger that loses every
 * job whose process crashed in between — and that is precisely the spend
 * nobody would ever find. So the row is a **reservation** first: written
 * with our own {@link AiJobRecord.id}, with `providerJobId` still null and
 * the estimated cost already committed against the budget. The provider's
 * id is attached when it answers. A reservation that never gets one is a
 * submission that may or may not have happened, and 21.10 can see it and
 * decide — which is the whole reason it is written first.
 *
 * That is why the primary key is ours rather than the provider's. The
 * provider's id is a second, unique column: it is what a webhook and a poll
 * arrive with, and it does not exist yet at the moment the money is
 * committed.
 *
 * ## It is deliberately NOT how a poll is authorised
 *
 * That is the signed ticket in `api/_lib/ai.ts`, so a deployment with no
 * database still gets working AI, exactly as it still gets working realtime
 * and mail. What such a deployment does *not* get is a spend ceiling, and
 * `/api/ai/submit` says so rather than pretending to enforce one.
 *
 * ## It holds no content
 *
 * No prompt, no input, no output bytes, and no IP address — the source is a
 * keyed hash, because a rate limiter needs to count, not to know. What was
 * generated and where it lives is 21.5's question; this is the ledger line,
 * and a leak of it reveals that an account ran an upscale at a time, which
 * is the least a ledger can say and still be one.
 */
export interface AiJobRecord {
  /**
   * Ours, minted before the provider is called.
   *
   * The provider's id cannot be the key: it does not exist until after the
   * money has been committed, and a ledger that waits for it is a ledger
   * with a hole exactly where a crash would land.
   */
  id: string
  /** The provider's id — null on a reservation that was never accepted. */
  providerJobId: string | null
  /**
   * The correlation id the browser minted at the click (21.11).
   *
   * The one field that joins this row to everything else about the same
   * attempt: the log lines the request wrote, the failure the user saw, and
   * the provenance on the asset it produced. `providerJobId` cannot do that
   * job — it does not exist until after the money is committed, and it is
   * null for exactly the rows a reconciliation is most interested in.
   *
   * Never empty on a row this build wrote; empty on a row written before
   * the column existed.
   */
  traceId: string
  /**
   * Who ran it: the identity provider's subject, the same value
   * `VerifiedIdentity.sub` carries. Not the e-mail, which can change hands.
   */
  subject: string
  actionId: AiActionId
  gpuClass: GpuClass
  projectId: string
  state: AiJobState
  /** HMAC of the webhook token, never the token itself. */
  callbackTokenHash: string
  /**
   * A keyed hash of the source address, for counting only.
   *
   * Not an IP: it cannot be reversed to one, it is useless outside this
   * deployment, and it rotates when the signing secret does. A rate limiter
   * needs to know that two requests came from the same place, and nothing
   * else — storing the address itself would be collecting a fact about a
   * person to enforce a fact about traffic.
   */
  sourceHash: string
  /**
   * HMAC of the caller's idempotency key, scoped to the subject.
   *
   * Scoped, so one account cannot collide with (or probe for) another's
   * keys by guessing. Null when the caller sent none and chose to be
   * charged for its own retries.
   */
  submitKeyHash: string | null
  /**
   * What the job was quoted at submission, in USD.
   *
   * The number the budget is committed against, because the real cost is
   * not known until the job ends and a ceiling that only counts finished
   * work cannot stop a burst. Replaced by {@link costUsd} at close.
   */
  estimatedUsd: number
  /** What it actually cost, once worker time was reported. Null while open. */
  costUsd: number | null
  /**
   * The job ran on a RunPod credential the caller relayed, not on ours.
   *
   * The deployment was not billed, so the row is committed at zero and
   * closed at zero rather than priced from worker time. What the user paid
   * RunPod is a number this deployment never sees, and a ledger that
   * invented one would be reporting somebody else's bill as its own.
   *
   * The reason it is a column and not only a claim on the signed ticket:
   * the ticket answers the *poll*, which is the request that usually closes
   * the line, but RunPod's webhook arrives with no ticket at all — and so
   * does every reconciliation and report that reads this table later.
   */
  onUserKey: boolean
  /** `workflow@version` from the container (21.2). Null until it reports one. */
  workflowVersion: string | null
  /**
   * How the job's inputs travelled — the placement decision's transport
   * (27.2.2), recorded at reservation (27.2.4). Null on a row written before
   * the column existed, and on a language job, which carries text, not inputs.
   */
  inputTransport: 'none' | 'inline' | 'by-reference' | 'local-upload' | null
  /**
   * The workflow manifest's hash the worker reported with the result (27.2.3),
   * recorded at close (27.2.4): which graph and models produced it. Null until
   * the job ends, and on a job whose worker reported none.
   */
  manifestHash: string | null
  /**
   * The seed the worker reported it used (27.3.5) — so a result collected from
   * the bucket after the provider has forgotten the job is still reproducible.
   * Absent on a row written before the column existed.
   */
  seed?: number | null
  /**
   * What the worker reported about where the job's time and bytes went
   * (27.4.5), recorded at close: why it waited for a worker (27.4.2), the bytes
   * it downloaded as inputs and uploaded as results, and how many of the
   * models it staged it already held or had to fetch. Absent on a row written
   * before the columns existed, and on a job whose worker reported nothing.
   */
  coldStartCause?: 'queue' | 'worker-boot' | 'model-staging' | null
  transferBytes?: number | null
  cacheHits?: number | null
  cacheMisses?: number | null
  submittedAt: number
  deadlineAt: number
  /** When it reached a terminal state; null while it is still open. */
  closedAt: number | null
  failureReason: AiFailureReason | null
  /** Worker milliseconds the provider reported. What {@link costUsd} is priced from. */
  executionMs: number | null
}

/** The patch a terminal event applies. */
export interface AiJobClosure {
  state: AiJobState
  closedAt: number
  failureReason?: AiFailureReason | null
  executionMs?: number | null
  /** Priced from `executionMs` by the endpoint that observed the ending. */
  costUsd?: number | null
  workflowVersion?: string | null
  /** The manifest hash the worker reported, when the ending carried one (27.2.4). */
  manifestHash?: string | null
  /** The seed the worker reported, when the ending carried one (27.3.5). */
  seed?: number | null
  /** What the worker reported about its wait, its bytes and its model cache (27.4.5). */
  coldStartCause?: 'queue' | 'worker-boot' | 'model-staging' | null
  transferBytes?: number | null
  cacheHits?: number | null
  cacheMisses?: number | null
}

/**
 * What a reservation becomes once the provider has accepted it.
 *
 * Separate from {@link AiJobClosure} because it is the opposite event: this
 * one opens the job rather than ending it, and the only fields it may touch
 * are the two the provider just supplied.
 */
export interface AiJobAcceptance {
  providerJobId: string
  state: AiJobState
}

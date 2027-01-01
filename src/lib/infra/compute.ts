import type { AiActionId, AiAssetKind } from '../ai/actions.js'
import type { AiFailureReason, AiJobResult, AiJobSnapshot, AiJobState } from '../ai/jobModel.js'
import type { ObjectRef } from './objectStore.js'
import type { ModelRevisionRef } from './modelRegistry.js'

/**
 * `ComputeProvider` — the provider-neutral contract every backend that runs a
 * job implements (declared by 27.1.5, #556; every backend moved behind it by
 * 27.2.1, #557).
 *
 * **Types only, and vendor-free.** Nothing here runs, and nothing here names a
 * vendor, a hostname, an endpoint or anybody's queue status:
 * `src/lib/infra/neutrality.test.ts` fails the build if one appears in code.
 * The vocabulary is the catalogue's (`AiActionId`) and the job model's.
 *
 * ## What it was extracted from
 *
 * `AiBackendProvider` (`src/lib/ai/AiBackendProvider.ts`), which already had
 * the right shape — modelled on `ConversionBackendProvider` down to the honest
 * default — and three things that had leaked RunPod into it
 * (`docs/architecture/infrastructure-audit.md` § 1.4):
 *
 *  - `id` answered two questions. `local | hosted | disabled` was the
 *    provider's identity *and* a coarse disclosure, and the language relay and
 *    Gemini both said `hosted` although this deployment hosts neither. Here
 *    `id` is a stable identity and only the disclosure says where data goes.
 *  - Reattachment was a RunPod feature: a reload found only hosted jobs. Here
 *    it is {@link ComputeProvider.reattach}, answered by whichever provider
 *    wrote the record.
 *  - `cold-start` was inferred from a queue status after ten seconds. Here the
 *    backend that knows *why* a job waits may say so.
 *
 * `AiBackendProvider` survives as the facade the AI surface imports: the same
 * contract, with `id` narrowed to the closed list of adapters this build ships
 * (`AI_PROVIDER_IDS`). The list lives there, beside the adapters, so that this
 * file names none of them.
 */

/**
 * Where the data goes and who pays — the two questions the surface must
 * answer *before* anything runs.
 *
 * The action says what a job carries (`dataCarriedBy`); this says where that
 * goes and who pays for it. They are answered by different halves of the
 * seam: the same `upscale` sends the same image whether it lands on a rented
 * GPU, on the user's own machine, or nowhere at all.
 */
export interface ComputeDisclosure {
  /**
   * - `device` — nothing leaves.
   * - `deployment` — a backend this deployment runs and pays for.
   * - `third-party` — a vendor the user chose, under their own account.
   */
  readonly destination: 'device' | 'deployment' | 'third-party'
  /**
   * - `free` — nothing is billed to anyone.
   * - `deployment` — the deployment's account is charged.
   * - `your-key` — the user's own credential, and their own bill.
   */
  readonly cost: 'free' | 'deployment' | 'your-key'
  /**
   * A STABLE id for who receives the data — what a consent record is filed
   * against. Never a label: a record keyed to prose silently detaches from the
   * thing it was about. Absent only for `device`.
   */
  readonly vendor?: string
}

/**
 * What a backend says it can do right now — a runtime answer, never a
 * build-time constant alone (the phase's first guardrail).
 *
 * The three optional fields are what placement (27.2.2, #558) needs: the inline
 * cap the transport imposes, whether inputs may travel by reference, and which
 * model revisions the backend holds per action. Absent means "not known", which
 * placement treats as "not available" — never as "probably fine".
 */
export interface ComputeCapabilities {
  readonly configured: boolean
  readonly actions: readonly AiActionId[]
  /**
   * Why nothing is available, when nothing is — a taxonomy code the surface
   * localises, never a sentence in a language the server chose.
   */
  readonly reason?: AiFailureReason
  /** The largest inline input this backend's transport carries, in bytes. */
  readonly inlineInputCap?: number
  /** Inputs may be passed as references to objects the project owns (27.3.4). */
  readonly byReferenceInputs?: boolean
  /** Model revisions available per action (27.3.6). */
  readonly modelRevisions?: Readonly<Partial<Record<AiActionId, readonly ModelRevisionRef[]>>>
}

/**
 * One input: the bytes themselves, or a reference to an object the project
 * already owns (27.3.4, #566).
 *
 * Inline is the default and needs no tag, so every input written before
 * references existed is still an inline input. A reference is tagged, and a
 * backend that cannot take one must refuse it **by name** rather than read a
 * `blob` that is not there.
 */
export type ComputeInput =
  | {
      readonly transport?: 'inline'
      readonly kind: AiAssetKind
      readonly blob: Blob
      readonly filename?: string
    }
  | {
      readonly transport: 'ref'
      readonly kind: AiAssetKind
      readonly ref: ObjectRef
    }

/** What a caller asks a backend to run. An action, never a graph. */
export interface ComputeJob {
  readonly actionId: AiActionId
  /** The project the job runs for — what every remote boundary authorises against. */
  readonly projectId: string
  readonly params: Readonly<Record<string, number | string | boolean>>
  /** In the order the action declares them. */
  readonly inputs?: readonly ComputeInput[]
}

/** The caller's side of a submission. */
export interface ComputeSubmitOptions {
  /** Caller abort. Composes with the deadline; either one cancels upstream. */
  readonly signal?: AbortSignal
  /**
   * The caller collected explicit consent for bytes leaving the device.
   * Required whenever the job carries an input, exactly as remote conversion's
   * `uploadConsent` is: a prompt is data the user typed at an AI feature, a file
   * is something off their machine, and the two do not get the same default.
   */
  readonly uploadConsent?: boolean
  /**
   * The user chose, for this job, to let an input too large to travel inline be
   * stored in the deployment's bucket so the backend can fetch it (27.3.4).
   *
   * A choice on top of `uploadConsent`, never implied by it: agreeing that an
   * image may leave the device is not agreeing that it may be kept anywhere,
   * and a backend that stored it on the strength of the first would be using
   * a door nobody opened. A backend that never stores inputs ignores it.
   */
  readonly storeInputs?: boolean
  /** Called on every observed state change, including a cold start. */
  readonly onSnapshot?: (snapshot: ComputeJobSnapshot) => void
  /**
   * Partial text as a streamed answer arrives. A separate channel from
   * `onSnapshot` because it is the job's growing *output*, not its state.
   */
  readonly onStream?: (text: string) => void
  /** Shorter than the action's own deadline; never longer. */
  readonly deadlineMs?: number
  /**
   * A key identifying the INTENDED job, so a resend does not buy a second one.
   * A caller retrying the same intended job after a lost response passes the
   * same key, or the backend sees a new intention and charges for it.
   */
  readonly idempotencyKey?: string
  /** Minted at the click and carried by everything the job touches (21.11). */
  readonly traceId?: string
}

/**
 * Why a job is waiting, when the backend knows (27.4.2, #572): a queue behind
 * other work, a worker booting, or a model being staged — three different costs
 * the surface, the history and the ledger should be able to tell apart.
 */
export type ComputeColdStartCause = 'queue' | 'worker-boot' | 'model-staging'

/** A job as a caller observes it. The state machine is `jobModel.ts`'s. */
export interface ComputeJobSnapshot extends AiJobSnapshot {
  readonly coldStartCause?: ComputeColdStartCause
}

export interface ComputeJobHandle {
  readonly jobId: string
  /** The correlation id this job is filed under. */
  readonly traceId: string
  /** The latest state observed, synchronously. */
  snapshot(): ComputeJobSnapshot
  /** Resolves on success, rejects with the seam's one error type on every other end. */
  result(): Promise<AiJobResult>
  /**
   * Stop the job at the backend, not only in the UI — a job cancelled in the
   * browser that keeps burning GPU minutes is a billing bug. Resolves once the
   * backend has been reached.
   */
  cancel(): Promise<void>
}

/**
 * What survives a reload so a job can be found again.
 *
 * Written by the provider that ran the job and read back only by that one:
 * `token` is opaque to everybody else — the signed ticket for the hosted
 * backend, the prompt id a local engine knows the job by. Never the inputs and
 * never the result: a reattachment record is small enough to rewrite on every
 * state change.
 */
export interface ComputeReattachRecord {
  /** The `id` of the provider that wrote it. */
  readonly providerId: string
  readonly jobId: string
  readonly traceId: string
  readonly actionId: AiActionId
  /** Where the result is filed once it arrives. */
  readonly projectId: string
  /** What it ran with, so a reattached result is still reproducible. */
  readonly params?: Readonly<Record<string, number | string | boolean>>
  readonly state: AiJobState
  readonly submittedAt: number
  readonly deadlineAt: number
  /** Provider-written and provider-read. */
  readonly token?: string
  /**
   * The job runs on a credential the user relayed, so every later request
   * about it has to relay that credential again.
   */
  readonly onUserKey?: boolean
}

export interface ComputeProvider {
  /**
   * A stable identity — a lower-case slug, never a label and never one of the
   * coarse kinds `local` or `hosted`, which is what the disclosure is for.
   */
  readonly id: string
  readonly label: string
  /** True when running an action sends bytes off the device. */
  readonly requiresUpload: boolean
  readonly disclosure: ComputeDisclosure
  /**
   * The cheap, synchronous prediction a render can afford. A prediction only:
   * {@link capabilities} is the answer, and the server re-checks either way —
   * so a surface that only ever calls `canRun` will occasionally offer an action
   * the deployment has switched off, and the submission fails honestly.
   */
  canRun(action: AiActionId): boolean
  /** What the backend says it can do right now. Cached by the implementation. */
  capabilities(): Promise<ComputeCapabilities>
  submit(job: ComputeJob, opts?: ComputeSubmitOptions): Promise<ComputeJobHandle>
  /**
   * Find a job a previous page load left running, without re-submitting it.
   *
   * Optional, because a backend that answers in one round trip has nothing to
   * find. `null` means the record is not one this provider can follow.
   */
  reattach?(record: ComputeReattachRecord, opts?: ComputeSubmitOptions): ComputeJobHandle | null
}

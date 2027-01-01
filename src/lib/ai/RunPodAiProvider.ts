import { authService } from '@/lib/auth/AuthService'
import { nid } from '@/lib/id'
import { NotAuthenticatedError, sessionClient } from '@/lib/auth/sessionClient'
import { hasHostedAiBackend } from '@/lib/env'
import { HOSTED_VENDOR_ID, hasRunPodCredential, runpodCredential } from './byok.js'
import {
  AI_ACTIONS,
  AI_ACTION_IDS,
  MAX_INLINE_INPUT_BYTES,
  inlineInputCapOf,
  invalidParams,
  type AiActionId,
} from './actions.js'
import {
  AiJobError,
  type AiBackendProvider,
  type AiCapabilities,
  type AiJobHandle,
  type AiSubmitOptions,
} from './AiBackendProvider.js'
import { pollDelayMs } from './backoff.js'
import { hasHostedWorkflow } from './registrySeed.js'
import {
  COLD_START_AFTER_MS,
  isTerminal,
  type AiFailureReason,
  type AiJobResult,
  type AiJobSnapshot,
  type AiJobState,
} from './jobModel.js'
import { forgetAiJob, rememberAiJob, updateAiJob, type PersistedAiJob } from './jobStore.js'
import { newAiTraceId } from './trace.js'
import {
  AI_CANCEL_URL,
  AI_CAPABILITIES_URL,
  AI_ESTIMATE_URL,
  AI_RECONCILE_URL,
  AI_STATUS_URL,
  AI_SUBMIT_URL,
  aiErrorOf,
  type AiCapabilitiesResponse,
  type AiEstimateResponse,
  type AiModelChoice,
  type AiPlacementCapabilities,
  type AiReconcileBody,
  type AiStatusResponse,
  type AiSubmitInput,
  type AiSubmitResponse,
} from './protocol.js'
import type { AiReconciliation } from './reconcile.js'
import type { ComputeInput } from '../infra/compute.js'

/**
 * `RunPodAiProvider` — the hosted half of the seam.
 *
 * It talks to `/api/ai/*` and to nothing else. There is no RunPod hostname
 * in this file, no endpoint id, and no key: the browser names an action,
 * the endpoint decides which GPU class and which endpoint that means, and
 * the answer never comes back. That is not a stylistic choice — anything
 * named `VITE_*` is compiled into the public bundle
 * (`docs/deploy-and-secrets.md`), so a hosted credential reachable from
 * here would be a published credential.
 *
 * ## The user's own key is relayed, never used from here
 *
 * A RunPod credential the user typed into Settings → API keys is read from the
 * vault and sent with the request, to be used once and dropped. RunPod is
 * still not called from the browser, and for a better reason than symmetry
 * with OpenAI and Anthropic: its API sends no CORS headers for a web origin,
 * so a direct call could not work — and even where it could, a GPU
 * credential in a page is a GPU credential in a page.
 *
 * Which means the paragraph above still holds exactly as written. Nothing
 * about the *deployment* is in this bundle. What travels is the user's own
 * input, on the requests they made, and a page load that has no key relays
 * nothing at all.
 *
 * ## The shape of a job
 *
 * Submit once, then poll. RunPod serverless is asynchronous by nature, and
 * its synchronous variant is a trap for anything slower than a few seconds:
 * it holds a connection open, and a Vercel function has its own execution
 * ceiling that the GPU job will outlive. Async plus polling is the only
 * shape that survives both.
 *
 * ## Three ways a job ends early, and why they are not the same
 *
 * - **Cancel** — the user asked. It reaches RunPod, because a job cancelled
 *   only in the UI keeps burning GPU minutes, and that is a billing bug
 *   rather than a cosmetic one.
 * - **Deadline** — the job outran the action's ceiling. Also cancelled
 *   upstream, for the same reason, and reported as `timed-out` rather than
 *   `cancelled` so the surface can tell the user which of the two happened.
 * - **Abort** — the caller's `AbortSignal`. Composes with both: it cancels
 *   upstream and settles the handle.
 *
 * Notably, an abort during *submission* does not abort the request. A
 * submission that is cut off after RunPod accepted the job but before the
 * id came back is precisely how a paid job is orphaned — so the submission
 * always completes, and an abort that arrived meanwhile cancels the job it
 * produced.
 */

/** Consecutive failed polls before the browser admits it lost the network. */
const MAX_POLL_FAILURES = 5

/**
 * Failures of a status request, or a cancel, that say nothing about the job
 * (27.5.3). RunPod throttling its `/status` (429, 503), a 5xx from it, or a
 * gateway timeout on the way: the job may well be running, and is costing
 * money if it is. Settling it as `no-capacity` would tell the user nothing ran
 * and nothing was billed — and invite a second, paid job while the first runs
 * on unseen.
 */
const NOT_ABOUT_THE_JOB: ReadonlySet<string> = new Set(['network-lost', 'no-capacity', 'upstream-error', 'timed-out'])

/** How long a capabilities answer is trusted before asking again. */
const CAPABILITIES_TTL_MS = 5 * 60_000

/**
 * Refusals that say the deployment changed under the answer this browser
 * cached (27.6.3): AI switched off, a placement that no longer exists, storage
 * gone, a project's rule. Each one drops the cache, so the next question is
 * answered as the deployment is now, rather than offering for up to five
 * minutes what it no longer allows.
 */
const CHANGED_UNDER_US: ReadonlySet<string> = new Set(['not-configured', 'unsupported-placement', 'input-unavailable', 'project-policy'])

const requireGoogleToken = () => authService.getAccessToken()

/* ---------------- the handle ---------------- */

interface JobRef {
  readonly jobId: string
  /**
   * The job runs on the user's own RunPod account.
   *
   * Carried on the ref so a poll and a cancel relay the credential the job
   * was submitted with. Remembered rather than re-derived, because a key
   * removed from settings mid-job must not turn the next poll into a
   * question the deployment's key cannot answer — the endpoint refuses it
   * with a sentence naming the setting, which is the honest outcome.
   */
  readonly onUserKey?: boolean
  /** The correlation id, on every request this handle makes (21.11). */
  readonly traceId: string
  readonly ticket: string
  readonly actionId: AiActionId
  /** Where a result belongs, so a reattached job still has somewhere to file it. */
  readonly projectId: string
  /** What it was run with, so a reattached result is still reproducible. */
  readonly params: Readonly<Record<string, number | string | boolean>>
  readonly submittedAt: number
  readonly deadlineAt: number
}

class RunPodJob implements AiJobHandle {
  readonly jobId: string
  readonly traceId: string
  /** Where a reattached result is filed. Not part of the seam; read by `restore`. */
  readonly projectId: string

  private ref: JobRef
  private opts: AiSubmitOptions
  private current: AiJobSnapshot
  private settled = false
  private cancelling: Promise<void> | null = null
  private resolve!: (result: AiJobResult) => void
  private reject!: (err: AiJobError) => void
  private readonly promise: Promise<AiJobResult>
  private readonly onAbort = () => {
    void this.stop('cancelled', 'The caller aborted the job.')
  }

  constructor(ref: JobRef, opts: AiSubmitOptions, initial: AiJobState) {
    this.ref = ref
    this.jobId = ref.jobId
    this.traceId = ref.traceId
    this.projectId = ref.projectId
    this.opts = opts
    this.current = {
      jobId: ref.jobId,
      traceId: ref.traceId,
      actionId: ref.actionId,
      state: initial,
      progress: 0,
      submittedAt: ref.submittedAt,
      deadlineAt: ref.deadlineAt,
    }
    this.promise = new Promise<AiJobResult>((resolve, reject) => {
      this.resolve = resolve
      this.reject = reject
    })
    // A promise nobody awaits until later must not become an unhandled
    // rejection in the meantime; `result()` hands out the same promise.
    this.promise.catch(() => {})
    opts.signal?.addEventListener('abort', this.onAbort)
    void this.poll()
  }

  snapshot(): AiJobSnapshot {
    return this.current
  }

  result(): Promise<AiJobResult> {
    return this.promise
  }

  /** Cancel upstream. Idempotent, and safe to call on a finished job. */
  cancel(): Promise<void> {
    return this.stop('cancelled', 'Cancelled from the browser.')
  }

  /* ---------------- the loop ---------------- */

  private async poll(): Promise<void> {
    let attempt = 0
    let regime: AiJobState = this.current.state
    let failures = 0

    while (!this.settled) {
      const delay = pollDelayMs(attempt, regime)
      await sleep(Math.min(delay, Math.max(0, this.ref.deadlineAt - Date.now())))
      if (this.settled) return

      if (Date.now() > this.ref.deadlineAt) {
        await this.stop('timed-out', 'The job outran its deadline.')
        return
      }

      let status: AiStatusResponse
      try {
        status = await this.fetchStatus()
        failures = 0
      } catch (err) {
        if (err instanceof AiJobError && !NOT_ABOUT_THE_JOB.has(err.failure.reason)) {
          this.settle(err)
          return
        }
        if (++failures >= MAX_POLL_FAILURES) {
          this.settle(
            new AiJobError(
              'network-lost',
              `Lost contact with the server after ${failures} attempts. The job may still be running.`,
            ),
          )
          return
        }
        attempt += 1
        continue
      }

      const next = this.reconcile(status)
      if (next !== regime) {
        // A new regime restarts the backoff: a delay earned while nothing
        // was happening must not be inherited by the phase that has
        // progress to report.
        regime = next
        attempt = 0
      } else {
        attempt += 1
      }
    }
  }

  /** Apply a status payload to the snapshot, and settle if it is terminal. */
  private reconcile(status: AiStatusResponse): AiJobState {
    // A worker staging a model has not started the job's work (27.4.2): it is still the wait.
    const staging = status.state === 'running' && status.coldStartCause === 'model-staging'
    const observed = staging ? 'cold-start' : this.withColdStart(status.state)
    const coldStartCause = status.coldStartCause ?? this.current.coldStartCause

    this.emit({
      ...this.current,
      state: observed,
      progress: status.progress ?? this.current.progress,
      queuePosition: status.queuePosition ?? this.current.queuePosition,
      previewUrl: status.previewUrl ?? this.current.previewUrl,
      failure: status.failure ?? this.current.failure,
      ...(coldStartCause ? { coldStartCause } : {}),
    })

    if (!isTerminal(observed)) return observed

    if (observed === 'succeeded') {
      this.settleSuccess({
        jobId: this.ref.jobId,
        traceId: this.ref.traceId,
        actionId: this.ref.actionId,
        outputs: status.outputs ?? [],
        durationMs: Date.now() - this.ref.submittedAt,
        executionMs: status.executionMs,
        seed: status.seed,
        manifestHash: status.manifestHash,
      })
    } else {
      const reason: AiFailureReason =
        status.failure?.reason ?? (observed === 'cancelled' ? 'cancelled' : 'timed-out')
      this.settle(
        new AiJobError(
          reason,
          status.failure?.detail ?? `The job ended as ${observed}.`,
          undefined,
          undefined,
          // The server's answer for a worker that ran (#639), and only a boolean is one.
          typeof status.failure?.billed === 'boolean' ? status.failure.billed : undefined,
        ),
      )
    }
    return observed
  }

  /**
   * `queued` for long enough is a cold start, and is displayed as one.
   *
   * RunPod reports both waits as `IN_QUEUE`, so the distinction is made
   * here from elapsed time rather than bought with an extra request to the
   * endpoint's health route on every poll.
   */
  private withColdStart(state: AiJobState): AiJobState {
    if (state !== 'queued') return state
    if (this.current.state === 'cold-start') return 'cold-start'
    return Date.now() - this.ref.submittedAt >= COLD_START_AFTER_MS ? 'cold-start' : 'queued'
  }

  private async fetchStatus(): Promise<AiStatusResponse> {
    const res = await postJson(AI_STATUS_URL, {
      jobId: this.ref.jobId,
      ticket: this.ref.ticket,
      traceId: this.ref.traceId,
      ...(this.ref.onUserKey ? credentialBody(runpodCredential()) : {}),
    })
    if (!res.ok) throw await failureFrom(res)
    return (await res.json()) as AiStatusResponse
  }

  /* ---------------- ending it ---------------- */

  /**
   * Reach RunPod, then settle. One path for cancel, deadline and abort,
   * because all three have the same obligation: the money stops.
   */
  private stop(reason: 'cancelled' | 'timed-out', detail: string): Promise<void> {
    if (this.settled) return Promise.resolve()
    this.cancelling ??= (async () => {
      try {
        const res = await postJson(AI_CANCEL_URL, {
          jobId: this.ref.jobId,
          ticket: this.ref.ticket,
          traceId: this.ref.traceId,
          ...(this.ref.onUserKey ? credentialBody(runpodCredential()) : {}),
        })
        if (!res.ok && res.status !== 404) {
          // The job may still be running and still costing money. Say so:
          // silently reporting "cancelled" here is the exact lie this
          // endpoint exists to prevent.
          const failure = await failureFrom(res)
          // A throttled or failing cancel is not "no capacity": the job may be running, and billed (27.5.3).
          const reason = NOT_ABOUT_THE_JOB.has(failure.failure.reason) ? 'network-lost' : failure.failure.reason
          this.settle(
            new AiJobError(
              reason,
              `Cancellation did not reach the backend (${failure.failure.detail}). The job may still be running.`,
            ),
          )
          return
        }
      } catch {
        this.settle(
          new AiJobError(
            'network-lost',
            'Cancellation could not be sent. The job may still be running on the backend.',
          ),
        )
        return
      }
      this.settle(new AiJobError(reason, detail))
    })()
    return this.cancelling
  }

  private settleSuccess(result: AiJobResult): void {
    if (this.settled) return
    this.settled = true
    this.opts.signal?.removeEventListener('abort', this.onAbort)
    /*
     * Kept, not forgotten (27.2.4). The backend is done; the result is not yet
     * in the project, and a reload in the next few seconds must still find
     * this job and collect it rather than leave a paid image behind. The
     * store forgets the record once the bytes are down — or once it has
     * honestly failed to put them there.
     */
    updateAiJob(this.ref.jobId, 'persisting')
    this.resolve(result)
  }

  private settle(err: AiJobError): void {
    if (this.settled) return
    this.settled = true
    this.emit({ ...this.current, state: err.state, failure: err.failure })
    this.opts.signal?.removeEventListener('abort', this.onAbort)
    forgetAiJob(this.ref.jobId)
    this.reject(err)
  }

  private emit(next: AiJobSnapshot): void {
    const changed =
      next.state !== this.current.state ||
      next.progress !== this.current.progress ||
      next.previewUrl !== this.current.previewUrl ||
      next.queuePosition !== this.current.queuePosition ||
      next.failure !== this.current.failure
    this.current = next
    if (!changed) return
    if (!isTerminal(next.state)) updateAiJob(this.ref.jobId, next.state)
    this.opts.onSnapshot?.(next)
  }
}

/* ---------------- the provider ---------------- */

/** Per action, per model parameter, what it may be set to on this deployment. */
export type AiModelChoices = Readonly<Partial<Record<AiActionId, Readonly<Record<string, readonly AiModelChoice[]>>>>>

let cachedCapabilities: {
  at: number
  byok: boolean
  value: AiCapabilities
  /** What the operator withdrew, kept so a surface can tell "withdrawn" from "not provisioned". */
  withdrawn: readonly AiActionId[]
  disabled: boolean
  /** The endpoint answered with a capability list, rather than with an error page. */
  answered: boolean
  /** Per action, the revisions the hosted worker may run, where the answer said (27.3.6). */
  models: Partial<Record<AiActionId, readonly string[]>>
  /** Per action, what each model parameter may be set to (41.5). */
  choices: AiModelChoices
} | null = null

export const RunPodAiProvider: AiBackendProvider = {
  id: 'runpod',
  label: 'Hosted GPU workers',
  requiresUpload: true,

  /**
   * Where the bytes go and who pays — and only the second half moves.
   *
   * `destination` stays `deployment` on a user's own key, and that is the
   * honest answer rather than a leftover: the image is uploaded to
   * `/api/ai/submit`, which is this deployment's endpoint, checks this
   * deployment's identity and applies this deployment's rules before
   * anything reaches RunPod. Calling it `third-party` would also quietly
   * drop the `sign-in` prediction in `availability.ts` and leave a button
   * that fails with a 403 on press.
   *
   * `cost` does move, because it is the one thing the user can act on: a
   * relayed key means their RunPod account is billed, not ours. Read through
   * a getter rather than fixed at module load, so pasting a key updates the
   * disclosure on the panel that is already open.
   *
   * `vendor` is unchanged on purpose. RunPod is the recipient either way, so
   * one consent record and one usage bar covers both — splitting the id
   * would ask a user to consent twice to the same company.
   */
  get disclosure() {
    return {
      destination: 'deployment' as const,
      cost: hasRunPodCredential() ? ('your-key' as const) : ('deployment' as const),
      vendor: HOSTED_VENDOR_ID,
    }
  },

  // An action with no GPU class is one no GPU backend can run — the
  // catalogue holds more than GPU work, and saying "yes" here would mean
  // submitting a set-design prompt to a diffusion endpoint.
  //
  // A key of the user's own satisfies the build flag, exactly as it does for
  // the language providers: `VITE_AI_BACKEND` says this deployment has a
  // RunPod account, and somebody running on their own needs it to say
  // nothing at all.
  //
  // A GPU action the worker image has no workflow for is not run either, on
  // any key (`hasHostedWorkflow`): said here, from the build, so the surface
  // does not offer it in the seconds before the deployment's answer arrives.
  canRun: (action) =>
    (hasHostedAiBackend || hasRunPodCredential()) &&
    Boolean(AI_ACTIONS[action]?.gpuClass) &&
    hasHostedWorkflow(action),

  async capabilities() {
    const byok = hasRunPodCredential()
    if (!hasHostedAiBackend && !byok) {
      return { configured: false, actions: [], reason: 'not-configured' }
    }
    /*
     * Cached per answer, not per page load. "What does this deployment run"
     * and "what could I run on my own endpoint" are different lists, and a
     * cache that served the first for the second would hide every action
     * the moment a user pasted a key.
     */
    const fresh =
      cachedCapabilities &&
      cachedCapabilities.byok === byok &&
      Date.now() - cachedCapabilities.at < CAPABILITIES_TTL_MS
    if (fresh && cachedCapabilities) return cachedCapabilities.value

    let value: AiCapabilities
    let withdrawn: readonly AiActionId[] = []
    let disabled = false
    let answered = false
    let models: Partial<Record<AiActionId, readonly string[]>> = {}
    let choices: AiModelChoices = {}
    try {
      // The flag only, never the key: listing a catalogue needs no
      // credential, and an endpoint that took one here could be probed. No
      // cookie either (27.2.6): the endpoint is unauthenticated on purpose,
      // so asking it carries no content and no identity.
      const res = await fetch(byok ? `${AI_CAPABILITIES_URL}?byok=1` : AI_CAPABILITIES_URL, {
        credentials: 'omit',
        headers: { Accept: 'application/json' },
      })
      if (res.ok) {
        const body = (await res.json()) as AiCapabilitiesResponse
        const actions = (body.actions ?? []).filter((id) => AI_ACTION_IDS.includes(id))
        withdrawn = (body.withdrawnActions ?? []).filter((id) => AI_ACTION_IDS.includes(id))
        disabled = body.disabled === true
        answered = true
        models = modelsOf(body.placement, actions)
        choices = choicesOf(body.placement, actions)
        value = {
          configured: body.configured === true,
          actions,
          reason: body.reason,
          /*
           * The placement half (27.2.2), when the deployment sent one: the
           * transport's cap and whether references travel. Advisory — the
           * endpoint places the job again on its own facts.
           */
          ...(body.placement
            ? {
                inlineInputCap: transportCapOf(body.placement, actions),
                byReferenceInputs: body.placement.byReferenceInputs === true,
              }
            : {}),
        }
      } else {
        value = { configured: false, actions: [], reason: 'not-configured' }
      }
    } catch {
      // Offline is not "unconfigured", and saying so would hide the feature
      // permanently behind a flaky minute. Report it as the network problem
      // it is and try again on the next ask.
      return { configured: false, actions: [], reason: 'network-lost' }
    }
    cachedCapabilities = { at: Date.now(), byok, value, withdrawn, disabled, answered, models, choices }
    return value
  },

  /**
   * Pick up a job a previous page load left running (the contract's
   * `reattach`, 27.2.1). The token is the signed ticket this provider wrote at
   * submission; a record any other provider wrote is not one it can follow.
   */
  reattach(record, opts = {}) {
    if (record.providerId !== 'runpod' || !record.token) return null
    return reattachRunPodJob(
      {
        jobId: record.jobId,
        traceId: record.traceId,
        ticket: record.token,
        actionId: record.actionId,
        projectId: record.projectId,
        params: record.params,
        onUserKey: record.onUserKey,
        state: record.state,
        submittedAt: record.submittedAt,
        deadlineAt: record.deadlineAt,
      },
      opts,
    )
  },

  async submit(req, opts = {}) {
    const credential = runpodCredential()
    if (!hasHostedAiBackend && !credential) {
      throw new AiJobError(
        'not-configured',
        'This build was not compiled with the hosted AI backend (VITE_AI_BACKEND=hosted), and no RunPod key is set in Settings, AI.',
      )
    }
    const action = AI_ACTIONS[req.actionId]
    if (!action) {
      throw new AiJobError('invalid-parameters', `Unknown action "${req.actionId}".`)
    }

    const bad = invalidParams(req.actionId, req.params)
    if (bad.length > 0) {
      throw new AiJobError(
        'invalid-parameters',
        `Out of range or unknown for ${req.actionId}: ${bad.join(', ')}.`,
      )
    }

    const inputs = req.inputs ?? []
    if (inputs.length !== action.inputs.length) {
      throw new AiJobError(
        'invalid-parameters',
        `${req.actionId} needs ${action.inputs.length} input(s), got ${inputs.length}.`,
      )
    }
    if (inputs.length > 0) {
      // Same rule as remote conversion: bytes off the user's machine need an
      // explicit yes, every time, and the provider is where that is enforced
      // rather than in whichever surface happened to remember.
      if (!opts.uploadConsent) {
        throw new AiJobError(
          'consent-required',
          'This action uploads an image to a hosted GPU worker, which needs explicit consent.',
        )
      }
      for (const input of inputs) refuseUntransportable(req.actionId, input, opts)
    }

    /*
     * The trace id, minted HERE if the caller sent none — before the
     * request, never after the answer.
     *
     * Every refusal below this line is a refusal a user can report: a
     * consent gate, an oversized input, a submission that never reached the
     * server. An id issued by the endpoint would not exist for any of them.
     */
    const traceId = opts.traceId ?? newAiTraceId()
    const deadlineMs = Math.min(opts.deadlineMs ?? action.deadlineMs, action.deadlineMs)
    const encoded: AiSubmitInput[] = []
    for (const input of inputs) {
      encoded.push(await wireInputOf(req.projectId, req.actionId, input, opts, traceId))
    }

    let res: Response
    try {
      res = await sessionClient.post(
        AI_SUBMIT_URL,
        {
          actionId: req.actionId,
          projectId: req.projectId,
          params: req.params,
          deadlineMs,
          // One key per intended job. The endpoint returns the first job for
          // any resubmission carrying it, which is what stops a resend from
          // becoming a second thing to pay for.
          idempotencyKey: opts.idempotencyKey ?? nid('aik'),
          traceId,
          ...(encoded.length > 0 ? { inputs: encoded } : {}),
          // Used for this one call and dropped server-side. Absent entirely
          // when the user holds no key, which is the deployment path.
          ...credentialBody(credential),
        },
        requireGoogleToken,
      )
    } catch (err) {
      if (err instanceof NotAuthenticatedError) {
        throw new AiJobError('unauthorized', 'Sign in — AI jobs are run against an account.')
      }
      throw new AiJobError(
        'network-lost',
        err instanceof Error ? err.message : 'The submission never reached the server.',
      )
    }
    if (!res.ok) {
      const refused = await failureFrom(res)
      if (CHANGED_UNDER_US.has(refused.failure.reason)) resetAiCapabilitiesCache()
      throw refused
    }

    const accepted = (await res.json()) as AiSubmitResponse
    const ref: JobRef = {
      jobId: accepted.jobId,
      /*
       * The server's answer wins over the id sent, and only ever differs
       * when the id sent was unusable. Going on displaying an id the
       * endpoint refused would hand the user a lookup that finds nothing.
       */
      traceId: accepted.traceId || traceId,
      ticket: accepted.ticket,
      actionId: req.actionId,
      projectId: req.projectId,
      params: req.params,
      onUserKey: credential !== null,
      submittedAt: accepted.submittedAt,
      deadlineAt: accepted.deadlineAt,
    }
    rememberAiJob({ ...ref, providerId: 'runpod', state: accepted.state })
    return new RunPodJob(ref, opts, accepted.state)
  },
}

/**
 * Pick up a job a previous page load left running.
 *
 * The reason this exists at all: a refresh in the middle of a generation
 * must not orphan a job that is already being paid for. The vault holds the
 * id and the ticket; everything else is asked of the server again.
 */
export function reattachRunPodJob(
  job: PersistedAiJob,
  opts: AiSubmitOptions = {},
): AiJobHandle {
  return new RunPodJob(
    {
      jobId: job.jobId,
      traceId: job.traceId,
      ticket: job.ticket,
      actionId: job.actionId,
      projectId: job.projectId,
      params: job.params ?? {},
      onUserKey: job.onUserKey,
      submittedAt: job.submittedAt,
      deadlineAt: job.deadlineAt,
    },
    opts,
    job.state,
  )
}

/** Forget any cached capabilities answer — tests, and sign-out. */
export function resetAiCapabilitiesCache(): void {
  cachedCapabilities = null
}

/**
 * The deployment's last word on the hosted half, if it is still fresh — and
 * `null` when there is none, which is "not asked yet" rather than "nothing".
 * An error page is not a word: a 404 or a 500 says the endpoint could not be
 * asked, and narrowing the surface on it would hide every action for five
 * minutes over one bad response.
 *
 * Synchronous on purpose: placement runs on a render (27.2.2), and what it
 * may read is what `capabilities()` already fetched. A surface that wants
 * this filled calls `useAiCapabilities` when it mounts.
 */
export function cachedHostedAnswer(): {
  readonly actions: readonly AiActionId[]
  readonly withdrawn: readonly AiActionId[]
  readonly disabled: boolean
  /** Inputs may travel by reference: the deployment has a bucket and its ledger (27.3.4). */
  readonly byReferenceInputs: boolean
  /** Per action, the revisions the hosted worker may run, where the deployment said (27.3.6). */
  readonly models: Readonly<Partial<Record<AiActionId, readonly string[]>>>
  /** Per action, what each model parameter may be set to (41.5). */
  readonly choices: AiModelChoices
} | null {
  if (!cachedCapabilities?.answered) return null
  if (cachedCapabilities.byok !== hasRunPodCredential()) return null
  if (Date.now() - cachedCapabilities.at >= CAPABILITIES_TTL_MS) return null
  const { value, withdrawn, disabled, models, choices } = cachedCapabilities
  return { actions: value.actions, withdrawn, disabled, byReferenceInputs: value.byReferenceInputs === true, models, choices }
}

/* ---------------- helpers ---------------- */

function postJson(url: string, body: Record<string, unknown>): Promise<Response> {
  return sessionClient.post(url, body, requireGoogleToken)
}

/**
 * The credential fields, or nothing at all.
 *
 * An object rather than two optional properties so the absent case is a body
 * with no such keys — the endpoint distinguishes "sent none" from "sent a
 * broken one", and a request that spread `undefined` into both would look
 * like the second.
 */
function credentialBody(
  credential: { key: string; endpoint: string } | null,
): Record<string, string> {
  if (!credential) return {}
  return { providerKey: credential.key, providerEndpoint: credential.endpoint }
}

/**
 * Turn an endpoint's error body into the taxonomy.
 *
 * The endpoints answer with a `reason` precisely so this never has to guess
 * from a status code; the fallbacks below only cover a response that never
 * reached our handler at all (a platform 502, a gateway timeout).
 */
async function failureFrom(res: Response): Promise<AiJobError> {
  const body: unknown = await res.json().catch(() => null)
  const named = aiErrorOf(body)
  // The refusal rides along, so a placement refusal keeps its sentence (27.2.2).
  if (named) return new AiJobError(named.reason, named.error, undefined, named.refusal)
  if (res.status === 401 || res.status === 403) {
    return new AiJobError('unauthorized', 'The server refused the request.')
  }
  if (res.status === 501) {
    return new AiJobError('not-configured', 'No AI backend is configured on the server.')
  }
  if (res.status === 504) {
    return new AiJobError('timed-out', 'The server did not answer in time.')
  }
  return new AiJobError('upstream-error', `The server answered ${res.status}.`)
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)))
}

/**
 * Refuse, before anything is sent, an input this provider cannot carry: more
 * than the action takes, or too large to travel inline when the user has not
 * chosen to store it (27.3.4). The second is the sentence placement has for
 * it — `storage-not-chosen` where the deployment takes references, and
 * `input-too-large` where, as far as this browser was told, it does not.
 */
function refuseUntransportable(actionId: AiActionId, input: ComputeInput, opts: AiSubmitOptions): void {
  const action = AI_ACTIONS[actionId]
  // The contract's rule: a reference is taken only by a backend that said it takes one.
  if (input.transport === 'ref' && cachedHostedAnswer()?.byReferenceInputs !== true) {
    throw new AiJobError(
      'invalid-parameters',
      'This deployment has not said it takes inputs by reference, so none is sent.',
    )
  }
  const size = input.transport === 'ref' ? input.ref.size : input.blob.size
  if (size > action.maxInputBytes) {
    throw new AiJobError('input-too-large', `${size} bytes; ${actionId} takes at most ${action.maxInputBytes}.`)
  }
  if (input.transport === 'ref' || size <= inlineInputCapOf(actionId)) return
  // Unknown until the deployment has answered; the endpoint decides either way.
  const takesReferences = cachedHostedAnswer()?.byReferenceInputs
  if (takesReferences !== false && opts.storeInputs) return
  if (takesReferences === true) {
    throw new AiJobError(
      'unsupported-placement',
      'This input is too large to send inline, and storing it for the job was not chosen.',
      undefined,
      'storage-not-chosen',
    )
  }
  throw new AiJobError(
    'input-too-large',
    `Input exceeds the ${Math.round(MAX_INLINE_INPUT_BYTES / (1024 * 1024))} MB that travels inline, and this deployment stores nothing.`,
  )
}

/**
 * One input as `/api/ai/submit` takes it (27.3.4): inline while it fits; above
 * that, uploaded straight to the deployment's bucket and named by key and
 * digest. The upload module is loaded only here, so nothing on the first load
 * pays for it.
 */
async function wireInputOf(
  projectId: string,
  actionId: AiActionId,
  input: ComputeInput,
  opts: AiSubmitOptions,
  traceId: string,
): Promise<AiSubmitInput> {
  if (input.transport === 'ref') {
    return { transport: 'ref', kind: input.kind, ...input.ref }
  }
  const contentType = input.blob.type || 'application/octet-stream'
  if (input.blob.size <= inlineInputCapOf(actionId)) {
    return { kind: input.kind, contentType, base64: await blobToBase64(input.blob) }
  }
  const { TransferError, uploadObject } = await import('@/lib/storage/objectTransfer')
  try {
    const stored = await uploadObject({ projectId, kind: 'input', blob: input.blob, signal: opts.signal, traceId })
    return {
      transport: 'ref',
      kind: input.kind,
      key: stored.key,
      sha256: stored.sha256,
      size: stored.size,
      contentType: stored.contentType,
    }
  } catch (err) {
    if (!(err instanceof TransferError)) throw err
    // Storage switched off, or never there: what this browser believed about the deployment is out of date (27.6.3).
    if (err.reason === 'disabled' || err.reason === 'not-configured') resetAiCapabilitiesCache()
    // The quota or the rule rides along, so the sentence names which (27.4.4).
    throw new AiJobError(transferFailure(err.reason), err.message, traceId, err.refusal)
  }
}

/** A storage refusal, in the AI taxonomy's words — nothing ran on any of them, and nothing was billed. */
function transferFailure(reason: string): AiFailureReason {
  switch (reason) {
    // Too large inline, and nowhere to store it: placement's own answer.
    case 'not-configured':
    case 'disabled':
    case 'too-large':
      return 'input-too-large'
    case 'unauthenticated':
    case 'not-a-member':
    case 'role':
    case 'wrong-project':
      return 'unauthorized'
    case 'mime':
    case 'empty':
    case 'invalid':
      return 'invalid-parameters'
    case 'checksum-mismatch':
    case 'size-mismatch':
      return 'input-mismatch'
    // The limits (27.4.4): a quota with no room, the window's downloads spent, the project's own rule.
    case 'quota':
    case 'egress':
      return 'over-quota'
    case 'project-policy':
      return 'project-policy'
    case 'aborted':
      return 'cancelled'
    default:
      return 'input-unavailable'
  }
}

/** What the deployment says each model parameter may be set to, read defensively (41.5). */
function choicesOf(placement: AiPlacementCapabilities | undefined, actions: readonly AiActionId[]): AiModelChoices {
  const out: { -readonly [K in keyof AiModelChoices]: AiModelChoices[K] } = {}
  for (const id of actions) {
    const given = placement?.actions?.[id]?.choices
    if (!given || typeof given !== 'object') continue
    out[id] = Object.fromEntries(
      Object.entries(given).map(([param, list]) => [
        param,
        (Array.isArray(list) ? list : []).filter((c): c is AiModelChoice => typeof c?.ref === 'string' && typeof c.name === 'string'),
      ]),
    )
  }
  return out
}

/** The revisions the deployment says its worker may run, per action, read defensively (27.3.6). */
function modelsOf(
  placement: AiPlacementCapabilities | undefined,
  actions: readonly AiActionId[],
): Partial<Record<AiActionId, readonly string[]>> {
  const out: Partial<Record<AiActionId, readonly string[]>> = {}
  for (const id of actions) {
    const listed = placement?.actions?.[id]?.models
    if (Array.isArray(listed)) out[id] = listed.filter((ref): ref is string => typeof ref === 'string')
  }
  return out
}

/**
 * The transport's inline cap: the largest any available action takes.
 *
 * The capabilities answer is per action, because an action that takes no
 * input takes none inline either; the contract's `inlineInputCap` is about the
 * backend, and the backend's transport carries the largest of them.
 */
function transportCapOf(
  placement: AiPlacementCapabilities,
  actions: readonly AiActionId[],
): number {
  let cap = 0
  for (const id of actions) cap = Math.max(cap, placement.actions?.[id]?.inlineInputCap ?? 0)
  return cap
}

/**
 * Base64 without blowing the stack.
 *
 * `btoa(String.fromCharCode(...bytes))` is the one-liner everyone reaches
 * for and it throws on a few hundred kilobytes, because spreading a
 * megabyte-long array into arguments is not a thing JavaScript engines do.
 */
async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const CHUNK = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}

/* ---------------- the allowance ---------------- */

/**
 * Ask the server what an action would cost and whether it may be afforded.
 *
 * The price it returns is the same number `estimateCost` computes here —
 * deliberately, because two price tables is two answers and the user was
 * shown the wrong one. What this buys is everything the browser cannot
 * know: what has been spent in the window, what the ceiling is, and how
 * many jobs are already in flight.
 *
 * `null` on any failure, and that is the whole error policy. This is a
 * decoration on a panel: an allowance that could not be fetched must leave
 * the surface saying it does not know, never blocking a button and never
 * inventing a reassuring zero.
 */
export async function fetchAiAllowance(
  actionId: AiActionId,
  projectId: string,
  params: Readonly<Record<string, unknown>> = {},
): Promise<AiEstimateResponse | null> {
  if (!hasHostedAiBackend && !hasRunPodCredential()) return null
  try {
    const res = await sessionClient.post(
      AI_ESTIMATE_URL,
      { actionId, projectId, params },
      requireGoogleToken,
    )
    if (!res.ok) return null
    return (await res.json()) as AiEstimateResponse
  } catch {
    return null
  }
}

/**
 * Ask the server to compare this account's ledger against the backend.
 *
 * The cost-safety net, reachable from the surface that spends the money.
 * `null` on any failure and on a deployment with no hosted backend, for the
 * same reason `fetchAiAllowance` returns null: this decorates a panel, and
 * a check that could not be run must leave the surface saying it does not
 * know rather than claiming everything reconciles.
 *
 * It never repairs anything. See `reconcile.ts` for why that is a rule and
 * not an omission.
 */
export async function fetchAiReconciliation(
  body: AiReconcileBody = {},
): Promise<AiReconciliation | null> {
  if (!hasHostedAiBackend) return null
  try {
    const res = await sessionClient.post(
      AI_RECONCILE_URL,
      { ...body },
      requireGoogleToken,
    )
    if (!res.ok) return null
    return (await res.json()) as AiReconciliation
  } catch {
    return null
  }
}

import { create } from 'zustand'
import { announce } from '@/lib/a11y/announcer'
import { nid } from '@/lib/id'
import { useAiActivity } from './activity.js'
import { notificationService } from '@/lib/collab/NotificationService'
import { messages } from '@/lib/i18n/catalogs'
import { useStore } from '@/store/useStore'
import { AI_ACTIONS, type AiActionId } from './actions.js'
import {
  AiJobError,
  type AiBackendProvider,
  type AiJobHandle,
  type AiSubmitRequest,
} from './AiBackendProvider.js'
import { consentSubjectOf, hasConsent } from './consent.js'
import {
  actualCost,
  estimateCost,
  totalCost,
  type AiCostActual,
  type AiCostEstimate,
} from './cost.js'
import {
  canTransition,
  isTerminal,
  stateForFailure,
  type AiFailure,
  type AiJobFacts,
  type AiJobResult,
  type AiJobSnapshot,
} from './jobModel.js'
import { markAiTraceLocal, recordAiHistory } from './history.js'
import { aiJobMark, forgetAiJob, forgetAiJobs, noteAiJob, timingsOf } from './queue.js'
import { forgetAiJob as forgetReattachment } from './jobStore.js'
import { checkAiParams } from './safety.js'
import { presenceService } from '@/lib/collab/PresenceService'
import { persistAiResult, type AiResultContext, type StoredAiResult } from './persistResult.js'
import { aiCostSentence, aiStateLabel } from './strings.js'
import { newAiTraceId } from './trace.js'
import { aiBackend, resolveAiPlacement, resolveAiProvider, restoreAiJobs } from './registry.js'
import { isJobLevelRefusal, placementFailure } from './placement.js'

/**
 * The jobs this browser has running, and what each one cost.
 *
 * The AI surface is a popover: it is unmounted the moment the user clicks
 * anywhere else. A job is not. So the state that outlives the panel lives
 * here — a store above the component, the same arrangement the sync queue
 * and the call UI already use — and the panel is a view onto it rather than
 * its owner.
 *
 * That separation is what makes three of this issue's requirements possible
 * at all: a completion can raise a notification while the panel is closed, a
 * running job keeps polling while the user works in another section, and
 * cancel is reachable from anywhere the panel can be reopened.
 *
 * ## Handles are not state
 *
 * `AiJobHandle` holds a poll loop, an abort controller and a promise; none
 * of that is serialisable and none of it belongs in a store React
 * re-renders from. The handles sit in a module-level map, keyed by job id,
 * and the store holds the snapshots they emit.
 */

export interface AiJobEntry {
  readonly snapshot: AiJobSnapshot
  readonly projectId: string
  /** Where it ran, kept so a finished row can still say who was billed. */
  readonly backend?: AiBackendProvider['disclosure']
  /** The adapter that ran it (27.2.4): the same record for every provider. */
  readonly providerId?: string
  /** How its inputs travelled, from the placement decision (27.2.2). */
  readonly transport?: AiJobFacts['transport']
  /** What was quoted before it ran. Kept so the panel can show both numbers. */
  readonly estimate: AiCostEstimate | null
  /** What it actually cost, once the backend reported worker time. */
  readonly cost: AiCostActual | null
  readonly result?: AiJobResult
  readonly failure?: AiFailure
  /** Assets the result was stored as (21.5). Empty for a job with no bytes. */
  readonly assetIds?: readonly string[]
}

const handles = new Map<string, AiJobHandle>()
/** Job ids whose ending has already been announced, so it is announced once. */
const announced = new Set<string>()
/**
 * Job ids whose ending has been recorded — the store's close-once (27.2.4).
 *
 * The provider's poll, the provider's own deadline, a cancel and the collector
 * can each end a job, and since collection became a phase they race through
 * it. Whichever settles first is the ending; every later one is ignored,
 * which is the same rule the server's ledger applies to a webhook racing a
 * poll (`close` only touches an open row).
 */
const closed = new Set<string>()
/** Collections in flight, by job id: what a cancel aborts once the backend is done. */
const collecting = new Map<string, AbortController>()
/**
 * Results kept on the deployment that could not be brought in yet (27.3.5),
 * by job id: what `collectAgain` collects, at no cost. Their reattachment
 * records are kept too, so a reload collects them as well.
 */
const pendingCollections = new Map<string, { result: AiJobResult; ctx: Omit<AiResultContext, 'signal'> }>()

/**
 * How long collecting a finished job's result may take (27.2.4).
 *
 * Its own deadline rather than the job's: the job's is a spend limit and the
 * download spends nothing, so a job that finished a second before its
 * deadline still gets this long to be kept. Past it the collection is
 * abandoned as `result-lost` — never left hanging, and never revived by a
 * byte that arrives later, because the job has already ended.
 */
export const AI_TRANSFER_DEADLINE_MS = 120_000

export interface AiRunRequest extends AiSubmitRequest {
  /** The consent grant the caller is running on. See `consent.ts`. */
  readonly uploadConsent?: boolean
  /**
   * The user chose, for this run, to let an input too large to travel inline
   * be stored in the deployment's bucket (27.3.4) — asked by the surface, with
   * the disclosure that says where it is kept and for how long. Never implied
   * by `uploadConsent`.
   */
  readonly storeInputs?: boolean
  /**
   * Assets this run consumes, recorded on the result's provenance (21.5).
   *
   * The caller knows them; the seam does not — it receives blobs, not ids.
   * Without this, an upscale of a photograph loses the link back to the
   * photograph the moment it succeeds.
   */
  readonly sourceAssetIds?: readonly string[]
  /** `workflow@version`, when the caller already knows it. */
  readonly workflow?: string
  /**
   * Only consider backends that send nothing off the device.
   *
   * What "use the offline generator instead" means, expressed as a
   * constraint on the resolution rather than as a named provider — so a
   * caller never has to know which providers exist.
   */
  readonly localOnly?: boolean
  /**
   * Reuse a correlation id rather than minting one (21.11).
   *
   * For a caller retrying the SAME intended job — the one case where a new
   * id would split one story in two. Everything else leaves it alone.
   */
  readonly traceId?: string
  /**
   * The object this run is about — an asset id, a shot id (21.7).
   *
   * Announced in presence so the room can see WHAT is being generated, and
   * so a second person about to run the same action on the same thing is
   * warned before they pay for it. Absent for an action made from nothing,
   * where two people running it at once are doing two different pieces of
   * work.
   */
  readonly targetId?: string
  readonly signal?: AbortSignal
}

interface AiJobsState {
  /** Newest first — the order the panel reads. */
  entries: AiJobEntry[]
  submit: (req: AiRunRequest) => Promise<AiJobResult>
  cancel: (jobId: string) => Promise<void>
  /**
   * Bring in a result that is kept on the deployment but could not be
   * collected yet (27.3.5). Spends nothing: the job ran once, and this only
   * fetches what it filed.
   */
  collectAgain: (jobId: string) => Promise<void>
  dismiss: (jobId: string) => void
  /** Reattach to jobs a previous page load left running. Idempotent. */
  restore: () => void
  clear: () => void
}

export const useAiJobs = create<AiJobsState>()((set, get) => ({
  entries: [],

  submit: async (req) => {
    const provider = resolveAiProvider(req.actionId, { localOnly: req.localOnly })
    const subject = consentSubjectOf(provider)
    /*
     * The correlation id, minted at the top of the intent (21.11).
     *
     * Before the consent gate, before the provider is asked, before
     * anything can refuse — because the refusals above the provider are
     * exactly the ones a user reports and the ones a server-side id would
     * never cover. `req.traceId` lets a caller that is retrying the same
     * intended job keep the id, the same way `idempotencyKey` keeps the
     * intention.
     */
    const traceId = req.traceId ?? newAiTraceId()
    /*
     * Claimed as ours before anything can produce an asset (21.7).
     *
     * A collaborator's generation is recognised by its trace being one this
     * device has never seen. The history row that would say so is written
     * when the job *ends*, and the asset lands a moment earlier — so without
     * this, a user's own result announces itself as somebody else's.
     */
    markAiTraceLocal(traceId)
    /*
     * The content gate, above every other refusal (21.9).
     *
     * First because it is the one refusal that must not be preceded by a
     * consent dialog: asking somebody to agree to an upload and *then*
     * declining to make the request would be a question asked in bad faith.
     * It is also the cheapest — a string scan, no network, nothing reserved.
     *
     * This is the client half. For a hosted job `/api/ai/submit` runs the
     * same function on the same parameters and that is the check that
     * counts; for a local ComfyUI there is no second half, which
     * `safetyEnforcement` says out loud rather than leaving implied.
     */
    const verdict = checkAiParams(req.params)
    if (!verdict.allowed) {
      const refusal = new AiJobError(
        'content-refused',
        `Refused before submission: ${verdict.category} (${verdict.matched.join(' + ')}).`,
        traceId,
      )
      remember(req, provider, traceId, refusal)
      throw refusal
    }
    /*
     * The job's own placement, before consent (27.2.2).
     *
     * The surface asked which backend would run this ACTION; this asks
     * whether that backend can take THIS job — an input too large to travel
     * inline, with nowhere it may be stored. Before the consent gate for the
     * content gate's reason: asking somebody to agree to an upload that is
     * then refused would be a question asked in bad faith. `/api/ai/submit`
     * runs the same function on its own facts, so this is the prediction and
     * that is the rule.
     */
    const placement = resolveAiPlacement(req.actionId, {
      localOnly: req.localOnly,
      inputBytes: (req.inputs ?? []).map((input) =>
        input.transport === 'ref' ? input.ref.size : input.blob.size,
      ),
      storeInputs: req.storeInputs,
    })
    if (placement.kind === 'refuse' && isJobLevelRefusal(placement.refusal)) {
      const failure = placementFailure(placement)
      const refusal = new AiJobError(failure.reason, failure.detail, traceId, failure.refusal)
      remember(req, provider, traceId, refusal)
      throw refusal
    }
    /*
     * The store refuses rather than assuming. `uploadConsent` is the
     * caller's assertion about THIS request; the remembered grant is about
     * the recipient. A request with neither is a surface that skipped the
     * question, and the honest failure is the one the taxonomy already has
     * a sentence for.
     */
    if (subject && !req.uploadConsent && !hasConsent(subject)) {
      const refusal = new AiJobError(
        'consent-required',
        `Nothing has been agreed for ${subject.destination} recipient ${subject.vendor}.`,
        traceId,
      )
      // A refusal that never became a job still leaves a row: it is the
      // only trace of an attempt that produced no asset and no ledger line.
      remember(req, provider, traceId, refusal)
      throw refusal
    }

    const estimate = estimateCost(req.actionId, req.params)
    let handle: AiJobHandle
    try {
      handle = await provider.submit(req, {
        uploadConsent: req.uploadConsent ?? hasConsent(subject),
        storeInputs: req.storeInputs,
        signal: req.signal,
        // One key per intended job, minted here so the provider does not have
        // to guess what "the same job" means.
        idempotencyKey: nid('aik'),
        traceId,
        onSnapshot: (snapshot) => track(set, get, snapshot),
      })
    } catch (err) {
      /*
       * A submission that was refused before a job existed.
       *
       * There is no handle to settle and no ledger line to close, so this is
       * the only place the attempt can be recorded — and it is the attempt a
       * user is most likely to be describing, because nothing appeared on
       * screen at all.
       */
      remember(req, provider, traceId, err)
      throw err
    }
    handles.set(handle.jobId, handle)
    upsert(set, {
      snapshot: handle.snapshot(),
      projectId: req.projectId,
      backend: provider.disclosure,
      providerId: provider.id,
      transport: placement.kind === 'run' ? placement.transport : undefined,
      estimate,
      cost: null,
    })
    /*
     * Tell the room (21.7).
     *
     * A generation on a shared project is a visible activity rather than a
     * private one, and the alternative is an asset appearing from nowhere
     * for everybody who did not press the button. Presence rather than
     * durable state: it is interesting while it runs and uninteresting the
     * moment it ends, because what it produced is an asset that speaks for
     * itself.
     */
    presenceService.setGenerating({
      actionId: req.actionId,
      traceId: handle.traceId,
      targetId: req.targetId,
      startedAt: Date.now(),
    })

    try {
      const result = await handle.result()
      /*
       * The bytes are kept before the job is called done (21.5).
       *
       * The provider's result URL expires, so a job reported as succeeded
       * with nothing saved is a broken image in a document next month. A
       * persistence failure therefore fails the job — `result-lost`, which
       * is billed, because the money is gone either way and a ledger line
       * claiming the user received something they did not is worse than an
       * honest failure.
       */
      const stored = await collect(set, get, handle.jobId, result, {
        projectId: req.projectId,
        disclosure: provider.disclosure,
        prompt: typeof req.params.prompt === 'string' ? req.params.prompt : undefined,
        params: req.params,
        sources: req.sourceAssetIds,
        workflow: req.workflow,
        traceId: handle.traceId,
      })
      settle(set, get, handle.jobId, provider, {
        result,
        assetIds: stored.assets.map((a) => a.id),
      })
      return result
    } catch (err) {
      const failure =
        err instanceof AiJobError
          ? err.failure
          : { reason: 'upstream-error' as const, detail: String(err) }
      settle(set, get, handle.jobId, provider, { failure })
      throw err
    } finally {
      handles.delete(handle.jobId)
      // The record a reload would have found it by has done its work, whatever the ending —
      // unless the result is still waiting on the deployment, which a reload collects (27.3.5).
      if (!pendingCollections.has(handle.jobId)) forgetReattachment(handle.jobId)
      // Cleared by trace id, so two overlapping jobs do not hide each other.
      presenceService.clearGenerating(handle.traceId)
    }
  },

  cancel: async (jobId) => {
    /*
     * Once the backend is done there is nothing upstream to stop: what is
     * running is the collection, and cancelling it must leave nothing
     * half-written — which `persistAiResult` guarantees by writing the
     * metadata only after every blob is down (27.2.4).
     */
    const collection = collecting.get(jobId)
    if (collection) {
      collection.abort(
        new AiJobError('cancelled', 'Cancelled while its result was being saved; nothing was kept.'),
      )
      return
    }
    await handles.get(jobId)?.cancel()
  },

  collectAgain: async (jobId) => {
    const waiting = pendingCollections.get(jobId)
    if (!waiting || collecting.has(jobId)) return
    // The same job, collected again — a new ending for it, not a late one to ignore.
    closed.delete(jobId)
    set((s) => ({
      entries: s.entries.map((e) =>
        e.snapshot.jobId === jobId
          ? { ...e, snapshot: { ...e.snapshot, state: 'persisting', failure: undefined }, failure: undefined }
          : e,
      ),
    }))
    try {
      const stored = await collect(set, get, jobId, waiting.result, waiting.ctx)
      pendingCollections.delete(jobId)
      settle(set, get, jobId, null, { result: waiting.result, assetIds: stored.assets.map((a) => a.id) })
      forgetReattachment(jobId)
    } catch (err) {
      const failure =
        err instanceof AiJobError ? err.failure : { reason: 'upstream-error' as const, detail: String(err) }
      if (failure.reason !== 'result-pending') {
        pendingCollections.delete(jobId)
        forgetReattachment(jobId)
      }
      settle(set, get, jobId, null, { failure })
    }
  },

  dismiss: (jobId) => {
    handles.delete(jobId)
    announced.delete(jobId)
    closed.delete(jobId)
    forgetAiJob(jobId)
    // A dismissed result is not collected behind the user's back after a reload.
    if (pendingCollections.delete(jobId)) forgetReattachment(jobId)
    set((s) => ({ entries: s.entries.filter((e) => e.snapshot.jobId !== jobId) }))
  },

  restore: () => {
    for (const restored of restoreAiJobs({
      onSnapshot: (snapshot) => track(set, get, snapshot),
    })) {
      const { handle, job } = restored
      if (handles.has(handle.jobId)) continue
      handles.set(handle.jobId, handle)
      // The provider that wrote the record; the hosted one for a record from before 27.2.4.
      const provider = restored.provider ?? aiBackend
      const snapshot = handle.snapshot()
      const params = job.params ?? {}
      upsert(set, {
        snapshot,
        projectId: job.projectId,
        backend: provider.disclosure,
        providerId: provider.id,
        estimate: estimateCost(snapshot.actionId, params),
        cost: null,
      })
      void handle
        .result()
        /*
         * The bytes are kept here too, and that is the point of reattaching
         * at all.
         *
         * A job that finished while the tab was shut has already been paid
         * for, and the provider's result URL expires. Resolving the handle
         * and doing nothing with the result — which is what this did before
         * 21.11 — collected the bill and threw the image away. It takes the
         * same road as a live job: persisted first, and a persistence
         * failure fails the job as `result-lost` rather than reporting a
         * success the user did not receive.
         */
        .then(async (result) => {
          const stored = await collect(set, get, handle.jobId, result, {
            projectId: job.projectId,
            disclosure: provider.disclosure,
            prompt: typeof params.prompt === 'string' ? params.prompt : undefined,
            params,
          })
          settle(set, get, handle.jobId, provider, {
            result,
            assetIds: stored.assets.map((a) => a.id),
          })
        })
        .catch((err: unknown) => {
          settle(set, get, handle.jobId, provider, {
            failure:
              err instanceof AiJobError
                ? err.failure
                : { reason: 'upstream-error', detail: String(err) },
          })
        })
        .finally(() => {
          handles.delete(handle.jobId)
          if (!pendingCollections.has(handle.jobId)) forgetReattachment(handle.jobId)
        })
    }
  },

  clear: () => {
    handles.clear()
    announced.clear()
    closed.clear()
    for (const collection of collecting.values()) collection.abort()
    collecting.clear()
    pendingCollections.clear()
    forgetAiJobs()
    set({ entries: [] })
  },
}))

type Setter = (fn: (state: AiJobsState) => Partial<AiJobsState>) => void
type Getter = () => AiJobsState

function upsert(set: Setter, input: AiJobEntry): void {
  // A handle that is already done upstream is still collecting here (27.2.4).
  const entry: AiJobEntry =
    input.snapshot.state === 'succeeded'
      ? { ...input, snapshot: { ...input.snapshot, state: 'persisting' } }
      : input
  noteAiJob(entry.snapshot)
  set((s) => {
    const rest = s.entries.filter((e) => e.snapshot.jobId !== entry.snapshot.jobId)
    return { entries: [entry, ...rest] }
  })
}

/**
 * Fold a snapshot into the entry it belongs to, creating nothing new.
 *
 * Three rules since 27.2.4. A provider's `succeeded` is folded in as
 * `persisting`: the backend is done and the bytes are not yet kept, and only
 * the store can say when they are. A move the state machine forbids is
 * dropped, so a poll that arrives late cannot drag a job back. And a job that
 * has ended takes nothing more.
 */
function track(set: Setter, get: Getter, incoming: AiJobSnapshot): void {
  if (closed.has(incoming.jobId)) return
  const snapshot: AiJobSnapshot =
    incoming.state === 'succeeded' ? { ...incoming, state: 'persisting' } : incoming
  const entry = get().entries.find((e) => e.snapshot.jobId === snapshot.jobId)
  if (entry && !canTransition(entry.snapshot.state, snapshot.state)) return
  /*
   * The clock, before the render. `queue.ts` needs the instant a job starts
   * working and the instant it stops, and this is the one funnel every
   * snapshot passes through — a panel that recorded them itself would only
   * know about the jobs that ran while it happened to be open.
   */
  noteAiJob(snapshot)
  if (!entry) return
  set((s) => ({
    entries: s.entries.map((e) =>
      e.snapshot.jobId === snapshot.jobId ? { ...e, snapshot } : e,
    ),
  }))
}

/**
 * Keep a finished job's result — the `persisting` phase (27.2.4).
 *
 * Cancellable, through `cancel`, and bounded by {@link AI_TRANSFER_DEADLINE_MS};
 * either way `persistAiResult` leaves nothing half-written, because the
 * asset metadata goes in only once every blob is down. The abort's reason is
 * the failure the job ends with.
 */
async function collect(
  set: Setter,
  get: Getter,
  jobId: string,
  result: AiJobResult,
  ctx: Omit<AiResultContext, 'signal'>,
): Promise<StoredAiResult> {
  const entry = get().entries.find((e) => e.snapshot.jobId === jobId)
  if (entry && entry.snapshot.state !== 'persisting') {
    track(set, get, { ...entry.snapshot, state: 'persisting' })
  }
  const controller = new AbortController()
  collecting.set(jobId, controller)
  // A result kept on the deployment outlives a slow collection; an inlined one does not (27.3.5).
  const stored = result.outputs.some((output) => typeof output.key === 'string')
  const seconds = Math.round(AI_TRANSFER_DEADLINE_MS / 1000)
  const timer = setTimeout(
    () =>
      controller.abort(
        stored
          ? new AiJobError(
              'result-pending',
              `Bringing the result in took longer than ${seconds} seconds, so it was stopped; it is still kept on the deployment, and collecting it again costs nothing.`,
              result.traceId,
            )
          : new AiJobError(
              'result-lost',
              `Saving the result took longer than ${seconds} seconds, so it was abandoned; nothing was kept.`,
              result.traceId,
            ),
      ),
    AI_TRANSFER_DEADLINE_MS,
  )
  try {
    return await persistAiResult(result, { ...ctx, signal: controller.signal })
  } catch (err) {
    // Waiting, not lost: kept for another try, here or after a reload.
    if (err instanceof AiJobError && err.failure.reason === 'result-pending') {
      pendingCollections.set(jobId, { result, ctx })
    }
    throw err
  } finally {
    clearTimeout(timer)
    collecting.delete(jobId)
  }
}

/**
 * Write an attempt that never became a job into the per-project history.
 *
 * The two refusals above the provider — no consent, and a `submit` that
 * threw — leave nothing else behind at all: no ledger line, because the
 * endpoint was never reached or never got far enough to reserve one, and no
 * asset, because nothing ran. Without a row here, the user's report is "I
 * pressed it and nothing happened", which is the report this whole issue
 * exists to stop receiving.
 */
function remember(
  req: AiRunRequest,
  provider: AiBackendProvider,
  traceId: string,
  err: unknown,
): void {
  const failure =
    err instanceof AiJobError
      ? err.failure
      : { reason: 'upstream-error' as const, detail: String(err) }
  const now = Date.now()
  recordAiHistory({
    traceId,
    // No provider ever answered, so there is no job id to record. The empty
    // string says that rather than inventing a plausible-looking one.
    jobId: '',
    actionId: req.actionId,
    projectId: req.projectId,
    backend: provider.disclosure.destination,
    vendor: provider.disclosure.vendor,
    providerId: provider.id,
    state: stateForFailure(failure.reason),
    failureReason: failure.reason,
    submittedAt: now,
    endedAt: now,
  })
}

/**
 * The end of a job: record what it cost, then say so out loud exactly once.
 *
 * A generation that finishes while the user is in another project is the
 * same case as a finished conversion or a GitHub sync, so it takes the same
 * road — `NotificationService.notify`, which is where the user's
 * notification preferences are honoured (14.4) and therefore the only place
 * this is allowed to go.
 */
function settle(
  set: Setter,
  get: Getter,
  jobId: string,
  provider: AiBackendProvider | null,
  outcome: { result?: AiJobResult; failure?: AiFailure; assetIds?: readonly string[] },
): void {
  const before = get().entries.find((e) => e.snapshot.jobId === jobId)
  if (!before) return
  // Close-once (27.2.4): the first ending recorded is the ending.
  if (closed.has(jobId)) return
  closed.add(jobId)

  /*
   * A job the deployment paid for is priced from the worker time reported;
   * a job that ran on the user's own machine cost exactly zero, and saying
   * so is different from saying nothing was reported. Without this a local
   * job would show "the backend reported no worker time", which is true and
   * reads like a failure (21.6).
   */
  const free = provider?.disclosure.cost === 'free'
  const cost = !outcome.result
    ? null
    : free
      ? {
          kind: 'actual' as const,
          currency: 'USD' as const,
          unit: 'gpu-seconds' as const,
          gpuClass: 'light' as const,
          gpuSeconds: 0,
          amount: 0,
        }
      : actualCost(before.snapshot.actionId, outcome.result.executionMs)
  const state = outcome.failure
    ? outcome.failure.reason === 'cancelled'
      ? ('cancelled' as const)
      : outcome.failure.reason === 'timed-out'
        ? ('timed-out' as const)
        : ('failed' as const)
    : ('succeeded' as const)

  // The ending is a snapshot too, so the clock records when the job stopped.
  const now = Date.now()
  noteAiJob({ ...before.snapshot, state }, now)
  const timings = timingsOf(before.snapshot, aiJobMark(jobId), now)

  set((s) => ({
    entries: s.entries.map((e) =>
      e.snapshot.jobId === jobId
        ? {
            ...e,
            snapshot: { ...e.snapshot, state, failure: outcome.failure },
            cost,
            result: outcome.result,
            failure: outcome.failure,
            assetIds: outcome.assetIds,
          }
        : e,
    ),
  }))

  /*
   * The ending, written where a reload can still find it (21.11).
   *
   * `entries` is this page load's list and is gone on refresh — which is
   * fine for a live panel and useless for a bug report, because the moment
   * somebody decides to report a failure is usually after they refreshed.
   * `provider` is optional on this path — a caller may settle a job it did
   * not resolve a provider for — so the entry's own disclosure, recorded at
   * submission, is the fallback. Falling back to `deployment` beyond that is
   * the honest guess: only the hosted backend has jobs that outlive a page.
   */
  const disclosure = provider?.disclosure ?? before.backend
  recordAiHistory({
    traceId: before.snapshot.traceId,
    jobId,
    actionId: before.snapshot.actionId,
    projectId: before.projectId,
    backend: disclosure?.destination ?? 'deployment',
    vendor: disclosure?.vendor,
    state,
    failureReason: outcome.failure?.reason,
    submittedAt: before.snapshot.submittedAt,
    endedAt: now,
    // The record's facts (27.2.4): who ran it, how its inputs travelled,
    // which graph, and where the time went.
    providerId: provider?.id ?? before.providerId,
    transport: before.transport,
    manifestHash: outcome.result?.manifestHash,
    timings,
    costUsd: cost?.amount,
    gpuSeconds: cost?.gpuSeconds,
    tokens: cost?.tokens,
    assetIds: outcome.assetIds,
  })

  if (announced.has(jobId)) return
  announced.add(jobId)

  const locale = useStore.getState().locale
  const t = messages[locale]
  const label = t.ai.actions[before.snapshot.actionId]
  const headline = outcome.failure ? t.ai.notifyFailed(label) : t.ai.notifyDone(label)
  const detail = outcome.failure
    ? t.ai.failure[outcome.failure.reason]
    : free
      ? t.ai.localFree
      : cost
      ? aiCostSentence(t, locale, cost)
      : provider?.disclosure.cost === 'your-key'
        ? t.ai.billedYourKey
        : t.ai.notifyNoWorkerTime

  notificationService.notify(before.projectId, 'ai-job', headline, detail)
  announce(`${headline}. ${aiStateLabel(t, state)}.`)
}

/**
 * What this browser has spent on AI since the app opened.
 *
 * A fact, not a budget: it is arithmetic on the worker seconds the backend
 * reported, and it is the only spend figure this phase can state without
 * inventing one. The ceiling it would be compared against arrives with 21.4;
 * until then the surface says there is none rather than implying a limit.
 */
export function spentThisSession(entries: readonly AiJobEntry[]): number {
  return totalCost(entries.map((e) => e.cost))
}

/** Jobs that have not finished. What the toolbar badge counts. */
export function activeEntries(entries: readonly AiJobEntry[]): AiJobEntry[] {
  return entries.filter((e) => !isTerminal(e.snapshot.state))
}

/**
 * Keep the toolbar's count in step with the store, from the one writer that
 * is allowed to. Subscribed at module scope rather than from a component,
 * because the badge has to be right while no AI component is mounted at all
 * — which is the entire case it exists for.
 */
useAiJobs.subscribe((state, prev) => {
  if (state.entries === prev.entries) return
  useAiActivity.getState().setRunning(activeEntries(state.entries).length)
})

/** The deadline the catalogue gives this action, for a progress bar with an end. */
export function deadlineOf(actionId: AiActionId): number {
  return AI_ACTIONS[actionId].deadlineMs
}

import { AI_ACTIONS, AI_ACTION_IDS, invalidParams, type AiActionId } from '../actions.js'
import {
  AiJobError,
  inlineInputs,
  type AiBackendProvider,
  type AiCapabilities,
  type AiDisclosure,
  type AiJobHandle,
  type AiSubmitOptions,
  type AiSubmitRequest,
} from '../AiBackendProvider.js'
import { COLD_START_AFTER_MS } from '../jobModel.js'
import { newAiTraceId } from '../trace.js'
import type {
  AiFailureReason,
  AiJobOutput,
  AiJobResult,
  AiJobSnapshot,
  AiJobState,
} from '../jobModel.js'

/**
 * A GPU backend that costs nothing, needs no hardware, and can be told to
 * fail in every way the taxonomy allows.
 *
 * A GPU backend cannot be tested by using it: every run costs money and
 * needs a card CI does not have. So the phase needs a fake — and **a fake
 * that always succeeds is worse than no fake**, because it teaches every
 * consumer that failure is theoretical. Scriptable failure is the point.
 *
 * ## Time is injectable, and that is not a convenience
 *
 * Cold start, deadlines and the polling schedule are all measured in
 * seconds to minutes. A suite that waited for them would take minutes and
 * flake on a loaded machine, so nothing here reads the clock: {@link
 * FakeScript.now} supplies it and {@link FakeAiProvider.advance} moves it.
 * A test that wants a cold start writes one instead of sleeping through it.
 *
 * ## What it is faithful to
 *
 * The seam, exactly: the same `AiBackendProvider` interface, the same
 * monotone state machine, the same rule that a job settles once. It passes
 * the shared contract suite alongside the real providers, which is what
 * makes "faithful enough to be worth trusting" a checkable claim rather
 * than an assurance.
 *
 * What it is NOT faithful to is the *transport* — it never speaks HTTP, so
 * it cannot catch a mis-parsed RunPod payload. That is what the fixtures
 * are for, and why they are a separate part of this issue.
 */

/** How this job should behave. Everything is optional; the default succeeds. */
export interface FakeScript {
  /** End the job this way instead of succeeding. */
  readonly failWith?: AiFailureReason
  /** Sit in `queued` for this long before anything else happens. */
  readonly queueMs?: number
  /** Report `cold-start` after {@link COLD_START_AFTER_MS} of queueing. */
  readonly coldStart?: boolean
  /** Why it waited, as the backend says once the job starts (27.4.2). */
  readonly coldStartCause?: AiJobSnapshot['coldStartCause']
  /** Emit a progress snapshot every this many ms of simulated time. */
  readonly progressEveryMs?: number
  /** How long the work takes once it is running. */
  readonly runMs?: number
  /** Ignore `cancel()` — the backend that will not let go. */
  readonly ignoreCancel?: boolean
  /** Worker milliseconds to report, so 21.4's pricing has something to price. */
  readonly executionMs?: number
  /** What the job produced. Defaults to one image. */
  readonly outputs?: readonly AiJobOutput[]
  readonly seed?: number
  /** A preview frame at the halfway mark, as a real sampler would emit. */
  readonly preview?: string
}

export interface FakeProviderOptions {
  readonly id?: AiBackendProvider['id']
  readonly label?: string
  readonly disclosure?: AiDisclosure
  readonly requiresUpload?: boolean
  /** Actions it admits to running. Defaults to every GPU action. */
  readonly actions?: readonly AiActionId[]
  /** Refuse `capabilities()` with this reason, as a withdrawn backend does. */
  readonly unavailable?: AiFailureReason
}

const DEFAULT_ACTIONS = AI_ACTION_IDS.filter((id) => AI_ACTIONS[id].gpuClass !== undefined)

/**
 * A submitted job, driven by simulated time.
 *
 * It settles exactly once and never moves backwards, because those are the
 * two properties the real handles promise and the two a consumer will
 * assume. A fake that broke either would let a bug through by teaching the
 * suite the wrong shape.
 */
class FakeJob implements AiJobHandle {
  readonly jobId: string
  readonly traceId: string

  private elapsed = 0
  private settled = false
  private current: AiJobSnapshot
  private cancelRequested = false
  private resolve!: (result: AiJobResult) => void
  private reject!: (err: AiJobError) => void
  private readonly promise: Promise<AiJobResult>

  constructor(
    jobId: string,
    private readonly actionId: AiActionId,
    private readonly script: FakeScript,
    private readonly opts: AiSubmitOptions,
    submittedAt: number,
  ) {
    this.jobId = jobId
    // Carried exactly as the real handles carry it, so a consumer tested
    // against the fake cannot be relying on a trace id that is not there in
    // production — or on one that is.
    this.traceId = opts.traceId ?? newAiTraceId()
    this.current = {
      jobId,
      traceId: this.traceId,
      actionId,
      state: 'queued',
      progress: 0,
      submittedAt,
      deadlineAt: submittedAt + (opts.deadlineMs ?? AI_ACTIONS[actionId].deadlineMs),
    }
    this.promise = new Promise((resolve, reject) => {
      this.resolve = resolve
      this.reject = reject
    })
    opts.signal?.addEventListener('abort', () => void this.cancel(), { once: true })
  }

  snapshot(): AiJobSnapshot {
    return this.current
  }

  result(): Promise<AiJobResult> {
    return this.promise
  }

  async cancel(): Promise<void> {
    this.cancelRequested = true
    // The backend that will not let go. Worth being able to script: a UI
    // that assumes cancel always works shows a cancelled job that is still
    // burning GPU minutes.
    if (this.script.ignoreCancel) return
    this.fail('cancelled', 'The job was cancelled.')
  }

  /** Whether `cancel()` was asked for, even if it was ignored. */
  get cancelled(): boolean {
    return this.cancelRequested
  }

  /**
   * Move simulated time forward, emitting whatever that would have emitted.
   *
   * The whole reason this class exists rather than a promise with a timeout:
   * a test says "thirty seconds pass" and gets the cold start, the progress
   * ticks and the ending, synchronously and in order.
   */
  advance(ms: number): void {
    if (this.settled) return
    const target = this.elapsed + ms
    // Step through the interesting moments rather than jumping, so a caller
    // that advances a minute still sees every progress tick in between.
    while (this.elapsed < target && !this.settled) {
      this.elapsed = Math.min(target, this.elapsed + this.step())
      this.tick()
    }
  }

  private step(): number {
    const cadence = this.script.progressEveryMs
    return cadence && cadence > 0 ? cadence : Number.MAX_SAFE_INTEGER
  }

  private tick(): void {
    const queueMs = this.script.queueMs ?? 0

    if (this.elapsed < queueMs) {
      if (this.script.coldStart && this.elapsed >= COLD_START_AFTER_MS) {
        this.move('cold-start')
      }
      return
    }

    // Past the deadline is a timeout, and it is checked before completion so
    // a job that would have finished late still times out.
    if (this.current.submittedAt + this.elapsed >= this.current.deadlineAt) {
      this.fail('timed-out', 'The job ran past its time limit.')
      return
    }

    const runMs = this.script.runMs ?? 0
    const ran = this.elapsed - queueMs
    if (ran < runMs) {
      const progress = runMs > 0 ? Math.min(0.99, ran / runMs) : 0
      // A sampler emits a partial image about halfway through; the surface
      // shows it, so the fake has to be able to produce one.
      const preview = this.script.preview && progress >= 0.5 ? this.script.preview : undefined
      const cause = this.script.coldStartCause ? { coldStartCause: this.script.coldStartCause } : {}
      this.move('running', preview ? { progress, previewUrl: preview, ...cause } : { progress, ...cause })
      return
    }

    if (this.script.failWith) {
      this.fail(this.script.failWith, `Scripted failure: ${this.script.failWith}.`)
      return
    }
    this.succeed()
  }

  private move(state: AiJobState, patch: Partial<AiJobSnapshot> = {}): void {
    if (this.settled) return
    this.current = { ...this.current, state, ...patch }
    this.opts.onSnapshot?.(this.current)
  }

  private succeed(): void {
    if (this.settled) return
    this.settled = true
    this.current = { ...this.current, state: 'succeeded', progress: 1 }
    this.opts.onSnapshot?.(this.current)
    this.resolve({
      jobId: this.jobId,
      traceId: this.traceId,
      actionId: this.actionId,
      outputs: this.script.outputs ?? [
        { kind: 'image', url: `https://fake.invalid/${this.jobId}.png` },
      ],
      durationMs: this.elapsed,
      executionMs: this.script.executionMs,
      seed: this.script.seed,
    })
  }

  private fail(reason: AiFailureReason, detail: string): void {
    if (this.settled) return
    this.settled = true
    const state: AiJobState =
      reason === 'cancelled' ? 'cancelled' : reason === 'timed-out' ? 'timed-out' : 'failed'
    this.current = { ...this.current, state, failure: { reason, detail } }
    this.opts.onSnapshot?.(this.current)
    this.reject(new AiJobError(reason, detail))
  }

  /** Run it to whatever end the script describes, in one call. */
  finish(): void {
    this.advance((this.script.queueMs ?? 0) + (this.script.runMs ?? 0) + 1)
    if (!this.settled) this.tick()
  }

  /*
   * Direct levers, for a test about a CONSUMER rather than about a backend.
   *
   * `jobsStore.test.ts` is the case: it cares that a cold start reaches the
   * panel and that a failure lands in the right row, not about how long a
   * queue took. Writing "now it is cold-starting" is clearer there than
   * scripting a duration and advancing to it — and both drive the same
   * snapshot machinery, so neither can teach a consumer the wrong shape.
   */

  /** Emit a state change directly. Ignored once the job has settled. */
  emit(patch: Partial<AiJobSnapshot>): void {
    if (this.settled) return
    this.current = { ...this.current, ...patch }
    this.opts.onSnapshot?.(this.current)
  }

  /** Succeed now, with the worker time a caller wants priced. */
  succeedWith(executionMs?: number, outputs?: readonly AiJobOutput[]): void {
    if (this.settled) return
    this.settled = true
    this.current = { ...this.current, state: 'succeeded', progress: 1 }
    this.opts.onSnapshot?.(this.current)
    this.resolve({
      jobId: this.jobId,
      traceId: this.traceId,
      actionId: this.actionId,
      outputs: outputs ?? this.script.outputs ?? [
        { kind: 'image', url: `https://fake.invalid/${this.jobId}.png` },
      ],
      durationMs: this.elapsed,
      executionMs: executionMs ?? this.script.executionMs,
      seed: this.script.seed,
    })
  }

  /** End it with this error, exactly as an upstream failure would. */
  breakWith(error: AiJobError): void {
    this.fail(error.failure.reason, error.message)
  }
}

/**
 * The fake, as a factory.
 *
 * A factory rather than a singleton because a suite routinely wants two —
 * one that succeeds and one that fails — and a shared mutable script is how
 * tests start depending on their own order.
 */
export class FakeAiProvider implements AiBackendProvider {
  readonly id: AiBackendProvider['id']
  readonly label: string
  readonly requiresUpload: boolean
  readonly disclosure: AiDisclosure

  /** Every job it has been asked for, in order. */
  readonly jobs: FakeJob[] = []
  /** Every request it received, so a test can assert what was sent. */
  readonly requests: AiSubmitRequest[] = []
  /** The options of the most recent submission — consent, deadline, signal. */
  lastOptions: AiSubmitOptions | null = null

  private script: FakeScript = {}
  private readonly actions: readonly AiActionId[]
  private readonly unavailable?: AiFailureReason
  private clock = 1_700_000_000_000
  private counter = 0

  constructor(options: FakeProviderOptions = {}) {
    this.id = options.id ?? 'fake'
    this.label = options.label ?? 'Fake AI backend'
    this.requiresUpload = options.requiresUpload ?? true
    this.disclosure =
      options.disclosure ?? { destination: 'deployment', cost: 'deployment', vendor: 'fake' }
    this.actions = options.actions ?? DEFAULT_ACTIONS
    this.unavailable = options.unavailable
  }

  /** What the NEXT submitted job should do. */
  scripted(script: FakeScript): this {
    this.script = script
    return this
  }

  /** The most recent job, for a test that submitted one and wants to drive it. */
  get last(): FakeJob {
    const job = this.jobs.at(-1)
    if (!job) throw new Error('No job has been submitted to the fake provider.')
    return job
  }

  /** Move every unsettled job forward by the same simulated interval. */
  advance(ms: number): void {
    this.clock += ms
    for (const job of this.jobs) job.advance(ms)
  }

  canRun(action: AiActionId): boolean {
    return !this.unavailable && this.actions.includes(action)
  }

  async capabilities(): Promise<AiCapabilities> {
    if (this.unavailable) {
      return { configured: false, actions: [], reason: this.unavailable }
    }
    return { configured: true, actions: [...this.actions] }
  }

  async submit(req: AiSubmitRequest, opts: AiSubmitOptions = {}): Promise<AiJobHandle> {
    this.requests.push(req)

    if (this.unavailable) {
      throw new AiJobError(this.unavailable, 'This fake is unavailable.', opts.traceId)
    }
    if (!this.actions.includes(req.actionId)) {
      throw new AiJobError(
        'not-configured',
        `The fake does not run ${req.actionId}.`,
        opts.traceId,
      )
    }
    /*
     * The catalogue's rules, enforced here too.
     *
     * A fake that accepted parameters the real backend rejects would let a
     * bug through in exactly the place the contract suite exists to guard —
     * so the same pure function runs, and the same consent rule applies.
     */
    const bad = invalidParams(req.actionId, req.params)
    if (bad.length > 0) {
      throw new AiJobError('invalid-parameters', `Out of range or unknown: ${bad.join(', ')}.`)
    }
    // Bytes only, as every real backend but the hosted one is (27.3.4): a reference is refused by name.
    const inputs = inlineInputs(req.inputs, opts.traceId)
    if (inputs.length > 0 && this.requiresUpload && !opts.uploadConsent) {
      throw new AiJobError('consent-required', 'Binary inputs need explicit consent.')
    }

    this.lastOptions = opts
    const job = new FakeJob(
      `fake-${(this.counter += 1)}`,
      req.actionId,
      this.script,
      opts,
      this.clock,
    )
    this.jobs.push(job)
    return job
  }
}

/** A fake shaped like the local engine: free, on-device, no upload. */
export function fakeLocalProvider(options: FakeProviderOptions = {}): FakeAiProvider {
  return new FakeAiProvider({
    label: 'Fake local ComfyUI',
    requiresUpload: false,
    disclosure: { destination: 'device', cost: 'free' },
    ...options,
  })
}

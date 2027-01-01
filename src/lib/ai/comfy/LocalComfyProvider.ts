import { AI_ACTIONS, invalidParams, type AiActionId } from '../actions.js'
import {
  AiJobError,
  inlineInputs,
  type AiBackendProvider,
  type AiCapabilities,
  type AiJobHandle,
  type AiSubmitOptions,
  type AiSubmitRequest,
} from '../AiBackendProvider.js'
import type { ComputeReattachRecord } from '../../infra/compute.js'
import { forgetAiJob, rememberAiJob, updateAiJob } from '../jobStore.js'
import {
  isTerminal,
  type AiFailureReason,
  type AiJobResult,
  type AiJobSnapshot,
  type AiJobState,
} from '../jobModel.js'
import { localEndpoint, wakeEngine, websocketEndpoint } from '../localSettings.js'
import { newAiTraceId } from '../trace.js'
import { cachedLocalHealth, localHealth } from './health.js'
import { ComfyGraphError, manifestHashFor, resolveGraph, type ResolvedGraph } from './graph.js'
import { comfyHistoryStatus, comfyQueuePlace, historyImages, previewOf } from './transport.js'

/*
 * Re-exported because this module was where the frame decoder lived before
 * the workflow editor needed it too. It reads the same bytes for both, in
 * `transport.ts`.
 */
export { previewOf }

/**
 * `LocalComfyProvider` — the third implementation of the seam, and the only
 * one that costs nothing.
 *
 * A ComfyUI the user runs on their own machine. Same job model, same failure
 * taxonomy, same progress contract as the hosted provider — which is the
 * whole point of 21.0 having a seam at all. What differs is everything the
 * disclosure exists to say: `destination: 'device'`, `cost: 'free'`, and
 * nothing crosses the network except to an address the user typed.
 *
 * ## The endpoint never leaves the browser
 *
 * `localEndpoint` is fetched by this file and by nothing else. It is never
 * put in a request to `/api/ai/*`, never used to build a server-side call,
 * and never recorded in the server ledger. A server that fetched a URL the
 * client chose would be an SSRF vector, and this setting would be an
 * unusually friendly one — the user is *supposed* to put an internal address
 * in it. `localEndpoint.test.ts` asserts the invariant rather than trusting
 * this comment.
 *
 * ## Progress arrives on a socket, and lands in the same states
 *
 * ComfyUI reports over a websocket while RunPod is polled. Both produce
 * `queued → running → succeeded`, because 21.3's surface has one progress
 * implementation and must not grow a second. Preview frames come down the
 * same socket for free, which is what makes a local job *feel* faster than
 * a hosted one even when it is not.
 *
 * ## A reload finds it again, or says it cannot (27.2.4)
 *
 * The job is remembered in the vault like a hosted one, under this provider's
 * id, with the client id ComfyUI addresses its events to. After a reload the
 * engine's own history is asked first — a run that finished while the tab was
 * shut is collected from there — then its queue, and a run still waiting or
 * working is followed again on a socket opened with the same client id. A run
 * in neither is gone, and is reported as `run-lost`: never submitted again.
 *
 * ## Cancel reaches exactly the job it names (#599)
 *
 * `POST /interrupt` with no body is a GLOBAL interrupt on ComfyUI: it stops
 * whatever is executing, whoever queued it, and leaves a queued prompt in the
 * queue to run later. So cancel asks the queue first: a pending prompt is
 * deleted from it, a running one is interrupted by id, and one in neither has
 * finished or never existed — nothing of ours to stop.
 */

const LOCAL_ID = 'comfyui-local' as const

/** What a job needs to be collected: where the image is, and the seed it used. */
interface ComfyOutputSpec {
  readonly outputNode: string
  readonly seed?: number
}

/* ---------------- the handle ---------------- */

class ComfyJob implements AiJobHandle {
  readonly jobId: string
  readonly traceId: string

  private current: AiJobSnapshot
  private socket: WebSocket | null = null
  private settled = false
  private finishing = false
  private resolve!: (result: AiJobResult) => void
  private reject!: (err: AiJobError) => void
  private readonly promise: Promise<AiJobResult>
  private readonly startedAt: number
  private deadline: ReturnType<typeof setTimeout> | null = null
  private readonly onAbort = () => {
    void this.cancel()
  }

  constructor(
    promptId: string,
    private readonly endpoint: string,
    private readonly output: ComfyOutputSpec,
    private readonly actionId: AiActionId,
    private readonly opts: AiSubmitOptions,
    private readonly clientId: string,
    /** Set when this handle picks up a job a previous page load started. */
    resumed?: ComputeReattachRecord,
  ) {
    this.jobId = promptId
    // A local job costs nothing and is still worth tracing: "it worked on
    // the hosted backend and failed on mine" is a bug report, and it needs
    // an id on both sides to be one.
    this.traceId = resumed?.traceId ?? opts.traceId ?? newAiTraceId()
    this.startedAt = resumed?.submittedAt ?? Date.now()
    this.current = {
      jobId: promptId,
      traceId: this.traceId,
      actionId,
      // A resumed job is not shown as anything it has not been seen doing on
      // this page: `queued` until the engine says otherwise.
      state: 'queued',
      progress: 0,
      submittedAt: this.startedAt,
      deadlineAt: resumed?.deadlineAt ?? this.startedAt + AI_ACTIONS[actionId].deadlineMs,
    }
    this.promise = new Promise((resolve, reject) => {
      this.resolve = resolve
      this.reject = reject
    })
    // Like the hosted handle's: a rejection nobody has awaited yet must not
    // surface as unhandled while the store is still between two awaits.
    this.promise.catch(() => {})
    opts.signal?.addEventListener('abort', this.onAbort, { once: true })
    this.armDeadline()
    if (resumed) void this.resume()
    else this.watch()
  }

  snapshot(): AiJobSnapshot {
    return this.current
  }

  result(): Promise<AiJobResult> {
    return this.promise
  }

  /**
   * Stop it on the machine, not only in the UI — and only it (#599).
   *
   * The same rule as the hosted provider, for a different reason: nothing is
   * being billed, but a GPU that keeps sampling an image nobody wants is a
   * GPU the next job has to wait for. `cancelPrompt` is what keeps it from
   * stopping somebody else's.
   */
  async cancel(): Promise<void> {
    if (this.settled) return
    await cancelPrompt(this.endpoint, this.jobId)
    this.stop('cancelled', 'The job was cancelled.')
  }

  /* ---------------- the socket ---------------- */

  /**
   * The deadline, enforced here as well as by the catalogue, because a local
   * ComfyUI has no execution timeout of its own to fall back on. A resumed job
   * keeps the deadline it was given at submission, not a fresh one.
   */
  private armDeadline(): void {
    this.deadline = setTimeout(
      () => {
        if (!this.settled) void this.expire()
      },
      Math.max(0, this.current.deadlineAt - Date.now()),
    )
  }

  /** Past its deadline: taken off the engine, then reported as timed out. */
  private async expire(): Promise<void> {
    await cancelPrompt(this.endpoint, this.jobId)
    this.stop('timed-out', 'The job ran past its time limit.')
  }

  private watch(onOpen?: () => void): void {
    let socket: WebSocket
    try {
      socket = new WebSocket(websocketEndpoint(this.endpoint, this.clientId))
    } catch (err) {
      this.stop('network-lost', err instanceof Error ? err.message : 'No websocket.')
      return
    }
    this.socket = socket
    socket.binaryType = 'arraybuffer'

    if (onOpen) socket.onopen = onOpen
    socket.onmessage = (event: MessageEvent) => {
      if (event.data instanceof ArrayBuffer) {
        const preview = previewOf(event.data)
        if (preview) this.advance({ previewUrl: preview })
        return
      }
      this.onEvent(event.data as string)
    }
    socket.onerror = () => {
      // Only meaningful before the job ends: after `executing: null` the
      // socket closing is the normal end of the conversation.
      if (!this.settled) this.stop('network-lost', 'The connection to ComfyUI dropped.')
    }
  }

  /**
   * Pick the job up after a reload (27.2.4): the engine's history first, then
   * its queue, then a socket with the client id the job was queued under —
   * which is what ComfyUI addresses that prompt's events to.
   */
  private async resume(): Promise<void> {
    const gone = (detail: string) => this.stop('run-lost', detail)
    let status: Awaited<ReturnType<typeof comfyHistoryStatus>>
    try {
      status = await comfyHistoryStatus(this.endpoint, this.jobId)
    } catch {
      gone(
        `ComfyUI did not answer at ${this.endpoint}, so this run cannot be followed. A restarted ComfyUI keeps neither its queue nor its history; it was not run again.`,
      )
      return
    }
    if (this.settled) return
    if (status) {
      if (status.failed) this.stop(failureOf(status.message), status.message || 'The graph failed.')
      else void this.finish()
      return
    }

    let place: Awaited<ReturnType<typeof comfyQueuePlace>>
    try {
      place = await comfyQueuePlace(this.endpoint, this.jobId)
    } catch {
      gone(`ComfyUI did not answer at ${this.endpoint}, so this run cannot be followed.`)
      return
    }
    if (this.settled) return
    if (place === 'none') {
      gone(
        'ComfyUI no longer has this run — it was restarted, or its history was cleared, or it is not the address the run was sent to. It was not run again.',
      )
      return
    }
    this.advance({ state: place === 'running' ? 'running' : 'queued' })
    /*
     * A run that ends between the queue check and the socket opening sends its
     * last event to nobody. So once the socket is open the history is asked
     * once more, and a finished run is collected from there.
     */
    this.watch(() => {
      void comfyHistoryStatus(this.endpoint, this.jobId)
        .then((late) => {
          if (!late || this.settled) return
          if (late.failed) this.stop(failureOf(late.message), late.message || 'The graph failed.')
          else void this.finish()
        })
        .catch(() => {
          /* the socket is still the authority; the deadline still applies */
        })
    })
  }

  private onEvent(raw: string): void {
    let event: { type?: string; data?: Record<string, unknown> }
    try {
      event = JSON.parse(raw) as typeof event
    } catch {
      return
    }
    const data = event.data ?? {}
    // Every prompt on this ComfyUI reports on the same socket; ours is the
    // only one whose id we should react to.
    if (data.prompt_id !== undefined && data.prompt_id !== this.jobId) return

    if (event.type === 'progress') {
      const max = typeof data.max === 'number' && data.max > 0 ? data.max : 1
      const value = typeof data.value === 'number' ? data.value : 0
      this.advance({ state: 'running', progress: Math.min(1, value / max) })
      return
    }
    if (event.type === 'execution_error') {
      const message = typeof data.exception_message === 'string' ? data.exception_message : ''
      this.stop(failureOf(message), message || 'The graph failed.')
      return
    }
    if (event.type === 'execution_interrupted') {
      this.stop('cancelled', 'The job was interrupted.')
      return
    }
    if (event.type === 'executing') {
      // `node: null` means the prompt is finished, and it is the only
      // completion signal ComfyUI sends on this socket.
      if (data.node === null) void this.finish()
      else this.advance({ state: 'running' })
    }
  }

  private advance(patch: Partial<AiJobSnapshot>): void {
    if (this.settled) return
    const next = { ...this.current, ...patch }
    if (!isTerminal(this.current.state)) {
      if (next.state !== this.current.state) updateAiJob(this.jobId, next.state)
      this.current = next
      this.opts.onSnapshot?.(next)
    }
  }

  /* ---------------- the end ---------------- */

  private async finish(): Promise<void> {
    if (this.settled || this.finishing) return
    // `executing: null` and a late history check can both arrive; one collects.
    this.finishing = true
    try {
      const outputs = await collectOutputs(this.endpoint, this.jobId, this.output.outputNode)
      if (outputs.length === 0) {
        this.stop('upstream-error', 'The graph finished without producing an image.')
        return
      }
      const manifestHash = (await manifestHashFor(this.actionId).catch(() => null)) ?? undefined
      this.settle({
        jobId: this.jobId,
        traceId: this.traceId,
        actionId: this.actionId,
        outputs,
        durationMs: Date.now() - this.startedAt,
        // Deliberately absent. Worker seconds are what 21.4 prices, and a
        // local job is not priced — reporting a duration here would invite
        // the ledger to cost it at the hosted rate.
        seed: this.output.seed,
        // The same value the hosted worker reports for the same version.
        manifestHash,
      })
    } catch (err) {
      this.stop('upstream-error', err instanceof Error ? err.message : 'Could not read the result.')
    }
  }

  private settle(result: AiJobResult): void {
    if (this.settled) return
    this.settled = true
    this.current = { ...this.current, state: 'succeeded', progress: 1 }
    this.opts.onSnapshot?.(this.current)
    // Kept until the store has the bytes, as the hosted record is (27.2.4).
    updateAiJob(this.jobId, 'persisting')
    this.close()
    this.resolve(result)
  }

  private stop(reason: AiFailureReason, detail: string): void {
    if (this.settled) return
    this.settled = true
    const state: AiJobState =
      reason === 'cancelled' ? 'cancelled' : reason === 'timed-out' ? 'timed-out' : 'failed'
    this.current = { ...this.current, state, failure: { reason, detail } }
    this.opts.onSnapshot?.(this.current)
    forgetAiJob(this.jobId)
    this.close()
    this.reject(new AiJobError(reason, detail, this.traceId))
  }

  private close(): void {
    if (this.deadline !== null) clearTimeout(this.deadline)
    this.deadline = null
    this.opts.signal?.removeEventListener('abort', this.onAbort)
    try {
      this.socket?.close()
    } catch {
      /* already gone */
    }
    this.socket = null
  }
}

/* ---------------- the provider ---------------- */

export const LocalComfyProvider: AiBackendProvider = {
  id: LOCAL_ID,
  label: 'ComfyUI on this machine',
  // Bytes go to an address on the user's own machine or network. Nothing
  // reaches Lattice, a vendor, or the internet — which is what `device`
  // means in the disclosure, and why there is no vendor to consent to.
  requiresUpload: false,
  disclosure: { destination: 'device', cost: 'free' },

  /**
   * The cheap prediction, and it is only ever as good as the last probe.
   *
   * Synchronous by contract, so it answers from the cached health rather
   * than asking. A surface that wants certainty calls `capabilities()`;
   * this is what a render can afford.
   */
  canRun: (action) => {
    const health = cachedLocalHealth(localEndpoint())
    return health?.state === 'ready' && health.actions.includes(action)
  },

  async capabilities(): Promise<AiCapabilities> {
    const health = await localHealth(localEndpoint())
    if (health.state === 'ready') {
      return { configured: true, actions: health.actions }
    }
    return {
      configured: false,
      actions: [],
      reason: health.state === 'incapable' ? 'model-missing' : 'not-configured',
    }
  },

  async submit(req: AiSubmitRequest, opts: AiSubmitOptions = {}): Promise<AiJobHandle> {
    const endpoint = localEndpoint()
    const action = AI_ACTIONS[req.actionId]

    const bad = invalidParams(req.actionId, req.params)
    if (bad.length > 0) {
      throw new AiJobError('invalid-parameters', `Out of range or unknown: ${bad.join(', ')}.`)
    }
    // Bytes only: a local engine is sent the file itself, never a reference.
    const inputs = inlineInputs(req.inputs, opts.traceId)
    if (inputs.length !== action.inputs.length) {
      throw new AiJobError(
        'invalid-parameters',
        `${req.actionId} needs ${action.inputs.length} input(s), got ${inputs.length}.`,
      )
    }
    /*
     * The action's own cap (27.3.4). No body limit applies on this path — the
     * file goes from this browser to the engine's upload route, never through
     * the deployment or its bucket — but an action takes what it takes, here
     * as on a rented GPU.
     */
    for (const input of inputs) {
      if (input.blob.size > action.maxInputBytes) {
        throw new AiJobError(
          'input-too-large',
          `${input.blob.size} bytes; ${req.actionId} takes at most ${action.maxInputBytes}.`,
          opts.traceId,
        )
      }
    }

    /*
     * The health check is not decoration here. Submitting into a ComfyUI
     * that is missing a node produces a graph error a hundred lines deep in
     * a Python traceback; asking first produces the sentence that names the
     * node and the fix.
     */
    const health = await localHealth(endpoint, await wakeEngine(endpoint))
    if (health.state !== 'ready' || !health.actions.includes(req.actionId)) {
      throw new AiJobError(
        health.state === 'incapable' ? 'model-missing' : 'not-configured',
        localFailureDetail(health.state, endpoint, health.missing),
      )
    }

    let graph: ResolvedGraph
    try {
      graph = resolveGraph(req.actionId, req.params, inputs.map((i) => i.kind))
    } catch (err) {
      // A map entry that does not fit its graph, or a model this build does
      // not pin: a setup fault with a sentence, not an unexplained throw (27.2.3).
      if (err instanceof ComfyGraphError) throw new AiJobError('model-missing', err.message, opts.traceId)
      throw err
    }

    for (const [index, upload] of graph.uploads.entries()) {
      await uploadImage(endpoint, upload.filename, inputs[index].blob)
    }

    const clientId = crypto.randomUUID()
    const promptId = await queuePrompt(endpoint, graph.prompt, clientId)
    const submittedAt = Date.now()
    const traceId = opts.traceId ?? newAiTraceId()
    /*
     * Remembered before the handle exists, like the hosted job (27.2.4): a
     * reload one second from now must be able to find this prompt in the
     * engine's history. The client id is the token — it is what ComfyUI
     * addresses this prompt's events to.
     */
    rememberAiJob({
      providerId: LOCAL_ID,
      jobId: promptId,
      traceId,
      ticket: clientId,
      actionId: req.actionId,
      projectId: req.projectId,
      params: req.params,
      state: 'queued',
      submittedAt,
      deadlineAt: submittedAt + action.deadlineMs,
    })
    return new ComfyJob(
      promptId,
      endpoint,
      { outputNode: graph.outputNode, seed: graph.seed },
      req.actionId,
      // The trace the record was written under, so the handle and the record agree.
      { ...opts, traceId },
      clientId,
    )
  },

  /**
   * Follow a job a previous page load queued here (27.2.4) — through the
   * engine's history and queue, never by queuing it again.
   *
   * Declines a record another provider wrote, and one with no client id to
   * listen on. The output node is the catalogue's for the action; the seed is
   * known only when the caller chose one, because a seed the graph invented
   * lived in the page that was reloaded.
   */
  reattach(record, opts = {}) {
    if (record.providerId !== LOCAL_ID || !record.token) return null
    const params = record.params ?? {}
    let outputNode: string
    let seed: number | undefined
    try {
      const graph = resolveGraph(record.actionId, params, AI_ACTIONS[record.actionId].inputs)
      outputNode = graph.outputNode
      seed = Number.isInteger(params.seed) ? graph.seed : undefined
    } catch {
      // No graph for it in this build: nothing to collect from, said as such.
      forgetAiJob(record.jobId)
      return null
    }
    return new ComfyJob(
      record.jobId,
      localEndpoint(),
      { outputNode, seed },
      record.actionId,
      opts,
      record.token,
      record,
    )
  },
}


/** The sentence for each way a local instance can be unusable. */
export function localFailureDetail(
  state: string,
  endpoint: string,
  missing: readonly string[] = [],
): string {
  switch (state) {
    case 'cors':
      return `ComfyUI is running at ${endpoint} but will not accept requests from this page. Start it with --enable-cors-header.`
    case 'not-comfy':
      return `Something is answering at ${endpoint}, but it is not a ComfyUI.`
    case 'incapable':
      return missing.length > 0
        ? `That ComfyUI is missing nodes or model files this build needs: ${missing.slice(0, 5).join(', ')}. Model files are matched by name only — their contents cannot be checked from here.`
        : 'That ComfyUI cannot run any of the actions this build knows about.'
    default:
      return `Nothing answered at ${endpoint}. Check that ComfyUI is running — and, on an HTTPS page, that this browser allows requests to a local address.`
  }
}

/* ---------------- talking to ComfyUI ---------------- */

/**
 * Take one prompt off the engine, and nothing else (#599).
 *
 * Pending: deleted from the queue, so it never runs. Running: interrupted by
 * id, which a ComfyUI that predates the id still honours safely — it is ours
 * that is running. In neither: it finished or never existed, and there is
 * nothing to stop. Best-effort throughout, because the socket and the history
 * are the authority on what happened next.
 */
async function cancelPrompt(endpoint: string, promptId: string): Promise<void> {
  try {
    const place = await comfyQueuePlace(endpoint, promptId)
    if (place === 'pending') {
      await fetch(`${endpoint}/queue`, {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ delete: [promptId] }),
      })
    } else if (place === 'running') {
      await fetch(`${endpoint}/interrupt`, {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt_id: promptId }),
      })
    }
  } catch {
    // An engine that does not answer has nothing of ours running on it that
    // this page can stop; the job is still reported as cancelled.
  }
}

async function queuePrompt(
  endpoint: string,
  prompt: unknown,
  clientId: string,
): Promise<string> {
  let res: Response
  try {
    res = await fetch(`${endpoint}/prompt`, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, client_id: clientId }),
    })
  } catch (err) {
    throw new AiJobError(
      'network-lost',
      err instanceof Error ? err.message : 'ComfyUI did not answer.',
    )
  }
  if (!res.ok) {
    // ComfyUI answers a rejected graph with the node that rejected it, which
    // is the most useful sentence available and better than the status code.
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null
    throw new AiJobError(
      'invalid-parameters',
      body?.error?.message ?? `ComfyUI refused the graph (HTTP ${res.status}).`,
    )
  }
  const body = (await res.json()) as { prompt_id?: unknown }
  if (typeof body.prompt_id !== 'string' || !body.prompt_id) {
    throw new AiJobError('upstream-error', 'ComfyUI accepted the graph without returning an id.')
  }
  return body.prompt_id
}

async function uploadImage(endpoint: string, filename: string, blob: Blob): Promise<void> {
  const form = new FormData()
  form.append('image', blob, filename)
  form.append('overwrite', 'true')
  const res = await fetch(`${endpoint}/upload/image`, {
    method: 'POST',
    cache: 'no-store',
    body: form,
  }).catch(() => null)
  if (!res || !res.ok) {
    throw new AiJobError('upstream-error', `ComfyUI would not accept the input image ${filename}.`)
  }
}

/**
 * The finished images, off the node the map named as the output.
 *
 * Narrowed to that one node on purpose: an action promises one result, and a
 * graph that happens to save a debugging frame elsewhere must not turn into a
 * two-image answer the catalogue never described.
 */
async function collectOutputs(
  endpoint: string,
  promptId: string,
  outputNode: string,
): Promise<{ kind: 'image'; url: string }[]> {
  const images = await historyImages(endpoint, promptId, outputNode)
  return images.map((image) => ({ kind: 'image' as const, url: image.url }))
}

/**
 * A ComfyUI exception, in the taxonomy's terms.
 *
 * Only two shapes are worth recognising — a missing model is a setup problem
 * the user can fix, and everything else is the graph failing. Guessing more
 * finely from a Python traceback would produce confident wrong answers, the
 * same conclusion `mapJobError` reached on the hosted side.
 */
function failureOf(message: string): AiFailureReason {
  const lower = message.toLowerCase()
  if (
    lower.includes('checkpoint') ||
    lower.includes('not found') ||
    lower.includes('no such file')
  ) {
    return 'model-missing'
  }
  return 'upstream-error'
}

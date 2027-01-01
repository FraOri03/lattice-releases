import { authService } from '@/lib/auth/AuthService'
import { nid } from '@/lib/id'
import { NotAuthenticatedError, sessionClient } from '@/lib/auth/sessionClient'
import { hasHostedAiBackend } from '@/lib/env'
import { AI_ACTIONS, actionsInFamily, familyOf, invalidParams, type AiActionId } from './actions.js'
import {
  AiJobError,
  type AiBackendProvider,
  type AiCapabilities,
  type AiJobHandle,
  type AiSubmitOptions,
  type AiSubmitRequest,
} from './AiBackendProvider.js'
import { byokKey } from './byok.js'
import { immediateJob } from './immediateJob.js'
import type { AiJobResult } from './jobModel.js'
import {
  AI_CAPABILITIES_URL,
  AI_LANGUAGE_URL,
  aiErrorOf,
  type AiCapabilitiesResponse,
  type AiLanguageResponse,
} from './protocol.js'
import { readStructured } from './structured.js'
import { fitContext, type AiVendor } from './tokens.js'

/**
 * The language half of the seam (Phase 21.8, #281) — the fourth and fifth
 * implementations after hosted, local and disabled.
 *
 * They talk to `/api/ai/language` and to nothing else. There is no vendor
 * hostname in this file, no model id and no key that belongs to Lattice: the
 * browser names an action, the endpoint decides which vendor and which model
 * that means, and the answer never comes back as an address. That is the
 * same trust boundary `RunPodAiProvider` keeps, for the same reason —
 * anything `VITE_`-prefixed is compiled into the public bundle.
 *
 * ## One job model, not two
 *
 * A language completion has nowhere to run that outlives the request, so
 * there is no id to poll and no queue to sit in. {@link immediateJob} is the
 * seam's existing answer for a backend that simply *answers* — Photo mode's
 * set designer has used it since 21.0 — and it gives these providers the
 * same states, the same abort, the same deadline and the same failure
 * taxonomy as a job that queues for a minute.
 *
 * Streaming rides inside that: the partial text is emitted as progress on
 * the snapshot, and the job settles when the stream ends. What streams is
 * the *bytes*, not the job.
 *
 * ## BYOK is relayed, never held
 *
 * A key the user pasted is read from the vault and sent with the request, to
 * be used once and dropped. Neither vendor is called from the browser: both
 * warn against it in their own documentation, and Anthropic requires an
 * explicit opt-in header before it will serve a browser origin at all —
 * wording it as a warning about key exposure. That is an answer worth
 * reading rather than an obstacle to route around.
 */

const requireGoogleToken = () => authService.getAccessToken()

/** How long a capabilities answer is trusted — the hosted provider's figure. */
const CAPABILITIES_TTL_MS = 5 * 60_000

let cachedCapabilities: { readonly at: number; readonly value: AiCapabilitiesResponse | null } | null =
  null

/**
 * The deployment's capabilities answer, shared by both language providers.
 *
 * `null` when the endpoint answered with something other than a capability
 * list, which is "not configured" — and `network-lost` when it could not be
 * asked at all, which is not the same thing and must not hide the feature
 * behind one flaky minute.
 */
async function languageCapabilities(): Promise<AiCapabilitiesResponse | null | 'network-lost'> {
  if (cachedCapabilities && Date.now() - cachedCapabilities.at < CAPABILITIES_TTL_MS) {
    return cachedCapabilities.value
  }
  let value: AiCapabilitiesResponse | null
  try {
    // No cookie (27.2.6): the endpoint is unauthenticated on purpose, and the
    // question "what does this deployment run" carries no content and no identity.
    const res = await fetch(AI_CAPABILITIES_URL, {
      credentials: 'omit',
      headers: { Accept: 'application/json' },
    })
    value = res.ok ? ((await res.json()) as AiCapabilitiesResponse) : null
  } catch {
    return 'network-lost'
  }
  cachedCapabilities = { at: Date.now(), value }
  return value
}

/** Forget the cached capabilities answer — tests, and sign-out. */
export function resetLanguageCapabilitiesCache(): void {
  cachedCapabilities = null
}

/**
 * The deployment's last capabilities answer, if it is still fresh, and
 * `undefined` when there is none: "not asked yet", which is not an answer of
 * nothing. Nor is an error page — `null` in the cache — for the same reason as
 * the hosted provider's: one bad response must not hide the feature.
 * Synchronous, for placement (27.2.2).
 */
export function cachedRelayAnswer(): AiCapabilitiesResponse | undefined {
  if (!cachedCapabilities || Date.now() - cachedCapabilities.at >= CAPABILITIES_TTL_MS) return undefined
  return cachedCapabilities.value ?? undefined
}

/**
 * The language actions a relay offers this caller, from the deployment's
 * answer — one rule, read by `capabilities()` and by placement alike.
 *
 * A key of the user's own needs no deployment key, so with one every language
 * action is offered except those the operator withdrew: the relay is still
 * this deployment's, and its kill switch outranks the key, exactly as
 * `/api/ai/language` enforces it.
 */
export function relayActionsOf(
  answer: AiCapabilitiesResponse | null,
  ownKey: boolean,
): AiActionId[] {
  if (!answer || answer.disabled) return []
  const withdrawn = answer.withdrawnActions ?? []
  return ownKey
    ? actionsInFamily('language').filter((id) => !withdrawn.includes(id))
    : (answer.languageActions ?? []).filter((id) => familyOf(id) === 'language')
}

/** What a caller hands a language action beyond its parameters. */
export interface AiLanguageContext {
  /** The document text the action reads. Truncated to the catalogue's limit. */
  readonly context?: string
}

/**
 * A provider bound to one vendor, for the surface's benefit.
 *
 * Two instances rather than one "language" provider, because the seam's
 * `disclosure` names a *recipient*, and consent is filed against that name.
 * A single provider covering both vendors would ask the user to agree to
 * "some model vendor", which is not a question anybody can answer.
 *
 * Which of the two actually runs a given action is still the server's
 * decision. These describe destinations, not routes.
 */
class LanguageProvider implements AiBackendProvider {
  readonly requiresUpload = true

  /** The vendor's own id — `openai`, `anthropic` — and no longer the coarse `hosted`. */
  get id(): AiVendor {
    return this.vendor
  }

  constructor(
    readonly vendor: AiVendor,
    readonly label: string,
    private readonly vendorId: string,
  ) {}

  get disclosure() {
    return {
      destination: 'third-party' as const,
      /*
       * Who pays depends on whose key runs it, and the honest answer is the
       * one the user can act on: if they have pasted a key, it is theirs.
       * Read at access time rather than fixed at construction because a key
       * can be added while the panel is open.
       */
      cost: this.hasOwnKey() ? ('your-key' as const) : ('deployment' as const),
      vendor: this.vendorId,
    }
  }

  hasOwnKey(): boolean {
    return byokKey(this.vendor).length > 0
  }

  /**
   * The build-time prediction, on exactly the terms the GPU half uses.
   *
   * A language action runs through `/api/ai/language`, which needs the
   * deployment to have a vendor key — a fact only the server knows. So the
   * client predicts it the same way it predicts RunPod: from the build flag
   * that says this deployment has a server-side AI backend at all, or from a
   * key of the user's own, which needs no deployment credential.
   *
   * Saying yes without either would be the honest-default failure this phase
   * spent 21.0 removing: a button that looks live on a deployment where
   * nothing is configured, and fails only once it has been pressed.
   */
  canRun(action: AiActionId): boolean {
    if (familyOf(action) !== 'language') return false
    // the deployment has no key of Qwen's (47.11)
    return (hasHostedAiBackend && this.vendor !== 'qwen') || this.hasOwnKey()
  }

  /**
   * What the deployment can run right now.
   *
   * A runtime answer, like the GPU half's: a vendor withdrawn, a key removed
   * or the kill switch flipped changes it without a redeploy. It is asked of
   * `/api/ai/capabilities`, whose `languageActions` is the language half of the
   * answer — the half that endpoint left out until #598, when this method
   * answered `{ configured: true, actions: [] }` whatever was true. Both
   * language providers read the same list, because "which vendor runs what"
   * is routing and routing is not the browser's business.
   *
   * A key of the user's own needs no deployment key, so with one every
   * language action is offered except those the operator withdrew: the relay
   * is still this deployment's, and its kill switch outranks the key, exactly
   * as `/api/ai/language` enforces it.
   */
  async capabilities(): Promise<AiCapabilities> {
    const ownKey = this.hasOwnKey()
    if (!ownKey && (!hasHostedAiBackend || this.vendor === 'qwen')) {
      return { configured: false, actions: [], reason: 'not-configured' }
    }
    const answer = await languageCapabilities()
    if (answer === 'network-lost') return { configured: false, actions: [], reason: 'network-lost' }
    const actions = relayActionsOf(answer, ownKey)
    return actions.length > 0
      ? { configured: true, actions }
      : { configured: false, actions: [], reason: 'not-configured' }
  }

  async submit(req: AiSubmitRequest, opts: AiSubmitOptions = {}): Promise<AiJobHandle> {
    const action = AI_ACTIONS[req.actionId]
    if (!action || familyOf(req.actionId) !== 'language') {
      throw new AiJobError('invalid-parameters', `${req.actionId} is not a language action.`, opts.traceId)
    }
    const bad = invalidParams(req.actionId, req.params)
    if (bad.length > 0) {
      throw new AiJobError(
        'invalid-parameters',
        `Out of range or unknown for ${req.actionId}: ${bad.join(', ')}.`,
        opts.traceId,
      )
    }
    if (!opts.uploadConsent) {
      /*
       * The same rule the hosted provider enforces, and it matters more
       * here: what leaves is not an image the user picked but text they
       * wrote for another purpose entirely.
       */
      throw new AiJobError(
        'consent-required',
        'This action sends the text you selected to a model vendor, which needs explicit consent.',
        opts.traceId,
      )
    }

    const { text: context, truncated } = fitContext(
      req.actionId,
      (req as AiSubmitRequest & AiLanguageContext).context ?? '',
    )
    if (action.context?.required && !context.trim()) {
      throw new AiJobError(
        'invalid-parameters',
        `${req.actionId} needs some text to work on.`,
        opts.traceId,
      )
    }

    const jobId = nid('ailang')
    return immediateJob({
      jobId,
      actionId: req.actionId,
      deadlineMs: Math.min(opts.deadlineMs ?? action.deadlineMs, action.deadlineMs),
      opts,
      run: (signal) =>
        this.request({ req, context, truncated, jobId, opts, signal }),
    })
  }

  /**
   * One request, streamed where the action streams.
   *
   * `sessionClient.post` carries the session and the CSRF header exactly as
   * every other AI call does; what differs is that the response body is read
   * as a stream of frames rather than parsed as one JSON object.
   */
  private async request(args: {
    req: AiSubmitRequest
    context: string
    truncated: boolean
    jobId: string
    opts: AiSubmitOptions
    signal: AbortSignal
  }): Promise<Omit<AiJobResult, 'traceId'>> {
    const { req, context, jobId, opts, signal } = args
    const action = AI_ACTIONS[req.actionId]
    const ownKey = byokKey(this.vendor)

    let res: Response
    try {
      res = await sessionClient.post(
        AI_LANGUAGE_URL,
        {
          actionId: req.actionId,
          projectId: req.projectId,
          params: req.params,
          context,
          traceId: opts.traceId,
          // Relayed for this one request. The endpoint uses it and drops it.
          ...(ownKey ? { vendorKey: ownKey, vendor: this.vendor } : {}),
        },
        requireGoogleToken,
        { signal },
      )
    } catch (err) {
      if (err instanceof NotAuthenticatedError) {
        throw new AiJobError('unauthorized', 'Sign in — AI actions are run against an account.', opts.traceId)
      }
      throw new AiJobError(
        'network-lost',
        err instanceof Error ? err.message : 'The request never reached the server.',
        opts.traceId,
      )
    }
    if (!res.ok) throw await failureFrom(res, opts.traceId)

    const streamed = res.headers.get('content-type')?.includes('text/event-stream')
    const answer = streamed
      ? await this.readStream(res, opts)
      : ((await res.json()) as AiLanguageResponse)

    return this.resultOf(jobId, req.actionId, answer, action.schema !== undefined)
  }

  /** Read the SSE frames, emitting partial text as progress. */
  private async readStream(res: Response, opts: AiSubmitOptions): Promise<AiLanguageResponse> {
    const reader = res.body?.getReader()
    if (!reader) throw new AiJobError('upstream-error', 'The server sent no stream.', opts.traceId)
    const decoder = new TextDecoder()
    let buffer = ''
    let text = ''
    let answer: AiLanguageResponse | null = null

    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let cut = buffer.indexOf('\n\n')
      while (cut !== -1) {
        const line = buffer.slice(0, cut).trim()
        buffer = buffer.slice(cut + 2)
        cut = buffer.indexOf('\n\n')
        if (!line.startsWith('data:')) continue
        let frame: Record<string, unknown>
        try {
          frame = JSON.parse(line.slice(5).trim()) as Record<string, unknown>
        } catch {
          continue
        }
        if (frame.t === 'chunk' && typeof frame.text === 'string') {
          text += frame.text
          // Partial text as it arrives. `immediateJob` has no progress of its
          // own to report, so this is the whole of what "streaming" means to
          // a consumer: a snapshot that grows.
          opts.onStream?.(text)
        } else if (frame.t === 'done') {
          answer = {
            traceId: String(frame.traceId ?? ''),
            vendor: String(frame.vendor ?? this.vendor),
            text: typeof frame.text === 'string' ? frame.text : text,
            costUsd: typeof frame.costUsd === 'number' ? frame.costUsd : null,
            tokens: frame.tokens as AiLanguageResponse['tokens'],
          }
        } else if (frame.t === 'error') {
          throw new AiJobError(
            (frame.reason as AiJobError['failure']['reason']) ?? 'upstream-error',
            typeof frame.detail === 'string' ? frame.detail : 'The provider failed.',
            opts.traceId,
          )
        }
      }
    }

    if (!answer) {
      /*
       * The stream stopped without a `done` frame. Reported as a failure
       * rather than returned as text: a truncation displayed as a result is
       * the outcome this path exists to rule out, and the user has already
       * SEEN the partial answer — so the honest end is a label on it.
       */
      throw new AiJobError(
        'upstream-error',
        'The answer stopped before it finished. What is shown is incomplete.',
        opts.traceId,
      )
    }
    return answer
  }

  /**
   * Turn an answer into a job result.
   *
   * A structured action is validated AGAIN here, even though the endpoint
   * already did it. Two checks of one definition, which is what
   * `invalidParams` already does for parameters — and the client-side one is
   * the check that stands between a model's answer and a document on this
   * device.
   */
  private resultOf(
    jobId: string,
    actionId: AiActionId,
    answer: AiLanguageResponse,
    structured: boolean,
  ): Omit<AiJobResult, 'traceId'> {
    if (structured) {
      const value = answer.structured ?? readStructuredFromText(actionId, answer.text ?? '')
      return {
        jobId,
        actionId,
        outputs: [{ kind: 'text', value }],
        durationMs: 0,
      }
    }
    return {
      jobId,
      actionId,
      outputs: [{ kind: 'text', value: answer.text ?? '' }],
      durationMs: 0,
    }
  }
}

function readStructuredFromText(actionId: AiActionId, raw: string): Record<string, unknown> {
  const parsed = readStructured(actionId, raw)
  if (!parsed.ok) throw new AiJobError('upstream-error', parsed.detail)
  return parsed.value as Record<string, unknown>
}

async function failureFrom(res: Response, traceId?: string): Promise<AiJobError> {
  const body: unknown = await res.json().catch(() => null)
  const named = aiErrorOf(body)
  if (named) return new AiJobError(named.reason, named.error, named.traceId ?? traceId)
  if (res.status === 401 || res.status === 403) {
    return new AiJobError('unauthorized', 'The server refused the request.', traceId)
  }
  return new AiJobError('upstream-error', `The server answered ${res.status}.`, traceId)
}

/** OpenAI, reached only through `/api/ai/language`. */
export const OpenAiProvider: AiBackendProvider = new LanguageProvider(
  'openai',
  'OpenAI',
  'openai',
)

/** Anthropic, reached only through `/api/ai/language`. */
export const AnthropicProvider: AiBackendProvider = new LanguageProvider(
  'anthropic',
  'Anthropic',
  'anthropic',
)

/** Qwen, reached only through `/api/ai/language`, and only with the user's own key (47.11). */
export const QwenProvider: AiBackendProvider = new LanguageProvider('qwen', 'Alibaba Cloud', 'qwen')

/** All of them, in the order the registry asks them. */
export const LANGUAGE_PROVIDERS: readonly AiBackendProvider[] = [
  OpenAiProvider,
  AnthropicProvider,
  QwenProvider,
]

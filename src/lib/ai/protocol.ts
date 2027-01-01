import type { AiActionId, AiAssetKind } from './actions.js'
import type { AiBudgetScope } from './aiPermissions.js'
import type { ProjectAiPolicy } from '../infra/resources.js'
import type { AiFailureReason, AiJobOutput, AiJobState } from './jobModel.js'

/**
 * The wire contract between the browser and `/api/ai/*`.
 *
 * Shared VERBATIM by both sides, dependency-free, the same arrangement as
 * `src/lib/collab/acl.ts`. It exists so there is exactly one description of
 * each message: an endpoint and a client that each define their own idea of
 * a status payload will agree right up until one of them changes.
 *
 * Note what is NOT in here: no RunPod hostname, no endpoint id, no notion
 * of a GPU class as an address. The browser names an *action*; which
 * endpoint runs it is decided server-side from the catalogue and never
 * travels back. That is what makes the acceptance criterion "no RunPod
 * hostname, endpoint id or credential in the client bundle" checkable by
 * reading one file.
 *
 * {@link AiProviderCredential} is not an exception to that, and the
 * distinction is the whole reason it is safe. The criterion is about the
 * *deployment's* credential being compiled into a public bundle. What
 * travels in these two fields is a credential the user typed into their own
 * settings, for their own RunPod account, held in their own vault — it is
 * their input, the way a prompt is, and it can only ever satisfy the call
 * this request makes. It never picks an address: the hostname is still the
 * server's, the GPU class is still resolved from the catalogue, and a body
 * carrying neither field is the deployment path, unchanged.
 */

/** Where the endpoints live. Same-origin, so no configuration is needed. */
export const AI_SUBMIT_URL = '/api/ai/submit'
export const AI_STATUS_URL = '/api/ai/status'
export const AI_CANCEL_URL = '/api/ai/cancel'
export const AI_CAPABILITIES_URL = '/api/ai/capabilities'
export const AI_ESTIMATE_URL = '/api/ai/estimate'
export const AI_RECONCILE_URL = '/api/ai/reconcile'
export const AI_LANGUAGE_URL = '/api/ai/language'
/** A project's own AI policy (27.4.4): read by any member, written by `project.settings`. */
export const AI_POLICY_URL = '/api/ai/policy'
export const AI_POLICY_SET_URL = '/api/ai/policy-set'

/**
 * A binary input, inline — up to `MAX_INLINE_INPUT_BYTES`, which is the
 * function body's limit and not the action's. Untagged, so every input
 * written before references existed is still this one.
 */
export interface AiInlineInput {
  readonly transport?: 'inline'
  readonly kind: AiAssetKind
  readonly contentType: string
  /** Standard base64, no data-URL prefix. */
  readonly base64: string
}

/**
 * A binary input by reference to an object the project already stored
 * (27.3.4, #566): the bytes went straight to the deployment's bucket through
 * `/api/ai/storage-*`, and this names them.
 *
 * Every field is a claim the endpoint checks rather than trusts — the key
 * must be one of this project's inputs, and the digest, the size and the type
 * must be the ones the server verified when the upload completed. Only then
 * is the worker handed a URL to fetch it, valid no longer than the job's
 * deadline, and the worker checks the digest again before using a byte.
 */
export interface AiRefInput {
  readonly transport: 'ref'
  readonly kind: AiAssetKind
  /** `p/<projectId>/in/<sha256>`, as `objectKeys.ts` builds it. */
  readonly key: string
  readonly sha256: string
  readonly size: number
  readonly contentType: string
}

export type AiSubmitInput = AiInlineInput | AiRefInput

/**
 * A GPU credential of the caller's own, relayed for this request only.
 *
 * Both halves or neither. A RunPod key authenticates an account and an
 * endpoint id addresses a worker created inside it, so a key paired with the
 * deployment's endpoint ids is a 404 with extra steps — the endpoint refuses
 * a half-filled pair rather than falling back to the deployment's key, which
 * would silently put somebody else's job on our bill.
 *
 * Used once and dropped: never written to the database, never logged (the
 * redacting logger drops anything named like a key) and never echoed in a
 * response. `docs/architecture/ai.md` records why relaying beats holding it
 * encrypted on the server.
 */
export interface AiProviderCredential {
  /** The RunPod API key, from the user's own account. */
  readonly providerKey?: string
  /** The serverless endpoint id that key may address. */
  readonly providerEndpoint?: string
}

export interface AiSubmitBody extends AiProviderCredential {
  readonly actionId: AiActionId
  readonly projectId: string
  readonly params: Readonly<Record<string, number | string | boolean>>
  /** The caller's deadline. Clamped server-side to the action's own. */
  readonly deadlineMs: number
  /** In the order the action declares them, each inline or by reference. */
  readonly inputs?: readonly AiSubmitInput[]
  /**
   * A key the caller mints once per intended job (21.4).
   *
   * A retried POST — a flaky network, an impatient user, a client that
   * cannot tell a lost response from a lost request — must not become a
   * second paid job. The server records the key with the reservation and
   * returns the first job for any resubmission carrying the same one.
   *
   * Optional, because a caller that omits it is choosing to be charged for
   * its own retries rather than being silently protected by a key the
   * server invented (which could not be stable across requests anyway).
   */
  readonly idempotencyKey?: string
  /**
   * The correlation id, minted in the browser at the click (21.11).
   *
   * Optional on the wire and never optional in practice: the endpoint mints
   * one when it is missing, so a job is always traceable, and a caller that
   * sends its own gets the half of the story that starts before the
   * request. Validated against {@link AI_TRACE_PATTERN} server-side —
   * anything else is dropped rather than written into a log line.
   */
  readonly traceId?: string
  /** Only on a browser with no session — see `requireIdentity`. */
  readonly googleToken?: string
}

/** What `/api/ai/estimate` is asked. It runs nothing and spends nothing. */
export interface AiEstimateBody {
  readonly actionId: AiActionId
  readonly projectId: string
  readonly params?: Readonly<Record<string, number | string | boolean>>
  readonly googleToken?: string
}

/**
 * The authoritative answer to "what will this cost, and may I afford it".
 *
 * The estimate itself is the same pure function the browser runs
 * (`src/lib/ai/cost.ts`), which is the point: one price table, checked on
 * both sides, with nothing to drift. What only the server can answer is the
 * rest — what this principal has already spent, what the ceiling is, and
 * how many jobs they already have running.
 */
export interface AiEstimateResponse {
  readonly currency: 'USD'
  readonly gpuClass: 'light' | 'standard' | 'heavy' | null
  readonly amount: { readonly low: number; readonly high: number } | null
  readonly gpuSeconds: { readonly low: number; readonly high: number } | null
  /**
   * WHICH allowance the numbers below describe (21.7).
   *
   * Two ceilings are metered — the caller's own and the project's — and the
   * one reported is whichever has less room left, because that is the one
   * that will refuse. Saying which it is turns a number a user cannot act on
   * into one they can: "you have used your allowance" and "this project has
   * used its allowance" have different remedies and different people to
   * talk to. `none` when no ceiling is configured at all.
   */
  readonly scope: AiBudgetScope
  /** Spend in the current window, from the ledger. */
  readonly spentUsd: number
  /** The ceiling for this principal, or null when none is configured. */
  readonly ceilingUsd: number | null
  readonly remainingUsd: number | null
  readonly windowMs: number
  /** True when submitting this action now would be refused as over budget. */
  readonly wouldExceed: boolean
  readonly inFlight: number
  readonly maxInFlight: number
  /**
   * What a submission now would be refused with, when it would (27.4.4): the
   * taxonomy reason, and the counter or the policy rule by name —
   * `budget-deployment`, `rate-project`, `policy-hosted`… — so every refusal
   * the endpoint can make is one the surface can name before the button.
   */
  readonly refusal?: { readonly reason: AiFailureReason; readonly refusal: string }
}

export interface AiPolicyBody {
  readonly projectId: string
  /** Only for `/api/ai/policy-set`: the whole policy, replacing the stored one. */
  readonly policy?: ProjectAiPolicy
  readonly googleToken?: string
}

export interface AiPolicyResponse {
  /** The policy the endpoints enforce: the stored one, or the default. */
  readonly policy: ProjectAiPolicy
  /** Whether the caller may change it: a shared project, and `project.settings`. */
  readonly writable: boolean
}

export interface AiSubmitResponse {
  readonly jobId: string
  /**
   * The trace id this job is filed under — the caller's own when it sent a
   * usable one, otherwise the one the endpoint minted.
   *
   * Echoed rather than assumed, because those two cases are exactly the
   * ones a client would otherwise get wrong: a browser that went on
   * displaying an id the server rejected would be showing a user a lookup
   * that finds nothing.
   */
  readonly traceId: string
  /**
   * The capability that lets this browser ask about, and cancel, this job.
   *
   * Signed server-side and bound to the account it was issued to, which is
   * why `/api/ai/status` needs no job table to authorise a request. It is
   * stored in the vault next to the job id so a reload can reattach.
   */
  readonly ticket: string
  readonly state: AiJobState
  readonly submittedAt: number
  readonly deadlineAt: number
}

export interface AiJobRefBody extends AiProviderCredential {
  readonly jobId: string
  readonly ticket: string
  /**
   * The same correlation id the submission carried, so a poll and a cancel
   * land in the same story as the job they are about.
   *
   * It is not authorisation and is not treated as any: the ticket is what
   * proves this caller may ask, and a trace id is a label. Sending
   * somebody else's buys nothing but a confusing log line.
   */
  readonly traceId?: string
  readonly googleToken?: string
}

export interface AiStatusResponse {
  readonly state: AiJobState
  readonly progress?: number
  readonly queuePosition?: number
  /** A partial image the container emitted during sampling, if any. */
  readonly previewUrl?: string
  readonly outputs?: readonly AiJobOutput[]
  readonly executionMs?: number
  readonly seed?: number
  /** The manifest the worker resolved, by hash (27.2.3). */
  readonly manifestHash?: string
  /** Why the job waited, when the worker has said (27.4.2). */
  readonly coldStartCause?: 'queue' | 'worker-boot' | 'model-staging'
  /** `billed` is set when a worker that ran reported the failure, whatever its reason (#639). */
  readonly failure?: { readonly reason: AiFailureReason; readonly detail: string; readonly billed?: boolean }
}

export interface AiCapabilitiesResponse {
  /** The hosted GPU half is configured. `actions` is that half's list. */
  readonly configured: boolean
  readonly actions: readonly AiActionId[]
  readonly reason?: AiFailureReason
  /**
   * The placement facts only the deployment knows (27.2.2). Absent from an
   * answer written before the field existed, which reads as "inline only, no
   * storage" — the truth for every deployment until 27.3.
   */
  readonly placement?: AiPlacementCapabilities
  /**
   * Language actions this deployment can route on its own vendor keys, with
   * the kill switch applied (#598).
   *
   * A list of its own rather than more entries in `actions`, which the hosted
   * GPU provider reads as *its* catalogue — a summarise in there would be a
   * diffusion endpoint claiming to summarise. Absent from an answer written
   * before the field existed, which reads as "not known".
   */
  readonly languageActions?: readonly AiActionId[]
  /**
   * Actions an operator withdrew with `AI_DISABLED_ACTIONS`.
   *
   * Stated rather than only omitted, because one caller cannot infer it from
   * an omission: a user on their own vendor key, who needs no deployment key
   * and is still refused a withdrawn action.
   */
  readonly withdrawnActions?: readonly AiActionId[]
  /** `AI_DISABLED` is set: nothing runs on this deployment, on any key. */
  readonly disabled?: boolean
}

/**
 * What placement needs from the deployment, per action (27.2.2, #558).
 *
 * Advisory, and only ever that: `/api/ai/submit` re-runs `placeJob` on the
 * server's own facts, so an answer cached for a minute can explain a refusal
 * and never authorise spend.
 */
export interface AiPlacementCapabilities {
  /**
   * Inputs may travel as references to stored objects (27.3.4, #566): this
   * deployment has a bucket, configured and not switched off, and the ledger
   * that records what it holds.
   */
  readonly byReferenceInputs: boolean
  /** This deployment has object storage, configured and not switched off (27.3.1). */
  readonly storage: boolean
  /** `STORAGE_DISABLED` is set: storage withdrawn without a redeploy (27.3.1). */
  readonly storageDisabled?: true
  /** Per available action. */
  readonly actions: Readonly<Partial<Record<AiActionId, AiActionPlacement>>>
}

/** A model a parameter may be set to (41.5): an approved revision, as the registry names it. */
export interface AiModelChoice {
  /** `registryId@revision` — what the request sends. */
  readonly ref: string
  readonly name: string
  readonly licence: string
  readonly commercialUse: string
}

export interface AiActionPlacement {
  /** The largest input this action takes inline, in bytes — the transport's cap or the action's, whichever is lower. */
  readonly inlineInputCap: number
  /**
   * The model revisions the hosted worker has for it, as `registryId@revision`.
   * Absent until the registry exists (27.3.6, #568), which reads as "the
   * revisions the action's manifest pins" — the ones the worker image bakes in.
   */
  readonly models?: readonly string[]
  /** Per model parameter, what it may be set to right now (41.5). Absent for an action that chooses none. */
  readonly choices?: Readonly<Record<string, readonly AiModelChoice[]>>
}

/**
 * What `/api/ai/reconcile` is asked (21.11).
 *
 * Scoped to the caller by construction: there is no subject in the body,
 * because the only ledger anyone may reconcile is their own. That is what
 * keeps a cost-safety net from being an admin backdoor onto everybody's
 * spending.
 */
export interface AiReconcileBody {
  /** How far back to look. Clamped server-side. */
  readonly sinceMs?: number
  /**
   * Ask the provider about each open line rather than only reading the
   * ledger.
   *
   * Off by default because it costs one upstream request per open job. On,
   * it is what turns "this row looks stale" into "the backend says this
   * finished forty minutes ago".
   */
  readonly probe?: boolean
  readonly traceId?: string
  readonly googleToken?: string
}

/**
 * What `/api/ai/language` is asked (21.8).
 *
 * The browser names an **action** and hands over the text. It never names a
 * model, a vendor or a URL — those are resolved server-side from
 * `api/_lib/aiModels.ts`, and a body that carried one would be a caller
 * choosing what the deployment pays for. `vendor` below is not an exception:
 * it says which vendor the relayed key BELONGS to, and can only ever satisfy
 * a route, never redirect one.
 */
export interface AiLanguageBody {
  readonly actionId: AiActionId
  readonly projectId: string
  readonly params?: Readonly<Record<string, number | string | boolean>>
  /** The document text this action reads. Clamped to the action's declared limit. */
  readonly context?: string
  /**
   * A key of the user's own, relayed for this request only.
   *
   * Never stored: it is used for one call and dropped. See
   * `docs/architecture/ai.md` for why relaying beats holding it encrypted,
   * and why neither vendor here is called from the browser.
   */
  readonly vendorKey?: string
  /** Which vendor {@link vendorKey} belongs to. Satisfies a route, never picks one. */
  readonly vendor?: string
  readonly traceId?: string
  readonly googleToken?: string
}

/** What a non-streamed language answer looks like. */
export interface AiLanguageResponse {
  readonly traceId: string
  readonly vendor: string
  /** Present for prose actions. */
  readonly text?: string
  /** Present for `extract-structured`, already validated against the schema. */
  readonly structured?: Readonly<Record<string, unknown>>
  /** Null when the caller's own key paid for it — this deployment was not billed. */
  readonly costUsd: number | null
  readonly tokens?: { readonly input: number; readonly output: number; readonly cachedInput?: number }
}

/**
 * The error body every `/api/ai/*` endpoint answers with.
 *
 * `error` is English detail for a developer; `reason` is what the surface
 * branches on and localises. An endpoint that returned only a status code
 * would leave the client guessing whether retrying is sensible, which is
 * the one thing the taxonomy exists to answer.
 */
export interface AiErrorResponse {
  readonly error: string
  readonly reason: AiFailureReason
  /** For `unsupported-placement`: which placement refusal it was (27.2.2). */
  readonly refusal?: string
  /**
   * The trace id the refusal was filed under.
   *
   * Present on every refusal that got far enough to have one, which is
   * every refusal an endpoint issues. It is what makes "a failed job can be
   * inspected and its id copied" true for the failures that never became a
   * job at all — a submission refused over budget leaves no job id, and
   * without this it would leave the user nothing to quote.
   */
  readonly traceId?: string
}

/** Narrow an unknown response body to {@link AiErrorResponse}. */
export function aiErrorOf(body: unknown): AiErrorResponse | null {
  if (!body || typeof body !== 'object') return null
  const candidate = body as Record<string, unknown>
  if (typeof candidate.error !== 'string' || typeof candidate.reason !== 'string') return null
  return {
    error: candidate.error,
    reason: candidate.reason as AiFailureReason,
    ...(typeof candidate.traceId === 'string' ? { traceId: candidate.traceId } : {}),
    ...(typeof candidate.refusal === 'string' ? { refusal: candidate.refusal } : {}),
  }
}

/**
 * The HTTP status an endpoint answers with for a given failure.
 *
 * Kept beside the taxonomy rather than chosen per endpoint, so the same
 * failure never arrives as a 400 from one route and a 500 from another —
 * and so `sessionClient.post` can keep treating 401/403 as "re-probe the
 * session" without a special case for AI.
 */
export function httpStatusFor(reason: AiFailureReason): number {
  switch (reason) {
    case 'not-configured':
      return 501
    case 'unauthorized':
      return 403
    case 'consent-required':
    case 'invalid-parameters':
      return 400
    // 413 like `input-too-large`: both are "what you sent does not fit",
    // and the body is the thing that has to get smaller.
    case 'context-too-long':
      return 413
    /*
     * 424, and neither 401 nor 403 — which is the point.
     *
     * `sessionClient.post` treats BOTH of those as "the Lattice session died
     * under us" and re-probes. A rejected vendor credential is an
     * authorisation failure somewhere else entirely, and answering with
     * either would log somebody out of Lattice over a vendor's opinion of a
     * key they pasted. 424 Failed Dependency says what actually happened:
     * this request failed because something it depended on did.
     *
     * The `reason` in the body is what the client branches on either way —
     * which is why every error here carries one.
     */
    case 'key-rejected':
      return 424
    /*
     * 422 for both: the request was understood and refused on its content.
     * The status is the same because a caller's handling is the same — do
     * not retry this body — and the `reason` in the body is what says whose
     * refusal it was, which is the part a user is owed.
     */
    case 'content-filtered':
    case 'content-refused':
      return 422
    // 409: understood, and in conflict with what this deployment can do with it.
    case 'unsupported-placement':
      return 409
    case 'input-too-large':
      return 413
    // 422 like the content refusals: understood, and refused on what was sent.
    case 'input-mismatch':
      return 422
    // 409: in conflict with what this deployment holds — the object is not (or no longer) there.
    case 'input-unavailable':
      return 409
    /*
     * Both are "payment required", and the `reason` in the body is what
     * tells them apart — which is exactly why every error here carries one.
     * A status code that tried to distinguish the deployment's empty
     * account from a principal's own daily ceiling would be inventing a
     * code nobody else uses.
     */
    case 'no-credit':
    case 'over-budget':
      return 402
    /*
     * 507 for a storage quota (27.4.4): what this deployment may keep, or send,
     * for this project, account or all of it has no room. The `refusal` says
     * which, and the window or a removal is what makes room.
     */
    case 'over-quota':
      return 507
    /*
     * 409 like a placement refusal: understood, and in conflict with the
     * project's own rule. Never 403 — `sessionClient.post` reads 401 and 403
     * as a session that died, and would re-probe it over a setting.
     */
    case 'project-policy':
    case 'not-admitted':
      return 409
    case 'rate-limited':
    case 'too-many-running':
      return 429
    case 'no-capacity':
      return 503
    case 'model-missing':
    // 500 rather than 507: the caller asked the server for a job and the
    // server could not complete it. Insufficient Storage would be naming
    // the browser's disk in a status code about our endpoint.
    case 'result-lost':
      return 500
    // 410: it existed, and is gone. Never sent by an endpoint today — only a
    // local engine loses a run — and named so the map stays total.
    case 'run-lost':
      return 410
    // Never sent by an endpoint either: only a collector finds a result it could not bring in yet.
    case 'result-pending':
      return 503
    case 'timed-out':
      return 504
    default:
      return 502
  }
}

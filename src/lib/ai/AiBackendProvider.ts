import type { AiFailure, AiFailureReason } from './jobModel.js'
import { AI_FAILURES, failureBilled, stateForFailure } from './jobModel.js'
import type {
  ComputeCapabilities,
  ComputeDisclosure,
  ComputeInput,
  ComputeJob,
  ComputeJobHandle,
  ComputeProvider,
  ComputeSubmitOptions,
} from '../infra/compute.js'

/**
 * `AiBackendProvider` — the seam between the app and whatever actually runs
 * an AI action, and since 27.2.1 (#557) a **facade** over the provider-neutral
 * `ComputeProvider` contract in `src/lib/infra/compute.ts`.
 *
 * Shaped deliberately like `ConversionBackendProvider` (Phase 8), down to the
 * honestly-labelled implementations and the same guarantees around consent,
 * abort, timeout and size caps. That file already solved these problems once;
 * a second design for them would only be a second set of bugs.
 *
 * ## Why a facade and not a rename
 *
 * About thirty files import these names, and none of them has to change for
 * the contract to be the contract: every type below is the `Compute*` type
 * under its old name, and `AiBackendProvider` adds exactly one thing — `id`
 * narrowed to {@link AiProviderId}, the closed list of adapters this build
 * ships. The list lives here, beside the adapters, so the neutral contract
 * names none of them (`docs/architecture/infrastructure-audit.md` § 5.3, D1).
 *
 * ## The trust boundary, stated once
 *
 * Anything named `VITE_*` is compiled into the public bundle
 * (`docs/deploy-and-secrets.md`). So the hosted provider is written the way
 * `api/realtime/media-token.ts` taught: the browser asks our endpoint, the
 * endpoint verifies identity and authorisation, and only then uses the
 * secret. No hostname, endpoint id or key belonging to the GPU vendor exists
 * on this side of the seam.
 */

/**
 * Every adapter this build ships, by the identity the contract asks for.
 *
 * Closed, like the action catalogue, because a history row and a reattachment
 * record are filed against it, and an id that could be any string is an id
 * nothing can be asserted about. It replaced `local | hosted | disabled`,
 * which answered "where does it run" — the disclosure's question — and let
 * three different providers share the answer `hosted`.
 */
export const AI_PROVIDER_IDS = [
  'runpod',
  'comfyui-local',
  'openai',
  'anthropic',
  'qwen',
  'gemini',
  'offline-templates',
  'fake',
  'disabled',
] as const

export type AiProviderId = (typeof AI_PROVIDER_IDS)[number]

export function isAiProviderId(value: unknown): value is AiProviderId {
  return typeof value === 'string' && (AI_PROVIDER_IDS as readonly string[]).includes(value)
}

/** A binary input, carried inline — what every backend but the hosted one takes (27.3.4). */
export type AiBinaryInput = Extract<ComputeInput, { readonly blob: Blob }>

export type AiSubmitRequest = ComputeJob
export type AiSubmitOptions = ComputeSubmitOptions
export type AiJobHandle = ComputeJobHandle
/** Where the data goes and who pays. See `ComputeDisclosure`. */
export type AiDisclosure = ComputeDisclosure
/** What a backend says it can do, asked at runtime rather than assumed. */
export type AiCapabilities = ComputeCapabilities

export interface AiBackendProvider extends ComputeProvider {
  readonly id: AiProviderId
}

/* ---------------- errors ---------------- */

/**
 * The only error type that crosses the seam.
 *
 * It carries the machine-readable {@link AiFailure} as well as the message,
 * because the surface has to answer two questions — what happened, and is
 * retrying sensible — and a string can only answer the first.
 */
export class AiJobError extends Error {
  readonly failure: AiFailure
  /**
   * The correlation id this failure belongs to, when the thrower knew one.
   *
   * Optional because plenty of failures are thrown before a job exists — a
   * consent gate, an oversized input, a build with no backend compiled in —
   * and inventing an id for those would produce a lookup that finds
   * nothing. What matters is that a failure which DOES belong to a traced
   * attempt carries the id, so the sentence on screen and the ledger row
   * are the same story.
   */
  readonly traceId?: string

  constructor(
    reason: AiFailureReason,
    detail: string,
    traceId?: string,
    /** For `unsupported-placement`: which placement refusal (27.2.2). */
    refusal?: string,
    /** The server's answer when it says more than the reason does: a worker that ran (#639). */
    billed?: boolean,
  ) {
    super(detail)
    this.name = 'AiJobError'
    this.failure = {
      reason,
      detail,
      ...(refusal ? { refusal } : {}),
      ...(billed === undefined ? {} : { billed }),
    }
    this.traceId = traceId
  }

  /** Whether a caller may retry this without asking the user. */
  get retry() {
    return AI_FAILURES[this.failure.reason].retry
  }

  /** Whether GPU time may already have been paid for. */
  get billed(): boolean {
    return failureBilled(this.failure)
  }

  /** The terminal job state this error corresponds to. */
  get state() {
    return stateForFailure(this.failure.reason)
  }
}

/* ---------------- inputs ---------------- */

/**
 * The inputs as bytes, or a refusal by name.
 *
 * For a backend that takes its inputs inline — every backend but the hosted
 * one, which takes a reference since 27.3.4 (#566). A reference handed to one
 * of them is refused here rather than read: `input.blob` on a reference is
 * `undefined`, and a backend that uploaded `undefined` would fail somewhere
 * far less legible than this.
 */
export function inlineInputs(
  inputs: readonly ComputeInput[] | undefined,
  traceId?: string,
): AiBinaryInput[] {
  const out: AiBinaryInput[] = []
  for (const input of inputs ?? []) {
    if (input.transport === 'ref') {
      throw new AiJobError(
        'invalid-parameters',
        'This backend takes its inputs as bytes; an input passed by reference is not supported here.',
        traceId,
      )
    }
    out.push(input)
  }
  return out
}

/* ---------------- the honest default ---------------- */

export const AI_SETUP_NOTE =
  'No AI backend is configured for this deployment. A hosted one needs RUNPOD_API_KEY and an endpoint id ' +
  'set as server-side variables on Vercel (never VITE_-prefixed); a local one needs a ComfyUI reachable ' +
  'from this machine. Until one is set up, AI actions are unavailable and nothing is sent anywhere.'

export const DisabledAiProvider: AiBackendProvider = {
  id: 'disabled',
  label: 'AI backend not configured',
  requiresUpload: false,
  disclosure: { destination: 'device', cost: 'free' },
  canRun: () => false,
  capabilities: async () => ({
    configured: false,
    actions: [],
    reason: 'not-configured',
  }),
  submit: async () => {
    throw new AiJobError('not-configured', AI_SETUP_NOTE)
  },
}

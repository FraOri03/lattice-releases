import type { AiActionId } from '../ai/actions.js'
import type { ModelRevisionRef } from './modelRegistry.js'

/**
 * `ResourcePolicy` — the facts placement decides on and the limits a deployment
 * protects itself with (27.1.5, #556; placement is 27.2.2, #558; budgets and
 * quotas are 27.4.4, #574).
 *
 * **Types only.** Two halves of the specification's "Resource Manager", which
 * is not a module and does not become one: placement is a pure function over
 * {@link PlacementFacts}, shared verbatim with `/api/ai/submit` so the browser
 * predicts with the function the server re-checks with, and quotas are counted
 * by the store in the same atomic step as the reservation, the way
 * `ai_reserve_job` counts today's ceilings.
 *
 * ## The rule placement inherits
 *
 * **Nothing moves from free to paid, from a cheaper GPU class to a dearer one,
 * from one vendor to another, or from local storage to remote storage on its
 * own.** 21.6's rule, extended to bytes: a job whose inputs would have to be
 * uploaded to a bucket in order to run is a new way for data to leave, and
 * needs the same explicit choice as a purchase. {@link PlacementDecision}
 * carries `escalated: false` as a literal so a test can assert it on every
 * combination rather than trust it.
 *
 * ## Operational limits, never a plan
 *
 * No tier, no plan, no price. A quota here is how a deployment keeps a bill or a
 * bucket from running away; `off` is the only way to remove one, and an
 * unparseable value falls back to the default — never to no limit.
 */

/** What the user asked for. The preference `backendChoice.ts` already reads. */
export type PlacementPreference = 'auto' | 'local' | 'hosted' | 'off'

/**
 * What the local engine's probe said, or `unknown` before it has answered.
 *
 * The adapter's own states, renamed where they named the engine: the probe in
 * `src/lib/ai/comfy/health.ts` calls the third one `not-comfy`, and the
 * neutrality guard caught that word here on its first run (27.2.1).
 */
export type LocalEngineHealth =
  | 'ready'
  | 'absent'
  /** Something answered, and it is not the engine. */
  | 'not-recognised'
  | 'cors'
  | 'incapable'
  | 'unknown'

/**
 * Everything placement may know. Facts, not providers: nothing here can run
 * anything, and the same facts always place the same way — which is what lets
 * the browser predict with the function `/api/ai/submit` re-checks with
 * (`placeJob`, `src/lib/ai/placement.ts`, 27.2.2).
 */
export interface PlacementFacts {
  readonly actionId: AiActionId
  readonly preference: PlacementPreference
  /** The caller has ruled out anything that leaves the device. */
  readonly localOnly: boolean
  /** The user pointed Lattice at a local engine — the one fact that makes `auto` safe. */
  readonly localConfigured: boolean
  readonly localHealth: LocalEngineHealth
  /** Actions the local engine has the nodes and the model files for. */
  readonly localActions: readonly AiActionId[]
  /** GPU actions a hosted backend can run for this caller, kill switch applied. */
  readonly hostedActions: readonly AiActionId[]
  /** Language actions a relay can run for this caller, kill switch applied. */
  readonly languageActions: readonly AiActionId[]
  /** Recipients the user holds a key for, by provider id. */
  readonly ownKeys: readonly string[]
  readonly offline: boolean
  /** Sizes of the job's inputs, in the order the action declares them. Empty before a job exists. */
  readonly inputBytes: readonly number[]
  /** The inline cap the hosted transport carries. */
  readonly inlineInputCap: number
  /** The deployment takes inputs by reference (storage configured and not withdrawn, 27.3.4). */
  readonly byReferenceInputs: boolean
  /** The user has chosen to let this job's inputs be stored in the deployment's bucket. */
  readonly storageChosen: boolean
  /** Model revisions the job needs, and where each one is available (27.3.6). */
  readonly models: readonly {
    readonly ref: ModelRevisionRef
    readonly local: boolean
    readonly hosted: boolean
  }[]
}

/**
 * Why a job cannot be placed, by name — the missing capability rather than a
 * shrug (27.2.2). The job-level ones become an `unsupported-placement` failure
 * with this attached and a sentence in each language.
 *
 * Consent is not here on purpose: it is not a fact about where a job can run
 * but a question the surface asks before it runs, and the server never knows
 * the answer — a placement the browser and the endpoint must agree on cannot
 * depend on it.
 */
export type PlacementRefusal =
  | 'off'
  | 'offline'
  | 'local-unavailable'
  | 'local-incapable'
  | 'hosted-unavailable'
  | 'none-available'
  | 'input-too-large'
  /** It would run, but only by storing an input in the bucket, which the user has not chosen. */
  | 'storage-not-chosen'
  | 'model-unavailable'

/** How a job's inputs travel, once placed. */
export type InputTransport = 'none' | 'inline' | 'by-reference' | 'local-upload'

export type PlacementDecision =
  | {
      readonly kind: 'run'
      /** The `id` of the provider that will run it. */
      readonly providerId: string
      readonly transport: InputTransport
      /** The catalogue's class for the action, never a dearer one. Absent off the GPU. */
      readonly gpuClass?: 'light' | 'standard' | 'heavy'
      readonly escalated: false
    }
  | {
      readonly kind: 'refuse'
      readonly refusal: PlacementRefusal
      /** The fact that would have to change, for the sentence and the button. */
      readonly missing?: string
      /**
       * The provider that would have run it, when one would have — so a
       * surface can still say whose model is missing, or which backend needs
       * the network it does not have.
       */
      readonly providerId?: string
      readonly escalated: false
    }

/** A ceiling over a rolling window. `null` is "off", set deliberately. */
export interface WindowedCeiling {
  readonly limit: number | null
  readonly windowMs: number
}

/** The limits that protect the deployment as a whole (27.4.4). */
export interface DeploymentQuotas {
  readonly gpuUsd: WindowedCeiling
  readonly egressBytes: WindowedCeiling
  /** Stored bytes have no window: they are a level, not a rate. */
  readonly storedBytes: number | null
}

/** What one account or one project may store (27.4.4). */
export interface StorageQuota {
  readonly bytes: number | null
  readonly objects: number | null
}

/** A project's own AI policy, stored with the project and enforced server-side. */
export interface ProjectAiPolicy {
  /** `'all'` or the actions this project allows. */
  readonly actions: 'all' | readonly AiActionId[]
  readonly hostedAllowed: boolean
  readonly storageAllowed: boolean
}

export interface ResourcePolicy {
  readonly deployment: DeploymentQuotas
  readonly account: StorageQuota
  readonly project: StorageQuota
  readonly projectPolicy: ProjectAiPolicy
}

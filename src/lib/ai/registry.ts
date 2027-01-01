import { hasFakeAiBackend, hasHostedAiBackend } from '@/lib/env'
import { hasRunPodCredential } from './byok.js'
import {
  DisabledAiProvider,
  type AiBackendProvider,
  type AiJobHandle,
  type AiSubmitOptions,
} from './AiBackendProvider.js'
import type { AiActionId } from './actions.js'
import { activeAiJobs, reattachRecordOf, type PersistedAiJob } from './jobStore.js'
import { RunPodAiProvider, cachedHostedAnswer } from './RunPodAiProvider.js'
import { GeminiSetDesignProvider } from './providers/GeminiSetDesignProvider.js'
import { LocalComfyProvider } from './comfy/LocalComfyProvider.js'
import { FakeAiProvider } from './testing/FakeAiProvider.js'
import { cachedLocalHealth, type LocalHealth } from './comfy/health.js'
import {
  backendPreference,
  localEndpoint,
  localEndpointConfigured,
} from './localSettings.js'
import {
  chooseBackend,
  type AiBackendPreference,
  type BackendChoice,
} from './backendChoice.js'
import { OfflineSetDesignProvider } from './providers/OfflineSetDesignProvider.js'
import {
  AnthropicProvider,
  LANGUAGE_PROVIDERS,
  OpenAiProvider,
  QwenProvider,
  cachedRelayAnswer,
  relayActionsOf,
} from './LanguageAiProvider.js'
import { inlineInputCapOf, runsOnGpu } from './actions.js'
import { revisionsNeededBy } from './registrySeed.js'
import { refOf } from '../infra/modelReview.js'
import { gpuChoiceInputs, placeJob } from './placement.js'
import type { LocalEngineHealth, PlacementDecision, PlacementFacts } from '../infra/resources.js'

/**
 * Which backend runs which action, and how a reload finds its way back to a
 * job that is still going.
 *
 * The default is `DisabledAiProvider`, and that is the honest state rather
 * than a placeholder: Lattice is local-first and every backend is optional,
 * so a deployment with no AI configured says so and sends nothing anywhere.
 *
 * ## Who decides
 *
 * Not this file, since 27.2.2 (#558). The decision is `placeJob`
 * (`placement.ts`), a pure function over facts that `/api/ai/submit` runs too,
 * and the one rule that governs it is worth repeating here because this is
 * the file where it used to be possible to break it: **nothing ever moves from
 * a free engine to a paid one, from one class to a dearer one, or from local
 * storage to remote storage, without the user choosing it.** What is left here
 * is reading the facts off this browser — the preference, the probe, the keys
 * — and turning the provider id placement names into the adapter that has it.
 *
 * The order the old fall-through list encoded survives in `placement.ts` as
 * the order its branches are asked in: the GPU engines by preference, then a
 * model the user holds a key for, then the offline templates — which are the
 * answer when nothing else can run, never when something better can. And the
 * language providers are still the ones the surface DESCRIBES rather than
 * routes to: which vendor answers is `api/_lib/aiModels.ts`'s decision, and
 * placement only names the one whose disclosure — whose bill — this run is.
 */

/**
 * The adapter for a provider id placement named.
 *
 * Every id `placeJob` can answer with is listed, and anything else is the
 * disabled provider: an id this build has no adapter for is a backend that
 * cannot run here, which is the same thing said honestly.
 */
function providerById(id: string): AiBackendProvider {
  switch (id) {
    case 'runpod':
      return gpuProvider('hosted')
    case 'comfyui-local':
      return gpuProvider('local')
    case 'openai':
      return OpenAiProvider
    case 'anthropic':
      return AnthropicProvider
    case 'qwen':
      return QwenProvider
    case 'gemini':
      return GeminiSetDesignProvider
    case 'offline-templates':
      return OfflineSetDesignProvider
    default:
      return DisabledAiProvider
  }
}

/**
 * The two GPU engines, by the name the preference uses.
 *
 * `local` is loaded through a getter rather than imported at the top,
 * because it drags the workflow JSON and the graph resolver in with it and
 * a deployment with no local ComfyUI should not pay for that on a page load
 * that never asks. It is a synchronous getter because `canRun` is
 * synchronous by contract — the module is already in the AI chunk, so this
 * is a reference, not a fetch.
 */
function gpuProvider(kind: 'local' | 'hosted'): AiBackendProvider {
  // A dev build that asked for the fake gets it wherever a GPU engine would
  // have been used, so the surface can be worked on without a key or a card.
  // Ignored outside a dev build — see `hasFakeAiBackend`.
  if (hasFakeAiBackend) return developmentFake()
  return kind === 'hosted' ? RunPodAiProvider : LocalComfyProvider
}

/**
 * One fake for the whole page load, created on first use.
 *
 * The import is static and that is safe: `hasFakeAiBackend` folds to a
 * literal `false` in a production build — `import.meta.env.DEV` is replaced
 * at compile time — so the branch above is dead code and the module is
 * shaken out. `bundle.test.ts` asserts it never reaches the shipped bundle,
 * because "a fake backend that ships" is the one failure this must not have.
 */
let devFake: FakeAiProvider | null = null
function developmentFake(): AiBackendProvider {
  devFake ??= new FakeAiProvider({ label: 'Fake AI backend (development only)' })
  return devFake
}

/**
 * The answer for an action no GPU engine serves: none chosen, nothing
 * refused. Distinct from every other `none` here, which carries a reason.
 */
const NO_GPU_ENGINE: BackendChoice = { kind: 'none', escalated: false }

export interface ResolveAiOptions {
  /**
   * Only consider backends that send nothing off the device.
   *
   * What "use the offline templates" means today, and what a privacy
   * setting will mean later: a constraint on the resolution rather than a
   * named provider, so a caller never has to know which providers exist.
   */
  readonly localOnly?: boolean
  /** Override the stored preference — the settings row previewing a choice. */
  readonly preference?: AiBackendPreference
  /**
   * The user chose, for this job, to let an input too large to travel inline be
   * stored in the deployment's bucket (27.3.4). Absent is "not chosen", which
   * is what every question asked before a job exists means.
   */
  readonly storeInputs?: boolean
  /**
   * The sizes of a job's inputs, once there is a job (27.2.2).
   *
   * Absent for the question a surface asks before anything is chosen — which
   * backend would run this action — and present for the one the store asks
   * just before it sends: can THIS job run there, at this size.
   */
  readonly inputBytes?: readonly number[]
}

/**
 * Everything placement may know, read off this browser.
 *
 * Synchronous, like `canRun`: the probe's last answer, the stored keys, the
 * build's flags and the deployment's last capabilities answer, and nothing
 * fetched. Whether inputs may travel by reference is that answer's (27.3.4,
 * #566) — "not asked yet" reads as no, so a large input is refused rather than
 * stored on a guess. No model revision is withheld yet (the registry is
 * 27.3.6, #568; the local probe already folds a missing model file into the
 * actions it offers).
 */
export function placementFacts(action: AiActionId, opts: ResolveAiOptions = {}): PlacementFacts {
  const health = cachedLocalHealth(localEndpoint())
  return {
    actionId: action,
    preference: opts.preference ?? backendPreference(),
    localOnly: opts.localOnly === true,
    localConfigured: localEndpointConfigured(),
    localHealth: engineHealthOf(health),
    localActions: health?.actions ?? [],
    /*
     * The two lists hold this action or nothing: placement asks about no
     * other, and a surface resolving the whole catalogue asks once per action
     * already — listing all twelve each time would be a hundred and forty
     * storage reads to render one panel.
     */
    hostedActions: hostedOffers(action) ? [action] : [],
    languageActions: relayOffers(action) ? [action] : [],
    ownKeys: ownKeys(),
    /*
     * Never offline here, on purpose. The registry answers WHO would run it;
     * whether the network is there is asked at render time, from
     * `navigator.onLine`, by `availability.ts` — which offers the local
     * fallback where one exists, rather than this answer silently becoming
     * the templates whenever a train goes into a tunnel.
     */
    offline: false,
    inputBytes: opts.inputBytes ?? [],
    inlineInputCap: inlineInputCapOf(action),
    byReferenceInputs: deploymentTakesReferences(),
    storageChosen: opts.storeInputs === true,
    models: modelFactsFor(action),
  }
}

/**
 * Every revision a hosted run of `action` needs, and whether the deployment
 * last said its worker may run it (27.3.6). Not asked yet is "none withheld":
 * the endpoint asks the registry again at submission, so a prediction can
 * explain a refusal and never authorise one. A local engine has its own
 * files, and its probe already folds a missing one into the actions it offers.
 */
function modelFactsFor(action: AiActionId): PlacementFacts['models'] {
  const listed = cachedHostedAnswer()?.models[action]
  return revisionsNeededBy(action).map((ref) => ({
    ref,
    local: true,
    hosted: listed === undefined || listed.includes(refOf(ref)),
  }))
}

/**
 * Whether the hosted GPU backend offers this action to this caller.
 *
 * The build's prediction — a deployment backend, or a RunPod key of the
 * user's own — narrowed by the deployment's runtime answer when one is cached
 * (27.2.2). Narrowed, never widened: the answer can withdraw what the build
 * promised, so an action an operator switched off minutes ago is blocked
 * before it is pressed instead of refused after; it cannot conjure a backend
 * the build has no way to reach.
 */
function hostedOffers(action: AiActionId): boolean {
  if (!RunPodAiProvider.canRun(action)) return false
  const answered = cachedHostedAnswer()
  return answered === null || answered.actions.includes(action)
}

/** The same, for the language relays: the prediction, narrowed by the answer. */
function relayOffers(action: AiActionId): boolean {
  if (!LANGUAGE_PROVIDERS.some((p) => p.canRun(action))) return false
  const answer = cachedRelayAnswer()
  if (answer === undefined) return true
  const ownKey = LANGUAGE_PROVIDERS.some((p) => p.disclosure.cost === 'your-key')
  return relayActionsOf(answer, ownKey).includes(action)
}

/**
 * The deployment takes inputs by reference — it has a bucket, configured and
 * not switched off — by the last answer it gave (27.3.4). Never true on a
 * guess: no answer yet is no.
 */
export function deploymentTakesReferences(): boolean {
  return cachedHostedAnswer()?.byReferenceInputs === true
}

/**
 * The deployment has withdrawn this action, by the last answer it gave.
 *
 * What separates "a key of your own would run this" from "nothing would": a
 * withdrawn action is refused on every key, the caller's included, so the
 * surface must not send anybody to paste one.
 */
export function withdrawnByDeployment(action: AiActionId): boolean {
  const hosted = cachedHostedAnswer()
  const relay = cachedRelayAnswer()
  return (
    hosted?.disabled === true ||
    relay?.disabled === true ||
    hosted?.withdrawn.includes(action) === true ||
    relay?.withdrawnActions?.includes(action) === true
  )
}

/** Recipients this user holds a key of their own for, by provider id. */
function ownKeys(): string[] {
  const keys: string[] = LANGUAGE_PROVIDERS.filter((p) => p.disclosure.cost === 'your-key').map(
    (p) => p.id,
  )
  if (GeminiSetDesignProvider.canRun('design-set')) keys.push('gemini')
  if (hasRunPodCredential()) keys.push('runpod')
  return keys
}

/** The probe's answer in the contract's words — `unknown` before it has given one. */
function engineHealthOf(health: LocalHealth | null | undefined): LocalEngineHealth {
  if (!health) return 'unknown'
  return health.state === 'not-comfy' ? 'not-recognised' : health.state
}

/**
 * Where this action would run, or why it cannot — the decision itself.
 *
 * What `resolveAiProvider` turns into an adapter, exported for the surfaces
 * that need the refusal and not only the outcome (`availability.ts`), and for
 * the store, which asks again with the job's inputs before it sends.
 */
export function resolveAiPlacement(
  action: AiActionId,
  opts: ResolveAiOptions = {},
): PlacementDecision {
  return placeJob(placementFacts(action, opts))
}

/**
 * The provider that will run this action, or the disabled one.
 *
 * Asked per action rather than fixed per build, because the answer honestly
 * differs: `upscale` needs the hosted GPU backend, `design-set` is answered
 * by a language model or by templates, and which of those is available
 * changes the moment a user pastes a key — with no redeploy anywhere in
 * sight.
 */
export function resolveAiProvider(
  action: AiActionId,
  opts: ResolveAiOptions = {},
): AiBackendProvider {
  const placement = resolveAiPlacement(action, opts)
  if (placement.kind !== 'run') return DisabledAiProvider
  const provider = providerById(placement.providerId)
  /*
   * `localOnly` is a constraint on the resolution, not a provider: it is what
   * "use the offline version instead" means, and it must be able to veto an
   * adapter placement could not see through — the development fake, which
   * stands in for a GPU engine and uploads like the hosted one.
   */
  if (opts.localOnly && provider.requiresUpload) return DisabledAiProvider
  return provider
}

/**
 * Which GPU engine the preference lands on for this action, and why not when
 * it lands on none.
 *
 * Exported because the surface needs the *reason*, not only the outcome:
 * "your ComfyUI is not answering" and "this deployment has no hosted
 * backend" are the same `none` here and two different sentences on screen —
 * and one of them comes with a button that runs it on the paid engine,
 * which is how an escalation stays deliberate.
 *
 * ## It declines to have an opinion about the other actions
 *
 * Only some of the catalogue runs on a GPU at all. The set designer is
 * answered by a language model or by templates, and the language family by a
 * vendor through our own endpoint; no ComfyUI has a workflow for either, and
 * no RunPod endpoint is provisioned for them. Asked about one of those,
 * `chooseBackend` would still answer from the user's *global* facts — a
 * ComfyUI that is switched off, or one that is running and merely lacks a
 * node — and hand back `local-unavailable` or `local-incapable`.
 *
 * Those are true sentences about the wrong subject, and they do not stay
 * harmless: `availability.ts` ranks a local refusal above everything, so one
 * ComfyUI missing a node would report the offline set designer and every
 * summarise as blocked, and `hostedWouldHelp` would offer to run them on a
 * paid GPU that has no workflow for them either. So the question is not
 * asked, and `none` with no refusal is the honest answer: no GPU engine was
 * in this action's path to begin with.
 */
export function resolveBackendChoice(
  action: AiActionId,
  opts: ResolveAiOptions = {},
): BackendChoice {
  if (!runsOnGpu(action)) return NO_GPU_ENGINE
  // The same facts placement decided on, put the same way — one question.
  return chooseBackend(gpuChoiceInputs(placementFacts(action, opts)))
}

/**
 * The hosted GPU backend for this page load, or the disabled one.
 *
 * Distinct from {@link resolveAiProvider}: this is what owns *jobs* — the
 * things that queue, cost somebody money and survive a reload. Nothing else
 * in the registry has any.
 *
 * A key of the user's own counts, which is what makes a BYOK job reattachable
 * after a refresh. Evaluated once, at module load, and that is a deliberate
 * limit rather than an oversight: the only thing this constant decides is
 * whether a *previous* page load's jobs are picked up, and a key pasted after
 * boot cannot have submitted any. Submitting is `resolveAiProvider`'s path,
 * which asks again every time.
 */
export const aiBackend: AiBackendProvider =
  hasHostedAiBackend || hasRunPodCredential() ? RunPodAiProvider : DisabledAiProvider

/**
 * Reconnect to every job this account left running.
 *
 * Called once when the AI surface mounts. The vault holds the ids and the
 * tokens; the state comes from the backend, because a job that finished
 * while the tab was closed has to be collected rather than re-run — on the
 * hosted backend it has already been paid for, and on a local one the work
 * has already been done.
 *
 * Every provider that writes records reads its own back (27.2.4): the hosted
 * one through `/api/ai/status`, a local ComfyUI through its history and its
 * queue. A record no provider of this page can follow is left alone — a
 * hosted job on a page load that has no hosted backend is still closed by
 * its webhook.
 */
export function restoreAiJobs(opts: AiSubmitOptions = {}): RestoredAiJob[] {
  const restored: RestoredAiJob[] = []
  for (const job of activeAiJobs()) {
    const record = reattachRecordOf(job)
    const provider = reattachingProvider(record.providerId)
    // Through the contract rather than the adapter's own function (27.2.1):
    // the provider that wrote a record is the one that reads it back.
    const handle = provider?.reattach?.(record, opts)
    if (provider && handle) restored.push({ job, handle, provider })
  }
  return restored
}

/** The provider that wrote a record, if this page load has it. */
function reattachingProvider(providerId: string): AiBackendProvider | null {
  if (providerId === 'runpod') return aiBackend.id === 'runpod' ? aiBackend : null
  if (providerId === 'comfyui-local') return LocalComfyProvider
  return null
}

/**
 * A reattached job, paired with what the vault remembered about it.
 *
 * The handle alone is not enough. A job picked up after a reload still has
 * to file its result somewhere and still has to record what it was run
 * with, and neither is knowable from a handle — they are facts about the
 * submission, which happened on a page load that is gone.
 */
export interface RestoredAiJob {
  readonly handle: AiJobHandle
  readonly job: PersistedAiJob
  /**
   * The provider following it, whose disclosure the row shows — a local job
   * restored is still free. Optional for callers that predate 27.2.4, which
   * restored only hosted jobs.
   */
  readonly provider?: AiBackendProvider
}

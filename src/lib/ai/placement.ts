import { AI_ACTIONS, familyOf, type AiActionId } from './actions.js'
import { LANGUAGE_KEY_ACTIONS } from './languageKeys.js'
import {
  chooseBackend,
  type AiBackendRefusal,
  type BackendChoiceInputs,
} from './backendChoice.js'
import type { AiFailureReason } from './jobModel.js'
import type {
  InputTransport,
  PlacementDecision,
  PlacementFacts,
  PlacementRefusal,
} from '../infra/resources.js'

/**
 * Which backend runs a job — one pure function, and every combination it
 * cannot serve refused by name (27.2.2, #558).
 *
 * Before this the decision lived in two places: `backendChoice.ts` chose the
 * GPU engine from the preference and the local health, and `registry.ts` fell
 * through to a keyed vendor, the offline templates or the disabled default.
 * Phase 27 adds facts neither could take — whether an input is too large to
 * travel inline, whether the deployment can take it by reference, whether a
 * model revision is available where the job would run. They are all here, and
 * `placeJob` is **shared verbatim with `/api/ai/submit`**: the browser predicts
 * with the function the endpoint re-checks with, so a cached capabilities
 * answer can explain a refusal but never authorise spend.
 *
 * ## The rule, extended
 *
 * **Nothing moves from free to paid, from a cheaper GPU class to a dearer one,
 * from one vendor to another, or from local storage to remote storage, on its
 * own.** The first is `chooseBackend`'s and is delegated to it unchanged; the
 * class is the catalogue's and never chosen here; vendor routing is the
 * server's (`api/_lib/aiModels.ts`) and placement only says which recipient
 * the surface discloses; and storage is new — a job whose input would have to
 * be stored in the deployment's bucket in order to run is a new way for bytes
 * to leave, so it runs that way only when the user chose it, and is refused by
 * name when they did not. `escalated: false` is a literal on every decision so
 * `placement.test.ts` can assert the invariant over the whole fact space.
 *
 * ## What it does not decide
 *
 * Who may run it (the role, the sign-in) and whether the user has agreed to
 * send it to the recipient it names (consent) — those are about the caller,
 * not about where the job can run, and `availability.ts` asks them on top of
 * the placement. Consent in particular cannot be an input: it is asked of the
 * recipient placement chose, and a placement that routed around a missing
 * grant would be choosing a different recipient behind the user's back.
 */
export function placeJob(facts: PlacementFacts): PlacementDecision {
  const action = AI_ACTIONS[facts.actionId]
  if (!action) return refuse('none-available')

  if (familyOf(facts.actionId) === 'language') return placeLanguage(facts)
  if (action.gpuClass === undefined) return placeOffTheGpu(facts)

  /*
   * The GPU engines: the free-to-paid rule is `chooseBackend`'s, and it is not
   * restated here. A second statement of it would be a second place to break
   * it.
   */
  const choice = chooseBackend(gpuChoiceInputs(facts))
  if (choice.kind === 'none') return refuse(refusalOf(choice.refusal))

  /*
   * The action's own cap, wherever the job would run (27.3.4). It is what the
   * action takes, not what a transport carries — a local engine has no body
   * limit, and an upscale of a 60 MB plate still runs a worker out of memory.
   */
  const largest = facts.inputBytes.length > 0 ? Math.max(...facts.inputBytes) : 0
  const engine = choice.kind === 'local' ? 'comfyui-local' : 'runpod'
  if (largest > action.maxInputBytes) {
    return refuse('input-too-large', `${largest} bytes; ${action.id} takes at most ${action.maxInputBytes}`, engine)
  }

  if (choice.kind === 'local') {
    const model = facts.models.find((m) => !m.local)
    if (model) return refuse('model-unavailable', revisionOf(model.ref), 'comfyui-local')
    // A local engine is sent the file itself, through its own upload route —
    // never through the deployment, and never through the bucket.
    return run('comfyui-local', facts.inputBytes.length > 0 ? 'local-upload' : 'none')
  }

  // Hosted from here on.
  if (facts.offline) return refuse('offline', 'network', 'runpod')
  const model = facts.models.find((m) => !m.hosted)
  if (model) return refuse('model-unavailable', revisionOf(model.ref), 'runpod')

  const transport = hostedTransport(facts)
  if (typeof transport !== 'string') return transport
  return { ...run('runpod', transport), gpuClass: action.gpuClass }
}

/**
 * The facts `chooseBackend` takes, read off the placement facts.
 *
 * Exported so `registry.resolveBackendChoice` — the surface's view of the GPU
 * half, which it needs for the reason and for `hostedWouldHelp` — asks the
 * same question placement asks, in the same words, rather than a copy of it.
 */
export function gpuChoiceInputs(facts: PlacementFacts): BackendChoiceInputs {
  return {
    preference: facts.preference,
    localHealthy: facts.localHealth === 'ready',
    localCanRun: facts.localActions.includes(facts.actionId),
    // `localOnly` rules out anything that leaves the device, and hosted is that.
    hostedAvailable: !facts.localOnly && facts.hostedActions.includes(facts.actionId),
    localConfigured: facts.localConfigured,
  }
}

/**
 * How the inputs reach a hosted worker, or why they cannot.
 *
 * Inline while every input fits the transport's cap (the function body's 4.5
 * MB, base64 included). Above it, only by reference — and only when the
 * deployment can take one AND the user chose to store the input there. The
 * action's own cap was asked before this, so a reference is never a way round it.
 */
function hostedTransport(facts: PlacementFacts): InputTransport | PlacementDecision {
  if (facts.inputBytes.length === 0) return 'none'
  const largest = Math.max(...facts.inputBytes)
  if (largest <= facts.inlineInputCap) return 'inline'
  if (!facts.byReferenceInputs) {
    return refuse('input-too-large', `${largest} bytes, inline cap ${facts.inlineInputCap}`, 'runpod')
  }
  if (!facts.storageChosen) return refuse('storage-not-chosen', 'storage', 'runpod')
  return 'by-reference'
}

/**
 * The language family: a relay through our own endpoint, or nothing.
 *
 * There is no local engine for text, so `localOnly` refuses outright rather
 * than falling through to a provider that would send the document anyway. Of
 * the relays, the one the user holds a key for is the one disclosed — their key
 * means their bill: first a key meant for this action, then any. The
 * deployment's routing decides which vendor actually answers.
 */
function placeLanguage(facts: PlacementFacts): PlacementDecision {
  // `off` is every family's, not only the GPU's (#613): no model runs.
  if (facts.preference === 'off') return refuse('off')
  if (facts.localOnly) return refuse('none-available', 'a local engine for text')
  /*
   * Whoever's key it carries, the relay is this deployment's, so an action it
   * withdrew stays withdrawn on the user's own key (#598) — `languageActions`
   * already says what a relay offers THIS caller, key included.
   */
  if (!facts.languageActions.includes(facts.actionId)) return refuse('none-available')
  const held = LANGUAGE_VENDORS.filter((id) => facts.ownKeys.includes(id))
  const meant = held.find((id) => (LANGUAGE_KEY_ACTIONS[id] as readonly AiActionId[]).includes(facts.actionId))
  const vendor = meant ?? held[0] ?? LANGUAGE_VENDORS[0]
  if (facts.offline) return refuse('offline', 'network', vendor)
  return run(vendor, 'none')
}

/** The relays, in the order a key of the user's own is looked for. */
const LANGUAGE_VENDORS = ['openai', 'anthropic', 'qwen'] as const

/**
 * Work that needs no GPU and is not text: the set designer.
 *
 * A model reached with the user's own key when there is one and the caller has
 * not ruled out leaving the device; the offline templates otherwise. Moving
 * from the first to the second is moving from a bill to nothing, which is the
 * one direction that needs nobody's choice.
 *
 * `off` rules the model out and not the templates (#613): "no AI runs" is a
 * promise about models, and templates are not one — they send nothing, bill
 * nothing and answer the same way every time. The engine hint says so.
 */
function placeOffTheGpu(facts: PlacementFacts): PlacementDecision {
  if (!facts.localOnly && facts.preference !== 'off' && facts.ownKeys.includes('gemini')) {
    return facts.offline ? refuse('offline', 'network', 'gemini') : run('gemini', 'none')
  }
  if (facts.actionId === 'design-set') return run('offline-templates', 'none')
  return refuse('none-available')
}

function refusalOf(refusal: AiBackendRefusal | undefined): PlacementRefusal {
  switch (refusal) {
    case 'off':
    case 'local-unavailable':
    case 'local-incapable':
    case 'hosted-unavailable':
    case 'none-available':
      return refusal
    default:
      return 'none-available'
  }
}

function revisionOf(ref: { readonly registryId: string; readonly revision: string }): string {
  return `${ref.registryId}@${ref.revision}`
}

function run(
  providerId: string,
  transport: InputTransport,
): Extract<PlacementDecision, { kind: 'run' }> {
  return { kind: 'run', providerId, transport, escalated: false }
}

function refuse(refusal: PlacementRefusal, missing?: string, providerId?: string): PlacementDecision {
  return {
    kind: 'refuse',
    refusal,
    ...(missing ? { missing } : {}),
    ...(providerId ? { providerId } : {}),
    escalated: false,
  }
}

/**
 * The placement refusals a surface shows per ACTION, before any job exists —
 * the others depend on a job's inputs and arrive as that job's failure.
 */
export const ACTION_LEVEL_REFUSALS: readonly PlacementRefusal[] = [
  'off',
  'local-unavailable',
  'local-incapable',
  'hosted-unavailable',
  'none-available',
  'offline',
  'model-unavailable',
]

/** The ones that only a job's inputs can produce. */
export const JOB_LEVEL_REFUSALS: readonly PlacementRefusal[] = [
  'input-too-large',
  'storage-not-chosen',
]

export function isJobLevelRefusal(refusal: PlacementRefusal): boolean {
  return JOB_LEVEL_REFUSALS.includes(refusal)
}

/** A refusal, as the failure a job — or a request for one — ends with. */
export interface PlacementFailure {
  readonly reason: AiFailureReason
  readonly detail: string
  /** Set for `unsupported-placement`: which refusal, for the sentence. */
  readonly refusal?: PlacementRefusal
}

/**
 * What a refusal means to whoever asked, in the taxonomy's words.
 *
 * Total over every refusal, and shared with `/api/ai/submit` like `placeJob`,
 * so the reason a browser files a refused job under and the reason the
 * endpoint answers with are one mapping. Two refusals already had a reason
 * before placement existed and keep it: nothing here runs the action is
 * `not-configured`, and an input above the transport's cap is
 * `input-too-large`. Every other one is `unsupported-placement` with the
 * refusal attached — nothing was sent, nothing billed, and what has to change
 * is named — and keeps its own sentence (`aiFailureSentence`).
 *
 * Not `network-lost` for `offline`, which would be a lie in the one place it
 * matters: that reason means the job may still be running and may have cost
 * money, and a job refused for want of a network never started.
 */
export function placementFailure(
  decision: Extract<PlacementDecision, { kind: 'refuse' }>,
): PlacementFailure {
  const { refusal, missing } = decision
  switch (refusal) {
    case 'input-too-large':
      return {
        reason: 'input-too-large',
        detail: `An input exceeds the upload limit${missing ? ` (${missing})` : ''}.`,
      }
    case 'storage-not-chosen':
      return {
        reason: 'unsupported-placement',
        refusal,
        detail:
          'An input is too large to send inline, and storing it on this deployment for the job has not been chosen.',
      }
    case 'model-unavailable':
      return {
        reason: 'unsupported-placement',
        refusal,
        detail: `The model ${missing ?? 'this action needs'} is not available where this job would run.`,
      }
    case 'offline':
      return { reason: 'unsupported-placement', refusal, detail: 'This job needs the network, and there is none.' }
    case 'off':
      return { reason: 'unsupported-placement', refusal, detail: 'AI is switched off in this browser’s settings.' }
    case 'local-unavailable':
      return { reason: 'unsupported-placement', refusal, detail: 'The local engine that was chosen is not answering.' }
    case 'local-incapable':
      return { reason: 'unsupported-placement', refusal, detail: 'The local engine cannot run this action.' }
    case 'hosted-unavailable':
      return { reason: 'not-configured', detail: 'This action is not available on this deployment right now.' }
    case 'none-available':
      return {
        reason: 'not-configured',
        detail: `Nothing here can run this action${missing ? ` without ${missing}` : ''}.`,
      }
  }
}

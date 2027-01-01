import {
  AI_ACTIONS,
  AI_ACTION_IDS,
  dataCarriedBy,
  defaultParams,
  runsOnGpu,
  type AiActionId,
  type AiDataCarried,
} from './actions.js'
import { hasHostedWorkflow } from './registrySeed.js'
import type { CollabRole } from '../../types/collab.js'
import { roleMayRunAi } from './aiPermissions.js'
import type { AiBackendProvider, AiDisclosure } from './AiBackendProvider.js'
import { byokProvidersFor, hasByokKey, type ByokProviderMeta } from './byok.js'
import { consentSubjectOf, hasConsent, type AiConsentSubject } from './consent.js'
import { estimateCost, type AiCostEstimate } from './cost.js'
import { outputLicenceFor, type AiOutputLicence } from './licensing.js'
import { safetyEnforcement, type AiSafetyEnforcement } from './safety.js'
import {
  deploymentTakesReferences,
  resolveAiPlacement,
  resolveAiProvider,
  resolveBackendChoice,
  withdrawnByDeployment,
} from './registry.js'
import type { BackendChoice } from './backendChoice.js'
import type { PlacementDecision, ProjectAiPolicy } from '../infra/resources.js'
import { policyRefusal } from './projectPolicy.js'
import { sessionClient } from '../auth/sessionClient.js'

/**
 * Why a button is not a button, said in one word the surface can translate.
 *
 * The list is closed because each entry owes the user a different sentence
 * AND a different next step. "AI is unavailable" is the message this file
 * exists to stop being shipped: *no backend on this deployment*, *you have
 * no key for the vendor that runs this*, *you are offline*, and *sign in
 * first* are four different problems with four different remedies, and
 * collapsing them is how a feature becomes a dead button.
 */
export type AiBlockedReason =
  /**
   * The user switched AI off (#613).
   *
   * First in the list and first in {@link blockedReason}, because it is the
   * one the user chose: reporting it as `not-configured` sent them to an
   * administrator about a setting of their own.
   */
  | 'off'
  /** Nothing on this deployment can run it, and no key would change that. */
  | 'not-configured'
  /**
   * A GPU action the hosted worker has no workflow for (`hasHostedWorkflow`),
   * and no engine here runs it either.
   *
   * Its own reason, and not `not-configured`, because no administrator can
   * change it and no key can: the worker image ships no model for it (for
   * `background-removal`, the licence review refused every one), and a RunPod
   * endpoint of the user's own runs the same image. Said before the button, so
   * the click that would have paid for a cold start ending in `model-missing`
   * is never offered.
   */
  | 'not-hosted'
  /**
   * The user asked for a local ComfyUI and it is not answering (21.6).
   *
   * Its own reason, and the fix is on the user's machine rather than on this
   * deployment — which is why it must not read as "AI is unavailable". The
   * surface offers the hosted backend as a BUTTON here, never as a fallback.
   */
  | 'local-unavailable'
  /** A local ComfyUI is there and lacks what this action needs. */
  | 'local-incapable'
  /** A vendor could run it on a key of the user's own, and there is none. */
  | 'no-key'
  /** The runner needs the network and this machine has none. */
  | 'offline'
  /** A deployment backend is configured; it authorises against an account. */
  | 'sign-in'
  /**
   * This role may not run AI in this project (21.7).
   *
   * Its own reason because the remedy is a person rather than a setting: no
   * key, no network and no backend are all things the user can go and fix,
   * and this one is a conversation with whoever owns the project. It is
   * predicted here so the control is visibly unavailable *before* it is
   * pressed — the endpoint refuses it again regardless, because a prediction
   * is not an enforcement.
   */
  | 'role'
  /**
   * The engine that would run it lacks the model revision it needs (27.2.2).
   *
   * Its own reason, and not `not-configured`, because something here WOULD
   * run the action — the revision is what is missing, and the remedy is
   * whoever curates the models (27.3.6) or another engine, never a key.
   */
  | 'model-unavailable'
  /**
   * The project's own AI policy does not allow this action (27.4.4).
   *
   * Like `role`, the remedy is a person — whoever may change the project's
   * settings — and like `role` it is predicted from the policy the endpoint
   * enforces, which refuses again regardless.
   */
  | 'policy-action'
  /** The project's AI policy keeps its AI work off hosted backends; a local engine may still run it. */
  | 'policy-hosted'
  /**
   * This account is not one the deployment pays AI for (40.2). Predicted from
   * the session's answer; the endpoint asks its own list again.
   */
  | 'not-admitted'

/**
 * Everything the surface needs to decide what to show for one action,
 * derived once rather than by five components each asking a different half
 * of the question.
 */
export interface AiActionAvailability {
  readonly actionId: AiActionId
  readonly provider: AiBackendProvider
  readonly disclosure: AiDisclosure
  /** Pressing the button now would start work. */
  readonly runnable: boolean
  readonly blocked: AiBlockedReason | null
  /** What the job carries off the device, derived from the action. */
  readonly carries: AiDataCarried
  /**
   * An input too large to travel inline would be stored in the deployment's
   * bucket for the job — if the user chooses that (27.3.4). Said before the
   * button, because "it is not kept once the job ends" stops being the whole
   * truth the moment an input is stored; the disclosure adds where it is kept
   * and for how long.
   */
  readonly storesLargeInputs: boolean
  /**
   * The result would wait in the deployment's bucket after the job (27.3.5), so
   * a collection that fails can be tried again — said before the button, with
   * how long it is kept.
   */
  readonly storesResults: boolean
  /** The recipient a grant is filed against, or null when nothing leaves. */
  readonly consent: AiConsentSubject | null
  /** A grant is required and has not been given. Not a block: the surface asks. */
  readonly needsConsent: boolean
  /** The labelled range, or null when no GPU time is billed. */
  readonly cost: AiCostEstimate | null
  /** A provider that sends nothing off the device could answer instead. */
  readonly localFallback: boolean
  /** Vendors whose key would unlock this action — what `no-key` points at. */
  readonly byok: readonly ByokProviderMeta[]
  /**
   * Which engine the preference landed on, and why not when it landed on
   * none (21.6).
   *
   * Carried alongside `blocked` rather than folded into it, because the
   * surface needs both halves: the reason to explain, and
   * {@link hostedWouldHelp} to decide whether to offer the paid engine as a
   * deliberate click.
   */
  readonly backend: BackendChoice
  /**
   * What the user may do with the result, before they ask for it (21.9).
   *
   * Resolved here rather than in the panel because it depends on the same
   * provider the disclosure came from — the answer for `text-to-image` is
   * genuinely different on a rented GPU, on the user's own ComfyUI and on a
   * vendor key, and a surface computing it from a second idea of "which
   * backend" is a surface that will one day quote the wrong licence.
   */
  readonly licence: AiOutputLicence
  /**
   * How strongly the content gate is enforced for this backend (21.9).
   *
   * Carried so the surface can say which of three true things applies rather
   * than one sentence that overstates the control on a machine the user
   * administers.
   */
  readonly safety: AiSafetyEnforcement
}

export interface AiAvailabilityContext {
  /** `navigator.onLine`, read once by the caller so a render is consistent. */
  readonly online: boolean
  /** A Google identity exists. The deployment backend authorises against one. */
  readonly signedIn: boolean
  /** The parameters the cost estimate is for; the catalogue's defaults if absent. */
  readonly params?: Readonly<Record<string, unknown>>
  /**
   * The caller's role in the active project (21.7).
   *
   * Absent means "not a shared project, or not known yet", and the
   * prediction is skipped rather than guessed — a solo project has no ACL to
   * consult, and refusing AI on one would be refusing the app's own default
   * shape. The endpoint is the authority in either case.
   */
  readonly role?: CollabRole | null
  /**
   * The active project's own AI policy, as the deployment last answered
   * (27.4.4). Absent means not known — signed out, or not asked yet — and the
   * prediction is skipped, exactly as for an absent role.
   */
  readonly policy?: ProjectAiPolicy | null
}

/**
 * What would happen if the user pressed this action's button right now.
 *
 * Reads storage (the consent record, the stored keys) and the registry, and
 * nothing else — no network, no React. The whole point is that the surface
 * can render an honest state on the first frame instead of discovering it
 * from a failed submission.
 */
export function aiAvailability(
  actionId: AiActionId,
  ctx: AiAvailabilityContext,
): AiActionAvailability {
  const provider = resolveAiProvider(actionId)
  const local = resolveAiProvider(actionId, { localOnly: true })
  const localFallback = local.id !== 'disabled' && local !== provider
  const consent = consentSubjectOf(provider)
  // A RunPod key unlocks only what the worker image has a workflow for.
  const byok = byokProvidersFor(actionId).filter((meta) => meta.id !== 'runpod' || hasHostedWorkflow(actionId))
  const params = ctx.params ?? defaultParams(actionId)

  const backend = resolveBackendChoice(actionId)
  const placement = resolveAiPlacement(actionId)
  const base = {
    actionId,
    provider,
    backend,
    disclosure: provider.disclosure,
    carries: dataCarriedBy(actionId),
    storesLargeInputs:
      provider.id === 'runpod' && AI_ACTIONS[actionId].inputs.length > 0 && deploymentTakesReferences(),
    storesResults:
      provider.id === 'runpod' && (AI_ACTIONS[actionId].maxOutputs ?? 0) > 0 && deploymentTakesReferences(),
    consent,
    needsConsent: consent !== null && !hasConsent(consent),
    cost: estimateCost(actionId, params),
    localFallback,
    byok,
    licence: outputLicenceFor(actionId, provider.disclosure),
    safety: safetyEnforcement(provider.disclosure),
  } as const

  const blocked = blockedReason(actionId, provider, ctx, byok, backend, placement)
  return { ...base, blocked, runnable: blocked === null }
}

/**
 * Would this role be allowed to run this action, on a project that has one?
 *
 * `billed` comes from the provider's disclosure: a job the deployment pays
 * for needs `spend` as well as `run`, and one answered on the user's own
 * machine needs only `run`. That is the distinction `aiPermissions.ts` keeps
 * as two booleans, and this is where it is used.
 */
function roleAllows(provider: AiBackendProvider, role: CollabRole | null | undefined): boolean {
  if (role === undefined || role === null) return true
  return roleMayRunAi(role, provider.disclosure.cost === 'deployment')
}

function blockedReason(
  actionId: AiActionId,
  provider: AiBackendProvider,
  ctx: AiAvailabilityContext,
  byok: readonly ByokProviderMeta[],
  backend: BackendChoice,
  placement: PlacementDecision,
): AiBlockedReason | null {
  // The user's own choice outranks every reason about the machine (#613).
  if (placement.kind === 'refuse' && placement.refusal === 'off') return 'off'
  /*
   * A local refusal outranks everything below it, because it is the one the
   * user can act on and the one that must not be papered over by a generic
   * "not configured" — that sentence would send somebody to an administrator
   * about a ComfyUI on their own desk.
   *
   * It can only be here for an action a GPU engine actually serves:
   * `resolveBackendChoice` refuses to have an opinion about the others, so
   * this never reports a missing ComfyUI node as the reason a summary or a
   * set of templates cannot run.
   */
  if (backend.refusal === 'local-unavailable') return 'local-unavailable'
  if (backend.refusal === 'local-incapable') return 'local-incapable'
  // An engine was found and the revision it needs was not (27.2.2): said as
  // that, because "nothing here runs this" would be untrue — something does.
  if (placement.kind === 'refuse' && placement.refusal === 'model-unavailable') {
    return 'model-unavailable'
  }
  if (provider.id === 'disabled') {
    // No hosted worker runs it, on any key: neither a key nor an administrator is the remedy.
    if (runsOnGpu(actionId) && !hasHostedWorkflow(actionId)) return 'not-hosted'
    /*
     * A vendor that would run it on the user's own key is a remedy the user
     * can actually act on, and it is a different sentence from "nobody here
     * runs this at all" — which is the one the deployment has to fix.
     *
     * Only a key they do not already hold is such a remedy, and only for an
     * action the deployment has not withdrawn (27.2.2): a withdrawn action is
     * refused on every key, so "add your own key" would send somebody to paste
     * one that changes nothing.
     */
    const keyWouldHelp = byok.some((meta) => !hasByokKey(meta.id)) && !withdrawnByDeployment(actionId)
    return keyWouldHelp ? 'no-key' : 'not-configured'
  }
  /*
   * Offline: refused with a sentence, never queued.
   *
   * The decision this phase owes, taken here. A generation is not a document
   * edit: the deadline is wall clock, the authorisation ticket expires, and
   * the bytes belong to a third party rather than to the vault. An outbox
   * would therefore hold work that is guaranteed to time out the moment it
   * is released, and it would hold someone's photograph while it waited. So
   * a run that needs the network says so, and where a local provider exists
   * (`localFallback`) the surface offers it instead — which is what Photo
   * mode's offline templates already are.
   */
  if (!ctx.online && provider.requiresUpload) return 'offline'
  // Only a backend the DEPLOYMENT runs authorises against a Lattice account.
  // A vendor reached with the user's own key does not care who is signed in.
  if (provider.disclosure.destination === 'deployment' && !ctx.signedIn) return 'sign-in'
  // The deployment's money, so the deployment's list (40.2). A key of the user's own is not its business.
  if (provider.disclosure.cost === 'deployment' && sessionClient.current()?.hostedAi === false) return 'not-admitted'
  /*
   * The role, last (21.7).
   *
   * Deliberately below the others: telling a viewer "your role may not run
   * this" about an action nothing on this deployment can run anyway would be
   * a true sentence about the wrong problem, and it would send them to the
   * project owner over something an administrator has to fix.
   */
  if (!roleAllows(provider, ctx.role)) return 'role'
  /*
   * The project's own policy, after the role (27.4.4): it narrows what a
   * role already allows, so a role that may not run anything is told that
   * first. Hosted is anything that leaves the device — the deployment's
   * backend, a relay, a vendor on a key of the user's own.
   */
  if (ctx.policy) {
    const ruled = policyRefusal(ctx.policy, {
      actionId,
      hosted: provider.disclosure.destination !== 'device',
      stores: false,
    })
    if (ruled === 'policy-action' || ruled === 'policy-hosted') return ruled
  }
  return null
}

/** Every action in the catalogue, resolved. Render order is the catalogue's. */
export function aiAvailabilityAll(ctx: AiAvailabilityContext): AiActionAvailability[] {
  return AI_ACTION_IDS.map((actionId) => aiAvailability(actionId, ctx))
}

/**
 * The one-line state of the whole surface.
 *
 * - `off` — the user switched AI off; only the offline templates answer (#613).
 * - `ready` — a deployment backend is running actions.
 * - `your-key` — nothing hosted here, but a vendor key of the user's own is.
 * - `on-device` — only providers that send nothing anywhere can answer.
 * - `unavailable` — nothing can run anything.
 *
 * Five states rather than a boolean because the middle ones are the ones a
 * local-first product is actually in most of the time, and calling either of
 * them "unavailable" would be a lie about a feature that works — and `off`
 * because "running on this device" is not what somebody who switched AI off
 * should be told is happening.
 */
export type AiSurfaceState = 'off' | 'ready' | 'your-key' | 'on-device' | 'unavailable'

export function aiSurfaceState(ctx: AiAvailabilityContext): AiSurfaceState {
  const all = aiAvailabilityAll(ctx)
  if (all.some((a) => a.blocked === 'off')) return 'off'
  const runnable = all.filter((a) => a.runnable)
  if (runnable.length === 0) return 'unavailable'
  if (runnable.some((a) => a.disclosure.cost === 'deployment')) return 'ready'
  if (runnable.some((a) => a.disclosure.cost === 'your-key')) return 'your-key'
  return 'on-device'
}

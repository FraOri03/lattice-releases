import { AI_ACTION_IDS, isAiActionId, type AiActionId } from './actions.js'
import type { ProjectAiPolicy } from '../infra/resources.js'

/**
 * A project's own AI policy (27.4.4, #574): which actions its members may
 * run, whether anything may run on a hosted backend, and whether anything of
 * the project's may be stored in the deployment's bucket. The per-project
 * switch `aiPermissions.ts` deferred, with a home.
 *
 * Pure and shared verbatim, like `aiPermissions.ts`: the browser predicts with
 * {@link policyRefusal} before the button is pressed, and every endpoint that
 * runs or stores something asks it again on the policy it read itself.
 *
 * ## Where it is kept
 *
 * On the server, by project id (`project_ai_policies`), because only the
 * server can enforce it: a policy in the project's own files would be a rule
 * its members could edit away. It is written by whoever may change the
 * project's settings (`project.settings` — the owner and admins), and only
 * for a project with a room: a project nobody else can open has nobody for a
 * policy to bind, and its one member can simply not press the button.
 *
 * ## What it binds
 *
 * - **Actions**: an action outside the list is refused wherever it would run,
 *   the local engine included — it is the project's rule, not the bill's.
 * - **Hosted**: anything this deployment runs or relays — its GPU backend, a
 *   relayed key of the member's own, the language relay. The local engine and
 *   the offline templates are not hosted.
 * - **Storage**: anything of the project's kept in the bucket — a job's input
 *   stored to travel by reference, an asset's remote copy, and a hosted job's
 *   result filed there (27.3.5), which comes back inline instead.
 *
 * No row is the default, which is what every project had before the policy
 * existed. A policy only ever narrows what the role matrix already allows.
 */

export const DEFAULT_PROJECT_AI_POLICY: ProjectAiPolicy = {
  actions: 'all',
  hostedAllowed: true,
  storageAllowed: true,
}

/** Which rule of the policy refused, so the sentence can say which. */
export type ProjectPolicyRule = 'policy-action' | 'policy-hosted' | 'policy-storage'

export const PROJECT_POLICY_RULES: readonly ProjectPolicyRule[] = ['policy-action', 'policy-hosted', 'policy-storage']

/** What is about to happen, as the policy reads it. */
export interface PolicyQuestion {
  /** The action, when one is being run. A storage-only question (an asset's copy) has none. */
  readonly actionId?: AiActionId
  /** It runs on, or is relayed through, something this deployment provides. */
  readonly hosted: boolean
  /** It keeps something of the project's in the deployment's bucket. */
  readonly stores: boolean
}

/** The first rule that refuses, in the order a reader can act on, or null. */
export function policyRefusal(policy: ProjectAiPolicy, question: PolicyQuestion): ProjectPolicyRule | null {
  if (question.actionId && policy.actions !== 'all' && !policy.actions.includes(question.actionId)) {
    return 'policy-action'
  }
  if (question.hosted && !policy.hostedAllowed) return 'policy-hosted'
  if (question.stores && !policy.storageAllowed) return 'policy-storage'
  return null
}

/** Whether a policy is the default one — what "no policy" stores as. */
export function isDefaultPolicy(policy: ProjectAiPolicy): boolean {
  return policy.actions === 'all' && policy.hostedAllowed && policy.storageAllowed
}

/**
 * A policy from a request body or a stored row, or null when it is not one.
 * Unknown action ids are refused rather than dropped: a policy that silently
 * lost an entry would allow less, or more, than its author chose.
 */
export function readProjectAiPolicy(raw: unknown): ProjectAiPolicy | null {
  if (!raw || typeof raw !== 'object') return null
  const candidate = raw as Record<string, unknown>
  if (typeof candidate.hostedAllowed !== 'boolean' || typeof candidate.storageAllowed !== 'boolean') return null
  let actions: ProjectAiPolicy['actions']
  if (candidate.actions === 'all') {
    actions = 'all'
  } else if (Array.isArray(candidate.actions) && candidate.actions.every(isAiActionId)) {
    // In catalogue order and without repeats, so two equal policies compare equal.
    const chosen = new Set<AiActionId>(candidate.actions)
    actions = AI_ACTION_IDS.filter((id) => chosen.has(id))
  } else {
    return null
  }
  return { actions, hostedAllowed: candidate.hostedAllowed, storageAllowed: candidate.storageAllowed }
}

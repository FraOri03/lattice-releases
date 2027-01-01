/**
 * Which engine runs an action, and the one rule that decides everything.
 *
 * **Nothing ever moves from free to paid without the user choosing it.**
 *
 * That is not a preference among several; it is the reason this file is
 * separate from the registry and pure enough to be exhausted by a test. A
 * fallback that quietly re-routes a job from a ComfyUI on the user's own
 * machine to a rented GPU is a bill they did not agree to, arriving through
 * a code path nobody looked at twice — and it is exactly the shape a
 * well-meaning `?? hostedProvider` takes.
 *
 * So `local` always refuses rather than escalating, and `auto` refuses as
 * soon as the user has told us they want local at all — see
 * {@link BackendChoiceInputs.localConfigured}, which is the one fact that
 * separates "their free engine is down" from "they never had one".
 *
 * Escalating in the *other* direction is always allowed: `auto` prefers
 * local over hosted, because that direction spends nothing and uploads
 * nothing.
 *
 * Pure and dependency-free so `backendChoice.test.ts` can walk every
 * combination of preference, local health and hosted availability and assert
 * the invariant directly rather than trusting it.
 */

/** What the user asked for, per account. */
export type AiBackendPreference = 'auto' | 'local' | 'hosted' | 'off'

export const AI_BACKEND_PREFERENCES: readonly AiBackendPreference[] = [
  'auto',
  'local',
  'hosted',
  'off',
]

export function isBackendPreference(value: unknown): value is AiBackendPreference {
  return (
    value === 'auto' || value === 'local' || value === 'hosted' || value === 'off'
  )
}

/** Which engine was chosen, or none. */
export type AiBackendKind = 'local' | 'hosted' | 'none'

/**
 * Why nothing was chosen. Each owes the user a different sentence and a
 * different next step, which is why it is a closed list rather than a
 * boolean — the same reasoning as `AiBlockedReason` in `availability.ts`.
 */
export type AiBackendRefusal =
  /** The user switched AI off. */
  | 'off'
  /** `local` was asked for and there is no healthy local instance. */
  | 'local-unavailable'
  /** A local instance is there, but it cannot run this particular action. */
  | 'local-incapable'
  /** `hosted` was asked for and this deployment has no hosted backend. */
  | 'hosted-unavailable'
  /** Neither engine exists. */
  | 'none-available'

export interface BackendChoiceInputs {
  readonly preference: AiBackendPreference
  /** A healthy local ComfyUI answered the probe. */
  readonly localHealthy: boolean
  /** That instance has what THIS action needs installed. */
  readonly localCanRun: boolean
  /** This deployment has a hosted backend, and it offers this action. */
  readonly hostedAvailable: boolean
  /**
   * The user has pointed Lattice at a local instance — they went and set the
   * endpoint.
   *
   * The whole of what makes `auto` safe AND usable. Touching that setting is
   * the act of saying *I want this to be free*, and from that moment `auto`
   * protects the choice: a ComfyUI that is merely switched off must not
   * become a purchase. Before it, the user has expressed nothing, there is
   * no free engine to be moved away from, and `auto` reaching a hosted
   * backend is not an escalation — it is the only engine in the room.
   *
   * Without this distinction `auto` had to pick one failure: bill a user who
   * set up a GPU to avoid paying, or report AI as unavailable on a
   * deployment that has it. Both are wrong, and the difference between them
   * is exactly one fact the user has already told us.
   */
  readonly localConfigured: boolean
}

export interface BackendChoice {
  readonly kind: AiBackendKind
  readonly refusal?: AiBackendRefusal
  /**
   * A paid engine was chosen while a free one the user had asked for was
   * merely unavailable.
   *
   * **Always false**, on every branch. It exists so the invariant has a name
   * a test can assert directly, rather than being a property somebody has to
   * notice is still true after editing the function.
   */
  readonly escalated: boolean
}

const chosen = (kind: AiBackendKind): BackendChoice => ({ kind, escalated: false })
const refused = (refusal: AiBackendRefusal): BackendChoice => ({
  kind: 'none',
  refusal,
  escalated: false,
})

/**
 * The whole decision, in one function with no I/O in it.
 *
 * Read the branches as a table: `off` never runs, `local` never reaches
 * hosted, `hosted` never reaches local, and `auto` prefers the free engine
 * and stops when it is not there.
 */
export function chooseBackend(inputs: BackendChoiceInputs): BackendChoice {
  const { preference, localHealthy, localCanRun, hostedAvailable, localConfigured } = inputs

  if (preference === 'off') return refused('off')

  if (preference === 'local') {
    if (!localHealthy) return refused('local-unavailable')
    if (!localCanRun) return refused('local-incapable')
    return chosen('local')
  }

  if (preference === 'hosted') {
    return hostedAvailable ? chosen('hosted') : refused('hosted-unavailable')
  }

  /*
   * `auto`, and the only branch where the rule could be broken.
   *
   * It prefers local, because local costs nothing and sends nothing. When
   * local cannot answer, what happens next depends on whether the user ever
   * asked for local at all:
   *
   *  - **They did** (`localConfigured`) — refuse. A user who set up a
   *    ComfyUI did so in order not to be billed, and a machine that is
   *    merely switched off must not become a purchase. Hosted stays
   *    reachable by choosing it, which the surface offers as a button.
   *  - **They did not** — there is no free engine to be moved away from, so
   *    using the one that exists is not an escalation from anything.
   */
  if (localHealthy && localCanRun) return chosen('local')
  if (localHealthy) {
    // Something IS there and cannot run this action. Escalating here would
    // be the same purchase, arriving through a subtler door.
    return localConfigured || !hostedAvailable
      ? refused('local-incapable')
      : chosen('hosted')
  }
  if (localConfigured) return refused('local-unavailable')
  if (hostedAvailable) return chosen('hosted')
  return refused('none-available')
}

/**
 * Whether the refusal is one the user can clear by choosing the paid engine.
 *
 * What the surface uses to offer "run it on the hosted backend instead" as a
 * BUTTON rather than doing it silently. The distinction is the whole issue:
 * the escalation is available, it is just never automatic.
 */
export function hostedWouldHelp(
  choice: BackendChoice,
  hostedAvailable: boolean,
): boolean {
  if (choice.kind !== 'none' || !hostedAvailable) return false
  return choice.refusal === 'local-unavailable' || choice.refusal === 'local-incapable'
}

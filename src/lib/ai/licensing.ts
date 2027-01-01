import { AI_ACTION_IDS, AI_ACTIONS, choosesAModel, familyOf, type AiActionId } from './actions.js'
import type { AiDisclosure } from './AiBackendProvider.js'
import type { ModelRevision } from '../infra/modelRegistry.js'
import { refOf } from '../infra/modelReview.js'
import { ACTION_WORKFLOWS, seedRevision } from './registrySeed.js'

/**
 * What a user may do with what an action produced (Phase 21.9, #269).
 *
 * 21.2 records each pinned model's licence in `comfy/pins.json`, next to its
 * hash, because they are the same question about the same file. That record
 * answers *what the licence is*. This file answers the question a user
 * actually has — **may I use this commercially?** — per action, before the
 * action runs, in one sentence.
 *
 * ## Why the sentence lives here and the licence lives in the registry
 *
 * `pins.json` is read by the container build and by nothing in the browser:
 * it is a 7 GB download manifest with a licence column. Since 27.3.6 (#568)
 * every licence is a field of a model revision in the registry, and this file
 * computes its per-action answer from the registry's revisions — the workflow
 * an action runs, and the models that workflow loads — instead of from a
 * hand table. `licensing.test.ts` still derives the truth from the workflows
 * and the pins and refuses to let them disagree, and `registrySeed.test.ts`
 * holds the registry to the pins: a model swapped in `pins.json` without a
 * revision for it is a failing test rather than a wrong sentence.
 *
 * ## The answer differs per backend, and saying it once would be wrong twice
 *
 *  - **hosted** — the deployment runs models this repository pinned and
 *    reviewed, so there is a real answer and we give it.
 *  - **local (21.6)** — the models are whatever the user installed on their
 *    own ComfyUI. We did not choose them, cannot see them and must not
 *    imply otherwise; the honest answer names the question rather than
 *    inventing an answer to it.
 *  - **third-party / BYOK (21.8)** — governed by the agreement between the
 *    user and that vendor. Lattice is not a party to it, and summarising
 *    somebody else's terms of service as though we could be held to the
 *    summary is exactly the footnote this issue exists to stop writing.
 *
 * ## The one obligation that travels with an image
 *
 * SDXL ships under CreativeML Open RAIL++-M. Commercial use is permitted,
 * and the use-based restrictions in Attachment A **travel with the output**:
 * a user who passes the image on has to pass them on too. That is a product
 * obligation rather than a footnote in a manifest, which is why
 * {@link AiOutputLicence.restrictionsTravel} is a field and
 * {@link attributionFor} can produce the notice that discharges it.
 */

/** What the licences behind an action allow, taken together. */
export type AiCommercialUse =
  /** Every artefact in the chain permits commercial use, unconditionally. */
  | 'allowed'
  /** Permitted, but conditions travel with the output. */
  | 'allowed-with-restrictions'
  /** At least one artefact forbids it. Nothing in this build ships here. */
  | 'not-allowed'
  /** Not ours to answer — a local model or a vendor's terms. */
  | 'unknown'

/**
 * Where the answer comes from. The surface picks its sentence from this
 * first, because "we reviewed this" and "we cannot see this" are different
 * kinds of claim before they are different answers.
 */
export type AiLicenceBasis =
  /** Models pinned and licence-reviewed in this repository. */
  | 'pinned'
  /** No licence-clear model could be pinned, so nothing hosted runs it. */
  | 'not-shipped'
  /** Whatever the user installed on their own ComfyUI. */
  | 'your-models'
  /**
   * Lattice's own code, with no model in the chain at all.
   *
   * The offline set designer is template code in this repository: it answers
   * `design-set` deterministically from the prompt without a model anywhere.
   * Its disclosure is `device` / `free`, identical to a local ComfyUI's, so
   * without this the surface would tell somebody their layout was made with
   * "the models you installed" — a sentence about models that do not exist.
   */
  | 'own-code'
  /** The user's own agreement with a model vendor. */
  | 'vendor-terms'

/** One artefact in the chain, and what it says. */
export interface AiLicenceRef {
  /** The file as `pins.json` names it — the join key the test checks. */
  readonly artefact: string
  readonly licence: string
  readonly url?: string
  readonly commercialUse: AiCommercialUse
  /** Its conditions bind whoever receives the output, not only the operator. */
  readonly restrictionsTravel?: boolean
  /** A notice must accompany the output itself. */
  readonly attributionRequired?: boolean
}

export interface AiOutputLicence {
  readonly actionId: AiActionId
  readonly basis: AiLicenceBasis
  /** The combined answer — the least permissive artefact in the chain. */
  readonly commercialUse: AiCommercialUse
  /** Empty for every basis but `pinned`, and empty rather than guessed. */
  readonly artefacts: readonly AiLicenceRef[]
  /** Conditions the recipient of the output is also bound by. */
  readonly restrictionsTravel: boolean
  /** A notice has to travel with the output. */
  readonly attributionRequired: boolean
  /** Who the terms are with, when they are somebody else's. */
  readonly vendor?: string
}

/* ---------------- the pinned artefacts, from the registry (27.3.6) ---------------- */

/**
 * A registry revision's licence, in the terms this file answers in.
 *
 * `restrictionsTravel` is the reason the field exists at all: SDXL's
 * Attachment A binds whoever the image is passed to, so an obligation that
 * stopped at the person who generated it would be one recorded and dropped.
 */
function licenceRefOf(revision: ModelRevision): AiLicenceRef {
  const { licence } = revision
  return {
    // The file the pins name: the join key `licensing.test.ts` checks.
    artefact: revision.fileName ?? refOf(revision),
    licence: licence.id,
    url: licence.url,
    commercialUse: licence.commercialUse === 'forbidden' ? 'not-allowed' : licence.commercialUse,
    ...(licence.restrictionsTravel ? { restrictionsTravel: true } : {}),
    ...(licence.attributionRequired ? { attributionRequired: true } : {}),
  }
}

/**
 * Action to the artefacts a hosted run of it loads: the models its workflow
 * revision loads, each with the licence its revision records. Derived from
 * the registry, which `registrySeed.test.ts` holds to the shipped workflows
 * and the pins — so a workflow that loads a model the registry does not name
 * fails a test instead of answering for fewer models than it runs.
 */
function pinnedArtefacts(actionId: AiActionId): readonly AiLicenceRef[] {
  const manifest = ACTION_WORKFLOWS[actionId]
  if (!manifest) return []
  return (seedRevision(manifest)?.loads ?? []).flatMap((ref) => {
    const revision = seedRevision(ref)
    return revision ? [licenceRefOf(revision)] : []
  })
}

/**
 * Actions the licence review refused to ship, and it refused for a reason.
 *
 * `background-removal` stays in the catalogue because the product still
 * intends it; no hosted backend runs it because the obvious model forbids
 * commercial use and the permissive alternative cannot be pinned. That is
 * the licence review changing the product rather than annotating it, and it
 * is worth saying to the user in those words instead of as a generic "not
 * available on this deployment".
 */
const NOT_SHIPPED: readonly AiActionId[] = ['background-removal']

/* ---------------- resolving it ---------------- */

const RANK: Readonly<Record<AiCommercialUse, number>> = {
  allowed: 0,
  'allowed-with-restrictions': 1,
  unknown: 2,
  'not-allowed': 3,
}

/**
 * The chain's answer is its least permissive link.
 *
 * `unknown` outranks `allowed-with-restrictions` deliberately: a condition
 * we can state is a better position than a licence nobody has read, and the
 * order has to make the surface say the more cautious of the two.
 */
function combine(refs: readonly AiLicenceRef[]): AiCommercialUse {
  let worst: AiCommercialUse = 'allowed'
  for (const ref of refs) if (RANK[ref.commercialUse] > RANK[worst]) worst = ref.commercialUse
  return worst
}

/**
 * What the user may do with the output of this action on this backend.
 *
 * The disclosure decides the basis, because the disclosure is what already
 * knows where the work runs and who pays for it — deriving the licence from
 * a second, parallel idea of "which backend" is how the two start
 * disagreeing about the same job.
 */
export function outputLicenceFor(
  actionId: AiActionId,
  disclosure: AiDisclosure,
): AiOutputLicence {
  const base = { actionId, artefacts: [] as readonly AiLicenceRef[] }

  if (disclosure.destination === 'third-party' || familyOf(actionId) === 'language') {
    /*
     * Language work is always somebody else's model under somebody else's
     * terms, whichever backend line the disclosure is on: routing sends it
     * to OpenAI or Anthropic, and the deployment paying the bill does not
     * make Lattice the licensor of the answer.
     */
    return {
      ...base,
      basis: 'vendor-terms',
      commercialUse: 'unknown',
      restrictionsTravel: false,
      attributionRequired: false,
      vendor: disclosure.vendor,
    }
  }

  if (disclosure.destination === 'device') {
    /*
     * Two very different things share `destination: 'device'`, and the GPU
     * class is what tells them apart: only a GPU action can be answered by a
     * ComfyUI the user installed models into, so a device provider answering
     * an action with no GPU class is our own offline code.
     */
    const ownCode = AI_ACTIONS[actionId].gpuClass === undefined
    return {
      ...base,
      basis: ownCode ? 'own-code' : 'your-models',
      commercialUse: ownCode ? 'allowed' : 'unknown',
      restrictionsTravel: false,
      attributionRequired: false,
    }
  }

  if (NOT_SHIPPED.includes(actionId)) {
    return {
      ...base,
      basis: 'not-shipped',
      commercialUse: 'not-allowed',
      restrictionsTravel: false,
      attributionRequired: false,
    }
  }

  const artefacts = pinnedArtefacts(actionId)
  return {
    ...base,
    basis: 'pinned',
    artefacts,
    // A model the user has yet to choose has a licence of its own (41.5), so the pinned ones cannot answer alone.
    commercialUse: artefacts.length > 0 && !choosesAModel(actionId) ? combine(artefacts) : 'unknown',
    restrictionsTravel: artefacts.some((ref) => ref.restrictionsTravel === true),
    attributionRequired: artefacts.some((ref) => ref.attributionRequired === true),
  }
}

/* ---------------- producing the notice ---------------- */

/**
 * The credit block for an output, ready to paste wherever it is published.
 *
 * Produced for every pinned action rather than only where a licence demands
 * one, and the distinction is kept rather than blurred: `attributionRequired`
 * says whether a notice is an obligation, and this says what the notice
 * *is*. A mechanism that only existed for the required case would be a
 * mechanism nothing in this build exercises — none of the three pinned
 * artefacts requires attribution on the output — and therefore a mechanism
 * that would be discovered to be broken by the first model that does.
 *
 * `null` where there is nothing we can honestly write: a local model we
 * never saw, a vendor's terms we are not party to, an action no backend
 * runs. An attribution block invented for those would be a citation of
 * something nobody checked.
 */
export function attributionFor(licence: AiOutputLicence): string | null {
  if (licence.basis !== 'pinned' || licence.artefacts.length === 0) return null

  const lines = licence.artefacts.map((ref) =>
    ref.url ? `${ref.artefact} — ${ref.licence} (${ref.url})` : `${ref.artefact} — ${ref.licence}`,
  )
  if (licence.restrictionsTravel) {
    lines.push(
      'The use-based restrictions in the licence above apply to this output and to anyone it is passed on to.',
    )
  }
  return ['Generated with Lattice using:', ...lines].join('\n')
}

/**
 * Every action, with the answer for a given backend.
 *
 * Exists so a test can assert the catalogue is covered in one place rather
 * than each call site remembering to ask.
 */
export function outputLicences(disclosure: AiDisclosure): AiOutputLicence[] {
  return AI_ACTION_IDS.map((id) => outputLicenceFor(id, disclosure))
}

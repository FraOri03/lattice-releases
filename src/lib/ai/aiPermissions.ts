import type { CollabRole } from '../../types/collab.js'

/**
 * Role → AI capability matrix (Phase 21.7, #268), shared VERBATIM by the
 * client UI and the `/api/ai/*` endpoints — the same dependency-free
 * arrangement as `src/lib/media/mediaPermissions.ts` and
 * `src/lib/collab/roleAccess.ts`, and for the same reason: the browser can
 * only ever *predict* what the server will decide, and the endpoint is the
 * boundary that enforces it.
 *
 * The role is read server-side from the project ACL. **A role in a request
 * body is not merely ignored — it is never read**, which is the rule
 * `api/realtime/media-token.ts` established and the one every AI endpoint
 * follows.
 *
 * ## How this was derived
 *
 * Not copied from the brief. Each row has a reason, and the reasons are the
 * matrix that already exists rather than a new opinion about AI.
 *
 * - **`run`** — exactly the roles that pass `roleWritesContent`
 *   (owner/admin/editor). Every action in the catalogue *produces content in
 *   the project*: an image that becomes an asset, or a set layout that
 *   replaces the active shot's elements. Running one is content creation
 *   with a longer latency and a bill attached, so it cannot be looser than
 *   creating a note. A commenter does not hold `content.create` in
 *   `permissions.ts`, so they do not get to generate content either; a
 *   viewer holds nothing at all.
 *
 * - **`spend`** — the same set today, and deliberately a *separate boolean*.
 *   The two answer different questions: `run` is about the project's
 *   content, `spend` is about the deployment's GPU account. An action
 *   answered by a local ComfyUI or by the offline templates needs `run` and
 *   not `spend`, and that distinction is real the moment 21.6's local engine
 *   is configured. Collapsing them into one flag would also make a
 *   per-project revoke (see below) a rewrite rather than a row.
 *
 * - **`observe`** — every member, viewers included. A job on a shared
 *   project is a visible activity rather than a private one — that is the
 *   whole premise of 21.7 — and hiding it from a viewer would mean an asset
 *   appearing from nowhere for exactly the people least able to explain it.
 *   It grants no spend, starts nothing, and reveals nothing the asset itself
 *   will not reveal a minute later.
 *
 * ## What is deliberately NOT here: a per-project revoke
 *
 * 21.7 asked whether an owner should be able to withdraw AI from one
 * project, and answered no for that phase: there was no settings surface and
 * no column to enforce it from. 27.4.4 (#574) built it as the project's own AI
 * policy, which narrows what this matrix allows and lives beside it
 * (`projectPolicy.ts`): the actions a project allows, whether a hosted backend
 * may run them, and whether its files may be stored on the deployment. This
 * matrix stays about roles; a policy is about the project.
 *
 * ## A project with no ACL
 *
 * A project that has never had a realtime room is a local-first project with
 * one participant, and there is no ACL to consult. {@link aiCapabilitiesFor}
 * is never asked about it: `/api/ai/submit` checks membership only where a
 * room exists, because refusing AI on a solo project would be refusing the
 * app's own default shape.
 */

export interface AiCapabilities {
  /** May start an action whose output lands in this project. */
  run: boolean
  /** May start one billed to the deployment's GPU account. */
  spend: boolean
  /** May see that generations are running, and the project's job history. */
  observe: boolean
}

const NONE: AiCapabilities = { run: false, spend: false, observe: false }

const MATRIX: Readonly<Record<CollabRole, AiCapabilities>> = {
  owner: { run: true, spend: true, observe: true },
  admin: { run: true, spend: true, observe: true },
  editor: { run: true, spend: true, observe: true },
  commenter: { run: false, spend: false, observe: true },
  viewer: { run: false, spend: false, observe: true },
}

/** AI capabilities for a role. A missing or unknown role gets nothing. */
export function aiCapabilitiesFor(role: CollabRole | null | undefined): AiCapabilities {
  if (!role || !(role in MATRIX)) return { ...NONE }
  return { ...MATRIX[role] }
}

/**
 * Whether this role may run this kind of job.
 *
 * `billed` is the question the caller answers from the provider's
 * disclosure: a job the deployment pays for needs `spend` as well as `run`.
 * Passing it explicitly rather than inferring it here keeps this module
 * dependency-free — the disclosure lives on the provider seam, which this
 * side of the trust boundary must not import.
 */
export function roleMayRunAi(
  role: CollabRole | null | undefined,
  billed: boolean,
): boolean {
  const caps = aiCapabilitiesFor(role)
  return billed ? caps.run && caps.spend : caps.run
}

/* ---------------- whose allowance ---------------- */

/**
 * Which ceiling a job is counted against — the answer 21.7 owes out loud.
 *
 * Both, and that is the decision rather than a hedge. The two candidates in
 * the brief were "charge the person who pressed the button" and "charge the
 * project owner", and each is wrong on its own:
 *
 *  - Charging only the presser makes a shared project's cost invisible to
 *    the person who owns it — five editors, each comfortably inside their
 *    own allowance, can between them run up a bill nobody agreed to.
 *  - Charging only the owner turns an invitation into a spending mandate,
 *    which is the abuse surface the brief names.
 *
 * So the ledger meters both, which is what 21.4 already built: the row's
 * `subject` is the person who pressed the button, and `spendByProject` sums
 * the same rows by project. **Both ceilings must pass**, and whichever has
 * less room left is the one that will refuse — which is the number the
 * surface shows, labelled with which of the two it is.
 *
 * Nobody's card is charged either way: the deployment pays RunPod. What is
 * being allocated is an *allowance*, and saying "billed to you" would be a
 * sentence about money that does not move.
 */
export type AiBudgetScope = 'account' | 'project' | 'deployment' | 'none'

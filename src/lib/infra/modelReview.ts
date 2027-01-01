import type {
  ModelRevision,
  ModelRevisionRef,
  ModelRevisionStatus,
  ModelUsability,
} from './modelRegistry.js'

/**
 * The model registry's rules, as functions both adapters and every reader
 * share (27.3.6, #568).
 *
 * `modelRegistry.ts` is the contract, types only; this is what the contract's
 * comments promise, written once so the memory twin, the Supabase adapter,
 * the admin route and placement cannot hold four opinions about it. The
 * database states the two rules that must survive a careless write — a
 * reviewer is never the revision's author, and a project-private revision is
 * never approved for the hosted worker — and the code states them too, so a
 * refusal has a name before it is a constraint violation.
 */

/** The moves a revision's status may make. Forward only: a fixed revision is a new revision. */
export const MODEL_TRANSITIONS: Readonly<Record<ModelRevisionStatus, readonly ModelRevisionStatus[]>> = {
  candidate: ['approved', 'revoked'],
  approved: ['deprecated', 'revoked'],
  deprecated: ['revoked'],
  revoked: [],
}

/** Why a status change is refused, by name. */
export type ModelReviewRefusal =
  /** No such revision. */
  | 'not-found'
  /** Not a move the lifecycle allows from where it stands. */
  | 'illegal-transition'
  /** Whoever added a revision may not approve it: the review is somebody else's. */
  | 'reviewer-is-author'
  /** A project-private revision is never approved for the hosted worker. */
  | 'private'

/** `registryId@revision` — the one way anything names a revision. */
export function refOf(ref: ModelRevisionRef): string {
  return `${ref.registryId}@${ref.revision}`
}

const REF = /^([a-z0-9][a-z0-9-]{0,63})@([A-Za-z0-9._-]{1,32})$/

/** A `registryId@revision` string read back into its parts, or null. */
export function parseModelRef(value: unknown): ModelRevisionRef | null {
  if (typeof value !== 'string') return null
  const found = REF.exec(value)
  return found ? { registryId: found[1], revision: found[2] } : null
}

/**
 * Why `actor` may not move `revision` to `to`, or null when the move is
 * allowed. Approval is the one move with a second person in it: the author
 * of a revision cannot review it, whoever they are.
 */
export function reviewRefusal(
  revision: ModelRevision | null,
  to: ModelRevisionStatus,
  actor: string,
): ModelReviewRefusal | null {
  if (!revision) return 'not-found'
  if (!MODEL_TRANSITIONS[revision.status].includes(to)) return 'illegal-transition'
  if (to === 'approved') {
    if (revision.projectId) return 'private'
    if (revision.addedBy === actor) return 'reviewer-is-author'
  }
  return null
}

/**
 * Whether the hosted worker may run a revision, and why not by name. A
 * revision that may not run is still a revision: provenance that names it
 * stays readable, which is why nothing in the registry is ever deleted.
 */
export function usabilityOf(revision: ModelRevision | null): ModelUsability {
  if (!revision) return { usable: false, reason: 'unknown' }
  if (revision.projectId) return { usable: false, reason: 'private' }
  if (revision.status !== 'approved') return { usable: false, reason: revision.status }
  return { usable: true, revision }
}

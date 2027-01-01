import { isStale, type CreativeReference } from '../core/document'

/**
 * Linked content (25.5) — status, staleness, relink, update.
 *
 * **Link, do not flatten.** A placement points at its source; it does not
 * contain a copy of it. Flattening is allowed, but it is an explicit action
 * that records what it flattened and is undoable within the session — 25.6
 * owns that contract, and this is the state it operates on.
 *
 * ## Four statuses, and none of them is a colour
 *
 * `current` · `stale` · `missing` · `forbidden`. Every one of them has a word
 * in the catalogue and a shape in the UI, because #142 requires link status to
 * be legible without colour and identical across all four environments — and
 * because "the red ones are broken" is unreadable to a tenth of the people
 * looking at it.
 *
 * `forbidden` is the one that is easy to leave out and expensive to leave out:
 * a link to a document the current user cannot read must degrade honestly
 * rather than leak a render of it. It is a distinct status precisely so that
 * "you cannot see this" never gets displayed as "this is missing".
 */

export type LinkStatus = 'current' | 'stale' | 'missing' | 'forbidden' | 'flattened'

export const LINK_STATUS_LABEL_KEYS: Record<LinkStatus, string> = {
  current: 'creative.link.current',
  stale: 'creative.link.stale',
  missing: 'creative.link.missing',
  forbidden: 'creative.link.forbidden',
  flattened: 'creative.link.flattened',
}

/** What the resolver knows about a target. Supplied by the host, not guessed. */
export interface TargetFacts {
  exists: boolean
  readable: boolean
  modifiedAt: number
}

export function linkStatus(
  reference: CreativeReference,
  facts: TargetFacts | undefined,
): LinkStatus {
  if (reference.mode === 'flattened') return 'flattened'
  if (!facts || !facts.exists) return 'missing'
  if (!facts.readable) return 'forbidden'
  return isStale(reference, facts.modifiedAt) ? 'stale' : 'current'
}

/** Mark a link as seen at the target's current modification time. */
export function markResolved(
  reference: CreativeReference,
  modifiedAt: number,
): CreativeReference {
  return { ...reference, seenAt: modifiedAt }
}

/**
 * Flatten a placement, recording what it was.
 *
 * The record is the point: a flattened placement that has forgotten its source
 * cannot be un-flattened, cannot be found by Find Usages, and cannot be
 * updated when the source changes — so flattening without recording is a
 * one-way door disguised as a convenience.
 */
export interface FlattenRecord {
  referenceId: string
  /** What the reference pointed at before it was flattened. */
  target: CreativeReference['target']
  /** The target's modification time at the moment of flattening. */
  flattenedFrom: number
  at: number
}

export function flatten(
  reference: CreativeReference,
  modifiedAt: number,
  now: number = Date.now(),
): { reference: CreativeReference; record: FlattenRecord } {
  return {
    reference: { ...reference, mode: 'flattened', seenAt: modifiedAt },
    record: {
      referenceId: reference.id,
      target: reference.target,
      flattenedFrom: modifiedAt,
      at: now,
    },
  }
}

/** Undo a flatten within the session, from its record. */
export function unflatten(
  reference: CreativeReference,
  record: FlattenRecord,
): CreativeReference {
  return { ...reference, target: record.target, mode: 'link', seenAt: record.flattenedFrom }
}

/** Point a broken link at a different target, keeping its identity. */
export function relink(
  reference: CreativeReference,
  target: CreativeReference['target'],
): CreativeReference {
  return { ...reference, target, seenAt: 0 }
}

/** A row in the Links panel. One shape for every environment. */
export interface LinkRow {
  reference: CreativeReference
  status: LinkStatus
  /** User-visible name of the target, or `null` when it cannot be read. */
  name: string | null
}

export function summarize(rows: readonly LinkRow[]): Record<LinkStatus, number> {
  const counts: Record<LinkStatus, number> = {
    current: 0,
    stale: 0,
    missing: 0,
    forbidden: 0,
    flattened: 0,
  }
  for (const row of rows) counts[row.status] += 1
  return counts
}

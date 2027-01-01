import type { StoredObjectKind } from '../../types/storageObject.js'

/**
 * How long each kind of object is kept (27.4.3, #573): the defaults, decided
 * here and written down in `docs/storage/object-store.md` § Retention.
 *
 * The server's sweeper is the authority. A bucket lifecycle rule is at most a
 * backstop, where 27.3.1's checklist shows the provider honours one (#563).
 * Nothing here deletes anything. It says when an object *may* go, and
 * `api/_lib/storageGc.ts` plans that as an audited action an operator applies.
 *
 * | Prefix | Kept while | Then, after |
 * |---|---|---|
 * | `tmp/` | staging | {@link TMP_RETENTION_MS} from its day |
 * | `p/…/in/` | a job may read it: `retained_until`, the deadline plus 24 h (27.3.4) | {@link GC_GRACE_MS} |
 * | `p/…/out/` | it may be collected: `retained_until`, 7 days after the job (27.3.5) | {@link GC_GRACE_MS} |
 * | `p/…/assets/` | any asset references it (27.3.8) | {@link GC_GRACE_MS} after the last release |
 * | `models/` | its revision is not revoked | {@link MODEL_REVOKED_GRACE_MS} after the revocation |
 * | an upload that never finished | it may still finish | {@link STALE_UPLOAD_MS} after it began |
 *
 * The grace exists for the race nobody can rule out from a table: a floor
 * written a moment after the sweep read it, a release made by a device that
 * then restores the asset. A day is long enough for the slowest of those to
 * land and short enough that nothing is kept for nobody.
 */

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

/** Staging is for minutes; a day covers the slowest of them. */
export const TMP_RETENTION_MS = DAY
/** After a floor passes or the last reference goes, before an object may go. */
export const GC_GRACE_MS = DAY
/** A revoked revision's bytes, kept long enough to investigate what it did. */
export const MODEL_REVOKED_GRACE_MS = 30 * DAY
/** An upload nobody completed: no transfer here runs for a day. */
export const STALE_UPLOAD_MS = DAY

/** Why an object may go, by name: each is a different sentence for an operator. */
export type ExpiryReason =
  /** A job's input or result past its floor and the grace. */
  | 'past-retention'
  /** An asset's copy nothing has referenced for the grace. */
  | 'unreferenced'
  /** Staging older than its day. */
  | 'staging'
  /** A revoked revision, past its grace. */
  | 'revoked'
  /** An upload nobody finished. */
  | 'stale-upload'

/** What the retention rule needs to know about one ledger row. */
export interface RetentionFacts {
  readonly kind: StoredObjectKind
  readonly state: 'pending' | 'complete' | 'deleting' | 'deleted'
  readonly createdAt: number
  readonly retainedUntil: number | null
  /** For an asset's copy: how many references hold it now. */
  readonly liveRefs?: number
  /** For an asset's copy: when its last reference was released, if one ever was. */
  readonly lastReleasedAt?: number | null
}

/**
 * Whether a ledger row's object may go now, and why. Null while anything
 * keeps it: a reference, a floor, the grace, or a state that is somebody
 * else's to settle (`deleting` belongs to the request that set it).
 */
export function expiryOf(row: RetentionFacts, now: number): ExpiryReason | null {
  if (row.state === 'deleted' || row.state === 'deleting') return null
  if (row.state === 'pending') return now - row.createdAt >= STALE_UPLOAD_MS ? 'stale-upload' : null
  switch (row.kind) {
    case 'input':
    case 'output':
      // No floor at all is a job that never set one: the age is the floor.
      return now - (row.retainedUntil ?? row.createdAt) >= GC_GRACE_MS ? 'past-retention' : null
    case 'asset': {
      if ((row.liveRefs ?? 0) > 0) return null
      const since = row.lastReleasedAt ?? row.createdAt
      return now - since >= GC_GRACE_MS ? 'unreferenced' : null
    }
    case 'tmp':
      return now - row.createdAt >= TMP_RETENTION_MS ? 'staging' : null
    case 'model':
      // A model's bytes go with its revision's revocation, which the registry knows, not this row.
      return null
  }
}

/** Whether a revoked revision's bytes may go now. */
export function revokedModelExpired(revokedAt: number | null | undefined, now: number): boolean {
  return typeof revokedAt === 'number' && now - revokedAt >= MODEL_REVOKED_GRACE_MS
}

/**
 * A `tmp/<yyyymmdd>/…` key's day, as the instant it began, or null. Staging
 * keys carry their day, so a `tmp/` object with no ledger row still has an
 * age the sweeper can trust.
 */
export function tmpDayOf(key: string): number | null {
  const day = /^tmp\/(\d{4})(\d{2})(\d{2})\//.exec(key)
  if (!day) return null
  const at = Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3]))
  return Number.isNaN(at) ? null : at
}

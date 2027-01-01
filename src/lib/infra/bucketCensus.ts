import { areaOf, type LibraryArea } from './resourceLibrary.js'

/**
 * What the whole bucket holds, by what it holds it for (the 75% that the
 * project's own bar never showed).
 *
 * The ledger (`storage_objects`) counts what the *projects* keep: a member's
 * asset copies and job inputs under `p/`. It cannot see a model's weights
 * under `models/`, the operator's `library/`, `tmp/` staging, or anything put
 * in the bucket by hand — and on a bucket that holds AI models those are most
 * of it. So "how full is the bucket" cannot be read from the ledger, and a
 * project's bar drawn against its own quota says 0% beside a bucket at 75%.
 *
 * This is the other reading: the provider's own listing, summed by area. It is
 * counts and bytes only — no key, no project id, no name leaves the server in
 * it — which is why any member may be shown it.
 *
 * Pure and dependency-free of the network: the server lists, this tallies.
 */

/** Bytes per area of the bucket, every area present. */
export type AreaBytes = Readonly<Record<LibraryArea, number>>

export interface BucketCensus {
  /** Everything the provider lists. */
  readonly totalBytes: number
  readonly totalObjects: number
  /** `project` is every project's `p/` — this one's included — results as well as files. */
  readonly byArea: AreaBytes
  /** When the listing was read: the server keeps one for a couple of minutes. */
  readonly measuredAt: number
  /** A limit stopped the listing, so every figure here is a floor. */
  readonly truncated: boolean
}

export const AREAS: readonly LibraryArea[] = ['models', 'project', 'library', 'staging', 'other']

export interface Tally {
  totalBytes: number
  totalObjects: number
  byArea: Record<LibraryArea, number>
}

export function emptyTally(): Tally {
  return { totalBytes: 0, totalObjects: 0, byArea: { library: 0, models: 0, project: 0, staging: 0, other: 0 } }
}

/** Add one listed object to a tally. A size that is not a plain count of bytes adds nothing. */
export function tallyObject(tally: Tally, object: { readonly key: string; readonly size: number }): void {
  const size = Number.isFinite(object.size) && object.size > 0 ? object.size : 0
  tally.totalObjects += 1
  tally.totalBytes += size
  tally.byArea[areaOf(object.key)] += size
}

/**
 * How full the bucket is, as a fraction of what the deployment allows it —
 * null when there is no ceiling, and never past 1 for a bar to draw.
 */
export function bucketFraction(totalBytes: number, capacityBytes: number | null): number | null {
  if (capacityBytes === null || capacityBytes <= 0) return null
  return Math.min(1, Math.max(0, totalBytes / capacityBytes))
}

export interface BucketShares {
  /** This project's own files and inputs, as the ledger counts them, never more than the bucket holds. */
  readonly project: number
  readonly models: number
  /** The rest: other projects, results, the library, staging. */
  readonly other: number
}

/**
 * The bucket split three ways for a bar: this project, the AI models, and
 * everything else. The three always add up to the bucket's total, so a bar
 * drawn from them can never overflow or leave a gap: a ledger that is ahead
 * of the listing (an upload still landing) is clamped to what the listing saw.
 */
export function bucketShares(census: Pick<BucketCensus, 'totalBytes' | 'byArea'>, projectBytes: number): BucketShares {
  const total = Math.max(0, census.totalBytes)
  const models = Math.min(total, Math.max(0, census.byArea.models))
  const project = Math.min(total - models, Math.max(0, projectBytes))
  return { project, models, other: total - models - project }
}

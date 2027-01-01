import type { Project, SyncConflict } from '@/types/model'

/**
 * ConflictResolver — decides what happens when the same entity changed
 * both locally and remotely since the last sync.
 *
 * Phase 6 policy (single-user, multi-device):
 *  - newest updatedAt wins ("last writer wins")
 *  - the losing version is never destroyed: when remote wins, the local
 *    body is uploaded to Drive as a .conflict-<ts> backup first; when
 *    local wins, Drive's own revision history retains the remote version
 *  - every decision is surfaced in the sync status UI
 *
 * Phase 7 will replace this with real multi-writer merging (CRDT or
 * operation log) — this module is the seam where that lands.
 */

export interface VersionedEntity {
  id: string
  title?: string
  updatedAt: number
}

export type Resolution = 'local' | 'remote' | 'none'

/**
 * Compare a local and remote copy of the same entity.
 *  - 'none'   → nothing to do (same timestamp)
 *  - 'local'  → local copy should overwrite remote
 *  - 'remote' → remote copy should overwrite local
 */
export function resolveVersions(
  local: VersionedEntity | undefined,
  remote: VersionedEntity | undefined,
): Resolution {
  if (!local && !remote) return 'none'
  if (!local) return 'remote'
  if (!remote) return 'local'
  if (local.updatedAt === remote.updatedAt) return 'none'
  return local.updatedAt > remote.updatedAt ? 'local' : 'remote'
}

/**
 * True when BOTH sides changed since the last successful sync — a real
 * conflict rather than a plain fast-forward.
 */
export function isConflict(
  local: VersionedEntity | undefined,
  remote: VersionedEntity | undefined,
  lastSyncAt: number | null,
): boolean {
  if (!local || !remote || lastSyncAt === null) return false
  return local.updatedAt > lastSyncAt && remote.updatedAt > lastSyncAt
}

/**
 * Whether the local body holds edits that never reached Drive.
 *
 * The question the `.conflict-` backup exists to answer, and it is about the
 * local copy alone: `pushedUpdatedAt` is the version last uploaded
 * (`SyncMeta.bodyPush`), so anything newer than it is work that lives on this
 * device and nowhere else. Overwriting *that* on a pull is the one outcome
 * newest-wins is not allowed to produce silently.
 *
 * Named parameters rather than two `VersionedEntity` values on purpose: the
 * bug this replaces was passing the pushed timestamp where the local one
 * belonged, which reads as plausible until you know which is which. It also
 * deliberately does not take `lastSyncAt` — that advances on a push-only sync
 * too, so it cannot say whether one particular body is on Drive. Only
 * `bodyPush` can.
 */
export function hasUnpushedBody(
  localUpdatedAt: number,
  pushedUpdatedAt: number,
): boolean {
  return localUpdatedAt > pushedUpdatedAt
}

export function describeConflict(
  kind: string,
  local: VersionedEntity,
  remote: VersionedEntity,
  resolution: 'local' | 'remote',
): SyncConflict {
  return {
    key: `${kind}:${local.id}`,
    title: local.title ?? local.id,
    localUpdatedAt: local.updatedAt,
    remoteUpdatedAt: remote.updatedAt,
    resolution,
  }
}


/* ---------------- project metadata (22.17) ---------------- */

/** The three fields that are decisions rather than values. */
const LIFECYCLE = ['deletedAt', 'archived', 'starred'] as const
type LifecycleField = (typeof LIFECYCLE)[number]

/**
 * When a given lifecycle field last turned on this copy.
 *
 * Falls back to the record's own clock for projects written before
 * `lifecycleAt` existed: it is the only evidence those carry, and it is
 * exactly the evidence the old behaviour used.
 */
function transitionAt(project: Project, field: LifecycleField): number {
  return project.lifecycleAt?.[field] ?? project.updatedAt
}

/**
 * Merge two copies of a project record.
 *
 * Newest-wins decides the descriptive fields — name, description, icon,
 * colour — because for those it is right: they are values, and the later
 * one is the one somebody meant. The three lifecycle fields are settled
 * separately, each by its own transition stamp, because for those
 * newest-wins is not a merge policy but a coin toss weighted by whichever
 * device last touched anything at all.
 *
 * The concrete failure this exists to stop: device A restores a project
 * from the trash while offline. Device B still holds the trashed copy and,
 * for any reason — a touch from another edit, a clock difference, the order
 * the two syncs interleave — carries a newer `updatedAt`. B wins the whole
 * record, the restore is undone everywhere, and nothing appears in the
 * conflict list for the user to notice, let alone undo.
 */
export function mergeProjectRecord(local: Project, remote: Project): Project {
  const base = local.updatedAt >= remote.updatedAt ? local : remote
  const merged: Project = { ...base }
  const lifecycleAt: NonNullable<Project['lifecycleAt']> = {}

  for (const field of LIFECYCLE) {
    const localAt = transitionAt(local, field)
    const remoteAt = transitionAt(remote, field)
    // ties go to the base record, so a merge of two identical copies is
    // the copy rather than a new object with different provenance
    const winner = localAt >= remoteAt ? local : remote
    const at = Math.max(localAt, remoteAt)
    lifecycleAt[field] = at

    if (field === 'deletedAt') {
      if (winner.deletedAt === undefined) {
        delete merged.deletedAt
        delete merged.deletedBy
      } else {
        merged.deletedAt = winner.deletedAt
        merged.deletedBy = winner.deletedBy
      }
    } else {
      merged[field] = winner[field]
    }
  }

  merged.lifecycleAt = lifecycleAt
  merged.updatedAt = Math.max(local.updatedAt, remote.updatedAt)
  return merged
}

/**
 * True when merging changed anything the local copy was holding.
 *
 * What the backup and the conflict entry are gated on: a merge that
 * reproduces the local record has destroyed nothing and has nothing to
 * report.
 */
export function projectRecordChanged(local: Project, merged: Project): boolean {
  return JSON.stringify(withoutStamps(local)) !== JSON.stringify(withoutStamps(merged))
}

/** Compare the record itself, not the bookkeeping the merge just wrote. */
function withoutStamps(project: Project): Omit<Project, 'lifecycleAt'> {
  const { lifecycleAt: _drop, ...rest } = project
  return rest
}

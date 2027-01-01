import type { AccountIndex, IndexedProject, IndexedWorkspace } from '@/types/accountIndex'
import type { Project, SyncConflict, Workspace } from '@/types/model'

/**
 * What wins when the local tree and the server index disagree (24.9).
 *
 * The issue is explicit that this has to be *written down rather than
 * implied*, and #316 is the precedent for why: a merge that resolves
 * silently is a merge nobody can audit, and the phase-22 defect it caused
 * was invisible until someone's metadata was already gone.
 *
 * ## The rules, in the order they apply
 *
 * 1. **The index is authoritative for existence and for access.** Whether a
 *    project exists on this account, and what role the caller holds in it,
 *    are the two questions a client cannot honestly answer about itself. An
 *    entry with no local counterpart becomes a **shell** — an id, a name and
 *    a mark saying it is not on this device yet — rather than nothing.
 * 2. **The local record is authoritative for its own fields**, resolved by
 *    `updatedAt`: newest wins, for name, icon, colour and where it is filed.
 *    Those are things a person edits on a device, and a server that has not
 *    heard about the last edit is not more right about it for being a server.
 * 3. **A project that is local and not in the index was created offline.**
 *    It is published on the next connection, never deleted. Deleting it
 *    would make offline creation lossy, which is the one outcome that
 *    cannot be walked back.
 * 4. **Trashing is settled by its own transition stamp**, `lifecycleAt.
 *    deletedAt`, the rule 22.17 established — not by the record's clock,
 *    which a rename can move.
 * 5. **Every loss is recorded.** A field the index overwrote, or a local
 *    value that won over a newer-looking remote one, produces a
 *    {@link SyncConflict} in the same list the Drive sync writes to, so the
 *    resolution appears in the conflict panel instead of nowhere.
 * 6. **A deletion is stated, never inferred** (32.9). A project the server
 *    lists in `tombstones` is dropped from this device. Rule 3 stays
 *    absolute precisely because of this one: an absent entry still means
 *    "not published yet", and only an explicit tombstone means "gone" — a
 *    client that treated the two alike would delete somebody's offline work
 *    the first time it reached a server that had never heard of it.
 *
 * Pure, so all six can be asserted without a network, a store or a clock.
 */

export interface Reconciliation {
  /** Patches to apply to `projects`, keyed by id. Empty when nothing moved. */
  patch: Record<string, Partial<Project>>
  /** Entries with no local record: render them, and fetch them on demand. */
  shells: IndexedProject[]
  /** Workspaces the index knows about and this device does not. */
  newWorkspaces: IndexedWorkspace[]
  /** Local projects the server has never been told about. */
  toPublish: string[]
  /**
   * Local projects the server says are DELETED — drop the local copy.
   *
   * Never inferred from a missing entry, only from a tombstone. Every
   * offline-created project is a missing entry, and a client that treated
   * the two the same would delete work nobody asked it to.
   */
  toForget: string[]
  /** What was resolved against local state, and how. */
  conflicts: SyncConflict[]
}

/** Which clock settles the trashed flag (22.17's rule, reused). */
const trashStamp = (project: Project): number =>
  project.lifecycleAt?.deletedAt ?? project.deletedAt ?? 0

export function reconcileIndex({
  index,
  projects,
  workspaces,
}: {
  index: AccountIndex
  projects: Record<string, Project>
  workspaces: Record<string, Workspace>
}): Reconciliation {
  const patch: Record<string, Partial<Project>> = {}
  const shells: IndexedProject[] = []
  const conflicts: SyncConflict[] = []
  const seen = new Set<string>()

  /**
   * Rule 3's one exception, applied before anything else.
   *
   * A tombstoned project is not reconciled, not patched and not published:
   * it is gone, and the only thing left to do with the local copy is remove
   * it. Marked `seen` so it cannot fall through into `toPublish` and be
   * offered straight back to the server that just deleted it.
   */
  const toForget: string[] = []
  for (const tombstone of index.tombstones ?? []) {
    seen.add(tombstone.projectId)
    if (projects[tombstone.projectId]) toForget.push(tombstone.projectId)
  }

  for (const entry of index.projects) {
    if (seen.has(entry.id)) continue
    seen.add(entry.id)
    const local = projects[entry.id]
    if (!local) {
      // rule 1: it exists, and this device has never held it
      shells.push(entry)
      continue
    }

    const remoteNewer = entry.updatedAt > local.updatedAt
    const fields: Partial<Project> = {}
    if (remoteNewer) {
      // rule 2, the losing direction: the server has seen an edit this
      // device has not, so its values land — and the loss is recorded
      if (entry.name !== local.name) fields.name = entry.name
      if (entry.icon !== local.icon) fields.icon = entry.icon
      if (entry.color !== local.color) fields.color = entry.color
    }

    /*
     * Rule 4. The trashed flag is not part of the newest-wins block above,
     * because a rename that happens to be newer must not resurrect a project
     * someone trashed on another device — which is exactly the shape of the
     * defect 22.17 fixed for the Drive path.
     */
    const localTrashed = !!local.deletedAt
    if (entry.trashed !== localTrashed && entry.updatedAt > trashStamp(local)) {
      fields.deletedAt = entry.trashed ? entry.updatedAt : undefined
    }

    if (Object.keys(fields).length > 0) {
      patch[entry.id] = fields
      conflicts.push({
        key: `project:${entry.id}`,
        title: local.name,
        localUpdatedAt: local.updatedAt,
        remoteUpdatedAt: entry.updatedAt,
        resolution: 'remote',
      })
      continue
    }

    // rule 5, the other direction: the device won a real disagreement, and
    // that is still a decision worth showing rather than a quiet no-op
    if (!remoteNewer && entry.updatedAt !== local.updatedAt && differs(entry, local)) {
      conflicts.push({
        key: `project:${entry.id}`,
        title: local.name,
        localUpdatedAt: local.updatedAt,
        remoteUpdatedAt: entry.updatedAt,
        resolution: 'local',
      })
    }
  }

  // rule 3: anything the index has never heard of was made offline
  const toPublish = Object.values(projects)
    .filter((p) => !seen.has(p.id) && !p.pendingBootstrap)
    .map((p) => p.id)

  const newWorkspaces = index.workspaces.filter((ws) => !workspaces[ws.id])

  return { patch, shells, newWorkspaces, toPublish, toForget, conflicts }
}

function differs(entry: IndexedProject, local: Project): boolean {
  return (
    entry.name !== local.name ||
    entry.icon !== local.icon ||
    entry.color !== local.color ||
    entry.trashed !== !!local.deletedAt
  )
}

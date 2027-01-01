/**
 * A project that has been deleted (Phase 32.9, #374).
 *
 * ## Why a positive record, rather than the absence of rows
 *
 * Lattice is offline-first. A project lives in the local store, in the
 * vault, in Drive and in two Liveblocks rooms; `account_projects` holds one
 * device's statement about its own tree and `project_memberships` holds the
 * ACL. Deleting the ACL rows removes ACCESS and nothing else — every device
 * that already holds the project still holds it, and the first one to come
 * back online republishes its tree row and the project is in the index
 * again.
 *
 * So deletion cannot be an absence. It has to be a fact the server keeps:
 * **this id is deleted**, checked on the way in so a reconnecting client
 * cannot resurrect it, and returned on the way out so a syncing client
 * removes its local copy.
 *
 * ## What a tombstone is NOT
 *
 * It is not a claim that the content is gone. The server holds none of it:
 * documents live in the user's own vault and in their own Drive, under a
 * `drive.file` grant this deployment has for that user and for nobody else.
 * A tombstone stops Lattice opening the project and tells the clients that
 * do hold it to drop their copy. Anything written to a disk somewhere is
 * that person's, and a confirmation dialog claiming otherwise would be the
 * worst kind of lie.
 *
 * ## Append-only, and therefore one-way
 *
 * There is no `lift`, and the grants say so as well as the interface — the
 * same arrangement `admin_audit` has, for the same reason: a deletion an
 * operator could quietly undo is a deletion nobody can rely on. The cost is
 * that a mistaken deletion is not reversible from the control plane, which
 * is why the plan names every consequence and the apply requires the project
 * id to be typed out. Restoring one is tracked separately.
 */
export interface ProjectTombstone {
  projectId: string
  /** Server clock. A client-supplied time deletes nothing. */
  deletedAt: number
  /** The administrator's user row, or '' when the address resolves to none. */
  deletedByUserId: string
  /** The administrator's verified address, unaliased. */
  deletedByEmail: string
  /**
   * The owner the project had, kept for the record.
   *
   * The one field here that is about the project rather than the deletion,
   * and it is the field support will be asked about first: "who did that
   * project belong to" has no other answer once the ACL rows are gone.
   */
  ownerEmail: string
  /** How many membership rows went with it. */
  removedMembers: number
  /** How many pending offers were withdrawn. */
  revokedInvites: number
  /** How many accounts had their tree row for it dropped. */
  forgottenTrees: number
}

/**
 * What the platform still holds after a deletion, as a value.
 *
 * Exported so the UI renders the same list the docs describe rather than a
 * sentence somebody wrote once. Each entry is a store, and whether anything
 * survives in it.
 */
export const TOMBSTONE_REMAINS = [
  /** The trail. Deliberately: an audit that a deletion could erase proves nothing. */
  'audit',
  /** The tombstone itself, for ever, because that is what stops resurrection. */
  'tombstone',
  /** Copies on devices that never reconnect. Nothing can reach those. */
  'offline-copies',
  /** Files in the owner's Google Drive. This deployment has no credential for them. */
  'drive',
  /**
   * A job's inputs and results in the bucket, while their retention runs
   * (27.3.8): a job may still be reading them. Everything else the project
   * stored there goes with it.
   */
  'retained-objects',
] as const

export type TombstoneRemainder = (typeof TOMBSTONE_REMAINS)[number]

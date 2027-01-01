import type { CardColor, Project, Workspace } from './model.js'
import type { CollabRole, ProjectInvite } from './collab.js'
import type { SharedMembership } from './shared.js'
import type { ProjectTombstone } from './projectTombstone.js'

/**
 * The account index (Phase 24.9, #347) — what exists, and what I may see.
 *
 * The workspace and project tree was client state: local store, local
 * persistence, mirrored into Drive by the sync layer. Sign in on a machine
 * that has never run Lattice and there was nothing to show until something
 * downloaded — and what downloads is the *content*, not an index of what
 * exists. That is the structural reason the dashboard behaved like a local
 * file manager, and the reason `Shared with me` and `Invitations` were
 * assembled from whatever the client happened to know.
 *
 * ## Metadata only, and structurally so
 *
 * Id, name, icon, colour, workspace, timestamps, trashed flag. The index
 * answers *what exists and what may I see*; the vault and the CRDT keep
 * answering *what is in it*. That is not a convention here — the table has a
 * column per field and no column a body could occupy, and
 * {@link publishedProject} is the only way a `Project` becomes an entry, so a
 * field added to `Project` later cannot ride along by accident.
 *
 * ## A client cannot state a role, and the types say so
 *
 * {@link PublishedProject} is what a browser may send; {@link IndexedProject}
 * is what the server returns. The difference is exactly the fields a client
 * has no standing to assert — `ownerEmail`, `authority` and `role` — and they
 * exist on the second type only. `project_memberships` is the authority on
 * access; a row in the account index is a device's statement about its own
 * tree, and is never evidence of ownership.
 */

/** What a browser may say about a project. Deliberately carries no access. */
export interface PublishedProject {
  id: string
  name: string
  icon: string
  color: CardColor
  /** Null for a project the client has not filed anywhere. */
  workspaceId: string | null
  createdAt: number
  updatedAt: number
  /** In the trash. The index says so; it does not say for how long. */
  trashed: boolean
}

export interface IndexedWorkspace {
  id: string
  name: string
  icon: string
  personal: boolean
  archived: boolean
  updatedAt: number
}

/**
 * Where an entry's standing comes from.
 *
 * - `membership` — `project_memberships` names this account in this project,
 *   and `role` is what that ACL says. The server proved it.
 * - `unverified` — no membership row covers the project at all. It is a
 *   local-first project that has never been shared, so there is nothing for
 *   the server to check and **no role is asserted**. This is the honest floor
 *   of a local-first product: a device can say "I hold a project with this
 *   id", and nobody but that device can corroborate it.
 *
 * A project somebody else demonstrably owns is neither — it is not returned.
 */
export type IndexAuthority = 'membership' | 'unverified'

export interface IndexedProject extends PublishedProject {
  /** '' when no owner is recorded — surfaced, never guessed. */
  ownerEmail: string
  authority: IndexAuthority
  /**
   * What this account may do, from the ACL. **Null when `authority` is
   * `unverified`**, because there is no answer rather than a default one:
   * inventing `owner` here is precisely the bug this field replaced.
   */
  role: CollabRole | null
}

/**
 * What the server can say about an account.
 *
 * `shared` and `invitations` come from the same repository calls
 * `/api/shared` makes, on purpose: 24.5's counts and this tree must not be
 * two answers to one question, and the way to guarantee that is one
 * computation rather than two that agree today.
 */
export interface AccountIndex {
  workspaces: IndexedWorkspace[]
  projects: IndexedProject[]
  shared: SharedMembership[]
  invitations: ProjectInvite[]
  /**
   * Projects that have been DELETED (Phase 32.9).
   *
   * The one field here that is about absence, and it has to travel: an
   * offline-first client cannot tell "this project is gone" from "the server
   * has not heard of it yet" — the second is what every locally created
   * project looks like — so the deletion is stated rather than inferred from
   * a missing entry. A client that receives one drops its local copy.
   */
  tombstones: ProjectTombstone[]
  /** The verified addresses the answer was assembled for. */
  addresses: string[]
}

export const EMPTY_ACCOUNT_INDEX: AccountIndex = {
  workspaces: [],
  projects: [],
  shared: [],
  invitations: [],
  tombstones: [],
  addresses: [],
}

/**
 * Every field an entry may carry — the schema, as a value.
 *
 * Exported so a test can assert exhaustively that nothing else travels.
 * "No document content" is a promise that has to be checkable, and checking
 * it by reading the code is how it stops being true two phases from now.
 */
export const INDEXED_WORKSPACE_FIELDS = [
  'id',
  'name',
  'icon',
  'personal',
  'archived',
  'updatedAt',
] as const

/** What a client is allowed to send. Note the absence of role and owner. */
export const PUBLISHED_PROJECT_FIELDS = [
  'id',
  'name',
  'icon',
  'color',
  'workspaceId',
  'createdAt',
  'updatedAt',
  'trashed',
] as const

/** What comes back: the published fields, plus the three the server owns. */
export const INDEXED_PROJECT_FIELDS = [
  ...PUBLISHED_PROJECT_FIELDS,
  'ownerEmail',
  'authority',
  'role',
] as const

/** A workspace, reduced to what the index is allowed to hold. */
export function indexedWorkspace(ws: Workspace): IndexedWorkspace {
  return {
    id: ws.id,
    name: ws.name,
    icon: ws.icon,
    personal: !!ws.personal,
    archived: !!ws.archived,
    updatedAt: ws.updatedAt,
  }
}

/** A project, reduced the same way. Nothing else crosses the wire. */
export function publishedProject(
  project: Project,
  workspaceId: string | null,
): PublishedProject {
  return {
    id: project.id,
    name: project.name,
    icon: project.icon,
    color: project.color,
    workspaceId,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    trashed: !!project.deletedAt,
  }
}

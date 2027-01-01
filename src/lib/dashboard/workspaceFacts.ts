import type { CollabRole, ProjectMember } from '@/types/collab'
import type { Project, Workspace } from '@/types/model'

/**
 * What can honestly be said about a workspace (24.7).
 *
 * Pure, and separate from the panel that renders it, because the interesting
 * decisions here are all about *what the numbers mean* rather than about
 * layout — and a number whose derivation is buried in a component is a number
 * nobody can check.
 *
 * ## The membership problem, stated rather than papered over
 *
 * **A workspace has no members.** `Workspace` carries a name, an icon,
 * `projectIds`, `personal` and `archived`; membership lives in
 * `useCollabStore.members[projectId]`, per project. 24.7 allowed two answers:
 * introduce workspace-level membership as a real model with a migration, an
 * owner and roles that mean something — or show *the people who have access
 * to projects in this workspace*, labelled exactly that way.
 *
 * This is the second, and the label is load-bearing. An aggregate presented as
 * a roster would be a lie with consequences: it would imply that removing
 * someone here removes them from the workspace, when membership is granted and
 * revoked one project at a time. So each person carries the number of projects
 * they reached you through, and the panel says where to change it.
 */

export interface WorkspacePerson {
  userId: string
  name: string
  email: string
  /** Their highest role across the projects they can reach in here. */
  role: CollabRole
  /** How many projects in this workspace they can reach. */
  projects: number
}

export interface WorkspaceFacts {
  /** Live projects only — a trashed one is not in the workspace any more. */
  projects: Project[]
  people: WorkspacePerson[]
  /** Bytes carried by this workspace's assets. Assets are the only kind that
   *  know their own size, which is why this is the only sum that is honest. */
  assetBytes: number
}

const RANK: Record<CollabRole, number> = {
  owner: 5,
  admin: 4,
  editor: 3,
  commenter: 2,
  viewer: 1,
}

export function workspaceFacts({
  workspace,
  projects,
  members,
  assets,
  myUserId,
}: {
  workspace: Workspace
  projects: Record<string, Project>
  members: Record<string, ProjectMember[]>
  assets: Record<string, { projectId?: string; size?: number; deletedAt?: number }>
  myUserId: string
}): WorkspaceFacts {
  const live = workspace.projectIds
    .map((id) => projects[id])
    .filter((p): p is Project => !!p && !p.deletedAt)

  const byPerson = new Map<string, WorkspacePerson>()
  for (const project of live) {
    for (const m of members[project.id] ?? []) {
      if (m.status !== 'active') continue
      // the reader is not "someone with access to their own projects"
      if (m.userId === myUserId) continue
      const seen = byPerson.get(m.userId)
      if (!seen) {
        byPerson.set(m.userId, {
          userId: m.userId,
          name: m.name,
          email: m.email,
          role: m.role,
          projects: 1,
        })
        continue
      }
      seen.projects += 1
      // the strongest thing they can do anywhere in here, which is the honest
      // summary of an aggregate: a viewer on one project and an editor on
      // another is an editor as far as this workspace is concerned
      if (RANK[m.role] > RANK[seen.role]) seen.role = m.role
    }
  }

  const ids = new Set(live.map((p) => p.id))
  const assetBytes = Object.values(assets)
    .filter((a) => !a.deletedAt && a.projectId && ids.has(a.projectId))
    .reduce((sum, a) => sum + (a.size ?? 0), 0)

  return {
    projects: live,
    people: [...byPerson.values()].sort(
      (a, b) => RANK[b.role] - RANK[a.role] || a.name.localeCompare(b.name),
    ),
    assetBytes,
  }
}

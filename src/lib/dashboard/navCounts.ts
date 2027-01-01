import { isLive } from '@/lib/collab/invitations'
import { collectShared, type ProjectFacts, type SharedScope } from '@/lib/dashboard/honestSections'
import { collectTrash, type TrashSources } from '@/lib/dashboard/trash'
import type { IndexState } from '@/lib/dashboard/sharedIndex'
import type { ProjectMember } from '@/types/collab'
import type { Workspace } from '@/types/model'

/**
 * The numbers the navigation is allowed to publish (24.5).
 *
 * `DashboardNav` rendered six destinations as icon plus label and nothing
 * else, so the only way to find out whether anyone had invited you to anything
 * was to go and look. The entire arrival path for a shared project was the
 * e-mail: miss it and Lattice itself never mentions it.
 *
 * The data was all there — `collectTrash`, the shared index, the invitation
 * services — it simply never reached the navigation. What was missing was a
 * decision about what each number *means*, which is the substance of this
 * module and the reason it is pure.
 *
 * Three rules run through all of it:
 *
 * - **A count is a stronger claim than a list.** `Invitations: 2` promises
 *   there are two things you can act on. So a revoked, expired, accepted or
 *   declined invitation is not counted, even though it may still be in the
 *   payload the server sent a minute ago — the clock moves, and the count is
 *   re-derived against `now` rather than trusted from the fetch.
 * - **Unknown is not zero.** While the shared index is loading, or on a
 *   deployment with no database, `null` is returned and no badge renders. An
 *   optimistic `0` on Invitations is a lie with consequences.
 * - **They are read from the same folds as the pages.** `Shared with me` uses
 *   `collectShared` and Trash uses `collectTrash`, so the badge and the page it
 *   points at cannot disagree — two numbers for one question is worse than
 *   none.
 */

export interface NavCounts {
  /** Pending invitations addressed to this account. `null` = not knowable. */
  invites: number | null
  /** Distinct projects someone else owns and has shared with you. */
  shared: number | null
  /** Everything in the trash — the same list the page counts in its header. */
  trash: number
}

export function navCounts({
  index,
  projects,
  members,
  myUserId,
  scope,
  trash,
  workspaces,
  now,
}: {
  index: IndexState
  projects: Record<string, ProjectFacts>
  members: Record<string, ProjectMember[]>
  myUserId: string
  scope: SharedScope
  trash: TrashSources
  workspaces: Record<string, Workspace>
  now: number
}): NavCounts {
  /*
   * Not yet answered reads the same as cannot be answered. The server filters
   * to pending when it replies; this filters again against the local clock,
   * because an invitation that expired since the fetch is one the Invitations
   * page will not offer either.
   */
  const known = index.loaded && !index.unavailable
  const invites = known ? index.index.invitations.filter((i) => isLive(i, now)).length : null

  const shared = known
    ? collectShared(projects, members, myUserId, scope, index.index.projects).reduce(
        // deduplicated per project by `collectShared` itself: access granted
        // twice is still one project, and the page lists it once
        (total, group) => total + group.items.length,
        0,
      )
    : null

  return { invites, shared, trash: collectTrash(trash, workspaces, now).length }
}

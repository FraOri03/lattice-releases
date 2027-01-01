import { messages } from '@/lib/i18n/catalogs'
import { nid } from '@/lib/id'
import { hasRealtimeBackend } from '@/lib/env'
import { useStore } from '@/store/useStore'
import { useCrdtStore } from '@/lib/crdt/crdtStore'
import { sharedIndex } from '@/lib/dashboard/sharedIndex'
import type { Project } from '@/types/model'
import type { CollabRole } from '@/types/collab'
import { projectIdentitySync } from './ProjectIdentitySync'

/**
 * bootstrapProject — turn a membership into a project you can actually open
 * (Phase 18.5).
 *
 * ## What was missing
 *
 * 18.3 made an invitation acceptable from any device and 18.4 made the
 * resulting membership discoverable from any device. Neither of them
 * materialised the project. So the recipient of a share arrived at a
 * dashboard that knew the project existed, knew their role, and rendered a
 * row reading "Not on this device yet" — with no button, because there was
 * nothing to open. `?p=<id>` was worse: `resolveNav` drops a project id the
 * store does not hold, so a direct link to a project shared with you landed
 * on Home with no explanation at all.
 *
 * From the user's side, "Share project" simply did not finish.
 *
 * ## Why it is one function
 *
 * Three surfaces need it — accepting an invitation, opening a row under
 * "Shared with me", and following a project link — and they had nothing in
 * common except the thing none of them did. Three implementations of a
 * multi-step, failure-prone sequence is three sets of edge cases; this is
 * one, and the two callers that are not the dashboard get the dashboard's
 * error handling for free.
 *
 * ## The sequence, and why it is in this order
 *
 * 1. **Already here?** Then there is nothing to do but open it. This is the
 *    common case on every device after the first.
 * 2. **Is this person a member?** Asked of `/api/shared`, which is the only
 *    thing that can answer for a project this browser has never seen. A
 *    refusal here is the honest 403, delivered before anything is written.
 * 3. **A shell goes into the store.** Not because a placeholder is nice, but
 *    because the realtime attachment follows `activeProjectId` — there is no
 *    way to join a project's rooms without a project. It is marked
 *    `pendingBootstrap`, which keeps it out of every project list and stops
 *    `ensureOwner` appointing this device the owner of somebody else's
 *    project.
 * 4. **Open it**, which is what attaches the rooms.
 * 5. **Wait for its identity**, published into the room by a device that has
 *    it (`ProjectIdentitySync`). The boards, documents and collaboration
 *    state arrive over the same connection through the services that already
 *    handle them; this waits only for the name, because the name is what
 *    tells us the connection worked.
 *
 * A timeout is not a rollback. The shell stays, still marked pending, and
 * the identity sync will fill it in whenever the room finally answers — so a
 * slow link costs a message, not the membership.
 */

/** How long to wait for the room to say what the project is called. */
const IDENTITY_TIMEOUT_MS = 20_000

export type BootstrapFailure =
  /** The server has no membership for this account on this project. */
  | 'not-a-member'
  /** No database, no session, or the index could not be reached. */
  | 'unreachable'
  /** This build has no realtime backend, so no room can be joined. */
  | 'no-realtime'
  /** Joined, but nothing published the project's identity in time. */
  | 'timeout'
  /** The realtime backend refuses this account on this project's rooms. */
  | 'refused'

export type BootstrapResult =
  | { ok: true; projectId: string; /** False when it was already here. */ fetched: boolean }
  | { ok: false; reason: BootstrapFailure }

/** The shell a room is joined through, before the room says what it is. */
function shellProject(projectId: string): Project {
  const now = Date.now()
  return {
    id: projectId,
    // deliberately not a guess at the real name: the UI reads
    // `pendingBootstrap`, not this string, and shows its own wording
    name: '',
    description: '',
    icon: '',
    color: 'blue',
    createdAt: now,
    updatedAt: now,
    archived: false,
    starred: false,
    // NOT this device's identity: who owns it arrives with the descriptor,
    // and guessing here is the bug `createdBy` exists to prevent
    pendingBootstrap: true,
    storageRoot: `projects/${projectId}`,
    settings: {},
  }
}

class ProjectBootstrap {
  /** One attempt per project at a time; a second caller joins the first. */
  private inflight = new Map<string, Promise<BootstrapResult>>()

  /** Whether this project is being materialised right now. */
  isRunning(projectId: string): boolean {
    return this.inflight.has(projectId)
  }

  /**
   * `knownRole` is not stored anywhere — it is the caller saying "I already
   * know this membership exists", which is true of accepting an invitation
   * (the acceptance IS the membership being created) and of a row read out
   * of the index a moment ago. Passing it skips a round trip that would
   * otherwise race the write that made it true.
   */
  bootstrap(projectId: string, knownRole?: CollabRole): Promise<BootstrapResult> {
    const existing = this.inflight.get(projectId)
    if (existing) return existing
    const run = this.run(projectId, knownRole).finally(() => {
      this.inflight.delete(projectId)
    })
    this.inflight.set(projectId, run)
    return run
  }

  private async run(
    projectId: string,
    knownRole?: CollabRole,
  ): Promise<BootstrapResult> {
    const held = useStore.getState().projects[projectId]
    if (held && !held.pendingBootstrap && !held.deletedAt) {
      useStore.getState().setActiveProject(projectId)
      return { ok: true, projectId, fetched: false }
    }

    /**
     * The membership check, before anything is written.
     *
     * Skipped when the caller already has the answer — accepting an
     * invitation IS the membership being created, and asking the index to
     * confirm it a moment later races the write that made it true.
     */
    if (!knownRole) {
      const membership = await this.membershipOf(projectId)
      if (membership === 'unreachable') return { ok: false, reason: 'unreachable' }
      if (!membership) return { ok: false, reason: 'not-a-member' }
    }

    /**
     * Checked AFTER membership, so the two refusals stay in the order the
     * user can act on: "this is not yours" is about them, "this build has no
     * realtime backend" is about the deployment, and telling somebody the
     * second when the first is also true would send them to the wrong person.
     */
    if (!hasRealtimeBackend) return { ok: false, reason: 'no-realtime' }

    if (!held) this.placeShell(projectId)
    useStore.getState().setActiveProject(projectId)

    /**
     * Two ways this ends, and waiting out the timeout for the second one
     * would be twenty seconds of "Preparing…" before an answer the realtime
     * backend gave immediately.
     */
    const outcome = await Promise.race([
      projectIdentitySync
        .whenIdentified(projectId, IDENTITY_TIMEOUT_MS)
        .then((ok): BootstrapFailure | null => (ok ? null : 'timeout')),
      this.whenRefused(),
    ])
    if (outcome) return { ok: false, reason: outcome }
    return { ok: true, projectId, fetched: true }
  }

  /**
   * The realtime backend saying no, as soon as it says it.
   *
   * A membership the index lists and the room refuses is a real state — the
   * ACL and the index are two stores, and #336 is the story of what happens
   * when they disagree — so it is reported as itself rather than as the
   * silence it would otherwise look like.
   *
   * Never resolves when nothing goes wrong: it only ever loses the race.
   */
  private whenRefused(): Promise<BootstrapFailure> {
    return new Promise((resolve) => {
      const off = useCrdtStore.subscribe((state) => {
        if (state.status !== 'unauthorized') return
        off()
        resolve('refused')
      })
    })
  }

  /**
   * The membership a project LINK points at, if any of its spellings is one.
   *
   * Short and prefixed ids address the same project (`p=a` and `p=proj_a`),
   * and the store is what usually resolves that — which is exactly what a
   * device seeing the project for the first time does not have. So the
   * candidates are matched against the server's index instead.
   *
   * Null covers both "not a member" and "nobody can be asked": a link that
   * cannot be shown to be yours is treated as one that is not, because the
   * alternative is telling a stranger which project ids exist.
   */
  async resolveLink(
    candidates: string[],
  ): Promise<{ projectId: string; role: Exclude<CollabRole, 'owner'> } | null> {
    await sharedIndex.load()
    const { index } = sharedIndex.current()
    const hit = index.projects.find((p) => candidates.includes(p.projectId))
    return hit ? { projectId: hit.projectId, role: hit.role } : null
  }

  /** My role in this project according to the server, if it knows of one. */
  private async membershipOf(
    projectId: string,
  ): Promise<Exclude<CollabRole, 'owner'> | null | 'unreachable'> {
    await sharedIndex.load()
    const state = sharedIndex.current()
    if (state.unavailable) return 'unreachable'
    return state.index.projects.find((p) => p.projectId === projectId)?.role ?? null
  }

  /**
   * Put the shell in the store, in a workspace, with a board.
   *
   * The board matters: `setActiveProject` makes one for a project that has
   * none, and that write would race the boards arriving over the room. Making
   * it here means there is exactly one, and `RealtimeBoardSync` puts the
   * room's boards in its place, never it in the room (45.1).
   */
  private placeShell(projectId: string): void {
    const boardId = nid('board')
    useStore.setState((s) => {
      const personal = Object.entries(s.workspaces).find(([, ws]) => ws.personal)
      const workspaces = personal
        ? {
            ...s.workspaces,
            [personal[0]]: {
              ...personal[1],
              projectIds: personal[1].projectIds.includes(projectId)
                ? personal[1].projectIds
                : [...personal[1].projectIds, projectId],
              updatedAt: Date.now(),
            },
          }
        : s.workspaces
      return {
        projects: { ...s.projects, [projectId]: shellProject(projectId) },
        workspaces,
        boards: {
          ...s.boards,
          [boardId]: {
            id: boardId,
            name: messages[s.locale].untitled.mainBoard,
            nodes: [],
            edges: [],
            projectId,
          },
        },
        boardOrder: [...s.boardOrder, boardId],
      }
    })
  }

  /**
   * Give up on a shell that never became a project.
   *
   * Offered rather than automatic: a timeout is not proof that the project is
   * unreachable, only that it was slow, and throwing the membership away on
   * this device would leave the user with the row they started from. The
   * dashboard calls this when somebody says so.
   */
  abandon(projectId: string): void {
    const project = useStore.getState().projects[projectId]
    if (!project?.pendingBootstrap) return
    useStore.getState().purgeProject(projectId)
  }
}

export const projectBootstrap = new ProjectBootstrap()

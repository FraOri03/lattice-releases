import { useCrdtStore } from '@/lib/crdt/crdtStore'
import { useStore } from '@/store/useStore'
import type { CollabRole, ProjectMember } from '@/types/collab'
import { detached } from '@/lib/async/detached'
import type { RoomAcl } from './acl'
import { useCollabStore } from './collabStore'
import { collabHub } from './hub'
import { inviteService } from './InviteService'
import { currentIdentity } from './localIdentity'
import { sameAddress } from './memberRole'
import { serverAcl } from './ServerAclService'

/**
 * RosterSync — the project's member list, kept in step with the server's (45.1).
 *
 * The server admits somebody the moment they accept an invitation, and nothing
 * told the list every screen reads: the person who joined found no row of their
 * own in it and was shown the project read-only, whatever they had been invited
 * as, and everybody else went on seeing the invitation as pending.
 *
 * So, once the room has answered:
 *  - this person's own row takes the role the server let them in with;
 *  - an owner or an admin also adds whoever the server's list has and this one
 *    does not. A viewer cannot write to the room, so their row can only come
 *    from somebody who can.
 *
 * It only adds and corrects. Who is removed is removed by the person removing
 * them (`MembersService`), and by the server's own word (`hub`).
 */

type Row = Pick<ProjectMember, 'userId' | 'name' | 'email' | 'role'> & Partial<ProjectMember>

/** The list with `row` in it, or null when it says so already. */
export function withMember(members: readonly ProjectMember[], row: Row, now: number): ProjectMember[] | null {
  const mine = members.find((m) => m.userId === row.userId || sameAddress(m.email, row.email))
  if (mine && mine.status === 'active' && mine.role === row.role) return null
  const next: ProjectMember = mine
    ? { ...mine, role: row.role, status: 'active', updatedAt: now }
    : { avatarUrl: '', joinedAt: now, invitedBy: '', status: 'active', updatedAt: now, ...row }
  return [...members.filter((m) => m !== mine), next]
}

/** Everybody the server's list lets in who has been here: an address nobody has claimed is still an invitation. */
export function claimedMembers(acl: RoomAcl): Row[] {
  const lists: [CollabRole, readonly string[]][] = [
    ['admin', acl.admins],
    ['editor', acl.editors],
    ['commenter', acl.commenters],
    ['viewer', acl.viewers],
  ]
  return lists.flatMap(([role, emails]) =>
    emails.filter((email) => acl.bindings[email]).map((email) => ({ userId: acl.bindings[email], name: email.split('@')[0], email, role })),
  )
}

class RosterSync {
  private off: (() => void)[] = []

  start(): void {
    if (this.off.length) return
    this.off.push(
      useCrdtStore.subscribe((s, prev) => {
        // `lastSyncAt` moves when both of the room's documents are here
        if (s.lastSyncAt !== prev.lastSyncAt || s.serverRole !== prev.serverRole || s.attachedProjectId !== prev.attachedProjectId) this.reconcile()
      }),
      // a project just received is not one while it waits for its identity (18.5)
      useStore.subscribe((s, prev) => {
        const id = s.activeProjectId
        if (prev.projects[id]?.pendingBootstrap && !s.projects[id]?.pendingBootstrap) this.reconcile()
      }),
      // somebody who has joined says so themselves: their invitation has been answered
      useCollabStore.subscribe((s, prev) => {
        const id = useCrdtStore.getState().attachedProjectId
        if (!id || s.members[id] === prev.members[id]) return
        const known = new Set((prev.members[id] ?? []).map((m) => m.email))
        if ((s.members[id] ?? []).some((m) => m.status === 'active' && !known.has(m.email) && s.invites[id]?.some((i) => i.status === 'pending' && sameAddress(i.email, m.email)))) this.reconcile()
      }),
      // somebody was let in, or their role changed: the server's word (22.15)
      collabHub.on('access-changed', (msg) => {
        if (msg.senderId === 'server') this.reconcile()
      }),
    )
    this.reconcile()
  }

  stop(): void {
    for (const off of this.off) off()
    this.off = []
  }

  private reconcile(): void {
    const { attachedProjectId: projectId, serverRole, lastSyncAt } = useCrdtStore.getState()
    if (!projectId || !serverRole || !lastSyncAt) return
    const project = useStore.getState().projects[projectId]
    if (!project || project.pendingBootstrap) return
    const me = currentIdentity()
    if (!me.email) return
    this.put(projectId, [{ userId: me.userId, name: me.name, email: me.email, avatarUrl: me.avatarUrl, role: serverRole }])
    if (serverRole === 'owner' || serverRole === 'admin') void this.fromServer(projectId).catch(detached('RosterSync: read the members'))
  }

  private async fromServer(projectId: string): Promise<void> {
    const reply = await serverAcl.members(projectId)
    if (reply.state !== 'ok') return
    const joined = claimedMembers(reply.acl)
    this.put(projectId, joined)
    // an invitation somebody has answered, whichever device was told first
    const { invites } = useCollabStore.getState()
    if (invites[projectId]?.some((i) => i.status === 'pending' && joined.some((m) => sameAddress(m.email, i.email)))) await inviteService.refresh(projectId)
  }

  private put(projectId: string, rows: Row[]): boolean {
    const s = useCollabStore.getState()
    const before = s.members[projectId] ?? []
    const after = rows.reduce((list, row) => withMember(list, row, Date.now()) ?? list, before)
    if (after === before) return false
    s.setMembers(projectId, after)
    collabHub.broadcastState(projectId)
    return true
  }
}

export const rosterSync = new RosterSync()

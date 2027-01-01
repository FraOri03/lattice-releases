import { useStore } from '@/store/useStore'
import { yjsManager } from '@/lib/crdt/YjsManager'
import { LOCAL_ORIGIN } from '@/lib/crdt/ProjectRoom'
import { membersService } from './MembersService'
import {
  applyDescriptor,
  descriptorOf,
  descriptorWins,
  isDescriptor,
  type ProjectDescriptor,
} from './projectDescriptor'

/**
 * ProjectIdentitySync — a project's name, icon and owner, across devices.
 *
 * The counterpart to `RealtimeBoardSync` for the project record itself.
 * Boards, documents and code have travelled between devices since Phase 8;
 * the thing that *contains* them never did, so a project could be fully
 * synced and still have no name anywhere except the browser that made it.
 *
 * Both directions, because both are needed and neither is safe alone:
 *
 *  - **outgoing** — a device that holds the project publishes its identity
 *    into the room. Without this the room never has one to hand out, and the
 *    bootstrap below waits forever for a fact nobody wrote.
 *  - **incoming** — a device that is waiting for one (or holds an older one)
 *    takes what the room says. Without this a rename made on the owner's
 *    laptop is a rename nobody else ever sees.
 *
 * Conflicts are the project record's own last-writer-wins, read off
 * `updatedAt` — see `descriptorWins`. A shell put in place by the bootstrap
 * is the one exception, and it is the reason the rule is a function rather
 * than a comparison written twice.
 */

const DESCRIPTOR_KEY = 'descriptor'

class ProjectIdentitySync {
  private unsubscribeStore: (() => void) | null = null
  private offRoom: (() => void) | null = null
  private boundProjectId: string | null = null
  private bindSeq = 0
  /** Last JSON written to (or read from) the room, to break the echo loop. */
  private lastJson = new Map<string, string>()
  private applying = false
  /** Resolvers waiting for a shell to become a real project. */
  private waiters = new Map<string, Set<() => void>>()

  start(): void {
    if (this.unsubscribeStore) return
    void this.bind(useStore.getState().activeProjectId)

    this.unsubscribeStore = useStore.subscribe((state, prev) => {
      if (state.activeProjectId !== prev.activeProjectId) {
        void this.bind(state.activeProjectId)
        return
      }
      if (this.applying) return
      // a local rename/recolour is a change the room has to hear about
      if (state.projects !== prev.projects) this.publish(state.activeProjectId)
    })
  }

  stop(): void {
    this.unsubscribeStore?.()
    this.unsubscribeStore = null
    this.offRoom?.()
    this.offRoom = null
    this.boundProjectId = null
    this.lastJson.clear()
    for (const set of this.waiters.values()) for (const done of set) done()
    this.waiters.clear()
  }

  /**
   * Resolve once `projectId` is a real project rather than a shell.
   *
   * The bootstrap's wait, expressed where the answer actually arrives.
   * Resolves immediately when the project is already whole, so a caller
   * never has to check first and then subscribe — the gap between those two
   * is exactly where the descriptor lands on a fast connection.
   */
  whenIdentified(projectId: string, timeoutMs: number): Promise<boolean> {
    const settled = () => {
      const project = useStore.getState().projects[projectId]
      return !!project && !project.pendingBootstrap
    }
    if (settled()) return Promise.resolve(true)
    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout> | null = null
      const done = () => {
        if (timer) clearTimeout(timer)
        this.waiters.get(projectId)?.delete(done)
        resolve(settled())
      }
      if (!this.waiters.has(projectId)) this.waiters.set(projectId, new Set())
      this.waiters.get(projectId)!.add(done)
      timer = setTimeout(done, timeoutMs)
    })
  }

  private wake(projectId: string): void {
    const set = this.waiters.get(projectId)
    if (!set) return
    for (const done of [...set]) done()
  }

  /* ---------------- room binding ---------------- */

  private async bind(projectId: string): Promise<void> {
    const seq = ++this.bindSeq
    this.offRoom?.()
    this.offRoom = null
    this.boundProjectId = null

    const room = yjsManager.room(projectId)
    await room.loaded
    if (seq !== this.bindSeq) return // switched again while loading

    this.boundProjectId = projectId
    const map = room.projectMetadata()
    const handler = (_events: unknown, tx: { origin: unknown }) => {
      if (tx.origin === LOCAL_ORIGIN) return
      this.adopt(projectId)
    }
    map.observe(handler as Parameters<typeof map.observe>[0])
    this.offRoom = () => map.unobserve(handler as Parameters<typeof map.observe>[0])

    // whatever synced while we were away, then whatever we know that it doesn't
    this.adopt(projectId)
    this.publish(projectId)
  }

  /* ---------------- outgoing (store → room) ---------------- */

  /**
   * Publish this device's copy of the project's identity.
   *
   * A shell publishes nothing: it has no identity to offer, and writing the
   * placeholder would hand every other device the very "…" it is waiting to
   * be rid of.
   */
  private publish(projectId: string): void {
    if (projectId !== this.boundProjectId) return
    const project = useStore.getState().projects[projectId]
    if (!project || project.pendingBootstrap || project.deletedAt) return

    const descriptor = descriptorOf(project)
    const json = JSON.stringify(descriptor)
    if (this.lastJson.get(projectId) === json) return

    const room = yjsManager.room(projectId)
    const current = room.projectMetadata().get(DESCRIPTOR_KEY)
    // never overwrite a NEWER identity with an older one — the room may hold
    // a rename this device has not caught up with yet
    if (isDescriptor(current) && current.updatedAt > descriptor.updatedAt) return

    this.lastJson.set(projectId, json)
    room.transactContent(() => room.projectMetadata().set(DESCRIPTOR_KEY, descriptor))
  }

  /* ---------------- incoming (room → store) ---------------- */

  private adopt(projectId: string): void {
    if (projectId !== this.boundProjectId) return
    const room = yjsManager.room(projectId)
    const incoming = room.projectMetadata().get(DESCRIPTOR_KEY)
    if (!isDescriptor(incoming)) return

    const project = useStore.getState().projects[projectId]
    if (!project) return
    const wasPending = !!project.pendingBootstrap
    if (!descriptorWins(incoming, project)) return

    this.lastJson.set(projectId, JSON.stringify(incoming as ProjectDescriptor))
    this.applying = true
    try {
      useStore.setState((state) => {
        const target = state.projects[projectId]
        if (!target) return {}
        return {
          projects: { ...state.projects, [projectId]: applyDescriptor(target, incoming) },
        }
      })
    } finally {
      this.applying = false
    }

    if (!wasPending) return
    /**
     * The shell has become a project. `ensureOwner` refused to appoint
     * anybody while it was one (a device that has never held a project must
     * not decide who owns it), and the descriptor has just delivered the
     * `createdBy` it needed to name the right person.
     */
    membersService.ensureOwner(projectId)
    this.wake(projectId)
  }
}

export const projectIdentitySync = new ProjectIdentitySync()

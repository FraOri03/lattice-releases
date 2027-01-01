import { useEffect, useSyncExternalStore } from 'react'
import { isForgottenProject } from './forgottenProjects'
import { authService, loadStoredAccount } from '@/lib/auth/AuthService'
import { NotAuthenticatedError, sessionClient } from '@/lib/auth/sessionClient'
import { useStore } from '@/store/useStore'
import { useSyncStore } from '@/lib/sync/syncStore'
import { reconcileIndex } from '@/lib/dashboard/reconcileIndex'
import {
  EMPTY_ACCOUNT_INDEX,
  indexedWorkspace,
  publishedProject,
  type AccountIndex,
  type IndexedProject,
} from '@/types/accountIndex'

/**
 * The account index, client side (24.9).
 *
 * Two jobs, in this order, and the order is the feature:
 *
 * 1. **Render what exists before anything downloads.** On a machine with an
 *    empty local store the tree arrives from `/api/tree` and the dashboard
 *    draws it immediately, with each project marked as not-yet-local. Content
 *    follows; the surface does not wait for it.
 * 2. **Publish what this device has.** A project created offline is in no
 *    index until somebody says so, and this is what says so — on the next
 *    load with a session, without duplicating anything, because the write is
 *    an upsert on the project's own id.
 *
 * Offline-first does not regress, and that is a deliberate absence rather
 * than an accident: nothing here gates opening a project, deletes a local
 * record, or blocks on the network. With no session, no database or no
 * connection this module reports `unavailable` and the dashboard is exactly
 * what it was before the phase.
 */

const TREE_URL = '/api/tree'

export interface AccountIndexState {
  index: AccountIndex
  loading: boolean
  /** True when the server cannot answer at all — not when it answered "none". */
  unavailable: boolean
  /** Whether an answer has arrived. Not knowing is not the same as knowing none. */
  loaded: boolean
  /** Index entries with no local record: real projects, not on this device. */
  shells: IndexedProject[]
}

const BLANK: AccountIndexState = {
  index: EMPTY_ACCOUNT_INDEX,
  loading: false,
  unavailable: false,
  loaded: false,
  shells: [],
}

class AccountIndexService {
  private state: AccountIndexState = BLANK
  private inflight: Promise<void> | null = null
  private generation = 0
  private listeners = new Set<() => void>()

  current(): AccountIndexState {
    return this.state
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private set(patch: Partial<AccountIndexState>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) listener()
  }

  /** Forget everything — sign-out, or a switch of account. */
  reset(): void {
    this.generation += 1
    this.state = BLANK
    for (const listener of this.listeners) listener()
  }

  async load(force = false): Promise<void> {
    if (this.inflight) return this.inflight
    if (this.state.loaded && !force) return
    this.set({ loading: true })
    this.inflight = this.fetch().finally(() => {
      this.inflight = null
    })
    return this.inflight
  }

  private async fetch(): Promise<void> {
    const started = this.generation
    const settle = (patch: Partial<AccountIndexState>) => {
      if (this.generation !== started) return
      this.set(patch)
    }
    // no account here, no question to ask — the same gate `sharedIndex`
    // applies, and for the same reason (#257)
    if (!loadStoredAccount()) {
      settle({ loading: false, loaded: true, unavailable: true, index: EMPTY_ACCOUNT_INDEX })
      return
    }
    try {
      const res = await sessionClient.post(TREE_URL, { action: 'index' }, () =>
        authService.getAccessToken(),
      )
      // 501 (no database) and 401 (no session) are the same fact to a reader:
      // this deployment cannot answer for you
      if (!res.ok) {
        settle({
          loading: false,
          loaded: true,
          unavailable: true,
          index: EMPTY_ACCOUNT_INDEX,
        })
        return
      }
      const index = (await res.json()) as AccountIndex
      settle({ index, loading: false, loaded: true, unavailable: false })
      this.apply(index)
    } catch (err) {
      // a deployment with no database, or a browser with no session, genuinely
      // cannot be told; that is a state, not an error to show anybody
      settle({
        loading: false,
        loaded: true,
        unavailable: true,
        index: EMPTY_ACCOUNT_INDEX,
      })
      if (!(err instanceof NotAuthenticatedError)) console.warn('[tree] index unavailable', err)
    }
  }

  /**
   * Fold the index into the local tree, and say what it changed.
   *
   * The rules are in [`reconcileIndex`](./reconcileIndex.ts), pure and
   * asserted there. This is only the part that has to touch the store: apply
   * the patches, record the conflicts where the Drive sync already records
   * its own, and publish anything the server has never heard of.
   */
  private apply(index: AccountIndex): void {
    const store = useStore.getState()
    const result = reconcileIndex({
      index,
      projects: store.projects,
      workspaces: store.workspaces,
    })

    /**
     * The deletions first (32.9).
     *
     * A tombstoned project is not patched, not published and not rendered as
     * a shell — it is gone, and the only thing left to do with the local copy
     * is remove it. Doing it before the patches means nothing below is
     * applied to a project that is on its way out.
     */
    for (const id of result.toForget) this.forget(id)

    for (const [id, patch] of Object.entries(result.patch)) {
      store.updateProject(id, patch)
    }
    if (result.conflicts.length) {
      // the same list the Drive path writes to: a disagreement resolved
      // silently is the failure #316 exists to prevent, wherever it happens
      useSyncStore.getState().addConflicts(result.conflicts)
    }
    // a project this vault deleted for good is not "not here yet" (#769)
    this.set({
      shells: result.shells.filter(
        (entry) => !(entry.authority === 'unverified' && isForgottenProject(entry.id)),
      ),
    })

    if (result.toPublish.length) void this.publish()
  }

  /**
   * Drop a project the server states has been deleted (32.9).
   *
   * `purgeProject` is the local teardown that already exists and does all of
   * it: the content, the collaboration records, the Drive mirror and the
   * realtime rooms. Reusing it is the point — a second teardown written here
   * would be a second list of what a project owns, and the day they disagree
   * is the day something is left behind.
   *
   * ## The one case it cannot finish
   *
   * `purgeProject` refuses to remove the LAST project, which is a dashboard
   * invariant from 15.6 and not this module's to overturn. So when the
   * tombstoned project is the only one left, it is trashed instead: out of
   * the way and marked deleted, rather than sitting on Home as if nothing
   * had happened. Stated here rather than left as a surprise.
   */
  private forget(id: string): void {
    const store = useStore.getState()
    store.purgeProject(id)
    if (useStore.getState().projects[id]) {
      store.updateProject(id, { deletedAt: Date.now() })
    }
  }

  /**
   * Tell the server what this device holds.
   *
   * Metadata only, built through `publishedProject`/`indexedWorkspace` so a
   * field added to `Project` later cannot ride along by accident — and the
   * endpoint rebuilds it again, because a client is not the right place for
   * that guarantee to live alone.
   *
   * A published project carries no role and no owner: the type has nowhere to
   * put one. What this device holds is a claim, and the server decides what
   * that claim is worth by checking it against `project_memberships` — so a
   * project it refuses comes back in `rejected` rather than silently.
   */
  async publish(): Promise<void> {
    if (!loadStoredAccount()) return
    const store = useStore.getState()
    const workspaceOf = new Map<string, string>()
    for (const ws of Object.values(store.workspaces)) {
      for (const id of ws.projectIds) workspaceOf.set(id, ws.id)
    }
    try {
      const res = await sessionClient.post(
        TREE_URL,
        {
          action: 'publish',
          workspaces: Object.values(store.workspaces).map(indexedWorkspace),
          projects: Object.values(store.projects)
            .filter((p) => !p.pendingBootstrap)
            .map((p) => publishedProject(p, workspaceOf.get(p.id) ?? null)),
        },
        () => authService.getAccessToken(),
      )
      /*
       * A refusal is not a failure, and it is worth seeing rather than
       * swallowing: it means the server holds a project under an owner who
       * is not this account — most often a share that was revoked while this
       * device was offline. The local copy is untouched either way.
       */
      if (res.ok) {
        const answer = (await res.json().catch(() => null)) as { rejected?: string[] } | null
        if (answer?.rejected?.length) {
          console.info('[tree] not published — no membership:', answer.rejected)
        }
      }
    } catch (err) {
      // publishing is best-effort by design: the tree is still on this device
      if (!(err instanceof NotAuthenticatedError)) console.warn('[tree] publish failed', err)
    }
  }
}

export const accountIndex = new AccountIndexService()

/** Subscribe to the index, loading it on first use. */
export function useAccountIndex(): AccountIndexState {
  const state = useSyncExternalStore(
    (listener) => accountIndex.subscribe(listener),
    () => accountIndex.current(),
    () => BLANK,
  )
  useEffect(() => {
    void accountIndex.load()
  }, [])
  return state
}

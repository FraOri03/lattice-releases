import { nid } from '@/lib/id'
import type { AppNotification, CommentThread, NotificationType } from '@/types/collab'
import type { AssetDoc } from '@/types/model'
import { useCrdtStore } from '@/lib/crdt/crdtStore'
import { useSyncStore } from '@/lib/sync/syncStore'
import { useStore } from '@/store/useStore'
import { messages } from '@/lib/i18n/catalogs'
import { isAiTraceLocal } from '@/lib/ai/traceLocal'
import { readProvenance } from '@/lib/ai/provenance'
import { useCollabStore } from './collabStore'
import { mentionNames } from './memberRole'
import { allows } from './notificationPrefs'
import { currentIdentity } from './CollaborationProvider'
import { notices, roleWord } from '@/lib/i18n/notices'

/**
 * NotificationService (Phase 8) — the notification center's engine.
 *
 * Notifications are derived on THIS device from synced state, so they
 * work over every transport and read-state stays personal:
 *  - comment diffs → mention / reply / assignment / resolved
 *  - invite diffs  → invite (matched by my e-mail)
 *  - sync stores   → Drive failure, realtime connection failure
 *  - asset diffs   → an AI generation somebody else ran (21.7)
 *  - explicit notify() → GitHub sync results, conversion results,
 *    version restores (called by those flows)
 */

class NotificationService {
  private unsubs: (() => void)[] = []
  private started = false
  /** threads as last seen, keyed by id (diff base) */
  private lastThreads = new Map<string, CommentThread>()
  private primedComments = false
  /** Asset ids already accounted for, so a resync is not a notification. */
  private seenAssets = new Set<string>()
  private primedAssets = false
  private lastDriveError: string | null = null
  private lastRealtimeStatus = ''

  start(): void {
    if (this.started) return
    this.started = true

    // ---- comments: mention / reply / assignment / resolved ----
    this.unsubs.push(
      useCollabStore.subscribe((state, prev) => {
        if (state.comments === prev.comments) return
        this.diffComments(Object.values(state.comments).flat())
      }),
    )
    // prime the diff base without notifying about history
    this.diffComments(
      Object.values(useCollabStore.getState().comments).flat(),
      true,
    )
    this.primedComments = true

    // ---- an AI generation somebody else ran (21.7) ----
    this.unsubs.push(
      useStore.subscribe((state, prev) => {
        if (state.assets === prev.assets) return
        this.diffAiAssets(state.assets)
      }),
    )
    // Prime without notifying: everything already in the project on boot is
    // history, and announcing it would greet the user with yesterday's work.
    this.diffAiAssets(useStore.getState().assets, true)
    this.primedAssets = true

    // ---- invites addressed to me ----
    this.unsubs.push(
      useCollabStore.subscribe((state, prev) => {
        if (state.invites === prev.invites) return
        const me = currentIdentity().email.toLowerCase()
        if (!me) return
        const prevIds = new Set(
          Object.values(prev.invites).flat().map((i) => i.id),
        )
        for (const inv of Object.values(state.invites).flat()) {
          if (prevIds.has(inv.id) || inv.status !== 'pending') continue
          if (inv.email.toLowerCase() !== me) continue
          this.notify(inv.projectId, 'invite', notices().invitedBy(inv.invitedByName), notices().invitedAs(roleWord(inv.role)))
        }
      }),
    )

    // ---- Drive sync failures ----
    this.unsubs.push(
      useSyncStore.subscribe((state) => {
        const err = state.status === 'error' ? state.error : null
        if (err && err !== this.lastDriveError) {
          this.notify('', 'drive-failure', notices().driveFailed, err)
        }
        this.lastDriveError = err
      }),
    )

    // ---- realtime connection failures ----
    this.unsubs.push(
      useCrdtStore.subscribe((state) => {
        const key = `${state.status}:${state.detail ?? ''}`
        if (key === this.lastRealtimeStatus) return
        const wasHealthy = !/error|unauthorized/.test(this.lastRealtimeStatus)
        this.lastRealtimeStatus = key
        if ((state.status === 'error' || state.status === 'unauthorized') && wasHealthy) {
          this.notify(
            '',
            'realtime-failure',
            notices().realtimeFailed[0],
            state.detail ?? notices().realtimeFailed[1],
          )
        }
      }),
    )
  }

  stop(): void {
    for (const u of this.unsubs) u()
    this.unsubs = []
    this.lastThreads.clear()
    this.primedComments = false
    this.seenAssets.clear()
    this.primedAssets = false
    this.started = false
  }

  /**
   * Explicit notifications from flows (GitHub sync, conversion, restore).
   *
   * Every producer in this file funnels through here, which is why the
   * preference check lives here and nowhere else (14.4): one gate, and a
   * muted event is muted whichever code path raised it.
   */
  notify(
    projectId: string,
    type: NotificationType,
    title: string,
    body: string,
    link?: AppNotification['link'],
  ): void {
    if (!allows(useCollabStore.getState().notificationPrefs, type, 'inApp')) return
    useCollabStore.getState().pushNotification({
      id: nid('ntf'),
      projectId,
      type,
      title,
      body: body.slice(0, 300),
      createdAt: Date.now(),
      read: false,
      link,
    })
  }

  /**
   * A generation somebody ELSE ran landed in this project (Phase 21.7).
   *
   * Derived on this device from synced state, like every other notification
   * in this file — there is no push channel, and an AI completion is not
   * allowed to be the first thing that needs one.
   *
   * ## How "somebody else" is known without recording an author
   *
   * Provenance carries no author, deliberately: recording who made each
   * asset is a fact about a person that the record does not otherwise need.
   * What it does carry is the correlation id (21.11), and this device knows
   * every trace id it produced — they are in its own AI history. An AI asset
   * whose trace this device has never seen is one that arrived from
   * somebody else, and that is the whole test.
   *
   * A name is used when the room still has one: a peer whose presence is
   * still showing that trace. It usually is, because the asset syncs while
   * or just after the job ends. When it is not, the sentence says what
   * appeared rather than inventing who made it.
   */
  private diffAiAssets(assets: Record<string, AssetDoc>, prime = false): void {
    for (const asset of Object.values(assets)) {
      if (this.seenAssets.has(asset.id)) continue
      this.seenAssets.add(asset.id)
      if (prime || !this.primedAssets) continue

      const provenance = readProvenance(asset.ai)
      const traceId = provenance?.traceId
      // No trace means a record older than 21.11, or none at all. Either way
      // there is nothing to tell "ours" from "theirs" with, and guessing
      // would announce the user's own work back to them.
      if (!provenance || !traceId) continue
      // Ours. The job's own completion notification has already fired, or
      // is about to — either way the user does not need telling twice.
      if (isAiTraceLocal(traceId)) continue

      const t = messages[useStore.getState().locale]
      const action = t.ai.actions[provenance.actionId]
      const peer = Object.values(useCollabStore.getState().peers).find(
        (p) => p.generating?.traceId === traceId,
      )
      this.notify(
        // An asset with no project is a vault-level one; the notification
        // centre already treats an empty id as "not about a project".
        asset.projectId ?? '',
        'ai-job',
        peer ? t.ai.notifyPeerDone(peer.name, action) : t.ai.notifyPeerAppeared(action),
        t.ai.notifyPeerBody,
      )
    }
  }

  private diffComments(threads: CommentThread[], prime = false): void {
    const identity = currentIdentity()
    const myId = identity.userId
    const myNames = new Set(mentionNames(identity))

    for (const t of threads) {
      const before = this.lastThreads.get(t.id)
      this.lastThreads.set(t.id, t)
      if (prime || !this.primedComments) continue

      const linkFor = (thread: CommentThread): AppNotification['link'] => ({
        kind: 'thread',
        id: thread.targetId,
        threadId: thread.id,
      })

      // new thread by someone else mentioning me
      if (!before && t.authorId !== myId && t.mentions.some((m) => myNames.has(m))) {
        this.notify(t.projectId, 'mention', notices().mentioned(t.authorName), t.body, linkFor(t))
        continue
      }
      if (!before) continue

      // new replies from others on threads I authored or participate in
      if (t.replies.length > before.replies.length) {
        const fresh = t.replies.slice(before.replies.length)
        const involved =
          t.authorId === myId ||
          t.assigneeId === myId ||
          before.replies.some((r) => r.authorId === myId)
        for (const r of fresh) {
          if (r.authorId === myId) continue
          if (t.mentions.some((m) => myNames.has(m)) || involved) {
            this.notify(t.projectId, 'reply', notices().replied(r.authorName), r.body, linkFor(t))
          }
        }
      }

      // assigned to me by someone else
      if (t.assigneeId === myId && before.assigneeId !== myId) {
        this.notify(
          t.projectId,
          'assignment',
          notices().assigned,
          t.body,
          linkFor(t),
        )
      }

      // my thread resolved/reopened by someone else
      if (t.resolved !== before.resolved && t.authorId === myId && t.resolvedBy !== myId) {
        this.notify(
          t.projectId,
          'comment-resolved',
          t.resolved
            ? notices().resolved(t.resolvedByName)
            : notices().reopened,
          t.body,
          linkFor(t),
        )
      }
    }
  }
}

export const notificationService = new NotificationService()

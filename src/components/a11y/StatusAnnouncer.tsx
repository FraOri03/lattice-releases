import { useEffect, useRef } from 'react'
import { useSyncStore } from '@/lib/sync/syncStore'
import { useCrdtStore } from '@/lib/crdt/crdtStore'
import { usePeers } from '@/lib/collab/useCollab'
import { announce } from '@/lib/a11y/announcer'
import { useI18n } from '@/lib/i18n'
import type { SyncStatus } from '@/types/model'
import type { RealtimeStatus } from '@/types/collab'

/**
 * The states that change without anybody asking, said out loud (22.7).
 *
 * Sync, realtime and presence all report themselves in the top bar and
 * nowhere else. Somebody who cannot see the top bar — or who is not looking
 * at it — learns that their work stopped syncing when they find out the
 * hard way. `docs/limitations.md` recorded it as "toast/status changes are
 * not fully announced via `aria-live`", and this is the piece that was
 * missing: the live region has existed since Phase 7, and nothing was
 * putting these transitions into it.
 *
 * ## Once each, and only on a change
 *
 * A status store publishes on every write, not only when the value moves,
 * so announcing from a subscription without a comparison would read the
 * same sentence on a loop — which is worse than silence, because a screen
 * reader that never stops talking gets muted. Every announcement here is
 * gated on the value differing from the last one announced.
 *
 * ## Polite, except where the user has to act
 *
 * `polite` for routine changes — synced, connected, someone joined — so
 * they wait for a gap rather than interrupting what is being read.
 * `assertive` for the two that mean work is not being saved, which is the
 * one category where waiting is the wrong answer.
 *
 * The wording is the chips' own, out of the i18n catalogue, so what is
 * announced and what is on screen are the same words (22.5's one
 * vocabulary). A screen-reader user and a sighted user describing the same
 * problem should use the same phrase.
 */

/** Sync states that mean the user has to do something. */
const SYNC_ACTIONABLE: ReadonlySet<SyncStatus> = new Set(['error'])
/** Realtime states that mean the same. */
const REALTIME_ACTIONABLE: ReadonlySet<RealtimeStatus> = new Set(['unauthorized', 'error'])

/**
 * The assertive half of the live region.
 *
 * Rendered here rather than in `LiveRegion` because it is a different
 * politeness setting and must be a separate element: a region cannot be
 * polite and assertive at once, and swapping the attribute on one node is
 * unreliable across screen readers.
 */
function useAssertive() {
  const ref = useRef<HTMLDivElement>(null)
  const say = (message: string) => {
    const node = ref.current
    if (!node) return
    // cleared first, so the same sentence twice is still two announcements
    node.textContent = ''
    window.setTimeout(() => {
      if (ref.current) ref.current.textContent = message
    }, 50)
  }
  return { ref, say }
}

export function StatusAnnouncer() {
  const t = useI18n()
  const syncStatus = useSyncStore((s) => s.status)
  const syncError = useSyncStore((s) => s.error)
  const realtimeStatus = useCrdtStore((s) => s.status)
  const peers = usePeers()
  const { ref, say } = useAssertive()

  const lastSync = useRef<SyncStatus | null>(null)
  const lastRealtime = useRef<RealtimeStatus | null>(null)
  const lastPeers = useRef<string[] | null>(null)

  useEffect(() => {
    if (lastSync.current === syncStatus) return
    // the first value is the state the app opened in, not a transition
    const first = lastSync.current === null
    lastSync.current = syncStatus
    if (first) return

    const label =
      syncStatus === 'error'
        ? (syncError ?? t.syncChip.syncError)
        : syncStatus === 'synced'
          ? t.syncChip.synced
          : syncStatus === 'syncing'
            ? t.syncChip.syncing
            : syncStatus === 'offline'
              ? t.syncChip.offline
              : syncStatus === 'connecting'
                ? t.syncChip.connecting
                : null
    if (!label) return
    const sentence = t.a11y.syncAnnouncement(label)
    if (SYNC_ACTIONABLE.has(syncStatus)) say(sentence)
    else announce(sentence)
  }, [syncStatus, syncError, t, say])

  useEffect(() => {
    if (lastRealtime.current === realtimeStatus) return
    const first = lastRealtime.current === null
    lastRealtime.current = realtimeStatus
    if (first) return

    const sentence = t.a11y.realtimeAnnouncement(t.realtime[realtimeStatus])
    if (REALTIME_ACTIONABLE.has(realtimeStatus)) say(sentence)
    else announce(sentence)
  }, [realtimeStatus, t, say])

  useEffect(() => {
    const names = peers.map((p) => p.name).sort()
    const previous = lastPeers.current
    lastPeers.current = names
    if (previous === null) return

    const joined = names.filter((n) => !previous.includes(n))
    const left = previous.filter((n) => !names.includes(n))
    // one sentence per round, not one per person: three people arriving at
    // once is one event to a listener, not three interruptions
    if (joined.length) announce(t.a11y.peersJoined(joined))
    if (left.length) announce(t.a11y.peersLeft(left))
  }, [peers, t])

  return <div ref={ref} aria-live="assertive" role="alert" aria-atomic="true" className="sr-only" />
}

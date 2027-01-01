import { isAiActionId, type AiActionId } from './actions.js'

/**
 * What the other people in the room are generating (Phase 21.7, #268).
 *
 * Derived from presence and from nothing else. A job is interesting while it
 * runs and uninteresting once it has ended, because what it produced is an
 * asset and the asset speaks for itself — so this reads
 * `PresencePeer.generating` rather than introducing a second, durable idea
 * of "jobs in this room" that would then have to be reconciled with the
 * ledger.
 *
 * ## Duplicate work: visible, not coalesced
 *
 * The issue asks for two people running the same action on the same object
 * to be "at minimum visible; at best coalesced". It is visible, and it is
 * deliberately **not** coalesced. Coalescing would mean one person's job
 * silently satisfying another person's request, and the two are not
 * interchangeable: they are separate reservations against separate
 * allowances, with separate tickets, separate provenance and separate rows
 * in two different people's history. Handing B the asset A paid for would
 * make A's ledger line describe work B received — which is the one thing
 * `docs/architecture/ai.md` says a ledger line must never do.
 *
 * What is ruled out is *silently* paying twice. The surface says "Ada is
 * already generating this" before the button is pressed, so a second run is
 * a decision rather than an accident.
 *
 * Dependency-free apart from the catalogue, and takes a plain array rather
 * than reading a store, so it can be tested without a room.
 */

/** The presence shape this module reads. Structural, so a test needs no peer. */
export interface AiGeneratingPeer {
  readonly sessionId: string
  readonly userId: string
  readonly name: string
  readonly color?: string
  readonly generating?: {
    readonly actionId: string
    readonly traceId: string
    readonly targetId?: string
    readonly startedAt: number
  }
}

export interface AiPeerJob {
  readonly sessionId: string
  readonly userId: string
  readonly name: string
  readonly color?: string
  readonly actionId: AiActionId
  readonly traceId: string
  readonly targetId?: string
  readonly startedAt: number
}

/**
 * How long a peer may claim to be generating before it is ignored.
 *
 * Presence is pruned on its own heartbeat, but a tab killed mid-job leaves
 * its last beat behind for the pruning window — and a job that outlives the
 * longest action's deadline by this much is not running, whatever the beat
 * says. Better to under-report than to show a spinner for work that ended.
 */
const STALE_AFTER_MS = 10 * 60_000

/**
 * Every generation the room can currently see, oldest first.
 *
 * Oldest first because that is the order they will finish in, and a list
 * that reordered itself as jobs started would be unreadable in a panel that
 * is open while they run.
 */
export function peerJobs(
  peers: readonly AiGeneratingPeer[],
  now: number = Date.now(),
): AiPeerJob[] {
  const jobs: AiPeerJob[] = []
  for (const peer of peers) {
    const generating = peer.generating
    if (!generating) continue
    // An unknown action id is a peer on a newer build than this one. Its job
    // is real; this build simply has no name for it, and showing an id would
    // be worse than not listing it.
    if (!isAiActionId(generating.actionId)) continue
    if (now - generating.startedAt > STALE_AFTER_MS) continue
    jobs.push({
      sessionId: peer.sessionId,
      userId: peer.userId,
      name: peer.name,
      color: peer.color,
      actionId: generating.actionId,
      traceId: generating.traceId,
      targetId: generating.targetId,
      startedAt: generating.startedAt,
    })
  }
  return jobs.sort((a, b) => a.startedAt - b.startedAt)
}

/**
 * Somebody else already generating the same thing, or null.
 *
 * "The same thing" is the same action on the same target. Without a target —
 * a text-to-image, which is made from nothing — two people running it at
 * once are doing two different pieces of work and there is nothing to warn
 * about. With one, they are almost certainly duplicating each other.
 */
export function duplicateJob(
  peers: readonly AiGeneratingPeer[],
  actionId: AiActionId,
  targetId: string | undefined,
  now: number = Date.now(),
): AiPeerJob | null {
  if (!targetId) return null
  return (
    peerJobs(peers, now).find(
      (job) => job.actionId === actionId && job.targetId === targetId,
    ) ?? null
  )
}

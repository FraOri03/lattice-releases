import { nid } from '@/lib/id'
import { DEFAULT_HISTORY_LIMITS, type HistoryEntry, type HistoryLimits, type HistoryState } from '../../../services/history'

/**
 * Forge's use of the Core history (25.5), with one difference stated plainly:
 * the byte cost of an entry is **the pixels it keeps alive**, not the length
 * of its patch. A raster patch is a few dozen tile ids — a hundred bytes of
 * JSON — and holds megabytes of tiles in the store; costing it by its JSON
 * would let the 64 MB undo budget hold gigabytes. So the editor states each
 * entry's bytes, and this commit applies the Core's limits to them, with the
 * Core's per-origin rule (only the committer's own entries are trimmed).
 *
 * Everything else — which entry undoes next, moving entries between past and
 * future — is the Core's own functions, unchanged.
 */

export function newEntry(label: string, patch: unknown, inverse: unknown, objectIds: readonly string[], origin: string): Omit<HistoryEntry, 'bytes'> {
  return { id: nid('ctx'), label, patch, inverse, objectIds, origin, at: Date.now() }
}

/** Commit with a stated cost. Returns the new state and the entries the limits dropped. */
export function commitCosted(
  state: HistoryState,
  entry: Omit<HistoryEntry, 'bytes'>,
  bytes: number,
  limits: HistoryLimits = DEFAULT_HISTORY_LIMITS,
): { state: HistoryState; dropped: HistoryEntry[] } {
  const past = [...state.past, { ...entry, bytes }]
  const mine = past.filter((e) => e.origin === entry.origin)
  let kept = mine.length > limits.maxEntries ? mine.slice(mine.length - limits.maxEntries) : mine
  let total = kept.reduce((sum, e) => sum + e.bytes, 0)
  while (total > limits.maxBytes && kept.length > 1) {
    total -= kept[0].bytes
    kept = kept.slice(1)
  }
  const surviving = new Set(kept)
  const dropped = mine.filter((e) => !surviving.has(e))
  // a new action makes the committer's own undone future unreachable; everybody else's stays
  const futureDropped = state.future.filter((e) => e.origin === entry.origin)
  return {
    state: {
      past: dropped.length ? past.filter((e) => e.origin !== entry.origin || surviving.has(e)) : past,
      future: state.future.filter((e) => e.origin !== entry.origin),
    },
    dropped: [...dropped, ...futureDropped],
  }
}

/** Keep only the newest `keep` of `origin`'s entries (memory critical). The entries dropped. */
export function trimTo(state: HistoryState, origin: string, keep: number): { state: HistoryState; dropped: HistoryEntry[] } {
  const mine = state.past.filter((e) => e.origin === origin)
  if (mine.length <= keep) return { state, dropped: [] }
  const dropped = mine.slice(0, mine.length - keep)
  const gone = new Set(dropped)
  return { state: { past: state.past.filter((e) => !gone.has(e)), future: state.future }, dropped }
}

import { nid } from '@/lib/id'
import type { CreativeTransaction } from '../core/capabilities'

/**
 * Undo, redo and the transaction model (25.5).
 *
 * ## One drag is one entry
 *
 * History entries are **semantic transactions, not raw mutations**. The Trace
 * prototype states this in its own source and it is the right call: an undo
 * stack of raw mutations is a stack whose steps mean nothing to the person
 * pressing the key, and "align nine objects" becoming nine undos is the single
 * most common way a creative tool wastes somebody's afternoon.
 *
 * A transaction is opened, mutated into, and committed. Nothing enters the
 * stack until the commit, which is what makes a drag one entry however many
 * pointer moves it took.
 *
 * ## Undo rolls back only your own actions
 *
 * Yjs's `UndoManager` scopes undo by **origin**, and that constraint decides
 * the design rather than being worked around: each client's transactions carry
 * its own origin, and undo walks only its own stack. The alternative — a
 * global stack — means pressing Ctrl+Z undoes a colleague's work, which is
 * indefensible in a shared document and is why every collaborative editor that
 * tried it stopped.
 *
 * The consequence to state plainly: undo behaves the *same* alone and in a
 * session. There is no "undo is different when someone else is here" mode,
 * because the scoping is always on.
 *
 * ## Memory
 *
 * The stack is capped by count and by an estimated byte cost, both from the
 * 25.7 budgets. A raster environment can produce a transaction whose inverse
 * is a full-resolution tile, and an uncapped undo stack in that environment is
 * a tab that runs out of memory in twenty minutes.
 */

export interface HistoryLimits {
  /** Most entries kept, per origin. */
  maxEntries: number
  /** Most bytes of patch data kept, per origin. */
  maxBytes: number
}

/**
 * Everything about `origin` other than the reads (34.8, #411).
 *
 * The doctrine above is enforced on the read path — `nextUndo` and `nextRedo`
 * filter — and was not enforced on either write path. Both of the resulting
 * defects were the same mistake: a rule stated about *one* person, applied to
 * the whole room.
 *
 *  - `commit` cleared the entire redo stack. "A new action after an undo makes
 *    the undone future unreachable" is true of *my* action and *my* future; it
 *    says nothing about yours. Alice drawing a rectangle emptied Bob's redo.
 *  - `evict` applied both limits to the whole `past` and dropped oldest-first,
 *    whoever made it. Three people in a document got ~66 entries each rather
 *    than 200, split by recency of the room; and since one transaction in a
 *    raster environment can be a full-resolution tile, one person painting
 *    silently evicted everybody else's undo history. That is not a stranger
 *    undoing your work — it is a stranger deleting your ability to.
 *
 * Both are pure functions over `HistoryState`, so both are reproducible with
 * three `commit` calls and no session, and both are cheap now: the four
 * environments are the callers and none of them exists yet.
 */

export const DEFAULT_HISTORY_LIMITS: HistoryLimits = { maxEntries: 200, maxBytes: 64 * 1024 * 1024 }

export interface HistoryEntry extends CreativeTransaction {
  /** Who made it. Undo only ever walks entries whose origin is the local one. */
  origin: string
  /** Estimated cost of holding the patch and its inverse. */
  bytes: number
}

export interface HistoryState {
  past: HistoryEntry[]
  future: HistoryEntry[]
}

export const EMPTY_HISTORY: HistoryState = { past: [], future: [] }

/** A transaction being built. Not on the stack until `commit`. */
export interface OpenTransaction {
  id: string
  label: string
  objectIds: string[]
  patch: unknown
  inverse: unknown
  at: number
}

export function beginTransaction(label: string): OpenTransaction {
  return { id: nid('ctx'), label, objectIds: [], patch: null, inverse: null, at: Date.now() }
}

/**
 * A rough byte cost for a patch. JSON length rather than a real measurement,
 * because the number only has to order transactions sensibly for eviction —
 * and a binary payload declares its own size through `byteLength`, which this
 * picks up.
 */
export function estimateBytes(patch: unknown): number {
  if (patch === null || patch === undefined) return 0
  if (patch instanceof ArrayBuffer) return patch.byteLength
  if (ArrayBuffer.isView(patch)) return patch.byteLength
  try {
    return JSON.stringify(patch)?.length ?? 0
  } catch {
    return 0
  }
}

/**
 * Commit a transaction. Committing clears **the committer's** redo stack,
 * because a new action after an undo makes the undone future unreachable — the
 * alternative is a tree, and a tree is a feature nobody asked for that every
 * user finds confusing.
 *
 * Everybody else's future is untouched: it was not made unreachable by
 * somebody else acting, and clearing it was 34.8 (#411).
 */
export function commit(
  state: HistoryState,
  /** `bytes` when the caller knows better than the length of the patch: one whose two sides share most of what they hold. */
  entry: Omit<HistoryEntry, 'bytes'> & { bytes?: number },
  limits: HistoryLimits = DEFAULT_HISTORY_LIMITS,
): HistoryState {
  const bytes = entry.bytes ?? estimateBytes(entry.patch) + estimateBytes(entry.inverse)
  return {
    past: evict([...state.past, { ...entry, bytes }], limits, entry.origin),
    future: state.future.filter((e) => e.origin !== entry.origin),
  }
}

/**
 * Apply the limits to `origin`'s own entries, leaving everyone else's alone.
 *
 * Only the committing origin is trimmed, which is enough: every entry arrives
 * through a `commit`, so each origin is trimmed as it grows. Order is
 * preserved across the whole stack — the kept entries are filtered back into
 * their original positions rather than appended — because `undo` walks `past`
 * backwards and the interleaving is what makes that mean anything.
 */
function evict(
  past: HistoryEntry[],
  limits: HistoryLimits,
  origin: string,
): HistoryEntry[] {
  const mine = past.filter((e) => e.origin === origin)
  let kept = mine.length > limits.maxEntries ? mine.slice(mine.length - limits.maxEntries) : mine
  let total = kept.reduce((sum, e) => sum + e.bytes, 0)
  while (total > limits.maxBytes && kept.length > 1) {
    total -= kept[0].bytes
    kept = kept.slice(1)
  }
  if (kept.length === mine.length) return past
  const surviving = new Set(kept)
  return past.filter((e) => e.origin !== origin || surviving.has(e))
}

/**
 * The next entry `origin` would undo — the newest of *its own*, not the newest
 * overall. Returns `null` when this client has nothing left to undo, even if
 * somebody else does.
 */
export function nextUndo(state: HistoryState, origin: string): HistoryEntry | null {
  for (let i = state.past.length - 1; i >= 0; i--) {
    if (state.past[i].origin === origin) return state.past[i]
  }
  return null
}

export function nextRedo(state: HistoryState, origin: string): HistoryEntry | null {
  for (let i = state.future.length - 1; i >= 0; i--) {
    if (state.future[i].origin === origin) return state.future[i]
  }
  return null
}

/** Move an entry from past to future. The caller applies its inverse. */
export function undo(
  state: HistoryState,
  origin: string,
): { state: HistoryState; entry: HistoryEntry } | null {
  const entry = nextUndo(state, origin)
  if (!entry) return null
  return {
    state: {
      past: state.past.filter((e) => e !== entry),
      future: [...state.future, entry],
    },
    entry,
  }
}

/** Move an entry from future back to past. The caller applies its patch. */
export function redo(
  state: HistoryState,
  origin: string,
): { state: HistoryState; entry: HistoryEntry } | null {
  const entry = nextRedo(state, origin)
  if (!entry) return null
  return {
    state: {
      past: [...state.past, entry],
      future: state.future.filter((e) => e !== entry),
    },
    entry,
  }
}

/** Total bytes held, so the status bar and 25.7 can both see the pressure. */
export function historyBytes(state: HistoryState): number {
  return [...state.past, ...state.future].reduce((sum, e) => sum + e.bytes, 0)
}

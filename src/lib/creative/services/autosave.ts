/**
 * Autosave, recovery and the offline queue (25.5).
 *
 * ## The rule
 *
 * Autosave is honest: **if something could not be saved, the app says so**, in
 * the pattern `docs/limitations.md` already establishes and in the status-bar
 * slot 25.10 reserves for it. It does not retry silently until the tab closes
 * and it never shows "saved" for a write that failed.
 *
 * ## The three states that are not "saved"
 *
 * - **failed** — the write was attempted and rejected. The work is still in
 *   memory and still on this device's queue; nothing has been lost, and the
 *   status bar says which.
 * - **offline** — no write was attempted. Queued, and it will go when the
 *   connection returns. This is normal for a local-first app and is not an
 *   error state.
 * - **quota** — there is no room. This one cannot be resolved by waiting, so
 *   it says something different from `offline`, which is the whole reason it
 *   is not folded into `failed`.
 *
 * ## Debounce, and the one thing it must not do
 *
 * Autosave debounces, because writing on every keystroke is how a large
 * document becomes unusable. What it must not do is debounce away a save that
 * was already due when the tab is closing — `flush` exists for exactly that
 * moment, and the recovery record is written *before* the real save is
 * attempted rather than after it succeeds.
 */

export type SaveState =
  | { state: 'idle' }
  | { state: 'pending' }
  | { state: 'saving' }
  | { state: 'saved'; at: number; version: number }
  | { state: 'failed'; at: number; message: string }
  | { state: 'offline'; queued: number }
  | { state: 'quota' }

export interface AutosaveOptions {
  /** Quiet period before a save is attempted, in ms. */
  debounceMs: number
  /** Save regardless after this long with pending changes. */
  maxDelayMs: number
}

export const DEFAULT_AUTOSAVE: AutosaveOptions = { debounceMs: 1200, maxDelayMs: 15000 }

export interface RecoveryRecord {
  documentId: string
  /** Written before the save is attempted, so a crash mid-save is recoverable. */
  payload: unknown
  at: number
  /** The version the document was at when this was written. */
  baseVersion: number
}

/**
 * The autosave scheduler, as a value with no timers of its own.
 *
 * Timers live in the caller so this is testable without fake clocks and
 * usable from a worker. `due` answers "should a save run now", which is the
 * only decision the scheduler actually makes.
 */
export interface AutosaveState {
  dirtySince: number | null
  lastChangeAt: number | null
  save: SaveState
}

export const IDLE_AUTOSAVE: AutosaveState = {
  dirtySince: null,
  lastChangeAt: null,
  save: { state: 'idle' },
}

export function markChanged(state: AutosaveState, now: number): AutosaveState {
  return {
    dirtySince: state.dirtySince ?? now,
    lastChangeAt: now,
    save: { state: 'pending' },
  }
}

export function due(
  state: AutosaveState,
  now: number,
  options: AutosaveOptions = DEFAULT_AUTOSAVE,
): boolean {
  if (state.dirtySince === null || state.lastChangeAt === null) return false
  if (now - state.lastChangeAt >= options.debounceMs) return true
  return now - state.dirtySince >= options.maxDelayMs
}

export function markSaved(version: number, now: number): AutosaveState {
  return { dirtySince: null, lastChangeAt: null, save: { state: 'saved', at: now, version } }
}

/**
 * A failed save keeps the document dirty. That is the difference between an
 * honest failure and a lost change: the next autosave tick tries again, and
 * the status bar goes on saying it has not been written.
 */
export function markFailed(state: AutosaveState, message: string, now: number): AutosaveState {
  return { ...state, save: { state: 'failed', at: now, message } }
}

export function markOffline(state: AutosaveState, queued: number): AutosaveState {
  return { ...state, save: { state: 'offline', queued } }
}

export function markQuota(state: AutosaveState): AutosaveState {
  return { ...state, save: { state: 'quota' } }
}

/**
 * Is there work this device is holding that the cloud has not got?
 *
 * Every state except `idle` and `saved` (34.10, #413). `pending` and `saving`
 * used to be missing, and both are cases where the answer is yes:
 *
 *  - `pending` is set by `markChanged` the instant somebody types. The
 *    document is dirty, `dirtySince` is set, and nothing has been written —
 *    for up to `maxDelayMs`, which is 15 seconds of continuous typing.
 *  - `saving` is a write in flight: attempted, not acknowledged. If the tab
 *    goes now it is unknown whether it landed.
 *
 * The plausible caller is a `beforeunload` guard or the "you have unsaved
 * work" line in the status bar, and it was silent about exactly the case it
 * exists to catch. The module's rule is that it never shows "saved" for a
 * write that failed; the mirror of it is that it must not say "nothing to
 * save" for a write that has not happened — which is also what
 * `statusSlotState` below already says, mapping `pending` to `'saving'`.
 */
export function hasUnsyncedWork(state: AutosaveState): boolean {
  return state.save.state !== 'idle' && state.save.state !== 'saved'
}

/** What the status bar shows. One mapping, so every environment agrees. */
export function statusSlotState(
  state: AutosaveState,
): 'saved' | 'saving' | 'failed' | 'offline' | 'realtime-down' | 'quota' {
  switch (state.save.state) {
    // an untouched document is saved, because there is nothing to write; the
    // alternative is a status bar that says "saving" over a document nobody
    // has typed into
    case 'idle':
    case 'saved':
      return 'saved'
    case 'saving':
    case 'pending':
      return 'saving'
    case 'failed':
      return 'failed'
    case 'offline':
      return 'offline'
    case 'quota':
      return 'quota'
  }
}

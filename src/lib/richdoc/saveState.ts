import { useSyncExternalStore } from 'react'

/**
 * Whether a document has a change its editor has not written yet (37.16).
 *
 * The rich editor writes a document's body a moment after the last keystroke;
 * meanwhile the change is only in the editor. The inspector's *State* says so
 * — "Saving…", then "Saved" — and only the editor knows, so it reports here:
 * a set of ids, beside the store rather than in it, because a keystroke must
 * not be a store write.
 */

const pending = new Set<string>()
const listeners = new Set<() => void>()

export const docSaveState = {
  /** The editor has a change of `id`'s not yet written, or no longer has. */
  mark(id: string, unsaved: boolean): void {
    if (unsaved === pending.has(id)) return
    if (unsaved) pending.add(id)
    else pending.delete(id)
    for (const fn of [...listeners]) fn()
  },
  isPending(id: string): boolean {
    return pending.has(id)
  },
  subscribe(fn: () => void): () => void {
    listeners.add(fn)
    return () => {
      listeners.delete(fn)
    }
  },
}

/** Is a change to this document waiting to be written. */
export function useDocSaving(id: string): boolean {
  return useSyncExternalStore(docSaveState.subscribe, () => docSaveState.isPending(id))
}

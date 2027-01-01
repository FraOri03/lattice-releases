import { create } from 'zustand'

/**
 * A single app-wide polite live region (rendered by <LiveRegion/>). UI code
 * and keyboard controllers call `announce(...)` after an action that isn't
 * self-evident to a screen-reader user — a card moved, a link was made, a
 * status changed. The nonce guarantees the DOM text differs even when the
 * same message repeats, so assistive tech re-reads it.
 */
interface A11yState {
  message: string
  nonce: number
  announce: (message: string) => void
}

export const useAnnouncer = create<A11yState>()((set) => ({
  message: '',
  nonce: 0,
  announce: (message) => set((s) => ({ message, nonce: s.nonce + 1 })),
}))

/** Imperative announce for services/controllers outside React. */
export function announce(message: string): void {
  useAnnouncer.getState().announce(message)
}

const pending = new Map<string, ReturnType<typeof setTimeout>>()

/** How long a stream has to go quiet before its result is announced. */
export const SETTLE_MS = 250

/**
 * Announce the **result** of a stream of changes, not every frame of it.
 *
 * The nonce above is correct for the discrete events it was written for: a
 * card added, a link made. Applied to a held arrow key -- which auto-repeats
 * roughly 30 times a second, and which is how a keyboard user moves a card
 * across a board -- it becomes a guarantee that the region's text changes 30
 * times a second and that every one of those changes is forced through the
 * screen reader's queue.
 *
 * Each call replaces the pending message and restarts the quiet timer, so a
 * run produces exactly one announcement: the position it settled at. `key`
 * separates independent streams -- a drag and a nudge do not cancel each
 * other. Polite by nature; nothing here is urgent.
 */
export function announceSettled(message: string, key = 'settled', quietMs = SETTLE_MS): void {
  const running = pending.get(key)
  if (running) clearTimeout(running)
  pending.set(
    key,
    setTimeout(() => {
      pending.delete(key)
      announce(message)
    }, quietMs),
  )
}

/** Drop a pending settled announcement -- on unmount, or when it is moot. */
export function cancelSettled(key = 'settled'): void {
  const running = pending.get(key)
  if (running) {
    clearTimeout(running)
    pending.delete(key)
  }
}

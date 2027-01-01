/**
 * Counting presses (26.9): which press of a double- or triple-click this one
 * is. Chromium reports `detail` 0 on every `pointerdown` — only the mouse
 * events carry the click count — so the canvas counts for itself: a press
 * within the usual double-click interval and a few pixels of the last one
 * continues its count; anything else starts again at one.
 */

export interface PressState {
  n: number
  t: number
  x: number
  y: number
}

export const NO_PRESS: PressState = { n: 0, t: -Infinity, x: 0, y: 0 }

/** Milliseconds and pixels within which a press continues the count. */
export const PRESS_INTERVAL_MS = 500
export const PRESS_SLOP_PX = 4

export function nextPress(last: PressState, t: number, x: number, y: number): PressState {
  const continues = t - last.t < PRESS_INTERVAL_MS && Math.hypot(x - last.x, y - last.y) <= PRESS_SLOP_PX
  return { n: continues ? last.n + 1 : 1, t, x, y }
}

import { SEEN } from '../slotNames'
import { staysOpen } from '../stayOpen'
import { vaultLocal } from '../vaultLocal'
import { vaultKey } from '../vaultScope'
import { lockVault } from './handover'

/**
 * Locking after a time in which nobody did anything, in any tab (48.5). Off until
 * somebody chooses a time in Settings.
 *
 * The time of the last touch is in localStorage, in clear, for all the tabs. It is
 * compared with the clock and not counted by a timer: a PC that slept locks as it
 * wakes, before whoever woke it gets to touch anything.
 */

const LIMIT = vaultKey('lattice-vault-idle')
const KEPT = vaultKey(SEEN)
export const IDLE_MINUTES = [0, 5, 15, 30, 60] as const
const LOOK_MS = 15_000
const TOUCH_MS = 5_000
/** Timers are never this late in a page left behind, only in a PC that slept. */
const ASLEEP_MS = 150_000
const TOUCHES = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'focus'] as const

/** 0 for never. */
export function idleMinutes(): number {
  const kept = Number(vaultLocal.getItem(LIMIT))
  return IDLE_MINUTES.find((minutes) => minutes === kept) ?? 0
}

export function setIdleMinutes(minutes: number): void {
  if (!minutes) return vaultLocal.removeItem(LIMIT)
  // from now, and not from a touch that nobody was counting
  localStorage.setItem(KEPT, String(Date.now()))
  vaultLocal.setItem(LIMIT, String(minutes))
}

/** A talk is given in full screen, and a film watched, with nobody at the keys. */
const inUse = () => staysOpen() || !!document.fullscreenElement || [...document.querySelectorAll<HTMLMediaElement>('video, audio')].some((media) => !media.paused)

export function lockWhenIdle(): void {
  let looked = Date.now()
  let over = false
  const seen = () => localStorage.setItem(KEPT, String(Date.now()))
  const look = (touched: boolean) => {
    const now = Date.now()
    const awake = now - looked < ASLEEP_MS
    looked = now
    const minutes = over ? 0 : idleMinutes()
    if (!minutes) return
    if (awake && inUse()) return seen()
    if (now - Number(localStorage.getItem(KEPT)) < minutes * 60_000) return touched ? seen() : undefined
    over = true
    lockVault()
  }
  let counted = 0
  const touched = () => {
    if (Date.now() - counted < TOUCH_MS) return
    counted = Date.now()
    // it is counted after the look: it may be the one that woke the PC
    look(true)
  }
  seen()
  for (const touch of TOUCHES) window.addEventListener(touch, touched, { capture: true, passive: true })
  document.addEventListener('visibilitychange', () => look(false))
  setInterval(() => look(false), LOOK_MS)
}

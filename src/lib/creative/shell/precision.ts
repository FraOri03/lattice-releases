import { fromUnit, type SpatialUnit } from '../services/rulers'
import { isSpatialUnit } from '../services/measure'

/**
 * Keyboard precision, shared by every environment (26.2).
 *
 * How far an arrow key moves a selection is a preference of the *person*, not
 * of a document or an environment: someone who nudges by a millimetre in the
 * vector editor expects a millimetre in the layout editor too. So it lives in
 * the Core, is read by every environment through {@link nudgeDistance}, and is
 * remembered on this device.
 *
 * The step is stored with its unit — "1 mm", not "2.8346 pt" — so that it
 * reads back as what the person typed, and converts exactly (`rulers.ts`).
 */

export interface NudgeSetting {
  /** One arrow key press, in `unit`. */
  step: number
  unit: SpatialUnit
  /** Shift multiplies the step by this. */
  multiplier: number
}

export const DEFAULT_NUDGE: NudgeSetting = { step: 1, unit: 'px', multiplier: 10 }

const KEY = 'lattice.creative.nudge'

let current: NudgeSetting | null = null
const listeners = new Set<() => void>()

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function valid(value: unknown): value is NudgeSetting {
  const v = value as NudgeSetting
  return (
    !!v &&
    typeof v.step === 'number' &&
    Number.isFinite(v.step) &&
    v.step > 0 &&
    typeof v.multiplier === 'number' &&
    Number.isFinite(v.multiplier) &&
    v.multiplier >= 1 &&
    isSpatialUnit(v.unit)
  )
}

/** The setting in force. A corrupt stored value falls back to the default. */
export function nudgeSetting(): NudgeSetting {
  if (current) return current
  let stored: unknown = null
  try {
    const raw = storage()?.getItem(KEY)
    stored = raw ? JSON.parse(raw) : null
  } catch {
    stored = null
  }
  current = valid(stored) ? stored : DEFAULT_NUDGE
  return current
}

export function setNudgeSetting(next: NudgeSetting): void {
  if (!valid(next)) throw new Error('a nudge step must be a positive length and a multiplier of at least 1')
  current = { ...next }
  try {
    storage()?.setItem(KEY, JSON.stringify(current))
  } catch {
    // a full or blocked storage keeps the setting for this session only
  }
  for (const fn of listeners) fn()
}

export function subscribeNudge(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** One arrow key, in document units; `large` is the shift step. */
export function nudgeDistance(large = false): number {
  const s = nudgeSetting()
  const step = fromUnit(s.step, s.unit)
  return large ? step * s.multiplier : step
}

/** Test-only: forget the cached setting so the next read goes to storage. */
export function resetNudgeCache(): void {
  current = null
}

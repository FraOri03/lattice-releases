/**
 * The messages a deck window and a presenter window exchange (43.2).
 *
 * The owner's decks pair two windows with `window.open` and `postMessage`,
 * keyed by an app id and a random session token, so two decks open at once —
 * or a stray page — can never drive each other. Pitch keeps that contract.
 */

export const PITCH_MESSAGE_APP = 'lattice-pitch-v1'

export interface PitchPosition {
  scene: number
  sceneId: string
  /** the step being shown */
  step: number
  /** steps in this scene */
  steps: number
  /** scenes that present */
  scenes: number
}

export type PitchCommand =
  | { command: 'next' }
  | { command: 'prev' }
  | { command: 'goto'; scene: number; step?: number }
  | { command: 'blackout'; on?: boolean }
  | { command: 'motion'; on: boolean }
  | { command: 'poll' }

export type PitchMessage =
  | ({ app: typeof PITCH_MESSAGE_APP; token: string; type: 'command' } & PitchCommand)
  | ({ app: typeof PITCH_MESSAGE_APP; token: string; type: 'state'; blackout: boolean; motion: boolean } & PitchPosition)

export function newToken(): string {
  const bytes = new Uint32Array(3)
  crypto.getRandomValues(bytes)
  return [...bytes].map((n) => n.toString(16)).join('')
}

/** A command addressed to this deck, or null for anything else. */
export function readCommand(data: unknown, token: string): PitchCommand | null {
  if (!data || typeof data !== 'object') return null
  const m = data as Record<string, unknown>
  if (m.app !== PITCH_MESSAGE_APP || m.token !== token || m.type !== 'command') return null
  switch (m.command) {
    case 'next':
    case 'prev':
    case 'poll':
      return { command: m.command }
    case 'goto':
      return Number.isInteger(m.scene)
        ? { command: 'goto', scene: m.scene as number, ...(Number.isInteger(m.step) ? { step: m.step as number } : {}) }
        : null
    case 'blackout':
      return { command: 'blackout', ...(typeof m.on === 'boolean' ? { on: m.on } : {}) }
    case 'motion':
      return typeof m.on === 'boolean' ? { command: 'motion', on: m.on } : null
    default:
      return null
  }
}

/** Who sent a state message: the presenter's own copy, or an audience window. */
export type PitchRole = 'presenter' | 'audience'

export interface PitchState extends PitchPosition {
  blackout: boolean
  motion: boolean
  role?: PitchRole
  /** an audience window: following the presenter, or browsing on its own */
  live?: boolean
}

/** A state message on this session's channel, or null for anything else. */
export function readState(data: unknown, token: string): PitchState | null {
  if (!data || typeof data !== 'object') return null
  const m = data as Record<string, unknown>
  if (m.app !== PITCH_MESSAGE_APP || m.token !== token || m.type !== 'state') return null
  const int = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : null)
  const scene = int(m.scene)
  const step = int(m.step)
  if (scene === null || step === null) return null
  return {
    scene,
    step,
    sceneId: typeof m.sceneId === 'string' ? m.sceneId : '',
    steps: int(m.steps) ?? 0,
    scenes: int(m.scenes) ?? 0,
    blackout: m.blackout === true,
    motion: m.motion !== false,
    ...(m.role === 'presenter' || m.role === 'audience' ? { role: m.role } : {}),
    ...(typeof m.live === 'boolean' ? { live: m.live } : {}),
  }
}

/** Keys the player answers, the same as the owner's decks and their clickers. */
export type KeyAction = 'next' | 'prev' | 'first' | 'last' | 'blackout' | 'fullscreen' | 'motion' | 'print'

export function keyAction(key: string): KeyAction | null {
  switch (key) {
    case 'PageDown':
    case 'ArrowDown':
    case 'ArrowRight':
    case ' ':
    case 'Enter':
      return 'next'
    case 'PageUp':
    case 'ArrowUp':
    case 'ArrowLeft':
    case 'Backspace':
      return 'prev'
    case 'Home':
      return 'first'
    case 'End':
      return 'last'
    case 'b':
    case 'B':
    case '.':
      return 'blackout'
    case 'f':
    case 'F':
      return 'fullscreen'
    case 'm':
    case 'M':
      return 'motion'
    case 'p':
    case 'P':
      return 'print'
    default:
      return null
  }
}

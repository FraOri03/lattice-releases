import { useSyncExternalStore } from 'react'
import type { ResourcesOverview } from '@/lib/infra/resourceViews'

/**
 * What this console session has read from `/api/admin`, and what it could
 * not (39.3): the footer's "last read", the overview's "reads to verify", and
 * the evidence the incident pane shows for a read that did not complete.
 *
 * Only this browser's own requests, in memory: the server's audit is the
 * record of what was read, and this is the operator's view of their own
 * session — the operation, when, and the status that came back. The server
 * sends no request id today, so none is invented.
 */

export interface AdminRead {
  readonly action: string
  readonly at: number
  readonly ok: boolean
  /** The HTTP status, or null when no answer came back at all. */
  readonly status: number | null
  readonly error?: string
}

interface ActivityState {
  readonly lastReadAt: number | null
  /** Newest first, the last twenty. */
  readonly failures: readonly AdminRead[]
  /** The last overview any pane read: the footer's storage figure, marked as the last one. */
  readonly overview: ResourcesOverview | null
  /**
   * Until when the operator's step-up proof holds, as this browser saw it
   * granted: the header's "identity verified". The server decides; this only
   * says what the last proof was worth when it was given.
   */
  readonly stepUpUntil: number | null
}

const EMPTY: ActivityState = { lastReadAt: null, failures: [], overview: null, stepUpUntil: null }
let state: ActivityState = EMPTY
const listeners = new Set<() => void>()

function set(next: Partial<ActivityState>): void {
  state = { ...state, ...next }
  for (const listener of listeners) listener()
}

/** Called by `askAdmin` with every answer, and with every request that got none. */
export function noteAdminReply(read: AdminRead): void {
  if (read.ok) set({ lastReadAt: read.at })
  // a 404 is "no such route for this caller": the surface leaves, it is not an incident
  else if (read.status !== 404) set({ failures: [read, ...state.failures].slice(0, 20) })
}

export function noteOverview(overview: ResourcesOverview): void {
  set({ overview })
}

export function noteStepUp(until: number): void {
  set({ stepUpUntil: until })
}

export function resetAdminActivity(): void {
  state = EMPTY
  for (const listener of listeners) listener()
}

/** Which deployment this console is acting on, as the build knows it. */
export function deploymentEnvironment(): 'production' | 'preview' | 'development' {
  if (import.meta.env.DEV) return 'development'
  return typeof __APP_PREVIEW__ === 'boolean' && __APP_PREVIEW__ ? 'preview' : 'production'
}

export function useAdminActivity(): ActivityState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => state,
    () => state,
  )
}

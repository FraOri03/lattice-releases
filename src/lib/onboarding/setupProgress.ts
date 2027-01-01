import type { ServiceId, ServiceState, ServiceStatus } from '@/lib/settings/connections'

/**
 * "Am I done?" — the question Settings does not answer (23.7).
 *
 * Lattice degrades honestly rather than failing: with nothing configured it is
 * a complete local-first workspace, and every absent connection is stated in
 * place. The cost of that design is that a new user cannot tell which absences
 * are **choices** and which are things they forgot. The realtime chip says one
 * thing, the sync chip another, "Shared with me" a third and the account menu a
 * fourth — every one of them correct, and together they read as a list of
 * things that are broken.
 *
 * This is the arithmetic behind the one surface that answers it. Two rules make
 * it different from the setup checklist every product ships:
 *
 * **1. Progress is real state, never "the user clicked the button".** The input
 * is `deriveConnections`, which reads the actual sync engine, the actual token
 * and the actual build flags. A test asserts a disconnected Drive cannot report
 * as connected.
 *
 * **2. Optional means optional, in the arithmetic and not only in the copy.**
 * "3 of 7 complete" for a product that works fine at 0 of 7 is manufactured
 * anxiety. So the denominator holds only what this person could actually do
 * something about: a service the build left out is not incomplete, it is
 * absent, and one the user has declined is not incomplete either — it is
 * decided.
 */

/** Everything the surface lists: the six services, plus the human one. */
export type SetupId = ServiceId | 'collaborators'

/** `skipped` is this module's own: the user has said it is not for them. */
export type SetupState = ServiceState | 'skipped'

export interface SetupItem {
  id: SetupId
  state: SetupState
  /** Whether declining is a thing the user can do to this row. */
  skippable: boolean
  /** The env var that decides it, for the rows no click can change. */
  configuredBy?: string
}

export interface SetupInput {
  connections: readonly ServiceStatus[]
  /** Ids the user has declined. */
  skipped: readonly string[]
  /** Projects that have somebody other than the owner in them. */
  collaborators: number
}

export function setupItems(i: SetupInput): SetupItem[] {
  const declined = new Set(i.skipped)
  const services: SetupItem[] = i.connections.map((c) => ({
    id: c.id,
    // a decision outranks a status: somebody who has said "not for me" should
    // not be told about it again every time the status changes underneath
    state: declined.has(c.id) ? 'skipped' : c.state,
    // there is nothing to decline about a service this build left out
    skippable: c.state !== 'unconfigured',
    configuredBy: c.configuredBy,
  }))

  /**
   * The one thing a solo user cannot discover alone, and the reason this
   * surface is not just a second copy of the connections panel.
   *
   * It is `blocked` rather than `available` when there is no realtime backend:
   * an invitation still works — a link you send yourself — but what it buys is
   * much less, and saying "not connected" would imply a button that fixes it.
   */
  const realtime = i.connections.find((c) => c.id === 'realtime')
  services.push({
    id: 'collaborators',
    state: declined.has('collaborators')
      ? 'skipped'
      : i.collaborators > 0
        ? 'connected'
        : realtime?.state === 'unconfigured'
          ? 'unconfigured'
          : 'available',
    skippable: true,
  })

  return services
}

export interface SetupProgress {
  done: number
  /** Only what this person could act on. See rule 2. */
  total: number
  complete: boolean
}

/**
 * How far along, counting only what is actually outstanding.
 *
 * `unconfigured` and `skipped` leave the denominator entirely; `blocked` stays
 * in it, because it is waiting on something the user can do (sign in).
 */
export function setupProgress(items: readonly SetupItem[]): SetupProgress {
  const counted = items.filter((i) => i.state !== 'unconfigured' && i.state !== 'skipped')
  const done = counted.filter((i) => i.state === 'connected').length
  return { done, total: counted.length, complete: counted.length === 0 || done === counted.length }
}

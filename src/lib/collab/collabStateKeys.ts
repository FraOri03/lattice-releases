import type { CollabStateSlice } from './ConflictResolverV2'

/**
 * How durable collaboration state is laid out inside a project's collab
 * CRDT doc (22.22).
 *
 * ## The blob that lost a revocation
 *
 * Without a Liveblocks backend — the local and Drive-only tiers — this
 * mirror is the *only* enforcement signal there is: who holds which role,
 * and therefore what `isReadOnly()` answers. `ConflictResolverV2` merged it
 * correctly, per record, newest-wins, in application code. Then the merged
 * result was serialised whole and written to one key:
 *
 * ```ts
 * room.transactCollab(() => room.collabState().set('state', json))
 * ```
 *
 * Two peers writing that key concurrently are resolved by Yjs the way it
 * resolves any `Map.set`: last writer by Lamport clock wins **the entire
 * blob**. The per-record merge that had just run did not decide the
 * outcome; it only decided what each peer proposed.
 *
 * Most of the time the next gossip round repairs it — the losing peer sees
 * the winning state, merges its own back in, and writes again. The case
 * that does not repair is the one that matters: a peer that made a change
 * and then went offline permanently before the next round. Its change is
 * never incorporated. And the change most likely to be in that position is
 * a revocation: somebody removes a collaborator and closes the app, the
 * removal loses the blob race, and the removed collaborator stays an editor
 * on every other device with no server to ask.
 *
 * ## One key per record
 *
 * Storing each record under its own key puts Yjs's own conflict resolution
 * at the granularity the application already merges at. Concurrent changes
 * to two different members then both survive, which is the behaviour
 * `mergeCollabState` was written to produce and never got.
 *
 * Per-key storage does not remove the need for application-level rules on
 * one record's fields — a member row still merges last-writer-wins on
 * `updatedAt`. What it removes is the whole-document overwrite.
 */

/** The five durable slices, and the field each is keyed by. */
export const SLICE_KEYS = {
  members: 'userId',
  invites: 'id',
  comments: 'id',
  activity: 'id',
  versions: 'id',
} as const

export type SliceName = keyof typeof SLICE_KEYS

/**
 * The key one record lives under.
 *
 * Prefixed by slice so five id spaces cannot collide, and so the legacy
 * `state` key is distinguishable from a record at a glance.
 */
export function recordKey(slice: SliceName, id: string): string {
  return `${slice}:${id}`
}

/**
 * The key the whole blob used to live under.
 *
 * Still written, and still read, for one release: a peer on an older build
 * knows nothing about per-record keys, and dropping this would strand it
 * with a project whose membership never changes again.
 */
export const LEGACY_STATE_KEY = 'state'

const EMPTY: CollabStateSlice = {
  members: [],
  invites: [],
  comments: [],
  activity: [],
  versions: [],
}

/** The identity of one record within its slice. */
export function idOf(slice: SliceName, record: unknown): string {
  const field = SLICE_KEYS[slice]
  const value = (record as Record<string, unknown>)?.[field]
  return typeof value === 'string' ? value : ''
}

/** Every key the per-record layout would use for this state. */
export function keysFor(state: CollabStateSlice): Map<string, string> {
  const out = new Map<string, string>()
  for (const slice of Object.keys(SLICE_KEYS) as SliceName[]) {
    for (const record of state[slice]) {
      const id = idOf(slice, record)
      if (id) out.set(recordKey(slice, id), JSON.stringify(record))
    }
  }
  return out
}

/**
 * Read a state slice back out of the collab map's raw entries.
 *
 * Takes both layouts and returns what the per-record keys say, with
 * anything only the legacy blob knows about folded in — so a peer still on
 * the old build is heard, and a record that exists in both is taken from
 * the per-record key, which is the one that survives a concurrent write.
 */
export function readState(entries: Iterable<[string, unknown]>): CollabStateSlice {
  const out: CollabStateSlice = {
    members: [],
    invites: [],
    comments: [],
    activity: [],
    versions: [],
  }
  const seen = new Map<SliceName, Set<string>>()
  let legacy: Partial<CollabStateSlice> | null = null

  for (const [key, raw] of entries) {
    if (typeof raw !== 'string') continue
    if (key === LEGACY_STATE_KEY) {
      try {
        legacy = JSON.parse(raw) as Partial<CollabStateSlice>
      } catch {
        // malformed blob — the per-record keys are the answer anyway
      }
      continue
    }
    const sep = key.indexOf(':')
    if (sep <= 0) continue
    const slice = key.slice(0, sep) as SliceName
    if (!(slice in SLICE_KEYS)) continue
    try {
      const record = JSON.parse(raw)
      const id = idOf(slice, record)
      if (!id) continue
      ;(out[slice] as unknown[]).push(record)
      if (!seen.has(slice)) seen.set(slice, new Set())
      seen.get(slice)!.add(id)
    } catch {
      // one malformed record must not cost the other four hundred
    }
  }

  if (legacy) {
    for (const slice of Object.keys(SLICE_KEYS) as SliceName[]) {
      const known = seen.get(slice) ?? new Set<string>()
      for (const record of legacy[slice] ?? []) {
        const id = idOf(slice, record)
        if (!id || known.has(id)) continue
        ;(out[slice] as unknown[]).push(record)
      }
    }
  }
  return out
}

/** True when nothing at all was found — no records, no blob. */
export function isEmptyState(state: CollabStateSlice): boolean {
  return (Object.keys(SLICE_KEYS) as SliceName[]).every((s) => state[s].length === 0)
}

export const EMPTY_STATE = EMPTY

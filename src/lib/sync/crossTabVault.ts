import { useStore } from '@/store/useStore'
import { detached } from '@/lib/async/detached'
import { useCollabStore } from '@/lib/collab/collabStore'
import { onSavedElsewhere, readVault, takeLeftover, vaultInIdb } from '@/lib/storage/vaultStorage'
import { vaultLocal } from '@/lib/storage/vaultLocal'

/**
 * Cross-tab vault sync — keeps every tab of this browser on the same
 * records.
 *
 * ## Why this exists
 *
 * The vault (projects, notes, the metadata of every document) is persisted
 * by zustand as ONE text (`lib/storage/vaultStorage`), and every `set` rewrites the whole
 * of it. Each tab hydrates that entry once, at load, and then only ever
 * writes. So a tab left open went on holding the vault as it was when it
 * loaded, and the first thing it saved — a body edit, a line-count refresh,
 * a code keystroke relayed from the other tab — wrote its whole stale copy
 * back over the other tab's work. That is how a renamed note, a renamed
 * code file or a refreshed line count reverted after a reload (#751, #753,
 * #760), and why a rename in one tab never reached another tab that was
 * showing "Live" (#776).
 *
 * ## What it does
 *
 * Every OTHER tab hears when the vault is saved: from a BroadcastChannel where
 * it is in IndexedDB (40.10), from the browser's `storage` event where it is not.
 * The handler reads the newest entry and merges its records into this tab
 * record by record: the newer `updatedAt` wins, so a stale tab adopts what
 * it missed and can never again win with an older record. When this tab
 * holds something newer than what was written, it writes the merged vault
 * back, so the entry in storage — what the next reload reads — is the
 * union, not whichever tab happened to write last.
 *
 * Only the shared DATA is merged. What a tab is looking at — the active
 * project, its open tabs, the view mode — is per tab and stays put. Boards
 * and their order are left to the board CRDT, which already syncs them
 * node by node; merging them here as whole records would race it.
 *
 * The loop terminates: a tab writes back only when it holds a record newer
 * than the one it just read, and every exchange strictly reduces the set of
 * records the two tabs disagree about. Equal timestamps with different
 * content are broken by comparing the serialised records, which both tabs
 * compute the same way.
 */

/** Record collections merged per id, newest `updatedAt` first. */
export const MERGED_COLLECTIONS = [
  'workspaces',
  'projects',
  'notes',
  'assets',
  'docs',
  'codeDocs',
  'sheetDocs',
  'presentDocs',
  'folders',
] as const

/** Shared values adopted from the newest write as they are. */
export const ADOPTED_VALUES = ['recents', 'recentProjectIds', 'collapsedCategories'] as const

type MergedKey = (typeof MERGED_COLLECTIONS)[number]
type AdoptedKey = (typeof ADOPTED_VALUES)[number]

/**
 * A record this tab has and the incoming write does not is kept when it was
 * touched this recently: the other tab most likely wrote before it heard
 * about it. Older than this, its absence is a purge and it goes.
 */
const RACE_WINDOW_MS = 5_000

/** Storage events are coalesced: a drag in another tab writes every frame. */
const SETTLE_MS = 120

type AnyRecord = { updatedAt?: number; createdAt?: number; importedAt?: number } & Record<
  string,
  unknown
>

const stamp = (r: AnyRecord | undefined): number =>
  typeof r?.updatedAt === 'number'
    ? r.updatedAt
    : typeof r?.createdAt === 'number'
      ? r.createdAt
      : typeof r?.importedAt === 'number'
        ? r.importedAt
        : 0

/** When somebody last decided something about a record without editing it. */
const decided = (r: AnyRecord): number =>
  Math.max(
    0,
    ...[r.starredAt, ...Object.values((r.lifecycleAt ?? {}) as object)].filter((n): n is number => typeof n === 'number'),
  )

/**
 * Pick the winner between this tab's record and the incoming one.
 * Returns 'local', 'incoming' or 'same'.
 */
export function pickRecord(
  local: AnyRecord,
  incoming: AnyRecord,
): 'local' | 'incoming' | 'same' {
  const a = stamp(local)
  const b = stamp(incoming)
  if (a > b) return 'local'
  if (b > a) return 'incoming'
  // a star is not an edit, and leaves `updatedAt` alone (22.17)
  const turned = decided(local) - decided(incoming)
  if (turned) return turned > 0 ? 'local' : 'incoming'
  const ja = JSON.stringify(local)
  const jb = JSON.stringify(incoming)
  if (ja === jb) return 'same'
  return ja > jb ? 'local' : 'incoming'
}

export interface MergeResult<T> {
  /** the merged collection (this tab's object identity kept where unchanged) */
  merged: Record<string, T>
  /** something incoming replaced or added to this tab's collection */
  changedLocal: boolean
  /** this tab holds something the incoming write lacks or has older */
  aheadOfIncoming: boolean
}

/** Merge one record collection. Pure; exported for tests. */
export function mergeCollection<T extends AnyRecord>(
  local: Record<string, T> | undefined,
  incoming: Record<string, T> | undefined,
  now = Date.now(),
  /** absence from `incoming` means nothing: see `applyIncomingVault` */
  additive = false,
): MergeResult<T> {
  const mine = local ?? {}
  const theirs = incoming ?? {}
  const merged: Record<string, T> = {}
  let changedLocal = false
  let aheadOfIncoming = false
  for (const [id, rec] of Object.entries(theirs)) {
    const own = mine[id]
    if (!own) {
      merged[id] = rec
      changedLocal = true
      continue
    }
    const pick = pickRecord(own, rec)
    if (pick === 'incoming') {
      merged[id] = rec
      changedLocal = true
    } else {
      merged[id] = own
      if (pick === 'local') aheadOfIncoming = true
    }
  }
  for (const [id, own] of Object.entries(mine)) {
    if (id in theirs) continue
    if (additive || now - stamp(own) < RACE_WINDOW_MS) {
      merged[id] = own
      aheadOfIncoming = true
    } else {
      changedLocal = true // purged in the other tab
    }
  }
  return { merged, changedLocal, aheadOfIncoming }
}

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/**
 * Merge a persisted vault (`{ state }` as written by zustand persist) into
 * the live store. Returns what happened, for tests.
 *
 * `additive` is for a vault written by a tab of the build before 40.10, which
 * never hears what this one saves: what it lacks was not deleted there.
 */
export function applyIncomingVault(incoming: Record<string, unknown>, additive = false): {
  changed: boolean
  wroteBack: boolean
} {
  const state = useStore.getState() as unknown as Record<string, unknown>
  const patch: Record<string, unknown> = {}
  let ahead = false
  for (const key of MERGED_COLLECTIONS as readonly MergedKey[]) {
    if (!(key in incoming)) continue
    const result = mergeCollection(
      state[key] as Record<string, AnyRecord> | undefined,
      incoming[key] as Record<string, AnyRecord> | undefined,
      Date.now(),
      additive,
    )
    if (result.changedLocal) patch[key] = result.merged
    if (result.aheadOfIncoming) ahead = true
  }
  for (const key of ADOPTED_VALUES as readonly AdoptedKey[]) {
    if (additive || !(key in incoming)) continue
    if (!sameJson(state[key], incoming[key])) patch[key] = incoming[key]
  }
  const changed = Object.keys(patch).length > 0
  if (changed) {
    useStore.setState(patch as never)
  } else if (ahead) {
    // nothing to adopt, but storage now holds an older copy than this tab:
    // rewrite it, so a reload of either tab reads the newer records
    useStore.setState({} as never)
  }
  return { changed, wroteBack: changed || ahead }
}

/**
 * The collaboration store has the same shape of problem in one place that is
 * personal rather than shared: the notification switches (#770). Every tab
 * rewrites that whole store on a presence heartbeat, so a tab that loaded
 * before an opt-out put the old switches back within seconds. The newer
 * change wins; when this tab's is the newer one it rewrites storage.
 */
export function applyIncomingCollab(incoming: Record<string, unknown>): void {
  const local = useCollabStore.getState()
  const at = typeof incoming.notificationPrefsAt === 'number' ? incoming.notificationPrefsAt : 0
  if (at > local.notificationPrefsAt && incoming.notificationPrefs) {
    useCollabStore.setState({
      notificationPrefs: incoming.notificationPrefs as typeof local.notificationPrefs,
      notificationPrefsAt: at,
    })
  } else if (local.notificationPrefsAt > at) {
    useCollabStore.setState({})
  }
}

const timers = new Map<string, ReturnType<typeof setTimeout>>()
let listening = false

function nameOf(store: { persist: { getOptions: () => { name?: string } } }): string | null {
  try {
    return store.persist.getOptions().name ?? null
  } catch {
    return null
  }
}

function stateIn(raw: string | null): Record<string, unknown> | null {
  try {
    if (!raw) return null
    const parsed = JSON.parse(raw) as { state?: Record<string, unknown> }
    return parsed?.state ?? null
  } catch {
    return null
  }
}

function onStorage(e: StorageEvent): void {
  if (e.storageArea !== localStorage || !e.key) return
  const targets: [string | null, (state: Record<string, unknown>) => void][] = [
    // in IndexedDB, the entry is only ever written by a tab of the older build
    [nameOf(useStore), (state) => void applyIncomingVault(state, vaultInIdb())],
    [nameOf(useCollabStore), applyIncomingCollab],
  ]
  for (const [name, apply] of targets) {
    if (!name || e.key !== name) continue
    // coalesced, not postponed: a tab that writes every frame (a drag) must
    // not starve this one — the read below takes whatever is newest then
    if (timers.has(name)) continue
    timers.set(
      name,
      setTimeout(() => {
        timers.delete(name)
        let raw: string | null = null
        try {
          raw = vaultLocal.getItem(name)
        } catch {
          // storage blocked since
        }
        const state = stateIn(raw)
        if (state) apply(state)
      }, SETTLE_MS),
    )
  }
}

/** The same, from IndexedDB. */
function onSaved(): void {
  if (timers.has('idb')) return
  timers.set(
    'idb',
    setTimeout(() => {
      timers.delete('idb')
      readVault()
        .then((raw) => {
          const state = stateIn(raw)
          if (state && listening) applyIncomingVault(state)
        })
        .catch(detached('crossTabVault'))
    }, SETTLE_MS),
  )
}

let stopSaved: (() => void) | null = null

export const crossTabVault = {
  start(): void {
    if (listening || typeof window === 'undefined') return
    listening = true
    window.addEventListener('storage', onStorage)
    stopSaved = onSavedElsewhere(onSaved)
    const leftover = stateIn(takeLeftover())
    if (leftover) applyIncomingVault(leftover, true)
  },
  stop(): void {
    if (!listening) return
    listening = false
    window.removeEventListener('storage', onStorage)
    stopSaved?.()
    for (const t of timers.values()) clearTimeout(t)
    timers.clear()
  },
}

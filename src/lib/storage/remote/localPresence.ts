import { openFrom } from '@/lib/storage/fileBytes'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { storage } from '@/lib/storage/StorageProvider'
import { useStore } from '@/store/useStore'

/**
 * Whether this device's vault holds each of a project's files (39.2): the
 * "local" half of frame 01's availability, and the sidebar's "Local · … in
 * the vault".
 *
 * Asked of the vault itself, one file at a time and once each, rather than
 * inferred from metadata: an asset record syncs to a device long before its
 * bytes do, so "the project has this asset" says nothing about this browser.
 * The answers are kept for the session and corrected by the one thing that
 * changes them from here — a transfer that brought a copy in.
 */

const known = new Map<string, boolean>()
const asking = new Set<string>()
const listeners = new Set<() => void>()
let version = 0

function emit(): void {
  version++
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Record what a transfer just did to the vault. */
export function markLocal(assetId: string, present: boolean): void {
  known.set(assetId, present)
  emit()
}

/** Forget every answer — for the tests. */
export function resetLocalPresence(): void {
  known.clear()
  asking.clear()
  emit()
}

function ask(ids: readonly string[]): void {
  const fresh = ids.filter((id) => !known.has(id) && !asking.has(id))
  if (fresh.length === 0) return
  for (const id of fresh) asking.add(id)
  void Promise.all(
    fresh.map(async (id) => {
      try {
        known.set(id, (await openFrom(storage, id)) !== undefined)
      } catch {
        // a vault that cannot answer is not one that holds the file
        known.set(id, false)
      } finally {
        asking.delete(id)
      }
    }),
  ).then(emit)
}

/** The project's live assets' presence on this device, by id; an id not yet asked is absent. */
export function useLocalPresence(projectId: string): ReadonlyMap<string, boolean> {
  const assets = useStore((s) => s.assets)
  const ids = useMemo(
    () =>
      Object.values(assets)
        .filter((a) => a.projectId === projectId && !a.deletedAt)
        .map((a) => a.id),
    [assets, projectId],
  )
  useEffect(() => ask(ids), [ids])
  const at = useSyncExternalStore(subscribe, () => version, () => version)
  return useMemo(() => {
    void at
    const map = new Map<string, boolean>()
    for (const id of ids) {
      const present = known.get(id)
      if (present !== undefined) map.set(id, present)
    }
    return map
  }, [ids, at])
}

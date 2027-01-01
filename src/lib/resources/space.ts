import type { SyncState } from '@/types/model'
import type { StorageEstimate } from '@/lib/storage/useStorageEstimate'
import type { RemoteStatus } from '@/lib/storage/remote/remoteStatus'

export type SpaceSource = 'device' | 'drive' | 'cloud'

export interface SpaceReading {
  readonly source: SpaceSource
  readonly used: number
  readonly limit: number
  readonly free: number
}

/**
 * Every place this project is kept whose limit is known, the one with the
 * least room first: that is the one that will say no, so it is the one the
 * sidebar shows. A place that publishes no limit is not in the list — it has
 * no "free" to state.
 */
export function spaceReadings(device: StorageEstimate | null, drive: SyncState['driveUsage'], remote: RemoteStatus): SpaceReading[] {
  const out: SpaceReading[] = []
  const add = (source: SpaceSource, used: number | undefined, limit: number | undefined | null) => {
    if (typeof used !== 'number' || typeof limit !== 'number' || !(limit > 0)) return
    out.push({ source, used, limit, free: Math.max(0, limit - used) })
  }
  add('device', device?.usage, device?.quota)
  add('drive', drive?.quotaUsage, drive?.quotaLimit)
  if (remote.state === 'ready') {
    // two ceilings meter the cloud, this project's and the account's: one row, the tighter
    const { usage, quotas } = remote.answer
    const room = (used: number, limit: number | null) => (limit === null ? Infinity : limit - used)
    const projectIsTighter = room(usage.projectBytes, quotas.project.bytes) <= room(usage.accountBytes, quotas.account.bytes)
    if (projectIsTighter) add('cloud', usage.projectBytes, quotas.project.bytes)
    else add('cloud', usage.accountBytes, quotas.account.bytes)
  }
  return out.sort((a, b) => a.free - b.free)
}

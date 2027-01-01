import { create } from 'zustand'
import { fetchRemoteCopy, storeRemoteCopy } from '@/lib/assets/remoteCopy'
import { storage } from '@/lib/storage/StorageProvider'
import { TransferError } from '@/lib/storage/objectTransfer'
import { useAiJobs } from '@/lib/ai/jobsStore'
import { useStore } from '@/store/useStore'
import { markLocal } from './localPresence'
import { readRemoteStatus } from './remoteStatus'

/**
 * What Remote storage has moved, and is moving (39.2, frame 04).
 *
 * The transfers of this tab's own session: an upload the person confirmed, a
 * copy brought into this device, a result collected again. Kept in memory on
 * purpose — the ledger on the server is the record of what is stored, and a
 * list that survived a reload would be a second record that could disagree
 * with it. What an interrupted upload left behind is the server's to clean up
 * (27.4.3's stale uploads), and what it holds is what `storage-usage` says.
 *
 * Progress is the bytes the bucket acknowledged, as `uploadObject` measures
 * them, never a timer; the last stretch is the integrity check the server runs
 * on what arrived, shown as such rather than as 100 %.
 */

export type TransferDirection = 'upload' | 'download' | 'collect'
export type TransferState = 'running' | 'verifying' | 'done' | 'failed' | 'cancelled'

export interface Transfer {
  readonly id: string
  readonly name: string
  readonly direction: TransferDirection
  readonly state: TransferState
  readonly sent: number
  /** Bytes, or 0 when the size is not known yet (a collection). */
  readonly total: number
  readonly startedAt: number
  readonly endedAt?: number
  /** For a failure: the refusal's name when the server gave one, `network`, or `failed`. */
  readonly reason?: string
  readonly projectId: string
  readonly assetId?: string
  readonly jobId?: string
}

interface TransfersState {
  readonly transfers: readonly Transfer[]
}

export const useTransfers = create<TransfersState>()(() => ({ transfers: [] }))

const controllers = new Map<string, AbortController>()
let seq = 0

function put(transfer: Transfer): void {
  useTransfers.setState((s) => ({ transfers: [transfer, ...s.transfers.filter((t) => t.id !== transfer.id)] }))
}

function patch(id: string, change: Partial<Transfer>): void {
  useTransfers.setState((s) => ({
    transfers: s.transfers.map((t) => (t.id === id ? { ...t, ...change } : t)),
  }))
}

function failure(error: unknown): { state: TransferState; reason: string } {
  if (error instanceof TransferError) {
    if (error.reason === 'aborted') return { state: 'cancelled', reason: 'aborted' }
    return { state: 'failed', reason: error.reason }
  }
  return { state: 'failed', reason: 'failed' }
}

async function run(
  transfer: Omit<Transfer, 'state' | 'sent' | 'startedAt'>,
  work: (signal: AbortSignal, progress: (sent: number, total: number) => void) => Promise<void>,
): Promise<Transfer> {
  const controller = new AbortController()
  controllers.set(transfer.id, controller)
  put({ ...transfer, state: 'running', sent: 0, startedAt: Date.now() })
  const progress = (sent: number, total: number) =>
    patch(transfer.id, { sent, total, state: total > 0 && sent >= total ? 'verifying' : 'running' })
  try {
    await work(controller.signal, progress)
    patch(transfer.id, { state: 'done', endedAt: Date.now() })
  } catch (error) {
    patch(transfer.id, { ...failure(error), endedAt: Date.now() })
  } finally {
    controllers.delete(transfer.id)
    // whatever moved, the ledger's figures moved with it
    void readRemoteStatus(transfer.projectId)
  }
  return useTransfers.getState().transfers.find((t) => t.id === transfer.id)!
}

/** Store an asset's copy in its project's part of the bucket — after the person confirmed it. */
export function uploadCopy(assetId: string): Promise<Transfer> {
  const asset = useStore.getState().assets[assetId]
  return run(
    {
      id: `t${++seq}`,
      name: asset?.name ?? assetId,
      direction: 'upload',
      total: asset?.size ?? 0,
      projectId: asset?.projectId ?? '',
      assetId,
    },
    async (signal, progress) => {
      await storeRemoteCopy(assetId, signal, progress)
    },
  )
}

/** Bring an asset's remote copy into this device's vault, checked against its digest. */
export function keepLocalCopy(assetId: string): Promise<Transfer> {
  const asset = useStore.getState().assets[assetId]
  return run(
    {
      id: `t${++seq}`,
      name: asset?.name ?? assetId,
      direction: 'download',
      total: asset?.remote?.size ?? asset?.size ?? 0,
      projectId: asset?.projectId ?? '',
      assetId,
    },
    async (signal, progress) => {
      if (!asset?.projectId || !asset.remote) throw new TransferError('not-found', 'This file has no remote copy.')
      const blob = await fetchRemoteCopy(asset.projectId, asset.remote, signal)
      progress(blob.size, blob.size)
      await storage.putBlob(assetId, blob)
      markLocal(assetId, true)
    },
  )
}

/** Collect a result the deployment kept for the project (27.3.5), at no cost. */
export function collectResult(projectId: string, jobId: string, name: string): Promise<Transfer> {
  return run({ id: `t${++seq}`, name, direction: 'collect', total: 0, projectId, jobId }, async () => {
    await useAiJobs.getState().collectAgain(jobId)
    // `collectAgain` settles rather than throws: a result still out of reach stays a failure on the entry
    const entry = useAiJobs.getState().entries.find((e) => e.snapshot.jobId === jobId)
    const failed = entry?.failure ?? entry?.snapshot.failure
    if (failed) throw new TransferError('unavailable', `The result could not be collected (${failed.reason}).`)
  })
}

/** Stop a transfer in flight. What the bucket already holds of it is the server's to clean. */
export function cancelTransfer(id: string): void {
  controllers.get(id)?.abort()
}

/** Try a finished transfer again, as the same kind of transfer. */
export function retryTransfer(id: string): Promise<Transfer> | null {
  const t = useTransfers.getState().transfers.find((x) => x.id === id)
  if (!t) return null
  if (t.direction === 'upload' && t.assetId) return uploadCopy(t.assetId)
  if (t.direction === 'download' && t.assetId) return keepLocalCopy(t.assetId)
  if (t.direction === 'collect' && t.jobId) return collectResult(t.projectId, t.jobId, t.name)
  return null
}

/** Forget every transfer — for the tests. */
export function resetTransfers(): void {
  for (const c of controllers.values()) c.abort()
  controllers.clear()
  useTransfers.setState({ transfers: [] })
}

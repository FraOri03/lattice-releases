import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { TransferError, storageUsage } from '@/lib/storage/objectTransfer'
import { sessionClient } from '@/lib/auth/sessionClient'
import type { StorageRefusalReason, StorageUsageResponse } from '@/lib/infra/storageProtocol'

/**
 * What the deployment's bucket answers for one project (39.2): the one read
 * every Remote storage screen starts from.
 *
 * `storage-usage` is the probe as well as the figures. A deployment with no
 * bucket answers `not-configured`, one switched off answers `disabled`, and a
 * browser that cannot reach the server gets no answer at all — three different
 * screens in the owner's frames (07 and 11), so three states here rather than
 * one "unavailable". A browser with no session — a guest on this device — is
 * a fourth: the bucket is reached through the session, so nothing is asked,
 * and the screen says an account is what is missing rather than a network.
 * Everything else the endpoint can refuse with keeps its name, because each
 * owes the reader a different sentence.
 *
 * One read per project, shared by every component that asks, and read again
 * only when somebody asks for it: the figures are a ledger's, they do not move
 * while a page is open unless this page moved them.
 */
export type RemoteStatus =
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly answer: StorageUsageResponse; readonly readAt: number }
  | { readonly state: 'not-configured' }
  | { readonly state: 'disabled' }
  | { readonly state: 'offline' }
  | { readonly state: 'signed-out' }
  | { readonly state: 'refused'; readonly reason: StorageRefusalReason }
  | { readonly state: 'error'; readonly message: string }

interface Entry {
  status: RemoteStatus
  inFlight: Promise<void> | null
}

const entries = new Map<string, Entry>()
const listeners = new Set<() => void>()
const LOADING: RemoteStatus = { state: 'loading' }

function emit(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The answer's status, as a screen should read it. Exported for the tests. */
export function statusOf(error: unknown): RemoteStatus {
  if (error instanceof TransferError) {
    if (error.reason === 'not-configured') return { state: 'not-configured' }
    if (error.reason === 'disabled') return { state: 'disabled' }
    if (error.reason === 'network') return { state: 'offline' }
    if (error.reason === 'aborted') return { state: 'error', message: error.message }
    return { state: 'refused', reason: error.reason }
  }
  return { state: 'error', message: error instanceof Error ? error.message : String(error) }
}

/** Read (or read again) what the bucket holds for a project. */
export function readRemoteStatus(projectId: string): Promise<void> {
  const entry = entries.get(projectId) ?? { status: LOADING, inFlight: null }
  entries.set(projectId, entry)
  entry.inFlight ??= sessionClient
    .ready()
    .then(async (session) => {
      if (!session) {
        entry.status = typeof navigator !== 'undefined' && navigator.onLine === false ? { state: 'offline' } : { state: 'signed-out' }
        return
      }
      const answer = await storageUsage(projectId)
      entry.status = { state: 'ready', answer, readAt: Date.now() }
    })
    .catch((error: unknown) => {
      entry.status = statusOf(error)
    })
    .finally(() => {
      entry.inFlight = null
      emit()
    })
  return entry.inFlight
}

/** Forget every answer — for the tests, and for a change of account. */
export function resetRemoteStatus(): void {
  entries.clear()
  emit()
}

/**
 * The project's remote status, read once on first use.
 *
 * `refresh` reads again and keeps showing the last answer meanwhile: a
 * "Verify connection" that blanked the page while it asked would look like
 * the connection had dropped.
 */
export function useRemoteStatus(projectId: string): { status: RemoteStatus; refresh: () => Promise<void> } {
  const status = useSyncExternalStore(
    subscribe,
    () => entries.get(projectId)?.status ?? LOADING,
    () => LOADING,
  )
  useEffect(() => {
    if (!projectId) return
    if (!entries.has(projectId)) void readRemoteStatus(projectId)
  }, [projectId])
  const refresh = useCallback(() => readRemoteStatus(projectId), [projectId])
  return { status, refresh }
}

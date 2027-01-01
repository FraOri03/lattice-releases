import { vaultLocal } from '@/lib/storage/vaultLocal'
import { vaultKey } from '@/lib/storage/vaultScope'
import { isAiTraceId } from './trace.js'

/**
 * Whose job was it: the one question the first load asks of the AI history.
 *
 * Apart from `history.ts` because the notifications ask it on every page, and
 * the rest of the history — its rows, the token count — waits for the AI panel
 * or for the meters in the sidebar.
 */

/** The vault name, before namespacing. */
export const AI_HISTORY_STORAGE_BASE = 'lattice-ai-history'

export function aiHistoryStorageKey(): string {
  return vaultKey(AI_HISTORY_STORAGE_BASE)
}

/**
 * Trace ids this page load started, before any of them has a history row.
 *
 * The history row is written when a job *ends*, and the asset it produced
 * lands in the store a moment earlier — `persistAiResult` runs before
 * `settle`. So for that moment a job's own result looks, to anything reading
 * the history, exactly like an asset that arrived from somebody else. That
 * is the difference between telling a user their generation finished and
 * telling them a stranger generated something in their project.
 *
 * In memory rather than in the vault because it answers a question about
 * *this* page load: anything older has a row, and {@link isAiTraceLocal}
 * consults both.
 */
const local = new Set<string>()

/** Remember that this device started this job. Called at submission. */
export function markAiTraceLocal(traceId: string): void {
  if (isAiTraceId(traceId)) local.add(traceId)
}

/**
 * Did this device start the job that trace belongs to?
 *
 * False for a trace that arrived with somebody else's asset — which is the
 * only signal there is, because provenance deliberately records no author.
 */
export function isAiTraceLocal(traceId: string): boolean {
  return local.has(traceId) || stored(traceId)
}

function stored(traceId: string): boolean {
  try {
    const rows: unknown = JSON.parse(vaultLocal.getItem(aiHistoryStorageKey()) ?? '[]')
    return Array.isArray(rows) && rows.some((r: { traceId?: unknown } | null) => r?.traceId === traceId)
  } catch {
    // unreadable is the same as empty, as it is for `history.ts`
    return false
  }
}

export function forgetLocalTraces(): void {
  local.clear()
}

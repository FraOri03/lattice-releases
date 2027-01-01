import { isAiActionId, type AiActionId } from './actions.js'
import type { AiDisclosure } from './AiBackendProvider.js'
import type { AiFailureReason, AiJobFacts, AiJobState } from './jobModel.js'
import { noteTokens } from './tokenBudget.js'
import { isAiTraceId } from './trace.js'
import { aiHistoryStorageKey, forgetLocalTraces } from './traceLocal.js'
import { vaultLocal } from '@/lib/storage/vaultLocal'

export { AI_HISTORY_STORAGE_BASE, aiHistoryStorageKey, isAiTraceLocal, markAiTraceLocal } from './traceLocal.js'

/**
 * What ran, when, where, in which state and at what cost (21.11).
 *
 * `jobsStore` holds the jobs of *this page load* and loses them on reload —
 * which is right for a live panel and useless for a bug report, because the
 * moment somebody decides to report a failure is usually after they have
 * refreshed. So the ending of every job is written here as well: a small,
 * per-project, per-account record that survives a reload and can be read
 * without any of the seam being loaded.
 *
 * ## Per account, via `vaultKey`
 *
 * The same namespacing as every other thing Lattice keeps on the machine
 * (`src/lib/storage/vaultScope.ts`, and #257 for what happens when it is
 * skipped). Two accounts on one browser must not see each other's
 * generations, and a history row names a project, an action and a bill —
 * which is exactly the kind of fact a shared vault leaked last time.
 *
 * ## What is in it, and what is not
 *
 * The trace id, the job id, the action, the project, where it ran, how it
 * ended, what it cost and how long it took. **No prompt, no parameters, no
 * outputs.** Those live on the asset the job produced, where the user can
 * see them and where 21.5 already versions them; duplicating them into a
 * capped list that silently drops its oldest entries would be keeping a
 * second, worse copy of the record that matters.
 *
 * A failed job produces no asset, so its row is all that survives it. That
 * is the case this file exists for.
 */

/**
 * How many endings are kept.
 *
 * Enough that a user who noticed something yesterday still has the row, and
 * small enough that the whole list is one cheap `localStorage` read on a
 * panel open. A vault entry that grows without bound is a quota failure
 * somewhere else in the app.
 */
const MAX_ENTRIES = 100

export interface AiHistoryEntry {
  /** The correlation id — what a bug report is looked up by. */
  readonly traceId: string
  /** The provider's job id, when there was one. */
  readonly jobId: string
  readonly actionId: AiActionId
  readonly projectId: string
  /** Where it ran, and therefore who was billed. */
  readonly backend: AiDisclosure['destination']
  readonly vendor?: string
  readonly state: AiJobState
  readonly failureReason?: AiFailureReason
  readonly submittedAt: number
  readonly endedAt: number
  /** What it actually cost, when the backend reported enough to price it. */
  readonly costUsd?: number
  /** GPU seconds, for a job billed in them. */
  readonly gpuSeconds?: number
  /** Tokens, for a job billed in those instead (21.8). */
  readonly tokens?: { readonly input: number; readonly output: number; readonly cachedInput?: number }
  /** Assets it produced, so a row can lead back to the image. */
  readonly assetIds?: readonly string[]
  /** The adapter that ran it (27.2.4). Absent on a row written before then. */
  readonly providerId?: AiJobFacts['providerId']
  readonly transport?: AiJobFacts['transport']
  readonly manifestHash?: AiJobFacts['manifestHash']
  readonly timings?: AiJobFacts['timings']
}

function readAll(): AiHistoryEntry[] {
  try {
    const raw = vaultLocal.getItem(aiHistoryStorageKey())
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isHistoryEntry)
  } catch {
    // A vault that cannot be read is a history with nothing in it. Losing
    // the list is survivable; throwing while a panel opens is not.
    return []
  }
}

function writeAll(entries: readonly AiHistoryEntry[]): void {
  try {
    const kept = entries.slice(0, MAX_ENTRIES)
    if (kept.length === 0) vaultLocal.removeItem(aiHistoryStorageKey())
    else vaultLocal.setItem(aiHistoryStorageKey(), JSON.stringify(kept))
  } catch {
    /* quota, or a private-mode store. The job still ran; only the row is lost. */
  }
}

function isHistoryEntry(value: unknown): value is AiHistoryEntry {
  if (!value || typeof value !== 'object') return false
  const entry = value as Record<string, unknown>
  return (
    isAiTraceId(entry.traceId) &&
    typeof entry.jobId === 'string' &&
    isAiActionId(entry.actionId) &&
    typeof entry.projectId === 'string' &&
    typeof entry.state === 'string' &&
    typeof entry.submittedAt === 'number' &&
    typeof entry.endedAt === 'number'
  )
}

/**
 * Record an ending. Newest first, and one row per job.
 *
 * Keyed by trace id rather than by job id, because a job that never reached
 * the provider has no job id and is precisely the one worth keeping — a
 * submission that failed before it was accepted leaves nothing else behind
 * at all.
 */
export function recordAiHistory(entry: AiHistoryEntry): void {
  if (!isHistoryEntry(entry)) return
  const before = readAll()
  noteTokens(before, entry)
  const others = before.filter((e) => e.traceId !== entry.traceId)
  writeAll([entry, ...others])
}

/**
 * The history, newest first.
 *
 * Scoped to a project when one is given, because that is how the panel asks
 * — "what has run in what I am looking at" — and an unfiltered list would
 * put another project's spend on this project's screen.
 */
export function aiHistory(projectId?: string): AiHistoryEntry[] {
  const all = readAll().sort((a, b) => b.endedAt - a.endedAt)
  return projectId ? all.filter((e) => e.projectId === projectId) : all
}

/** One row, by the id a user copied out of a bug report. */
export function aiHistoryEntry(traceId: string): AiHistoryEntry | null {
  return readAll().find((e) => e.traceId === traceId) ?? null
}

/** Drop everything. "Forget this device", and the tests. */
export function clearAiHistory(): void {
  writeAll([])
  forgetLocalTraces()
}

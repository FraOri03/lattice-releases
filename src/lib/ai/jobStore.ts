import { isAiActionId, type AiActionId } from './actions.js'
import { aiJobsStorageKey } from './persistedJobs.js'
import { isTerminal, type AiJobState } from './jobModel.js'
import { isAiTraceId } from './trace.js'
import type { ComputeReattachRecord } from '../infra/compute.js'
import { vaultLocal } from '@/lib/storage/vaultLocal'

/**
 * Where an in-flight AI job is remembered across a reload.
 *
 * A generation that costs money and takes a minute must not be lost because
 * someone hit refresh: without this, the tab forgets the job while RunPod
 * keeps running it, and the user pays for an image nobody ever receives.
 * That orphan is exactly what 21.10 goes looking for, and the cheapest
 * place to not create one is here.
 *
 * ## Per account, via `vaultKey`
 *
 * Namespaced like everything else Lattice keeps on the machine
 * (`src/lib/storage/vaultScope.ts`). Two accounts on one browser must not
 * see each other's jobs, and the ticket stored alongside the id is a
 * capability — signing out and back in as somebody else must not hand it
 * over.
 *
 * ## What is stored, and what is not
 *
 * The id, the trace id, the signed ticket that authorises asking about it,
 * the action, the project, the parameters, the last state seen and the two
 * timestamps. Never the binary inputs and never the result: this is a
 * *reattachment record*, small enough to write on every state change
 * without thinking about it. Where results live is 21.5's question.
 *
 * The project and the parameters arrived with 21.11, and they are here
 * because leaving them out cost more than keeping them. A reattached job
 * that resolves has bytes to save and, without a project, nowhere to save
 * them — so a generation which finished while the tab was shut was paid for
 * and then dropped. Without the parameters, the asset it finally produces
 * carries provenance with the action and the seed but nothing that would
 * re-run it, which is a repro kit that reproduces nothing.
 *
 * Keeping a prompt here is a smaller exposure than what already sits beside
 * it: the record holds a signed capability for a paid job, in a vault
 * namespaced per account. A prompt is the user's own text, in the user's
 * own browser, and it is deleted with the rest of the record the moment the
 * job ends.
 *
 * ## Every provider that has a job to come back to (27.2.4)
 *
 * The hosted provider used to be the only writer. A local ComfyUI job writes
 * one too now, filed under its provider id, so a reload can find it again
 * through that engine's own history — and a record outlives the backend's
 * "done" until the store has kept the result (`persisting`), because the
 * collection is the step a reload used to lose.
 */

/**
 * The vault name these records live under. Exported so tests can corrupt it.
 *
 * The name itself is declared in `persistedJobs.ts`, which the app shell
 * imports eagerly to decide whether this module is worth loading at all.
 */
export const AI_JOBS_KEY = aiJobsStorageKey()

const KEY = AI_JOBS_KEY

/** Nothing survives its deadline by more than this; then it is garbage. */
const GRACE_MS = 60_000

/** Belt and braces against a store that never gets pruned. */
const MAX_REMEMBERED = 20

export interface PersistedAiJob {
  readonly jobId: string
  /**
   * The correlation id (21.11), so a job that survives a reload survives it
   * with its trace intact.
   *
   * Without this, reattaching would mint a new id and split one job's story
   * across two — and the reattached half is precisely the half a user is
   * complaining about when they say "I refreshed and it never came back".
   */
  readonly traceId: string
  /**
   * The provider's token for following the job: for the hosted provider, the
   * server-signed ticket that proves this browser may ask about and cancel it
   * (minted by `/api/ai/submit`, bound to the account); for a local ComfyUI,
   * the client id its events are addressed to. The field keeps its first name
   * so records already in a vault still read.
   */
  readonly ticket: string
  /**
   * The provider that wrote the record, and is the only one that can follow
   * it (27.2.4). Absent on a record written before a second provider could
   * write one, which was the hosted provider's.
   */
  readonly providerId?: string
  readonly actionId: AiActionId
  /**
   * The project the job was run for.
   *
   * Not decoration: without it a reattached job has nowhere to put its
   * result, and a generation that finished while the tab was shut is paid
   * for and then thrown away — the same orphan this file exists to prevent,
   * one step further along. Empty for a record written before the field
   * existed, which costs the reattachment its filing and nothing else.
   */
  readonly projectId: string
  /**
   * What the action was run with, so a reattached result is still
   * reproducible. Binary inputs are NOT here — those are megabytes, and the
   * asset they were derived from is recorded as a source instead.
   */
  readonly params?: Readonly<Record<string, number | string | boolean>>
  /**
   * The job runs on the user's own RunPod key rather than the deployment's.
   *
   * Kept because a reattachment has to relay the same credential the
   * submission did — RunPod answers about a job only to the account that
   * created it, so a poll on the deployment's key would report somebody
   * else's job as unknown. Absent on a record written before BYOK existed,
   * which is the deployment path and reads as `false`.
   */
  readonly onUserKey?: boolean
  readonly state: AiJobState
  readonly submittedAt: number
  readonly deadlineAt: number
}

function readAll(): PersistedAiJob[] {
  try {
    const raw = vaultLocal.getItem(KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    // Normalised on the way in, so nothing downstream has to know that
    // `projectId` was added later: the guard accepts a record without one,
    // and this is where it becomes the empty string the type promises.
    return parsed.filter(isPersistedJob).map((job) => ({ ...job, projectId: job.projectId ?? '' }))
  } catch {
    // A vault that cannot be read is a vault with no jobs in it. Losing a
    // reattachment is survivable; throwing on boot is not.
    return []
  }
}

function writeAll(jobs: PersistedAiJob[]): void {
  try {
    if (jobs.length === 0) vaultLocal.removeItem(KEY)
    else vaultLocal.setItem(KEY, JSON.stringify(jobs.slice(-MAX_REMEMBERED)))
  } catch {
    // Quota or a private-mode store. The job still runs; only the
    // reattachment is lost, and polling continues in this tab.
  }
}

function isPersistedJob(value: unknown): value is PersistedAiJob {
  if (!value || typeof value !== 'object') return false
  const job = value as Record<string, unknown>
  return (
    // `projectId` is checked loosely on purpose: a record that lacks it is
    // still worth reattaching to. Collecting a paid result is the expensive
    // half; knowing which project to file it in is the cheap one.
    (job.projectId === undefined || typeof job.projectId === 'string') &&
    (job.providerId === undefined || typeof job.providerId === 'string') &&
    typeof job.jobId === 'string' &&
    job.jobId.length > 0 &&
    typeof job.ticket === 'string' &&
    // A record written before this build has no trace id, and is dropped
    // rather than reattached without one: an untraceable reattachment is
    // the thing this field exists to make impossible, and the job is still
    // closed by its webhook.
    isAiTraceId(job.traceId) &&
    isAiActionId(job.actionId) &&
    typeof job.state === 'string' &&
    typeof job.submittedAt === 'number' &&
    typeof job.deadlineAt === 'number'
  )
}

/** Every remembered job, dead ones included. Prefer {@link activeAiJobs}. */
export function loadAiJobs(): PersistedAiJob[] {
  return readAll()
}

/**
 * The jobs worth reconnecting to: not terminal, and not past their deadline.
 *
 * Also prunes, because the moment the app asks "what was I doing" is the
 * only moment it reliably has an opinion about what is stale.
 */
export function activeAiJobs(now: number = Date.now()): PersistedAiJob[] {
  const kept = readAll().filter(
    (job) => !isTerminal(job.state) && now <= job.deadlineAt + GRACE_MS,
  )
  writeAll(kept)
  return kept
}

export function rememberAiJob(job: PersistedAiJob): void {
  const others = readAll().filter((j) => j.jobId !== job.jobId)
  writeAll([...others, job])
}

/**
 * Record a state change. Terminal states are forgotten rather than stored:
 * a finished job has nothing left to reattach to.
 */
export function updateAiJob(jobId: string, state: AiJobState): void {
  if (isTerminal(state)) {
    forgetAiJob(jobId)
    return
  }
  const jobs = readAll()
  const at = jobs.findIndex((j) => j.jobId === jobId)
  if (at < 0) return
  jobs[at] = { ...jobs[at], state }
  writeAll(jobs)
}

export function forgetAiJob(jobId: string): void {
  writeAll(readAll().filter((j) => j.jobId !== jobId))
}

/**
 * A remembered job, as the compute contract's reattachment record (27.2.1).
 *
 * The provider is the record's own since 27.2.4; a record written before then
 * was the hosted provider's, the only one that wrote any.
 */
export function reattachRecordOf(job: PersistedAiJob): ComputeReattachRecord {
  return {
    providerId: job.providerId ?? 'runpod',
    jobId: job.jobId,
    traceId: job.traceId,
    actionId: job.actionId,
    projectId: job.projectId,
    params: job.params,
    state: job.state,
    submittedAt: job.submittedAt,
    deadlineAt: job.deadlineAt,
    token: job.ticket,
    onUserKey: job.onUserKey,
  }
}

/** Drop everything. Used by "forget this device" and by the tests. */
export function clearAiJobs(): void {
  writeAll([])
}

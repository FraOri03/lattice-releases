import { nid } from '@/lib/id'

/**
 * The background job model (25.7).
 *
 * Long work — an export, a proxy generation, a filter bake, an index rebuild —
 * runs here, with progress, cancellation, and **survival across an environment
 * switch**. The last one is the requirement that shapes the design: a job is
 * owned by the project, not by the surface that started it, so leaving the
 * environment does not kill the encode.
 *
 * That is the same conclusion the AI generation queue reached in 21.x, for the
 * same reason — a job that runs for a minute is a job somebody starts and then
 * goes and does something else — and this deliberately follows its shape
 * rather than inventing a second one.
 *
 * ## Workers
 *
 * `src/workers/graph.worker.ts`, `src/workers/video.worker.ts` and
 * `GraphWorkerClient` are a working precedent for talking to a worker in this
 * repository, and 25.7 says to reuse the pattern rather than invent a second.
 * This model is the scheduling half only: what runs off the main thread is
 * rasterisation, filters, layout, encoding, indexing and export, and the main
 * thread's job is input and compositing.
 */

export type JobState = 'queued' | 'running' | 'done' | 'failed' | 'cancelled'

export interface JobProgress {
  /** 0..1, or `null` for work that genuinely cannot report a fraction. */
  fraction: number | null
  /** i18n key for the current step. */
  stepKey?: string
}

export interface CreativeJob {
  id: string
  /** i18n key naming the job in the queue. */
  labelKey: string
  /** The environment that started it. It outlives that environment. */
  modeId: string | null
  documentId: string | null
  state: JobState
  progress: JobProgress
  startedAt: number
  finishedAt?: number
  error?: string
}

type Runner = (ctx: {
  report(progress: JobProgress): void
  signal: AbortSignal
}) => Promise<void>

interface Entry {
  job: CreativeJob
  controller: AbortController
}

class JobQueue {
  private readonly entries = new Map<string, Entry>()
  private readonly listeners = new Set<(jobs: CreativeJob[]) => void>()

  reset(): void {
    for (const entry of this.entries.values()) entry.controller.abort()
    this.entries.clear()
    this.emit()
  }

  subscribe(fn: (jobs: CreativeJob[]) => void): () => void {
    this.listeners.add(fn)
    fn(this.list())
    return () => this.listeners.delete(fn)
  }

  private emit(): void {
    const jobs = this.list()
    for (const fn of this.listeners) fn(jobs)
  }

  list(): CreativeJob[] {
    return [...this.entries.values()].map((e) => ({ ...e.job }))
  }

  get(id: string): CreativeJob | undefined {
    const entry = this.entries.get(id)
    return entry ? { ...entry.job } : undefined
  }

  /** Start a job. The returned promise resolves when it settles, either way. */
  async run(
    spec: { labelKey: string; modeId?: string | null; documentId?: string | null },
    runner: Runner,
  ): Promise<CreativeJob> {
    const controller = new AbortController()
    const job: CreativeJob = {
      id: nid('cjob'),
      labelKey: spec.labelKey,
      modeId: spec.modeId ?? null,
      documentId: spec.documentId ?? null,
      state: 'running',
      progress: { fraction: null },
      startedAt: Date.now(),
    }
    const entry: Entry = { job, controller }
    this.entries.set(job.id, entry)
    this.emit()
    try {
      await runner({
        report: (progress) => {
          entry.job.progress = progress
          this.emit()
        },
        signal: controller.signal,
      })
      entry.job.state = controller.signal.aborted ? 'cancelled' : 'done'
    } catch (error) {
      const aborted = controller.signal.aborted || (error as Error)?.name === 'AbortError'
      entry.job.state = aborted ? 'cancelled' : 'failed'
      if (!aborted) entry.job.error = (error as Error)?.message ?? 'job failed'
    }
    entry.job.finishedAt = Date.now()
    this.emit()
    return { ...entry.job }
  }

  cancel(id: string): void {
    const entry = this.entries.get(id)
    if (!entry) return
    entry.controller.abort()
    if (entry.job.state === 'queued' || entry.job.state === 'running') {
      entry.job.state = 'cancelled'
      entry.job.finishedAt = Date.now()
      this.emit()
    }
  }

  /** Drop finished jobs. Running ones are never cleared out from under a user. */
  clearFinished(): void {
    for (const [id, entry] of this.entries) {
      if (entry.job.state !== 'running' && entry.job.state !== 'queued') this.entries.delete(id)
    }
    this.emit()
  }

  /** Jobs still doing something — what blocks a "close without saving" prompt. */
  active(): CreativeJob[] {
    return this.list().filter((j) => j.state === 'running' || j.state === 'queued')
  }
}

export const creativeJobs = new JobQueue()

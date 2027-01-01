import { nid } from '@/lib/id'
import { stayOpen } from '@/lib/storage/stayOpen'
import type { MediaFiles } from '../media/library'
import { fluxWork } from '../media/work'
import { captionsOf, cuesOf, cuesToSrt } from '../model/captions'
import type { FluxTree, SequenceObject } from '../model/types'
import { checkFilm, type Fault, type Missed } from './check'
import type { OutputSettings } from './formats'
import { rangeOf, writeFilm, type FilmHooks, type FilmJob } from './render'

/**
 * The films waiting to be written, one after another (30.13). It belongs to the
 * page and not to a panel: the panel may be closed, the project changed, another
 * environment opened, and it goes on.
 */

export type JobState = 'waiting' | 'running' | 'paused' | 'checking' | 'done' | 'failed' | 'cancelled'

export interface QueuedFilm extends FilmJob {
  id: string
  /** With its extension. */
  name: string
  seconds: number
  state: JobState
  /** 0 to 1. */
  part: number
  /** Seconds it still takes, as far as can be told. */
  left: number | null
  blob: Blob | null
  /** Bytes, once written. */
  bytes: number
  srt: string | null
  error: string
  /** What is wrong with it, now that it was read back; null when it was not, or could not be. */
  faults: readonly Fault[] | null
  /** What of the project is not in it. */
  missed: readonly Missed[]
  /** Milliseconds it took to be written: how quickly this machine does it. */
  took: number
  /** Where on the disk it goes, when it goes there directly. */
  file: FileSystemFileHandle | null
  media: MediaFiles
}

type Write = (job: FilmJob, media: MediaFiles, hooks: FilmHooks) => Promise<Blob | null>
type Check = (job: FilmJob, film: Blob) => Promise<Fault[] | null>

export class FilmQueue {
  jobs: readonly QueuedFilm[] = []
  /** Taking the next one by itself when one ends. */
  going = false
  private readonly listeners = new Set<() => void>()
  private current: { id: string; abort: AbortController; done: Promise<void> } | null = null
  private held: { promise: Promise<void>; open: () => void } | null = null
  /** Told when one is ready: whoever asked for it at once saves it. */
  onDone: ((job: QueuedFilm) => void) | null = null

  constructor(
    private readonly write: Write = writeFilm,
    private readonly now: () => number = () => performance.now(),
    private readonly check: Check = checkFilm,
  ) {}

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }
  private change(id: string, to: Partial<QueuedFilm>): void {
    this.jobs = this.jobs.map((j) => (j.id === id ? { ...j, ...to } : j))
    for (const fn of [...this.listeners]) fn()
  }

  add(from: { tree: FluxTree; sequence: SequenceObject; settings: OutputSettings; name: string; media: MediaFiles; file?: FileSystemFileHandle | null }, first = false): string {
    const { tree, sequence, settings, name, media, file = null } = from
    const { from: a, to: b } = rangeOf(tree, sequence, settings.marked)
    const { num, den } = sequence.domain.rate
    const srt = settings.srt && captionsOf(tree, sequence.id).length ? cuesToSrt(cuesOf(tree, sequence, a, b)) : null
    const job: QueuedFilm = { id: nid('film'), tree, sequenceId: sequence.id, settings, name, media, seconds: ((b - a) * den) / num, state: 'waiting', part: 0, left: null, blob: null, bytes: 0, srt, error: '', faults: null, missed: [], took: 0, file }
    const at = first ? this.jobs.findIndex((j) => j.state === 'waiting') : -1
    this.jobs = at < 0 ? [...this.jobs, job] : [...this.jobs.slice(0, at), job, ...this.jobs.slice(at)]
    this.change(job.id, {})
    return job.id
  }

  start(): void {
    this.going = true
    if (this.held) this.resume()
    else void this.next()
    for (const fn of [...this.listeners]) fn()
  }

  private async next(): Promise<void> {
    if (this.current || !this.going) return
    const job = this.jobs.find((j) => j.state === 'waiting')
    if (!job) {
      this.going = false
      // the list is what is looked at: over is something new about it
      this.jobs = [...this.jobs]
      for (const fn of [...this.listeners]) fn()
      return
    }
    const abort = new AbortController()
    const done = this.run(job, abort)
    this.current = { id: job.id, abort, done }
    // what is made in the background is for working with: a film being written comes before it
    fluxWork.hold(this, true)
    const over = stayOpen()
    await done
    over()
    this.current = null
    fluxWork.hold(this, false)
    void this.next()
  }

  private async run(job: QueuedFilm, abort: AbortController): Promise<void> {
    this.change(job.id, { state: 'running', part: 0, left: null, error: '', faults: null, missed: [], took: 0 })
    const began = this.now()
    let said = -Infinity
    let paused = 0
    let file: FileSystemWritableFileStream | undefined
    try {
      file = await job.file?.createWritable()
      const blob = await this.write(job, job.media, {
        signal: abort.signal,
        file,
        gate: async () => {
          if (!this.held) return
          const at = this.now()
          await this.held.promise
          paused += this.now() - at
        },
        onMissed: (what) => {
          const { missed } = this.jobs.find((j) => j.id === job.id) ?? job
          if (!missed.includes(what)) this.change(job.id, { missed: [...missed, what] })
        },
        onProgress: (part) => {
          const now = this.now()
          if (now - said < 200 && part < 1) return
          said = now
          const spent = (now - began - paused) / 1000
          this.change(job.id, { part, left: part > 0.02 && spent > 1 ? (spent / part) * (1 - part) : null })
        },
      })
      const took = this.now() - began - paused
      const film = blob ?? (await job.file?.getFile()) ?? null
      this.change(job.id, { state: 'checking', part: 1, left: null })
      const faults = film && (await this.check(job, film).catch(() => null))
      // asked to stop while it was read back: it is written, and stays
      this.change(job.id, { state: 'done', blob, bytes: film?.size ?? 0, faults, took })
      this.onDone?.(this.jobs.find((j) => j.id === job.id)!)
    } catch (e) {
      // what was begun on the disk is given up, and what was there before stays
      await file?.abort().catch(() => undefined)
      this.change(job.id, abort.signal.aborted ? { state: 'cancelled', left: null } : { state: 'failed', left: null, error: (e as Error)?.name === 'CannotEncode' ? 'unsupported' : ((e as Error)?.message ?? '') })
    }
  }

  pause(): void {
    if (this.held || !this.current || this.jobs.find((j) => j.id === this.current?.id)?.state !== 'running') return
    let open = () => {}
    this.held = { promise: new Promise<void>((r) => (open = r)), open }
    this.change(this.current.id, { state: 'paused' })
  }

  resume(): void {
    this.held?.open()
    this.held = null
    if (this.current) this.change(this.current.id, { state: 'running' })
  }

  cancel(id: string): void {
    if (this.current?.id !== id) return this.change(id, { state: 'cancelled' })
    this.current.abort.abort()
    // one that is held is let go, to find that it is over
    this.held?.open()
    this.held = null
  }

  again(id: string): void {
    this.change(id, { state: 'waiting', part: 0, left: null, error: '', blob: null })
    this.start()
  }

  remove(id: string): void {
    if (this.current?.id === id) this.cancel(id)
    this.jobs = this.jobs.filter((j) => j.id !== id)
    for (const fn of [...this.listeners]) fn()
  }

  get working(): boolean {
    return !!this.current
  }
  get paused(): boolean {
    return !!this.held
  }
}

export const fluxFilms = new FilmQueue()

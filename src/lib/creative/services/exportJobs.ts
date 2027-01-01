import { exportFileName, uniqueNames, DEFAULT_NAMING } from './exportNaming'
import type { ExportDescriptor, ExportProgress, ExportTarget } from './exportPipeline'
import { optionsWith } from './exportPipeline'

/**
 * Exports as background jobs (26.12): started from a dialogue, carried on
 * while the person works — in this environment or another — and finished,
 * cancelled or failed where anyone can see.
 *
 * A job holds the document as it was when the export started: a payload is a
 * value, so editing on, closing the document or switching environment (#98)
 * changes nothing the job is doing. It lives here, in the Core, not in an
 * environment's components, so nothing an environment unmounts can end it.
 *
 * One file per target — an artboard, a page — named by the export's naming
 * template; several files come as one archive. Between targets the job yields
 * to the browser, and an encoder reports its own progress within one, so a
 * long export never freezes the window, and its progress is real or absent.
 */

export interface ExportJobFile {
  name: string
  blob: Blob
}

export interface ExportJobState {
  id: string
  /** What the job is called in a list: the document and the format. */
  label: string
  formatId: string
  modeId: string
  progress: ExportProgress
  /** The finished files, and the one download they make: a single file or an archive. */
  files?: readonly ExportJobFile[]
  result?: ExportJobFile
  error?: string
  /** The failure in the reader's words: a catalogue key the encoder gave, when it gave one. */
  errorKey?: string
  startedAt: number
  finishedAt?: number
}

export interface StartExportInput<P> {
  descriptor: ExportDescriptor<P>
  payload: P
  options?: Record<string, unknown>
  /** Other formats to make of the same targets, in the same job (28.13). */
  also?: readonly { descriptor: ExportDescriptor<P>; options?: Record<string, unknown> }[]
  /** The document's name, for file names and the job's label. */
  documentName: string
  /** Which targets to export; null exports the document as one file. */
  targets?: readonly ExportTarget[] | null
  naming?: string
  /** Scale, for `{scale}` in names. */
  scale?: number
  /** Hand the finished file to the browser as a download, once, as soon as it is done. */
  autoDownload?: boolean
}

/** The formats a job makes, the first of them its own. */
const outputsOf = <P>(input: StartExportInput<P>) => [{ descriptor: input.descriptor, options: input.options }, ...(input.also ?? [])]

type Listener = () => void

const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

export class ExportJobs {
  private readonly jobs = new Map<string, ExportJobState>()
  private readonly controllers = new Map<string, AbortController>()
  private readonly listeners = new Set<Listener>()
  private counter = 0
  /** The list as last read, kept until a job changes: a stable snapshot for a component to subscribe to. */
  private listed: ExportJobState[] | null = null

  list(): ExportJobState[] {
    this.listed ??= [...this.jobs.values()].sort((a, b) => b.startedAt - a.startedAt || (a.id < b.id ? 1 : -1))
    return this.listed
  }

  private changed(): void {
    this.listed = null
    for (const fn of [...this.listeners]) fn()
  }

  get(id: string): ExportJobState | undefined {
    return this.jobs.get(id)
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private set(id: string, change: Partial<ExportJobState>): void {
    const job = this.jobs.get(id)
    if (!job) return
    this.jobs.set(id, { ...job, ...change })
    this.changed()
  }

  /** Start an export; returns the job's id at once. `done` resolves when it ends, however it ends. */
  start<P>(input: StartExportInput<P>): { id: string; done: Promise<ExportJobState> } {
    const id = `job_${Date.now().toString(36)}_${(this.counter++).toString(36)}`
    const controller = new AbortController()
    this.controllers.set(id, controller)
    const d = input.descriptor
    this.jobs.set(id, {
      id,
      label: `${input.documentName} — ${outputsOf(input).map((o) => o.descriptor.format.extension.toUpperCase()).join(', ')}`,
      formatId: d.format.id,
      modeId: d.modeId,
      progress: { phase: 'running', fraction: d.reportsProgress ? 0 : null },
      startedAt: Date.now(),
    })
    this.changed()
    // held from now, not from when the first file is begun: the editor may close in between
    const held = [...new Set(outputsOf(input).map((o) => o.descriptor.hold))].map((hold) => hold?.(input.payload))
    const done = this.run(id, input, controller.signal).finally(() => {
      for (const release of held) release?.()
    })
    return { id, done }
  }

  cancel(id: string): void {
    this.controllers.get(id)?.abort()
  }

  /** Forget finished jobs — the list's "clear". */
  clearFinished(): void {
    for (const [id, job] of this.jobs) if (job.progress.phase !== 'running' && job.progress.phase !== 'queued') this.jobs.delete(id)
    this.changed()
  }

  private async run<P>(id: string, input: StartExportInput<P>, signal: AbortSignal): Promise<ExportJobState> {
    const d = input.descriptor
    const targets: (ExportTarget | null)[] = input.targets && input.targets.length ? [...input.targets] : [null]
    const outputs = outputsOf(input)
    const count = targets.length * outputs.length
    const names = uniqueNames(
      outputs.flatMap((o) => targets.map((t, i) =>
        exportFileName(input.naming || (t ? DEFAULT_NAMING : '{document}'), {
          document: input.documentName,
          target: t?.name,
          index: t ? i + 1 : undefined,
          count: targets.length,
          scale: input.scale,
          extension: o.descriptor.format.extension,
        }),
      )),
    )
    const files: ExportJobFile[] = []
    try {
      for (let i = 0; i < count; i++) {
        if (signal.aborted) throw new DOMException('cancelled', 'AbortError')
        await yieldToBrowser()
        const target = targets[i % targets.length]
        const { descriptor: d, options: chosen } = outputs[Math.floor(i / targets.length)]
        // the document's name travels with the options: a title in the file, nothing live
        const options = optionsWith(d as ExportDescriptor, { ...chosen, documentName: input.documentName, ...(target ? { target: target.id } : {}) })
        const blob = await d.format.run(input.payload, options, signal, (fraction, stepKey) => {
          if (signal.aborted) return
          const overall = fraction === null || !d.reportsProgress ? null : (i + fraction) / count
          this.set(id, { progress: { phase: 'running', fraction: overall, ...(stepKey ? { stepKey } : {}) } })
        })
        files.push({ name: names[i], blob })
        if (d.reportsProgress) this.set(id, { progress: { phase: 'running', fraction: (i + 1) / count } })
      }
      let result: ExportJobFile = files[0]
      if (files.length > 1) {
        // several files are one download: an archive, its library loaded only when one is made
        const { default: JSZip } = await import('jszip')
        const zip = new JSZip()
        for (const f of files) zip.file(f.name, new Uint8Array(await f.blob.arrayBuffer()))
        const archive = await zip.generateAsync({ type: 'uint8array' })
        result = { name: exportFileName('{document}', { document: input.documentName, extension: 'zip' }), blob: new Blob([archive as BlobPart], { type: 'application/zip' }) }
      }
      this.set(id, { progress: { phase: 'done', fraction: d.reportsProgress ? 1 : null }, files, result, finishedAt: Date.now() })
      if (input.autoDownload) downloadJob(this.jobs.get(id)!)
    } catch (error) {
      const aborted = signal.aborted || (error as Error)?.name === 'AbortError'
      const errorKey = (error as { messageKey?: unknown } | null)?.messageKey
      this.set(id, {
        progress: { phase: aborted ? 'cancelled' : 'failed', fraction: null },
        ...(aborted ? {} : { error: (error as Error)?.message ?? 'export failed', ...(typeof errorKey === 'string' ? { errorKey } : {}) }),
        finishedAt: Date.now(),
      })
    } finally {
      this.controllers.delete(id)
    }
    return this.jobs.get(id)!
  }
}

/** The jobs of this window — every environment's. */
export const exportJobs = new ExportJobs()

/** Hand a finished job's file to the browser as a download. */
export function downloadJob(job: ExportJobState): boolean {
  if (!job.result || typeof document === 'undefined') return false
  const url = URL.createObjectURL(job.result.blob)
  const a = document.createElement('a')
  a.href = url
  a.download = job.result.name
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
  return true
}

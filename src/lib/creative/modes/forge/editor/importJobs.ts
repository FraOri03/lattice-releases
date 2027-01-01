import { creativeJobs } from '../../../perf/jobs'
import { ImageDecoder } from '../io/importClient'
import { FORGE_MODE_ID } from '../model/types'
import { ForgeEditor } from './editor'
import { importFiles, placeFiles, type Decoder, type ImportResult, type ImportSource } from './importing'

/**
 * Imports running in the background (28.12, #170): each one job of the 25.7
 * model, with what the interface shows — which file, how far, cancel, and at
 * the end what opened and what did not. The list is this module's, not a
 * component's: leaving Forge unmounts nothing an import needs, and coming back
 * shows how it went.
 */

export interface ImportJob {
  id: string
  mode: 'open' | 'place'
  total: number
  /** The file being worked on, from 0. */
  index: number
  fraction: number
  phase: 'running' | 'done' | 'cancelled' | 'failed'
  results: readonly ImportResult[]
}

export interface ImportSpec {
  mode: 'open' | 'place'
  projectId: string
  files: readonly ImportSource[]
  /** The new layer's name, in the reader's language (a new image's only layer). */
  layerName: string
  /** The image to place into, for `place`. */
  editor?: ForgeEditor
  /** The undo step's name, for `place`. */
  label?: string
  decoder?: Decoder
  makeEditor?: () => ForgeEditor
  /** The last image made, when the batch has finished. */
  onOpened?: (documentId: string) => void
}

class ImportJobs {
  private jobs: ImportJob[] = []
  private readonly stops = new Map<string, AbortController>()
  private readonly listeners = new Set<() => void>()
  private next = 1

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  private update(id: string, change: Partial<ImportJob>): void {
    this.jobs = this.jobs.map((j) => (j.id === id ? { ...j, ...change } : j))
    for (const fn of this.listeners) fn()
  }

  list(): readonly ImportJob[] {
    return this.jobs
  }

  cancel(id: string): void {
    this.stops.get(id)?.abort()
  }

  /** Forget a finished job. A running one is not taken away from under the person. */
  dismiss(id: string): void {
    if (this.jobs.find((j) => j.id === id)?.phase === 'running') return
    this.jobs = this.jobs.filter((j) => j.id !== id)
    for (const fn of this.listeners) fn()
  }

  reset(): void {
    for (const stop of this.stops.values()) stop.abort()
    this.stops.clear()
    this.jobs = []
    for (const fn of this.listeners) fn()
  }

  async start(spec: ImportSpec): Promise<ImportJob> {
    const id = `import-${this.next++}`
    this.jobs = [...this.jobs, { id, mode: spec.mode, total: spec.files.length, index: 0, fraction: 0, phase: 'running', results: [] }]
    for (const fn of this.listeners) fn()
    const stop = new AbortController()
    this.stops.set(id, stop)
    const decoder = spec.decoder ?? new ImageDecoder()
    let results: ImportResult[] = []
    const done = await creativeJobs.run({ labelKey: 'forge.import.job', modeId: FORGE_MODE_ID }, async ({ report, signal }) => {
      signal.addEventListener('abort', () => stop.abort(), { once: true })
      const progress = (fraction: number, index?: number) => {
        report({ fraction })
        this.update(id, { fraction, ...(index !== undefined ? { index: Math.min(index, spec.files.length - 1) } : {}) })
      }
      if (spec.mode === 'place' && spec.editor) {
        results = await placeFiles(spec.editor, spec.files, { decoder, label: spec.label ?? '', signal: stop.signal, onProgress: (f) => progress(f, Math.floor(f * spec.files.length)) })
      } else {
        results = await importFiles(spec.files, { decoder, layerName: spec.layerName, signal: stop.signal, makeEditor: spec.makeEditor ?? (() => new ForgeEditor(spec.projectId)), onProgress: progress })
      }
      if (stop.signal.aborted) throw Object.assign(new Error('import cancelled'), { name: 'AbortError' })
    })
    decoder.dispose()
    this.stops.delete(id)
    const phase = done.state === 'cancelled' ? 'cancelled' : done.state === 'failed' ? 'failed' : 'done'
    this.update(id, { phase, results, fraction: 1 })
    const opened = [...results].reverse().find((r) => r.documentId)
    if (opened?.documentId) spec.onOpened?.(opened.documentId)
    return this.jobs.find((j) => j.id === id) as ImportJob
  }
}

export const forgeImports = new ImportJobs()

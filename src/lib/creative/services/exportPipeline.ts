import type { CreativeExportFormat } from '../core/capabilities'

/**
 * The export pipeline (25.5) — **shared shape, per-mode encoders**.
 *
 * This is one of the four services 25.5 marks as deliberately specialised, and
 * the reasoning is worth keeping next to the code: a vector PDF, a flattened
 * PNG, a PDF/X print file and an H.264 encode share a dialogue and a pipeline
 * and nothing else. So the format registry, the options schema, the progress,
 * the cancellation and the destination are here, once; the encoder behind each
 * format is the environment's.
 *
 * `src/lib/export/ExportService.ts` is the precedent for the *shape* — its
 * `EXPORT_FORMATS` registry is the right idea — and none of its implementation
 * is reusable, because it converts Tiptap JSON.
 *
 * ## Cancellation is not optional
 *
 * Every job carries an `AbortSignal` and every encoder is required to honour
 * it. A 4K export that cannot be stopped is a tab that has to be closed, and
 * closing the tab is how unsaved work is lost — so the cancel button is part
 * of the contract rather than a courtesy.
 *
 * ## Progress is real or absent, never invented
 *
 * A format that cannot report progress reports `null`, and the UI shows an
 * indeterminate state. A fake percentage that jumps to 90 and waits is worse
 * than no percentage: it makes the honest ones unreadable.
 */

/**
 * An option the dialogue asks. `when` shows it only alongside another
 * option's value (a JPEG's quality only for JPEG); a select's values may each
 * carry a sentence the dialogue shows under it (`hintKey`) — what choosing it
 * means, the licensing of a font embedded, say.
 */
export type ExportOptionSchema = (
  | { kind: 'number'; id: string; labelKey: string; default: number; min?: number; max?: number; step?: number; unitKey?: string }
  | { kind: 'toggle'; id: string; labelKey: string; default: boolean }
  | { kind: 'select'; id: string; labelKey: string; default: string; options: { value: string; labelKey: string; hintKey?: string }[] }
) & { when?: { option: string; is: readonly (string | boolean | number)[] } }

/** What the dialogue knows when it asks for targets: the objects selected, for exporting them as assets. */
export interface ExportTargetContext {
  selection?: readonly string[]
}

export interface ExportDescriptor<P = unknown> {
  format: CreativeExportFormat<P>
  /** Which environment supplied it, for the format list's grouping. */
  modeId: string
  /** What the dialogue asks. Declared, so the shell renders it. */
  options: readonly ExportOptionSchema[]
  /** `null` when the encoder genuinely cannot report progress. */
  reportsProgress: boolean
  /**
   * What this environment calls what it exports (28.13), as catalogue keys of
   * sentences of a count: the shared words — "the artboard", "the selected
   * objects" — are the drawing's, and a raster editor's one picture and its
   * layers are not artboards. Absent: the shared words.
   */
  words?: { pages?: string; assets?: string }
  /**
   * What one export makes one file of each (26.12): a drawing's artboards, a
   * layout's pages, a timeline's clips. Absent: the whole document, one file.
   * The chosen target's id reaches `run` as `options.target`.
   */
  targets?: (payload: P, context?: ExportTargetContext) => readonly ExportTarget[]
  /**
   * What will not survive this export with these options (26.12) — said
   * before it runs, never discovered after. Empty when nothing is lost.
   */
  fidelity?: (payload: P, options: Record<string, unknown>) => readonly FidelityNote[]
  /**
   * What must be ready before targets and fidelity can be asked (26.12):
   * images loaded, fonts read. The dialogue awaits it once when it opens.
   */
  prepare?: (payload: P) => Promise<void>
  /**
   * Keep what the payload reads alive while a job runs (28.13): called as the job
   * starts, its answer as it ends. For a payload whose pixels are read as the export
   * goes, and whose editor may close in the meantime.
   */
  hold?: (payload: P) => () => void
  /** About how many bytes the file will be (28.13); absent where it cannot be told. */
  estimate?: (payload: P, options: Record<string, unknown>, signal: AbortSignal) => Promise<number | null>
}

/** Something one export makes a file of. */
export interface ExportTarget {
  id: string
  /** User-authored: an artboard's or a page's own name. */
  name: string
  /** An artboard or page, or an object exported on its own — an asset. */
  kind?: 'page' | 'asset'
}

/**
 * One thing an export changes on the way out (26.12): an i18n key, how many
 * of it, and whether it is degraded (kept, but not as it was — flattened at a
 * stated resolution, converted to another space) or lost.
 */
export interface FidelityNote {
  key: string
  severity: 'degrades' | 'lost'
  count?: number
  /** Values the sentence needs — a resolution, a profile's name. */
  values?: Record<string, string | number>
  /** The export cannot run with these options at all — the dialogue says so and does not start it. */
  blocks?: boolean
}

export type ExportDestination =
  | { kind: 'download'; filename: string }
  | { kind: 'asset'; projectId: string }
  | { kind: 'blob' }

export type ExportPhase = 'queued' | 'running' | 'done' | 'failed' | 'cancelled'

export interface ExportProgress {
  phase: ExportPhase
  /** 0..1, or `null` for an encoder that cannot say. */
  fraction: number | null
  /** i18n key for what it is doing, if it wants to say. */
  stepKey?: string
}

export interface ExportJob {
  id: string
  formatId: string
  destination: ExportDestination
  progress: ExportProgress
  /** Present once the job finishes successfully. */
  result?: Blob
  /** Present when it failed, as a message the caller may show. */
  error?: string
}

class ExportRegistry {
  private readonly formats = new Map<string, ExportDescriptor>()

  register(descriptor: ExportDescriptor): void {
    if (this.formats.has(descriptor.format.id)) {
      throw new Error(`export format already registered: ${descriptor.format.id}`)
    }
    this.formats.set(descriptor.format.id, descriptor)
  }

  reset(): void {
    this.formats.clear()
  }

  get(id: string): ExportDescriptor | undefined {
    return this.formats.get(id)
  }

  forMode(modeId: string): ExportDescriptor[] {
    return [...this.formats.values()].filter((d) => d.modeId === modeId)
  }

  all(): ExportDescriptor[] {
    return [...this.formats.values()]
  }
}

export const creativeExports = new ExportRegistry()

/** Option defaults, so a caller can run an export without a dialogue. */
export function defaultOptions(descriptor: ExportDescriptor): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const option of descriptor.options) out[option.id] = option.default
  return out
}

export interface RunExportInput<P> {
  descriptor: ExportDescriptor<P>
  payload: P
  options?: Record<string, unknown>
  destination: ExportDestination
  onProgress?: (progress: ExportProgress) => void
  signal?: AbortSignal
}

/** An option schema's id, its value or its default — what a dialogue starts a run from. */
export function optionsWith(descriptor: ExportDescriptor, chosen: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...defaultOptions(descriptor), ...chosen }
}

/**
 * Run one export. Returns the finished job either way — a failure is a value
 * here, because "export failed" is something the UI has to render rather than
 * something it has to catch.
 */
export async function runExport<P>(input: RunExportInput<P>): Promise<ExportJob> {
  const controller = new AbortController()
  const signal = input.signal ?? controller.signal
  const job: ExportJob = {
    id: `exp_${input.descriptor.format.id}_${Date.now().toString(36)}`,
    formatId: input.descriptor.format.id,
    destination: input.destination,
    progress: { phase: 'running', fraction: input.descriptor.reportsProgress ? 0 : null },
  }
  input.onProgress?.(job.progress)
  try {
    const options = { ...defaultOptions(input.descriptor as ExportDescriptor), ...input.options }
    const report = (fraction: number | null, stepKey?: string) => {
      if (signal.aborted) return
      job.progress = { phase: 'running', fraction: input.descriptor.reportsProgress ? fraction : null, ...(stepKey ? { stepKey } : {}) }
      input.onProgress?.(job.progress)
    }
    const blob = await input.descriptor.format.run(input.payload, options, signal, report)
    job.result = blob
    job.progress = { phase: 'done', fraction: input.descriptor.reportsProgress ? 1 : null }
  } catch (error) {
    const aborted = signal.aborted || (error as Error)?.name === 'AbortError'
    job.progress = { phase: aborted ? 'cancelled' : 'failed', fraction: null }
    if (!aborted) job.error = (error as Error)?.message ?? 'export failed'
  }
  input.onProgress?.(job.progress)
  return job
}

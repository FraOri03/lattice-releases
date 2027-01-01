import { useState, useSyncExternalStore, type DragEvent, type ReactNode } from 'react'
import { IcX } from '@/components/Icons'
import { forgeImports, type ImportJob } from '@/lib/creative/modes/forge/editor/importJobs'
import type { ImportResult, ImportSource } from '@/lib/creative/modes/forge/editor/importing'
import { IMPORT_ACCEPT, ImportError, RAW_FORMATS, type FormatRef, type ImportNote } from '@/lib/creative/modes/forge/io/formats'
import type { ForgeCatalog } from '@/lib/creative/modes/forge/i18n/messages'
import { useForgeText } from './useForgeText'

/**
 * Bringing files into Forge (28.12): the file picker, drag and drop, and the
 * tray that shows an import running — which file, how far, cancel — and how
 * it went: every file not opened with its format named and the reason, every
 * file opened with what the person should know about it.
 */

/** Ask for files. Must be called from a user gesture: a menu's click, a key. */
export function pickImageFiles(onPicked: (files: File[]) => void): void {
  if (typeof document === 'undefined') return
  const input = document.createElement('input')
  input.type = 'file'
  input.multiple = true
  input.accept = IMPORT_ACCEPT
  input.onchange = () => {
    const files = input.files ? [...input.files] : []
    if (files.length) onPicked(files)
  }
  input.click()
}

export function sourcesOf(files: readonly File[]): ImportSource[] {
  return files.map((file) => ({ name: file.name, bytes: () => file.arrayBuffer() }))
}

/* ------------------------------------------------------------------ */
/* The words                                                           */
/* ------------------------------------------------------------------ */

/** "JPEG image", "Canon CR3 raw file": a format as a sentence names it. */
export function formatName(text: ForgeCatalog, format: FormatRef): string {
  if (format.id === 'raw') {
    const raw = format.raw ? RAW_FORMATS[format.raw] : undefined
    return raw ? text.import.rawFormat(raw.maker, raw.name) : text.import.formats.raw
  }
  return text.import.formats[format.id]
}

/** Why a file was not opened, naming its format. */
export function refusalText(text: ForgeCatalog, error: unknown): string {
  const r = text.import.refused
  if (!(error instanceof ImportError)) return r.failed((error as Error)?.message ?? '')
  const f = formatName(text, error.format)
  const v = error.values
  switch (error.reason) {
    case 'empty':
      return r.empty
    case 'unknown':
      return r.unknown
    case 'vector':
      return r.vector(f)
    case 'hdr':
      return r.hdr(f)
    case 'rawNoPreview':
      return r.rawNoPreview(f)
    case 'noDecoder':
      return error.format.id === 'heif' ? r.noHeif(f) : r.noDecoder(f)
    case 'cmyk':
      return r.cmyk(f)
    case 'lab':
      return r.lab(f)
    case 'colorMode':
      return r.colorMode(f, String(v.mode ?? ''))
    case 'depth':
      return r.depth(f, Number(v.bits ?? 0))
    case 'float':
      return r.float(f)
    case 'compression':
      return r.compression(f, String(v.method ?? ''))
    case 'noComposite':
      return r.noComposite(f)
    case 'damaged':
      return r.damaged(f)
    case 'tooLarge':
      return r.tooLarge(f, Number(v.width ?? 0), Number(v.height ?? 0))
    case 'variant':
      return r.variant(String(v.variant ?? f))
  }
}

export function noteText(text: ForgeCatalog, note: ImportNote): string {
  const n = text.import.notes
  const v = note.values ?? {}
  const space = (id: unknown) => (typeof id === 'string' && Object.prototype.hasOwnProperty.call(text.spaces, id) ? text.spaces[id as keyof typeof text.spaces] : String(id ?? ''))
  switch (note.kind) {
    case 'rawPreview':
      return n.rawPreview(Number(v.width ?? 0), Number(v.height ?? 0))
    case 'converted':
      return n.converted(space(v.from), space(v.to))
    case 'browserConverted':
      return n.browserConverted(String(v.from ?? ''), space(v.to))
    case 'reducedDepth':
      return n.reducedDepth(Number(v.bits ?? 0))
    case 'firstFrame':
      return n.firstFrame
    case 'firstPage':
      return n.firstPage(Number(v.pages ?? 0))
    case 'flattened':
      return n.flattened
    case 'gammaIgnored':
      return n.gammaIgnored
    case 'unknownProfile':
      return n.unknownProfile
    case 'extraChannels':
      return n.extraChannels
    case 'makerNote':
      return n.makerNote
  }
}

/* ------------------------------------------------------------------ */
/* The tray                                                            */
/* ------------------------------------------------------------------ */

function ResultRow({ result }: { result: ImportResult }) {
  const text = useForgeText()
  const notes = result.notes.filter((n) => n.kind !== 'makerNote')
  if (!result.error && !notes.length) return null
  return (
    <li className="space-y-0.5">
      <p className="truncate font-medium text-ink" title={result.name}>
        {result.name}
      </p>
      {result.error ? (
        <p role="alert" className="leading-snug text-ink">
          {refusalText(text, result.error)}
        </p>
      ) : (
        notes.map((n) => (
          <p key={n.kind} className="leading-snug text-muted">
            {noteText(text, n)}
          </p>
        ))
      )}
    </li>
  )
}

function JobCard({ job }: { job: ImportJob }) {
  const text = useForgeText()
  const t = text.import
  const running = job.phase === 'running'
  const opened = job.results.filter((r) => !r.error).length
  const pct = Math.round(job.fraction * 100)
  return (
    <div className="space-y-1.5">
      <header className="flex items-center gap-1">
        <h2 className="min-w-0 flex-1 truncate font-semibold text-ink">{running ? (job.mode === 'open' ? t.opening : t.placing) : job.phase === 'cancelled' ? t.cancelled(opened, job.total) : t.finished(opened, job.total)}</h2>
        <button type="button" className="icon-btn rounded p-0.5" aria-label={running ? t.cancel : t.dismiss} title={running ? t.cancel : t.dismiss} onClick={() => (running ? forgeImports.cancel(job.id) : forgeImports.dismiss(job.id))}>
          <IcX size={10} />
        </button>
      </header>
      {running && (
        <div role="status" aria-live="polite" className="space-y-0.5">
          <div className="flex justify-between text-muted">
            <span>{t.progress(job.index + 1, job.total)}</span>
            <span className="tabular-nums">{pct} %</span>
          </div>
          <div className="h-1 overflow-hidden rounded bg-panel2">
            <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
          </div>
        </div>
      )}
      {job.results.length > 0 && <ul className="max-h-48 space-y-1 overflow-auto">{job.results.map((r, i) => <ResultRow key={`${r.name}-${i}`} result={r} />)}</ul>}
    </div>
  )
}

/** Imports under way, and how the finished ones went, until dismissed. */
export function ImportTray() {
  const text = useForgeText()
  const jobs = useSyncExternalStore(
    (fn) => forgeImports.subscribe(fn),
    () => forgeImports.list(),
  )
  // a clean import has nothing to say: it is gone when it is finished
  const shown = jobs.filter((j) => j.phase !== 'done' || j.results.some((r) => r.error || r.notes.some((n) => n.kind !== 'makerNote')))
  if (!shown.length) return null
  return (
    <section aria-label={text.import.tray} className="pointer-events-auto absolute bottom-3 left-3 z-30 flex w-80 flex-col gap-3 rounded-lg border border-bord bg-panel p-2 text-[11px] shadow-lg">
      {shown.map((job) => (
        <JobCard key={job.id} job={job} />
      ))}
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* Dropping files                                                      */
/* ------------------------------------------------------------------ */

const hasFiles = (e: DragEvent) => [...e.dataTransfer.types].includes('Files')

/** A region files can be dropped on: says what will happen while they are over it. */
export function DropArea({ children, label, disabled, onFiles, className }: { children: ReactNode; label: string; disabled?: boolean; onFiles: (files: File[]) => void; className?: string }) {
  const [over, setOver] = useState(false)
  return (
    <div
      className={`relative ${className ?? ''}`}
      onDragOver={(e) => {
        if (disabled || !hasFiles(e)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        setOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)
      }}
      onDrop={(e) => {
        if (disabled || !hasFiles(e)) return
        e.preventDefault()
        setOver(false)
        const files = [...e.dataTransfer.files]
        if (files.length) onFiles(files)
      }}
    >
      {children}
      {over && (
        <div role="status" className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-lg border-2 border-dashed border-accent bg-panel/70 text-[13px] font-medium text-ink">
          {label}
        </div>
      )}
    </div>
  )
}

import { useMemo, useRef, useState } from 'react'
import { useModal } from '@/lib/ui/focusTrap'
import { OptimizeCard } from './OptimizeCard'
import { pitchMapScripts } from '@/lib/pitch/mapScripts'
import type { PitchBody } from '@/lib/pitch/model'
import { needsLand } from '@/lib/pitch/mapNeeds'
import { preflight, type ExportCheck, type ExportProfile } from '@/lib/pitch/export'
import type { CaptureMode } from '@/lib/pitch/capture'
import { loadAppAsset } from '@/lib/pitch/appAssets'
import { downloadBlob } from '@/lib/download'
import type { PitchCopy } from '@/lib/i18n/pitchMessages'

/**
 * Publish & export (43.6, frame 557:110483): pick a format and a profile,
 * read the "Before you export" checks, export. The exporters, the runtime and
 * PowerPoint's writer load only here, when someone exports.
 */

type Format = 'html' | 'zip' | 'pdf' | 'pptx' | 'print'
const FORMATS: Format[] = ['html', 'zip', 'pdf', 'pptx', 'print']

type Outcome =
  | { kind: 'idle' }
  | { kind: 'busy'; done?: number; total?: number }
  | { kind: 'done'; notes: string[]; missing: number }
  | { kind: 'failed'; message: string }

export function ExportPanel({ tx, body, title, onClose, onOptimize }: { tx: PitchCopy; body: PitchBody; title: string; onClose: () => void; onOptimize?: () => void }) {
  const panel = useRef<HTMLDivElement>(null)
  useModal({ open: true, surface: panel, onClose })
  const [format, setFormat] = useState<Format>('html')
  const [profile, setProfile] = useState<ExportProfile>('balanced')
  const [capture, setCapture] = useState<CaptureMode>('declared')
  const [outcome, setOutcome] = useState<Outcome>({ kind: 'idle' })
  const checks = useMemo(() => preflight(body), [body])
  const sceneIndex = useMemo(() => new Map(body.scenes.map((s, i) => [s.id, i + 1])), [body])
  const blocked = checks.some((c) => c.level === 'error' && c.code === 'no-scenes')

  const formatLabel: Record<Format, string> = { html: tx.formatHtml, zip: tx.formatZip, pdf: tx.formatPdf, pptx: tx.formatPptx, print: tx.formatPrint }
  const profiles: [ExportProfile, string][] = [
    ['fidelity', tx.profileFidelity],
    ['balanced', tx.profileBalanced],
    ['compact', tx.profileCompact],
  ]
  const captures: [CaptureMode, string][] = [
    ['declared', tx.captureDeclared],
    ['final', tx.captureFinal],
    ['entry', tx.captureEntry],
    ['every', tx.captureEvery],
  ]

  const run = async () => {
    setOutcome({ kind: 'busy' })
    try {
      const onProgress = (done: number, total: number) => setOutcome({ kind: 'busy', done, total })
      if (format === 'pptx') {
        const { exportPitchPptx } = await import('@/lib/pitch/pptx')
        const { exportFileName } = await import('@/lib/pitch/export')
        const r = await exportPitchPptx(body, { mode: capture, loadAsset: loadAppAsset })
        downloadBlob(exportFileName(title, 'pptx'), r.blob)
        setOutcome({ kind: 'done', notes: [...new Set(r.notes.map((n) => tx.pptxNote[n.code] ?? n.code))], missing: 0 })
        return
      }
      const [{ default: runtime }, ex] = await Promise.all([import('virtual:pitch-runtime'), import('@/lib/pitch/export')])
      const runtime3d = await pitchMapScripts(body)
      const land = needsLand(body) ? (await import('@/lib/pitch/runtime/worldLand')).LAND_110M : undefined
      const opts = { runtime, runtime3d, land, profile, title, loadAsset: loadAppAsset, onProgress }
      if (format === 'html') {
        const r = await ex.exportHtml(body, opts)
        downloadBlob(ex.exportFileName(title, 'html'), r.blob)
        setOutcome({ kind: 'done', notes: [], missing: r.report.missing.length })
      } else if (format === 'zip') {
        const r = await ex.exportZip(body, opts)
        downloadBlob(ex.exportFileName(title, 'zip'), r.blob)
        setOutcome({ kind: 'done', notes: [], missing: r.report.missing.length })
      } else {
        const r = await ex.printDeck(body, { ...opts, profile: 'fidelity', mode: capture })
        setOutcome({ kind: 'done', notes: [], missing: r.missing.length })
      }
    } catch (e) {
      setOutcome({ kind: 'failed', message: e instanceof Error ? e.message : String(e) })
    }
  }

  return (
    <div ref={panel} className="absolute inset-0 z-30 flex flex-col bg-bg" role="dialog" aria-modal="true" aria-label={tx.exportTitle}>
      <div className="flex items-center gap-3 border-b border-bord px-4 py-2">
        <span className="text-[13px] font-semibold">{tx.exportTitle}</span>
        <span className="text-[11px] text-muted">{title}</span>
        <span className="flex-1" />
        <button className="btn" onClick={onClose}>
          {tx.close}
        </button>
      </div>
      <div className="flex min-h-0 flex-1 gap-5 overflow-y-auto p-6">
        <section className="flex min-w-0 flex-1 flex-col rounded-xl border border-bord bg-panel p-5">
          <div role="radiogroup" aria-label={tx.format} className="flex flex-wrap gap-2">
            {FORMATS.map((f) => (
              <button
                key={f}
                role="radio"
                aria-checked={format === f}
                onClick={() => setFormat(f)}
                className={`rounded-md border px-4 py-2 text-[12px] ${format === f ? 'border-[#ff9a3c] bg-[#ff9a3c]/10 text-pitch' : 'border-bord bg-panel2 text-muted hover:text-ink'}`}
              >
                {formatLabel[f]}
              </button>
            ))}
          </div>
          <p className="mt-3 text-[12px] text-muted">{tx.formatHint[format]}</p>

          {(format === 'html' || format === 'zip') && (
            <>
              <h3 className="mt-5 mb-2 text-[10.5px] font-semibold tracking-[0.08em] text-muted uppercase">{tx.profile}</h3>
              <div role="radiogroup" aria-label={tx.profile} className="grid grid-cols-3 gap-3">
                {profiles.map(([id, label]) => (
                  <button
                    key={id}
                    role="radio"
                    aria-checked={profile === id}
                    onClick={() => setProfile(id)}
                    className={`rounded-xl border p-4 text-left ${profile === id ? 'border-[#ff9a3c]' : 'border-bord hover:border-muted'}`}
                  >
                    <span className={`block text-[15px] font-semibold ${profile === id ? 'text-pitch' : ''}`}>{label}</span>
                    <span className="mt-1 block text-[11.5px] text-muted">{tx.profileHint[id]}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          {(format === 'pdf' || format === 'pptx' || format === 'print') && (
            <label className="mt-5 block max-w-sm">
              <span className="mb-1 block text-[11px] text-muted">{tx.capture}</span>
              <select className="field w-full" value={capture} onChange={(e) => setCapture(e.target.value as CaptureMode)}>
                {captures.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          )}

          <span className="flex-1" />
          <div className="mt-6 flex items-center gap-3" aria-live="polite">
            <span className="flex-1 text-[12px] text-muted">
              {outcome.kind === 'busy' && (outcome.total ? `${tx.exporting} ${outcome.done}/${outcome.total}` : tx.exporting)}
              {outcome.kind === 'done' && (
                <>
                  {tx.exportDone}
                  {outcome.missing > 0 && ` · ${tx.missingAssets(outcome.missing)}`}
                </>
              )}
              {outcome.kind === 'failed' && <span className="text-danger">{tx.exportFailed} {outcome.message}</span>}
            </span>
            <button className="btn" onClick={onClose}>
              {tx.cancel}
            </button>
            <button className="btn !border-[#ff9a3c] !bg-[#ff9a3c] !text-black disabled:opacity-50" disabled={blocked || outcome.kind === 'busy'} onClick={() => void run()}>
              {tx.download} · {formatLabel[format]}
            </button>
          </div>
          {outcome.kind === 'done' && outcome.notes.length > 0 && (
            <div className="mt-3 rounded-lg bg-panel2 p-3 text-[12px]">
              <p className="mb-1 font-semibold">{tx.exportNotes(outcome.notes.length)}</p>
              <ul className="list-disc pl-5 text-muted">
                {outcome.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
        <aside className="w-[340px] flex-none rounded-xl border border-bord bg-panel p-5">
          <h3 className="text-[15px] font-semibold">{tx.beforeYouExport}</h3>
          {checks.length === 0 ? (
            <p className="mt-3 text-[12px] text-ok">{tx.allClear}</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {checks.map((c, i) => (
                <CheckRow key={i} c={c} tx={tx} scene={c.sceneId ? sceneIndex.get(c.sceneId) : undefined} />
              ))}
            </ul>
          )}
          {onOptimize && <OptimizeCard className="mt-5" onOpen={onOptimize} />}
        </aside>
      </div>
    </div>
  )
}

function CheckRow({ c, tx, scene }: { c: ExportCheck; tx: PitchCopy; scene?: number }) {
  const tone = c.level === 'error' ? 'bg-[#f24822]' : c.level === 'warning' ? 'bg-[#ffa629]' : 'bg-muted'
  return (
    <li className="flex gap-2 text-[12px]">
      <span className={`mt-1.5 h-2 w-2 flex-none rounded-full ${tone}`} aria-hidden />
      <span>
        {tx.check[c.code] ?? c.code}
        {scene !== undefined && <span className="text-muted"> · {tx.inScene(scene)}</span>}
        {c.bytes !== undefined && <span className="text-muted"> · {Math.round(c.bytes / 1048576)} MB</span>}
      </span>
    </li>
  )
}

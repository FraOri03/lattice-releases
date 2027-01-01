import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { IcX } from '@/components/Icons'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import { imagePixels, placeTrace, tracePixels } from '@/lib/creative/modes/trace/editor/imageTraceOps'
import { DEFAULT_TRACE, TRACE_PRESETS, type TraceMode, type TraceOptions, type TraceResult } from '@/lib/creative/modes/trace/geometry/imageTrace'
import { applyTracePatchStep } from '@/lib/creative/modes/trace/model/patch'
import type { ImagePixels } from '@/lib/creative/services/images'
import { useTraceText } from './useTraceText'

/**
 * Image Trace (2026-11-21), as Illustrator's panel: a preset to start from,
 * the mode (black and white, greys, colours), the threshold or the number of
 * colours, and three sliders for the outline — path fidelity, corners, noise.
 * The result is shown on the canvas as it would be, live, while the settings
 * change (it is a preview: nothing is in the document until Trace), with how
 * many colours and anchors it makes. Trace puts the paths where the image is,
 * one group, one undo step; the image goes with it unless kept.
 *
 * Non-modal and to the side, so the preview it draws is not under it.
 */

const SLIDER = 'h-1.5 w-full cursor-pointer accent-[var(--accent)]'
const FIELD = 'field h-7 min-w-0 rounded-md px-1.5 text-[11px]'

export function TraceImageTraceDialog({ editor, onClose }: { editor: TraceEditor; onClose: () => void }) {
  const { t, tt } = useTraceText()
  const w = tt.imageTrace
  const id = useId()
  const payload = editor.payload
  // the image traced is the one selected when the dialogue opened
  const imageId = useMemo(() => editor.selection.objects.find((o) => payload?.tree.objects[o]?.domain.type === 'trace.image') ?? null, [])
  const image = imageId ? payload?.tree.objects[imageId] : undefined
  const [options, setOptions] = useState<TraceOptions>({ ...DEFAULT_TRACE })
  const [preset, setPreset] = useState('color6')
  const [preview, setPreview] = useState(true)
  const [replace, setReplace] = useState(true)
  const [pixels, setPixels] = useState<ImagePixels | null | 'loading'>('loading')
  const [result, setResult] = useState<TraceResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const run = useRef(0)

  const names = useMemo(() => ({ group: (name: string) => w.groupName(name), colour: (hex: string) => w.colourName(hex) }), [w])

  // the picture's pixels, once
  useEffect(() => {
    if (!image || image.domain.type !== 'trace.image') {
      setPixels(null)
      return
    }
    let live = true
    void imagePixels(image.domain).then((px) => live && setPixels(px))
    return () => {
      live = false
    }
  }, [image])

  // traced again, a moment after the settings stop changing
  useEffect(() => {
    if (!pixels || pixels === 'loading') return
    const mine = ++run.current
    setBusy(true)
    setFailed(false)
    const timer = window.setTimeout(() => {
      tracePixels(pixels, options)
        .then((r) => {
          if (run.current !== mine) return
          setResult(r)
          setBusy(false)
        })
        .catch(() => {
          if (run.current !== mine) return
          setFailed(true)
          setBusy(false)
        })
    }, 220)
    return () => window.clearTimeout(timer)
  }, [pixels, options])

  // the preview on the canvas: the tracing as it would be, nothing committed
  useEffect(() => {
    const base = editor.payload
    if (!preview || !result || !base || !imageId) {
      editor.setPreview(null)
      return
    }
    const edit = placeTrace(base, imageId, result, names, replace)
    if (edit.patch) editor.setPreview({ ...applyTracePatchStep(base, edit.patch, { preview: true }), revision: base.revision + 1 }, edit.selection ?? null)
  }, [editor, preview, result, imageId, names, replace])

  // leaving takes the preview away
  useEffect(() => () => editor.setPreview(null), [editor])

  const set = (change: Partial<TraceOptions>) => {
    setOptions((o) => ({ ...o, ...change }))
    setPreset('custom')
  }
  const choosePreset = (pid: string) => {
    const p = TRACE_PRESETS.find((x) => x.id === pid)
    setPreset(pid)
    if (p) setOptions({ ...DEFAULT_TRACE, ...p.options })
  }
  const apply = () => {
    const base = editor.payload
    if (!result || !base || !imageId) return
    editor.setPreview(null)
    const edit = placeTrace(base, imageId, result, names, replace)
    if (editor.applyEdit(edit, tt.history.imageTrace)) onClose()
  }

  const slider = (key: 'fidelity' | 'corners' | 'noise', label: string, hint: string, min: number, max: number) => (
    <label className="flex flex-col gap-1" title={hint}>
      <span className="flex justify-between text-[10px] text-muted">
        <span>{label}</span>
        <span className="tabular-nums text-ink">{options[key]}</span>
      </span>
      <input type="range" className={SLIDER} min={min} max={max} step={1} value={options[key]} aria-description={hint} onChange={(e) => set({ [key]: Number(e.currentTarget.value) })} />
    </label>
  )

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-labelledby={`${id}-t`}
      className="fixed top-24 right-4 z-40 flex max-h-[calc(100vh-8rem)] w-[19rem] max-w-[calc(100vw-2rem)] flex-col rounded-lg border border-bord bg-panel text-[11px] shadow-xl"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onClose()
        }
      }}
    >
      <header className="flex items-center gap-1.5 border-b border-bord px-3 py-2">
        <CreativeIcon id="trace.ui.imageTrace" size={14} />
        <h2 id={`${id}-t`} className="min-w-0 flex-1 truncate text-xs font-semibold">
          {w.title}
        </h2>
        <button type="button" aria-label={t.creative.panel.close} onClick={onClose} className="icon-btn rounded p-0.5">
          <IcX size={12} />
        </button>
      </header>
      {!image ? (
        <p className="p-3 leading-snug text-muted">{w.noImage}</p>
      ) : pixels === null ? (
        <p className="p-3 leading-snug text-muted" role="alert">
          {w.noPixels}
        </p>
      ) : (
        <>
          <div className="min-h-0 flex-1 space-y-3 overflow-auto p-3">
            <label className="flex items-center gap-2">
              <span className="w-20 flex-none text-muted">{w.preset}</span>
              <select className={`${FIELD} flex-1`} value={preset} onChange={(e) => choosePreset(e.currentTarget.value)}>
                {TRACE_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {w.presets[p.id as keyof typeof w.presets]}
                  </option>
                ))}
                {preset === 'custom' && <option value="custom">{w.custom}</option>}
              </select>
            </label>
            <label className="flex items-center gap-2">
              <span className="w-20 flex-none text-muted">{w.mode}</span>
              <select className={`${FIELD} flex-1`} value={options.mode} onChange={(e) => set({ mode: e.currentTarget.value as TraceMode, ignoreWhite: e.currentTarget.value === 'bw' ? true : options.ignoreWhite })}>
                {(['bw', 'gray', 'color'] as const).map((m) => (
                  <option key={m} value={m}>
                    {w.modes[m]}
                  </option>
                ))}
              </select>
            </label>
            {options.mode === 'bw' ? (
              <label className="flex flex-col gap-1" title={w.thresholdHint}>
                <span className="flex justify-between text-[10px] text-muted">
                  <span>{w.threshold}</span>
                  <span className="tabular-nums text-ink">{options.threshold}</span>
                </span>
                <input type="range" className={SLIDER} min={1} max={255} value={options.threshold} onChange={(e) => set({ threshold: Number(e.currentTarget.value) })} />
              </label>
            ) : (
              <label className="flex flex-col gap-1" title={w.colorsHint}>
                <span className="flex justify-between text-[10px] text-muted">
                  <span>{options.mode === 'gray' ? w.grays : w.colors}</span>
                  <span className="tabular-nums text-ink">{options.colors}</span>
                </span>
                <input type="range" className={SLIDER} min={2} max={options.mode === 'gray' ? 16 : 32} value={options.colors} onChange={(e) => set({ colors: Number(e.currentTarget.value) })} />
              </label>
            )}
            {slider('fidelity', w.fidelity, w.fidelityHint, 0, 100)}
            {slider('corners', w.corners, w.cornersHint, 0, 100)}
            {slider('noise', w.noise, w.noiseHint, 1, 100)}
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={options.ignoreWhite} onChange={(e) => set({ ignoreWhite: e.currentTarget.checked })} />
              {w.ignoreWhite}
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.currentTarget.checked)} />
              {w.replace}
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={preview} onChange={(e) => setPreview(e.currentTarget.checked)} />
              {w.preview}
            </label>
            <p className="min-h-4 text-[10px] leading-snug text-muted" role="status" aria-live="polite">
              {pixels === 'loading' ? w.loading : failed ? w.failed : busy ? w.tracing : result ? w.result(result.layers.length, result.anchors) : ''}
            </p>
          </div>
          <footer className="flex justify-end gap-2 border-t border-bord px-3 py-2">
            <button type="button" className="btn h-7 rounded-md px-3 text-[11px]" onClick={onClose}>
              {w.cancel}
            </button>
            <button type="button" className="btn h-7 rounded-md border-accent px-3 text-[11px] font-semibold" disabled={!result || busy} onClick={apply}>
              {w.trace}
            </button>
          </footer>
        </>
      )}
    </div>
  )
}

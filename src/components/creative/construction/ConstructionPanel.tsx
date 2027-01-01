import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { create } from 'zustand'
import { useI18n } from '@/lib/i18n'
import { useStore } from '@/store/useStore'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import {
  defaultConfig,
  HEAVY_POINTS,
  PRESET_IDS,
  presetOf,
  withPreset,
  type ConstructionConfig,
  type ConstructionHost,
  type ConstructionShow,
  type Density,
  type HostFailure,
  type HostGeometrize,
  type PresetId,
  type QuoteMode,
  type ReviewRow,
  type ReviewStatus,
  type Skipped,
  type Strength,
} from '@/lib/creative/services/construction'
import { constructionText, registerConstructionCatalogue, type ConstructionCatalog } from '@/lib/creative/services/constructionMessages'

registerConstructionCatalogue()

/**
 * Construction (26.17) — Logo Construction, the Illustrator panel, as a panel
 * of the Core: the same seven steps, the same controls, the same defaults and
 * profiles, against whatever environment hands it a host
 * (`ConstructionHost`; Trace's is `editor/construction.ts`).
 *
 * 1. **Selection** — the artwork profile: Logo, Icon, Letter, Illustration;
 *    touching an analysis setting makes it Custom.
 * 2. **Analyze construction** — density, the dimensions' presentation, the
 *    shapes to look for, the tolerance; a board drawn, nothing else changed.
 *    Past 20,000 points it asks first, as the plugin did.
 * 3. **Grid and precision** — 16 × 16 or 64 × 64, and how strongly to correct.
 * 4. **Geometrization** — a copy on its own layer, the source untouched.
 * 5. **Guided review** — every candidate reference a row to confirm or
 *    exclude, the reviewed artwork's anchors protected or forced to the grid,
 *    the row in focus shown on the canvas.
 * 6. **Presentation** — stroke, opacity and the three construction colours.
 * 7. **Output** — replacing, locking, clearing, unlocking.
 *
 * The settings live for the session, not the mount: closing the panel or
 * moving it to another dock keeps them, as the plugin's panel kept its
 * controls while it was open.
 */

interface ConstructionSettings {
  cfg: ConstructionConfig
  strength: Strength
  divisions: 16 | 64
  autoUpdate: boolean
  /** The step the workflow is at, 1 – 7. */
  step: number
}

const useSettings = create<ConstructionSettings & { set: (patch: Partial<ConstructionSettings>) => void }>((set) => ({
  cfg: withPreset(defaultConfig(), 'logo'),
  strength: 'balanced',
  divisions: 16,
  autoUpdate: false,
  step: 1,
  set: (patch) => set(patch),
}))

type Status = { kind: 'busy' | 'ok' | 'error'; message: string; details: string[] } | null

const BUTTON =
  'flex min-h-6 cursor-pointer items-center justify-center gap-1 rounded-md border border-bord bg-panel px-2 py-0.5 text-[11px] text-ink hover:border-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40'
const PRIMARY =
  'flex min-h-7 w-full cursor-pointer items-center justify-center rounded-md bg-[var(--active-fill)] px-2 py-1 text-[11px] font-semibold text-[var(--on-active-fill)] hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40'
const HINT = 'text-[10px] leading-snug text-muted'
const LABEL = 'text-[10px] font-semibold text-muted'

const SHOW_KEYS: readonly (keyof ConstructionShow)[] = ['axes', 'diagonals', 'circles', 'ellipses', 'tangents', 'intersections', 'bbox', 'modularGrid', 'spacingRuler', 'proportions', 'handles']

function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string
  value: T
  options: readonly { value: T; label: string; disabled?: boolean }[]
  onChange: (v: T) => void
  disabled?: boolean
}) {
  const id = useId()
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const index = options.findIndex((o) => o.value === value)
  const move = (from: number, by: 1 | -1) => {
    // arrows walk the choices that can be chosen, round the ends
    for (let k = 1; k <= options.length; k++) {
      const next = (from + by * k + options.length * 2) % options.length
      if (options[next].disabled) continue
      onChange(options[next].value)
      refs.current[next]?.focus()
      return
    }
  }
  return (
    <div className="flex flex-col gap-1">
      <span id={id} className={LABEL}>
        {label}
      </span>
      <div role="radiogroup" aria-labelledby={id} className="flex flex-wrap gap-1">
        {options.map((o, i) => (
          <button
            key={String(o.value)}
            ref={(el) => {
              refs.current[i] = el
            }}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            tabIndex={i === (index < 0 ? 0 : index) ? 0 : -1}
            disabled={disabled || o.disabled}
            className={`${BUTTON} flex-1 ${o.value === value ? 'border-accent bg-accent/10 font-semibold' : 'text-muted'}`}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                e.preventDefault()
                move(i, 1)
              } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                e.preventDefault()
                move(i, -1)
              }
            }}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}

function Check({ checked, onChange, children, disabled }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; disabled?: boolean }) {
  return (
    <label className="flex items-start gap-1.5 text-[11px] text-ink">
      <input type="checkbox" className="mt-0.5" checked={checked} disabled={disabled} onChange={(e) => onChange(e.currentTarget.checked)} />
      <span>{children}</span>
    </label>
  )
}

function Step({ n, current, done, title, hint, words, children }: { n: number; current: boolean; done: boolean; title: string; hint: string; words: ConstructionCatalog; children: ReactNode }) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      aria-current={current ? 'step' : undefined}
      className={`flex flex-col gap-2 rounded-lg border p-2 ${current ? 'border-accent bg-accent/5' : 'border-bord'}`}
    >
      <div className="flex items-start gap-2">
        <span
          aria-hidden
          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${done ? 'bg-[var(--active-fill)] text-[var(--on-active-fill)]' : current ? 'border border-accent text-accent' : 'border border-bord text-muted'}`}
        >
          {done ? <CreativeIcon id="ui.check" size={12} /> : n}
        </span>
        <div className="min-w-0">
          <h3 id={id} className="text-[11px] font-semibold text-ink">
            {title}
            {done || current ? <span className="sr-only">{` — ${done ? words.stepState.done : words.stepState.current}`}</span> : null}
          </h3>
          <p className={HINT}>{hint}</p>
        </div>
      </div>
      {children}
    </section>
  )
}

function skippedLines(c: ConstructionCatalog, skipped: Skipped | undefined): string[] {
  if (!skipped) return []
  const s = c.status.skipped
  const lines: string[] = []
  if (skipped.text) lines.push(s.text(skipped.text))
  if (skipped.symbol) lines.push(s.symbol(skipped.symbol))
  if (skipped.raster) lines.push(s.raster(skipped.raster))
  const other = skipped.other + skipped.plugin + skipped.mesh + skipped.graph
  if (other) lines.push(s.other(other))
  return lines.length ? [s.title, ...lines] : []
}

function failure(c: ConstructionCatalog, f: HostFailure): Status {
  return { kind: 'error', message: c.status.errors[f.code], details: skippedLines(c, f.skipped) }
}

export function ConstructionPanel({ host, readOnly = false }: { host: ConstructionHost; readOnly?: boolean }) {
  const t = useI18n()
  const c = constructionText(t)
  const locale = useStore((s) => s.locale)
  const { cfg, strength, divisions, autoUpdate, step, set } = useSettings()
  const [status, setStatus] = useState<Status>(null)
  const [busy, setBusy] = useState(false)
  const [heavy, setHeavy] = useState<number | null>(null)
  const subscribe = useCallback((fn: () => void) => host.subscribe(fn), [host])
  const version = useCallback(() => host.version(), [host])
  useSyncExternalStore(subscribe, version)
  const review = host.review()
  const preset = presetOf(cfg)
  const count = (n: number) => new Intl.NumberFormat(locale).format(n)
  const blocked = busy || readOnly

  const setCfg = (next: ConstructionConfig) => set({ cfg: next })

  /** Run an operation after the busy line has had a frame to show. */
  const run = async (message: string, op: () => void) => {
    setBusy(true)
    setStatus({ kind: 'busy', message, details: [] })
    await new Promise((r) => setTimeout(r, 16))
    try {
      op()
    } finally {
      setBusy(false)
    }
  }

  const analyze = (skipPreflight = false, auto = false) => {
    if (busy || readOnly) return
    setHeavy(null)
    const pre = host.preflight()
    if (!pre.ok) {
      setStatus(failure(c, pre))
      return
    }
    if (!skipPreflight && pre.points > HEAVY_POINTS) {
      setStatus(null)
      setHeavy(pre.points)
      return
    }
    void run(c.status.analyzing(count(pre.points)), () => {
      const res = host.analyze(useSettings.getState().cfg, c, { auto })
      if (!res.ok) {
        setStatus(failure(c, res))
        return
      }
      const s = res.stats
      const p = c.status.parts
      const parts = [p.axes(s.vPrimary + s.hPrimary, s.vSecondary + s.hSecondary)]
      if (s.diagonals) parts.push(p.diagonals(s.diagonals))
      if (s.circles) parts.push(p.circles(s.circles))
      if (s.ellipses) parts.push(p.ellipses(s.ellipses))
      if (s.tangents) parts.push(p.tangents(s.tangents))
      if (s.keyPoints) parts.push(p.keyPoints(s.keyPoints))
      if (s.proportions) parts.push(p.proportions(s.proportions))
      if (s.moduleSize) parts.push(s.moduleCompact ? p.compactRulers(s.moduleWidthLabel) : p.squareRulers(s.moduleWidthLabel))
      if (s.spacingLabels) parts.push(p.spacing(s.spacingLabels))
      if (s.symmetry !== 'none') parts.push(p.symmetry[s.symmetry])
      setStatus({
        kind: 'ok',
        message: c.status.analyzed(count(res.points), count(res.paths)),
        details: [parts.join(' · '), ...skippedLines(c, res.skipped), ...(res.truncated ? [c.status.truncated] : [])],
      })
      set({ step: 3 })
    })
  }

  // analysing again when an analysis setting changes, if asked: 700 ms after the last change
  const analysisKey = JSON.stringify([cfg.density, cfg.quoteMode, cfg.tolerance, cfg.show])
  const lastKey = useRef(analysisKey)
  useEffect(() => {
    if (lastKey.current === analysisKey) return
    lastKey.current = analysisKey
    if (!autoUpdate || readOnly) return
    // analyze reads the latest settings itself, so it is not a dependency
    const timer = setTimeout(() => analyze(false, true), 700)
    return () => clearTimeout(timer)
  }, [analysisKey, autoUpdate, readOnly])

  const copied = (res: HostGeometrize | HostFailure, reviewed: boolean) => {
    if (!res.ok) {
      setStatus(failure(c, res))
      return
    }
    const s = res.stats
    const g = c.status.geometrizedParts
    if (reviewed) {
      setStatus({ kind: 'ok', message: c.status.reviewed(res.layer), details: [c.status.reviewedParts(s.moved, s.reviewProtected ?? 0, s.reviewForced ?? 0, s.primitiveReliable)] })
    } else {
      const average = host.formatLength(s.moved ? s.totalMove / s.moved : 0)
      const parts = [g.summary(s.moved, s.gridCols, s.gridRows, average)]
      if (s.protectedHoles) parts.push(g.holes(s.protectedHoles))
      if (s.rigidComponents) parts.push(g.rigid(s.rigidComponents))
      if (s.tangenciesAdjusted) parts.push(g.tangencies(s.tangenciesAdjusted))
      if (s.collisionRejected) parts.push(g.collisions(s.collisionRejected))
      parts.push(g.reliable(s.primitiveReliable))
      if (s.primitiveAmbiguous) parts.push(g.ambiguous(s.primitiveAmbiguous))
      if (s.rejectedPaths) parts.push(g.rejected(s.rejectedPaths))
      parts.push(g.untouched)
      setStatus({ kind: 'ok', message: c.status.geometrized(res.layer), details: [parts.join(' · ')] })
    }
    set({ step: 6 })
  }

  const geometrize = () => {
    if (blocked) return
    void run(c.status.geometrizing, () => copied(host.geometrize(useSettings.getState().cfg, strength, divisions, c), false))
  }

  const prepareReview = () => {
    if (blocked) return
    void run(c.status.preparing, () => {
      const res = host.reviewStart(useSettings.getState().cfg, strength, divisions, c)
      if (!res.ok) {
        setStatus(failure(c, res))
        return
      }
      setStatus({ kind: 'ok', message: c.status.reviewReady, details: [c.status.reviewCounts(res.diagonals, res.circles, res.reliable, res.ambiguous)] })
      set({ step: 5 })
    })
  }

  const applyReview = () => {
    if (blocked || !review) return
    void run(c.status.applying, () => copied(host.reviewApply(useSettings.getState().cfg, c), true))
  }

  const cancelReview = () => {
    host.reviewCancel()
    setStatus({ kind: 'ok', message: c.status.reviewCancelled, details: [] })
    set({ step: 4 })
  }

  const capture = (mode: 'protect' | 'force') => {
    const res = host.reviewCapture(mode)
    if (!res.ok) {
      setStatus(failure(c, res))
      return
    }
    setStatus({ kind: 'ok', message: c.status.anchorsAdded(res.added), details: [c.review.anchors(res.protectedPoints, res.forcedPoints)] })
  }

  const rowName = (r: ReviewRow) => (r.kind === 'circle' ? c.review.circle(r.index + 1) : c.review.diagonal(r.index + 1))

  const presetLabel = (id: PresetId | 'custom') => c.presets[id]
  const strengthOptions = (['conservative', 'balanced', 'geometric'] as const).map((s) => ({ value: s, label: c.strength[s] }))

  return (
    <div className="flex flex-col gap-2.5 text-[11px]">
      <p className={HINT}>{c.intro}</p>

      <div
        role="status"
        aria-live="polite"
        className={
          status
            ? `rounded-md border p-2 ${status.kind === 'error' ? 'border-red-500/60 bg-red-500/5' : status.kind === 'busy' ? 'border-bord bg-panel' : 'border-accent/50 bg-accent/5'}`
            : 'sr-only'
        }
      >
        {status ? (
          <>
            <p className="font-semibold text-ink">{status.message}</p>
            {status.details.map((d, i) => (
              <p key={i} className={HINT}>
                {d}
              </p>
            ))}
          </>
        ) : null}
      </div>

      {heavy !== null ? (
        <div role="alertdialog" aria-label={c.status.heavy(count(heavy))} className="flex flex-col gap-2 rounded-md border border-amber-500/60 bg-amber-500/5 p-2">
          <p className="text-ink">{c.status.heavy(count(heavy))}</p>
          <div className="flex gap-1">
            <button type="button" className={BUTTON} onClick={() => analyze(true)}>
              {c.status.runAnyway}
            </button>
            <button type="button" className={BUTTON} onClick={() => setHeavy(null)}>
              {c.status.cancel}
            </button>
          </div>
        </div>
      ) : null}

      <Step n={1} current={step === 1} done={step > 1} title={c.steps.selection.title} hint={c.steps.selection.hint} words={c}>
        <Segmented<PresetId | 'custom'>
          label={c.profile}
          value={preset ?? 'custom'}
          // Custom is a state, not a choice: it shows when a setting was changed by hand, and cannot be picked
          options={[...PRESET_IDS.map((id) => ({ value: id, label: presetLabel(id) })), { value: 'custom' as const, label: presetLabel('custom'), disabled: true }]}
          onChange={(id) => {
            if (id === 'custom') return
            setCfg(withPreset(cfg, id))
            set({ step: 2 })
          }}
        />
        {preset ? null : <p className={HINT}>{c.customHint}</p>}
        <p className={HINT}>{c.selectionHint}</p>
      </Step>

      <Step n={2} current={step === 2} done={step > 2} title={c.steps.analysis.title} hint={c.steps.analysis.hint} words={c}>
        <Segmented<Density>
          label={c.density.label}
          value={cfg.density}
          options={(['minimal', 'balanced', 'detailed'] as const).map((d) => ({ value: d, label: c.density[d] }))}
          onChange={(density) => setCfg({ ...cfg, density })}
        />
        <Segmented<QuoteMode>
          label={c.quote.label}
          value={cfg.quoteMode}
          options={(['essential', 'detailed'] as const).map((q) => ({ value: q, label: c.quote[q] }))}
          onChange={(quoteMode) => setCfg({ ...cfg, quoteMode })}
        />
        <p className={HINT}>{c.quote.hint}</p>
        <details open className="flex flex-col gap-1">
          <summary className="cursor-pointer text-[11px] font-semibold text-ink">{c.shapes.title}</summary>
          <div className="mt-1 flex flex-col gap-1">
            {SHOW_KEYS.map((k) => (
              <Check key={k} checked={cfg.show[k]} onChange={(v) => setCfg({ ...cfg, show: { ...cfg.show, [k]: v } })}>
                {c.shapes[k]}
              </Check>
            ))}
            <p className={HINT}>{c.shapes.hint}</p>
          </div>
        </details>
        <Range
          label={c.tolerance.label}
          min={0.2}
          max={2}
          step={0.1}
          value={cfg.tolerance}
          text={c.tolerance.value(cfg.tolerance.toFixed(1))}
          hint={c.tolerance.hint}
          onChange={(tolerance) => setCfg({ ...cfg, tolerance: Math.round(tolerance * 10) / 10 })}
        />
        <button type="button" className={PRIMARY} disabled={blocked} onClick={() => analyze(false)}>
          {c.analyze}
        </button>
        <Check checked={autoUpdate} onChange={(v) => set({ autoUpdate: v })}>
          {c.autoUpdate}
        </Check>
      </Step>

      <Step n={3} current={step === 3} done={step > 3} title={c.steps.grid.title} hint={c.steps.grid.hint} words={c}>
        <Segmented<16 | 64>
          label={c.grid.label}
          value={divisions}
          options={[
            { value: 16, label: c.grid.g16 },
            { value: 64, label: c.grid.g64 },
          ]}
          onChange={(d) => set({ divisions: d, step: 4 })}
        />
        <p className={HINT}>{c.grid.hint}</p>
        <Segmented<Strength> label={c.strength.label} value={strength} options={strengthOptions} onChange={(s) => set({ strength: s, step: 4 })} />
      </Step>

      <Step n={4} current={step === 4} done={step > 4} title={c.steps.geometrize.title} hint={c.steps.geometrize.hint} words={c}>
        <ul className="flex flex-col gap-0.5">
          <li className="flex items-center gap-1.5 text-ink">
            <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-accent" />
            {c.confidence.reliable}
          </li>
          <li className="flex items-center gap-1.5 text-ink">
            <span aria-hidden className="h-2 w-2 shrink-0 rounded-full border border-muted" />
            {c.confidence.ambiguous}
          </li>
        </ul>
        <button type="button" className={PRIMARY} disabled={blocked} onClick={geometrize}>
          {c.geometrize}
        </button>
      </Step>

      <Step n={5} current={step === 5} done={step > 5} title={c.steps.review.title} hint={c.steps.review.hint} words={c}>
        <ol className="list-decimal pl-4 text-[10px] text-muted">
          {c.review.how.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ol>
        <button type="button" className={PRIMARY} disabled={blocked} onClick={prepareReview}>
          {c.review.start}
        </button>
        {review ? (
          <ReviewList
            words={c}
            rows={review.rows}
            name={rowName}
            disabled={blocked}
            onDecide={(row, d) => {
              host.reviewDecide(row, d)
              setStatus({ kind: 'ok', message: c.status.decided(rowName(row), d === 'confirmed' ? c.overlay.confirmed : d === 'rejected' ? c.overlay.rejected : c.overlay.candidate), details: [] })
            }}
            onFocusRow={(row) => host.reviewHighlight(row)}
          />
        ) : null}
        <div className="grid grid-cols-2 gap-1">
          <button type="button" className={BUTTON} disabled={blocked || !review} onClick={() => capture('protect')}>
            {c.review.protect}
          </button>
          <button type="button" className={BUTTON} disabled={blocked || !review} onClick={() => capture('force')}>
            {c.review.force}
          </button>
        </div>
        {review ? <p className={HINT}>{c.review.anchors(review.protectedPoints, review.forcedPoints)}</p> : null}
        <ul className="flex flex-col gap-0.5 text-[10px] text-muted">
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-[#20a464]" />
            {c.review.legend.confirmed}
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="h-2 w-2 shrink-0 bg-[#f39c12]" />
            {c.review.legend.forced}
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-[#c0392b] opacity-40" />
            {c.review.legend.rejected}
          </li>
        </ul>
        <button type="button" className={PRIMARY} disabled={blocked || !review} onClick={applyReview}>
          {c.review.apply}
        </button>
        <button type="button" className={BUTTON} disabled={busy || !review} onClick={cancelReview}>
          {c.review.cancel}
        </button>
      </Step>

      <Step n={6} current={step === 6} done={step > 6} title={c.steps.presentation.title} hint={c.steps.presentation.hint} words={c}>
        <details open className="flex flex-col gap-1">
          <summary className="cursor-pointer text-[11px] font-semibold text-ink">{c.presentation.title}</summary>
          <div className="mt-1 flex flex-col gap-1.5">
            <Range
              label={c.presentation.strokeWidth}
              min={0.1}
              max={2}
              step={0.05}
              value={cfg.style.strokeWidth}
              text={host.formatLength(cfg.style.strokeWidth)}
              onChange={(strokeWidth) => setCfg({ ...cfg, style: { ...cfg.style, strokeWidth: Math.round(strokeWidth * 100) / 100 } })}
            />
            <Range
              label={c.presentation.opacity}
              min={10}
              max={100}
              step={5}
              value={cfg.style.opacity}
              text={`${cfg.style.opacity}%`}
              onChange={(opacity) => setCfg({ ...cfg, style: { ...cfg.style, opacity: Math.round(opacity) } })}
            />
            <Check checked={cfg.style.dashedSecondary} onChange={(v) => setCfg({ ...cfg, style: { ...cfg.style, dashedSecondary: v } })}>
              {c.presentation.dashedSecondary}
            </Check>
            <fieldset className="flex flex-col gap-1">
              <legend className={LABEL}>{c.presentation.colors}</legend>
              <div className="flex flex-wrap gap-3">
                {(
                  [
                    ['colorPrimary', c.presentation.primary],
                    ['colorSecondary', c.presentation.grid],
                    ['colorAccent', c.presentation.curves],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-1.5 text-ink">
                    <input
                      type="color"
                      className="h-6 w-8 cursor-pointer rounded border border-bord bg-panel"
                      value={cfg.style[key].toLowerCase()}
                      onChange={(e) => setCfg({ ...cfg, style: { ...cfg.style, [key]: e.currentTarget.value.toUpperCase() } })}
                    />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
        </details>
      </Step>

      <Step n={7} current={step === 7} done={false} title={c.steps.output.title} hint={c.steps.output.hint} words={c}>
        <Check checked={cfg.output.replacePrevious} onChange={(v) => setCfg({ ...cfg, output: { ...cfg.output, replacePrevious: v } })}>
          {c.output.replacePrevious}
        </Check>
        <Check checked={cfg.output.lockSource} onChange={(v) => setCfg({ ...cfg, output: { ...cfg.output, lockSource: v } })}>
          {c.output.lockSource}
        </Check>
        <Check checked={cfg.output.lockResult} onChange={(v) => setCfg({ ...cfg, output: { ...cfg.output, lockResult: v } })}>
          {c.output.lockResult}
        </Check>
        <div className="grid grid-cols-2 gap-1">
          <button
            type="button"
            className={BUTTON}
            disabled={blocked}
            onClick={() => {
              const res = host.clear(c)
              if (!res.ok) setStatus(failure(c, res))
              else {
                setStatus({ kind: 'ok', message: c.status.cleared(res.removed), details: [] })
                set({ step: 1 })
              }
            }}
          >
            {c.output.clear}
          </button>
          <button
            type="button"
            className={BUTTON}
            title={c.output.unlockHint}
            disabled={blocked}
            onClick={() => {
              const res = host.unlock(c)
              setStatus(res.ok ? { kind: 'ok', message: c.status.unlocked(res.unlocked), details: [] } : failure(c, res))
            }}
          >
            {c.output.unlock}
          </button>
        </div>
      </Step>
    </div>
  )
}

function Range({
  label,
  min,
  max,
  step,
  value,
  text,
  hint,
  onChange,
}: {
  label: string
  min: number
  max: number
  step: number
  value: number
  text: string
  hint?: string
  onChange: (v: number) => void
}) {
  const id = useId()
  return (
    <div className="flex flex-col gap-0.5">
      <label htmlFor={id} className="flex items-center justify-between gap-2 text-[11px] text-ink">
        <span>{label}</span>
        <span className="text-muted tabular-nums">{text}</span>
      </label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={text}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(e) => onChange(Number(e.currentTarget.value))}
      />
      {hint ? (
        <p id={`${id}-hint`} className={HINT}>
          {hint}
        </p>
      ) : null}
    </div>
  )
}

function ReviewList({
  words,
  rows,
  name,
  disabled,
  onDecide,
  onFocusRow,
}: {
  words: ConstructionCatalog
  rows: readonly ReviewRow[]
  name: (r: ReviewRow) => string
  disabled: boolean
  onDecide: (row: ReviewRow, d: ReviewStatus) => void
  onFocusRow: (row: ReviewRow | null) => void
}) {
  const id = useId()
  if (!rows.length) return <p className={HINT}>{words.review.none}</p>
  return (
    <div className="flex flex-col gap-1">
      <span id={id} className={LABEL}>
        {words.review.references}
      </span>
      <ul aria-labelledby={id} className="flex max-h-64 flex-col gap-1 overflow-y-auto pr-0.5" onMouseLeave={() => onFocusRow(null)}>
        {rows.map((r) => (
          <li
            key={`${r.kind}${r.index}`}
            className="flex flex-col gap-1 rounded border border-bord p-1.5"
            onMouseEnter={() => onFocusRow(r)}
            onFocus={() => onFocusRow(r)}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onFocusRow(null)
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-ink">{name(r)}</span>
              <span className={`text-[10px] ${r.ambiguous ? 'text-warn' : 'text-muted'}`}>{r.ambiguous ? words.review.needsReview : words.review.reliable}</span>
            </div>
            <div role="radiogroup" aria-label={words.review.decision(name(r))} className="flex gap-1">
              {(['candidate', 'confirmed', 'rejected'] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  role="radio"
                  aria-checked={r.status === d}
                  disabled={disabled}
                  className={`${BUTTON} flex-1 ${r.status === d ? (d === 'confirmed' ? 'border-[#20a464] bg-[#20a464]/10 font-semibold' : d === 'rejected' ? 'border-[#c0392b] bg-[#c0392b]/10 font-semibold' : 'border-accent bg-accent/10 font-semibold') : 'text-muted'}`}
                  onClick={() => onDecide(r, d)}
                >
                  {words.review[d]}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

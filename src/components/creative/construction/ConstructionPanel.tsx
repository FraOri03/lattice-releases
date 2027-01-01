import { useState } from 'react'
import { HEAVY_POINTS, PRESET_IDS, presetOf, withDetail, withPreset, type ConstructionConfig, type ConstructionHost, type ConstructionShow, type Density, type PresetId } from '@/lib/creative/services/construction'
import { BUTTON, Check, HINT, LABEL, PRIMARY, Range, Segmented, skippedLines, StatusLine, useAfterChange, useConstruction, useSettings } from './parts'

/**
 * Construction (26.17, 26.21) as a panel of the Core: the geometry a mark is
 * built with, found and drawn over it, against whatever environment hands it a
 * host (`ConstructionHost`; Trace's is `editor/construction.ts`).
 *
 * The choices are what to show. All the shapes the analysis knows are here,
 * each with how many the artwork has, so that one can be judged before it is
 * turned on; a profile sets them for a kind of artwork, and one Detail says
 * how much of each. Once a board is drawn it follows every choice.
 *
 * Making a copy on a grid is the other panel, `GeometrizePanel.tsx`. The
 * copy's board answers to this one.
 */

const SHAPES: readonly { group: 'geometry' | 'measures' | 'references'; keys: readonly (keyof ConstructionShow)[] }[] = [
  { group: 'geometry', keys: ['axes', 'diagonals', 'circles', 'ellipses', 'tangents', 'intersections'] },
  { group: 'measures', keys: ['modularGrid', 'spacingRuler', 'proportions'] },
  { group: 'references', keys: ['bbox', 'handles'] },
]

export function ConstructionPanel({ host, readOnly = false, onGeometrize }: { host: ConstructionHost; readOnly?: boolean; onGeometrize?: () => void }) {
  const { c, count, status, setStatus, ok, fail, run, blocked } = useConstruction(host, readOnly)
  const { cfg, set } = useSettings()
  const [heavy, setHeavy] = useState<number | null>(null)
  const preset = presetOf(cfg)
  const board = host.board()
  const { boards } = host.made()
  const setCfg = (next: ConstructionConfig) => set({ cfg: next })
  const setStyle = (patch: Partial<ConstructionConfig['style']>) => setCfg({ ...cfg, style: { ...cfg.style, ...patch } })

  useAfterChange(JSON.stringify(cfg), () => {
    if (!readOnly) host.redraw(useSettings.getState().cfg, c)
  })

  const analyze = (asked = false) => {
    if (blocked) return
    setHeavy(null)
    const pre = host.preflight()
    if (!pre.ok) return fail(pre)
    if (!asked && pre.points > HEAVY_POINTS) {
      setStatus(null)
      setHeavy(pre.points)
      return
    }
    void run(c.status.analyzing(count(pre.points)), () => {
      const res = host.analyze(useSettings.getState().cfg, c)
      if (!res.ok) return fail(res)
      const { symmetry } = res.stats
      ok(c.status.analyzed(count(res.points), count(res.paths)), [
        ...(symmetry === 'none' ? [] : [c.status.symmetry[symmetry]]),
        ...skippedLines(c, res.skipped),
        ...(res.truncated ? [c.status.truncated] : []),
      ])
    })
  }

  return (
    <div className="flex flex-col gap-2.5 text-[11px]">
      <p className={HINT}>{c.intro}</p>
      <Segmented<PresetId>
        label={preset ? c.profile : `${c.profile} · ${c.custom}`}
        // none is marked once a choice was changed by hand
        value={preset as PresetId}
        options={PRESET_IDS.map((id) => ({ value: id, label: c.presets[id] }))}
        onChange={(id) => setCfg(withPreset(cfg, id))}
      />
      <Segmented<Density>
        label={c.detail.label}
        value={cfg.density}
        options={(['minimal', 'balanced', 'detailed'] as const).map((d) => ({ value: d, label: c.detail[d] }))}
        onChange={(d) => setCfg(withDetail(cfg, d))}
      />

      <fieldset className="flex flex-col gap-1">
        <legend className="mb-0.5 text-[11px] font-semibold text-ink">{c.shapes.title}</legend>
        {SHAPES.map(({ group, keys }) => (
          <div key={group} role="group" aria-label={c.shapes.groups[group]} className="flex flex-col">
            <span aria-hidden className={LABEL}>
              {c.shapes.groups[group]}
            </span>
            {keys.map((k) => (
              <Check key={k} checked={cfg.show[k]} aside={board?.found[k]} onChange={(v) => setCfg({ ...cfg, show: { ...cfg.show, [k]: v } })}>
                {c.shapes[k]}
              </Check>
            ))}
          </div>
        ))}
        {board ? <p className={board.stale ? 'text-[10px] leading-snug text-warn' : HINT}>{board.stale ? c.shapes.stale : c.shapes.live}</p> : null}
      </fieldset>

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
      <button type="button" className={PRIMARY} disabled={blocked} onClick={() => analyze()}>
        {c.analyze}
      </button>
      <StatusLine status={status} />

      <details>
        <summary className="cursor-pointer text-[11px] font-semibold text-ink">{c.presentation.title}</summary>
        <div className="mt-1.5 flex flex-col gap-1.5">
          <Range
            label={c.presentation.strokeWidth}
            min={0.1}
            max={2}
            step={0.05}
            value={cfg.style.strokeWidth}
            text={host.formatLength(cfg.style.strokeWidth)}
            onChange={(v) => setStyle({ strokeWidth: Math.round(v * 100) / 100 })}
          />
          <Range label={c.presentation.opacity} min={10} max={100} step={5} value={cfg.style.opacity} text={`${cfg.style.opacity}%`} onChange={(v) => setStyle({ opacity: Math.round(v) })} />
          <div role="group" aria-label={c.presentation.colors} className="flex flex-wrap gap-3">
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
                  onChange={(e) => setStyle({ [key]: e.currentTarget.value.toUpperCase() })}
                />
                {label}
              </label>
            ))}
          </div>
          <Check checked={cfg.output.lockBoard} onChange={(lockBoard) => setCfg({ ...cfg, output: { ...cfg.output, lockBoard } })}>
            {c.presentation.lock}
          </Check>
        </div>
      </details>

      <div className="flex flex-wrap gap-1">
        {boards ? (
          <button
            type="button"
            className={`${BUTTON} flex-1`}
            disabled={blocked}
            onClick={() => {
              const res = host.clear('boards', c)
              if (res.ok) ok(c.status.cleared(res.removed))
              else fail(res)
            }}
          >
            {c.clear(boards)}
          </button>
        ) : null}
        {onGeometrize ? (
          <button type="button" className={`${BUTTON} flex-1`} onClick={onGeometrize}>
            {c.openGeometrize}
          </button>
        ) : null}
      </div>
    </div>
  )
}

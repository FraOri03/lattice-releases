import { useId, useState } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { GRID_CHOICES, type ConstructionHost, type Decision, type GeometrizeSettings, type GridChoice, type HostFailure, type HostGeometrize, type ReviewPart, type ReviewState, type Strength } from '@/lib/creative/services/construction'
import { partMeasure, partName, partRules, type ConstructionCatalog } from '@/lib/creative/services/constructionMessages'
import { BUTTON, Check, HINT, LABEL, PRIMARY, Segmented, StatusLine, useConstruction, useSettings } from './parts'

/**
 * Geometrize (26.21) as a panel of the Core: a copy of the selection rebuilt
 * on exact lines and arcs, in the module the mark is made of.
 *
 * It asks only what changes the copy: the grid, the radii, how far an outline
 * may move, whether symmetry is made exact. Looking at the parts first puts
 * the review in place of the settings — it was made with them, and they no
 * longer count until it is applied or left.
 *
 * What the copy's board shows is the Construction panel's.
 */
export function GeometrizePanel({ host, readOnly = false, onConstruction }: { host: ConstructionHost; readOnly?: boolean; onConstruction?: () => void }) {
  const { c, ok, fail, run, status, blocked } = useConstruction(host, readOnly)
  const { cfg, geometrize: how, set } = useSettings()
  const g = c.geometrize
  const review = host.review()
  const made = host.made()
  const setHow = (patch: Partial<GeometrizeSettings>) => set({ geometrize: { ...how, ...patch } })

  const copied = (res: HostGeometrize | HostFailure, reviewed: boolean) => {
    if (!res.ok) return fail(res)
    const s = res.stats
    const p = c.status.geometrizedParts
    const built = [p.made(s.lines, s.arcs, s.rounds), p.anchors(s.anchorsBefore, s.anchorsAfter), p.grid(s.gridCols, s.gridRows, host.formatLength(s.module), s.moduleFound), p.modules(s.moduleWhole, s.moduleHalf)]
    const held = [p.ruled(Math.round(s.ruled * 100)), p.off(host.formatLength(s.off))]
    if (s.axes || s.turns > 1) held.push(p.symmetry(s.axes, s.turns))
    if (s.rebuilt) held.push(p.rebuilt(s.rebuilt))
    if (s.kept) held.push(p.kept(s.kept))
    if (s.eased) held.push(p.eased)
    ok(reviewed ? c.status.reviewed(res.layer) : c.status.geometrized(res.layer), [
      ...(reviewed ? [c.status.reviewedParts(s.reviewDecided ?? 0, s.reviewProtected ?? 0, s.reviewForced ?? 0)] : []),
      built.join(' · '),
      held.join(' · '),
    ])
  }

  const prepare = () =>
    void run(c.status.preparing, () => {
      const res = host.reviewStart(cfg, how, c)
      if (res.ok) ok(c.status.reviewReady, [c.status.reviewCounts(res.parts, res.free)])
      else fail(res)
    })

  const capture = (mode: 'protect' | 'force') => {
    const res = host.reviewCapture(mode)
    if (res.ok) ok(c.status.anchorsAdded(res.added), [c.review.anchors(res.protectedPoints, res.forcedPoints)])
    else fail(res)
  }

  return (
    <div className="flex flex-col gap-2.5 text-[11px]">
      <p className={HINT}>{review ? c.review.hint : g.intro}</p>
      {review ? (
        <Review
          words={c}
          review={review}
          blocked={blocked}
          onDecide={(part, d, said) => {
            host.reviewDecide(part.id, d)
            ok(c.status.decided(partName(c, part), said))
          }}
          onFocusPart={(id) => host.reviewHighlight(id)}
          onCapture={capture}
          onApply={() => void run(c.status.applying, () => copied(host.reviewApply(cfg, c), true))}
          onCancel={() => {
            host.reviewCancel()
            ok(c.status.reviewCancelled)
          }}
        />
      ) : (
        <>
          <Segmented<GridChoice> label={g.grid.label} value={how.grid} options={GRID_CHOICES.map((v) => ({ value: v, label: v === 'auto' ? g.grid.auto : String(v) }))} onChange={(grid) => setHow({ grid })} />
          <p className={HINT}>{how.grid === 'auto' ? g.grid.found : g.grid.laid}</p>
          <Segmented<GeometrizeSettings['radii']>
            label={g.radii.label}
            value={how.radii}
            options={(['module', 'golden'] as const).map((v) => ({ value: v, label: g.radii[v] }))}
            onChange={(radii) => setHow({ radii })}
          />
          {how.radii === 'golden' ? <p className={HINT}>{g.radii.hint}</p> : null}
          <Segmented<Strength>
            label={g.strength.label}
            value={how.strength}
            options={(['conservative', 'balanced', 'geometric'] as const).map((v) => ({ value: v, label: c.strength[v] }))}
            onChange={(strength) => setHow({ strength })}
          />
          <p className={HINT}>{g.strength.hint}</p>
          <div className="flex flex-col">
            <Check checked={how.symmetry} onChange={(symmetry) => setHow({ symmetry })}>
              {g.symmetry}
            </Check>
            <Check checked={cfg.output.keepCopies} onChange={(keepCopies) => set({ cfg: { ...cfg, output: { ...cfg.output, keepCopies } } })}>
              {g.keep}
            </Check>
          </div>
          <div className="flex flex-col gap-1">
            <button type="button" className={PRIMARY} disabled={blocked} onClick={() => void run(c.status.geometrizing, () => copied(host.geometrize(cfg, how, c), false))}>
              {g.run}
            </button>
            <button type="button" className={BUTTON} disabled={blocked} onClick={prepare}>
              {c.review.start}
            </button>
          </div>
        </>
      )}
      <StatusLine status={status} />
      {review ? null : (
        <div className="flex flex-wrap gap-1">
          {made.copies ? (
            <button
              type="button"
              className={`${BUTTON} flex-1`}
              disabled={blocked}
              onClick={() => {
                const res = host.clear('copies', c)
                if (res.ok) ok(c.status.clearedCopies(res.removed))
                else fail(res)
              }}
            >
              {g.clear(made.copies)}
            </button>
          ) : null}
          {onConstruction ? (
            <button type="button" className={`${BUTTON} flex-1`} onClick={onConstruction}>
              {g.openConstruction}
            </button>
          ) : null}
        </div>
      )}
    </div>
  )
}

/** The review in progress: every part to decide about, the anchors, and the way out. */
function Review({
  words: c,
  review,
  blocked,
  onDecide,
  onFocusPart,
  onCapture,
  onApply,
  onCancel,
}: {
  words: ConstructionCatalog
  review: ReviewState
  blocked: boolean
  onDecide: (part: ReviewPart, d: Decision | null, said: string) => void
  onFocusPart: (id: string | null) => void
  onCapture: (mode: 'protect' | 'force') => void
  onApply: () => void
  onCancel: () => void
}) {
  return (
    <>
      <ReviewList words={c} parts={review.parts} disabled={blocked} onDecide={onDecide} onFocusPart={onFocusPart} />
      <ul className="flex flex-col gap-0.5 text-[10px] text-muted">
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-[#20a464]" />
          {c.review.legend.decided}
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="h-2 w-2 shrink-0 bg-[#f39c12]" />
          {c.review.legend.forced}
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="h-0 w-2 shrink-0 border-t border-dashed border-ink" />
          {c.review.legend.free}
        </li>
      </ul>
      <div role="group" aria-label={c.review.anchorsTitle} className="flex flex-col gap-1">
        <span aria-hidden className={LABEL}>
          {c.review.anchorsTitle}
        </span>
        <p className={HINT}>{c.review.anchorsHint}</p>
        <div className="grid grid-cols-2 gap-1">
          <button type="button" className={BUTTON} disabled={blocked} onClick={() => onCapture('protect')}>
            {c.review.protect}
          </button>
          <button type="button" className={BUTTON} disabled={blocked} onClick={() => onCapture('force')}>
            {c.review.force}
          </button>
        </div>
        {review.protectedPoints + review.forcedPoints ? <p className={HINT}>{c.review.anchors(review.protectedPoints, review.forcedPoints)}</p> : null}
      </div>
      <div className="flex flex-col gap-1">
        <button type="button" className={PRIMARY} disabled={blocked} onClick={onApply}>
          {c.review.apply}
        </button>
        <button type="button" className={BUTTON} onClick={onCancel}>
          {c.review.cancel}
        </button>
      </div>
    </>
  )
}

/**
 * The lines and arcs of a review. Each can be taken off the grid's rules, and
 * given its one telling measure: a radius in squares, or an angle.
 */
function ReviewList({
  words,
  parts,
  disabled,
  onDecide,
  onFocusPart,
}: {
  words: ConstructionCatalog
  parts: readonly ReviewPart[]
  disabled: boolean
  onDecide: (part: ReviewPart, d: Decision | null, said: string) => void
  onFocusPart: (id: string | null) => void
}) {
  const id = useId()
  if (!parts.length) return <p className={HINT}>{words.review.none}</p>
  return (
    <div className="flex flex-col gap-1">
      <span id={id} className={LABEL}>
        {words.review.parts}
      </span>
      <ul aria-labelledby={id} className="flex max-h-64 flex-col gap-1 overflow-y-auto pr-0.5" onMouseLeave={() => onFocusPart(null)}>
        {parts.map((p) => {
          const name = partName(words, p)
          const straight = p.kind === 'line'
          const measured = p.kind !== 'ellipse'
          return (
            <li
              key={p.id}
              className={`flex flex-col gap-1 rounded border p-1.5 ${p.state === 'decided' ? 'border-[#20a464]' : 'border-bord'}`}
              onMouseEnter={() => onFocusPart(p.id)}
              onFocus={() => onFocusPart(p.id)}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onFocusPart(null)
              }}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="shrink-0 font-semibold text-ink">
                  {name}
                  {p.times > 1 ? <span className="font-normal text-muted"> {words.review.times(p.times)}</span> : null}
                </span>
                <span className={`min-w-0 truncate text-right text-[10px] ${p.state === 'free' ? 'text-warn' : 'text-muted'}`} title={partRules(words, p)}>
                  {partRules(words, p)}
                </span>
              </div>
              <div className="flex items-center gap-1">
                <div role="radiogroup" aria-label={words.review.decision(name)} className="flex min-w-0 flex-1 gap-1">
                  {[false, true].map((release) => (
                    <button
                      key={String(release)}
                      type="button"
                      role="radio"
                      aria-checked={p.released === release}
                      disabled={disabled}
                      className={`${BUTTON} min-w-0 flex-1 ${p.released === release ? 'border-accent bg-accent/10 font-semibold' : 'text-muted'}`}
                      onClick={() => {
                        if (release !== p.released) onDecide(p, release ? { free: true } : null, release ? words.review.release : words.review.rules)
                      }}
                    >
                      {release ? words.review.release : words.review.rules}
                    </button>
                  ))}
                </div>
                {measured ? (
                  <Measure
                    label={straight ? words.review.angle(name) : words.review.radius(name)}
                    unit={straight ? '°' : 'x'}
                    value={(straight ? p.angle : p.radius) ?? 0}
                    least={straight ? -180 : 0.01}
                    disabled={disabled}
                    onSet={(v) => onDecide(p, straight ? { angle: v } : { radius: v }, partMeasure(straight ? { angle: v } : { radius: v }))}
                  />
                ) : null}
                {p.state === 'decided' ? (
                  <button type="button" className={`${BUTTON} px-1.5`} aria-label={words.review.reset(name)} title={words.review.reset(name)} disabled={disabled} onClick={() => onDecide(p, null, words.review.states.ruled)}>
                    <CreativeIcon id="ui.close" size={12} />
                  </button>
                ) : null}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** A number typed and then meant: on Enter, or on leaving the field. */
function Measure({ label, unit, value, least, disabled, onSet }: { label: string; unit: string; value: number; least: number; disabled: boolean; onSet: (v: number) => void }) {
  const shown = String(Math.round(value * 100) / 100)
  const [text, setText] = useState<string | null>(null)
  const commit = () => {
    const v = text === null ? NaN : Number(text.trim().replace(',', '.'))
    setText(null)
    if (text?.trim() && Number.isFinite(v) && v >= least && String(Math.round(v * 100) / 100) !== shown) onSet(v)
  }
  return (
    <label className="flex shrink-0 items-center gap-0.5 text-[10px] text-muted">
      <input
        type="text"
        inputMode="decimal"
        aria-label={label}
        title={label}
        className="h-6 w-12 rounded-md border border-bord bg-panel px-1 text-right text-[11px] text-ink tabular-nums focus-visible:border-accent focus-visible:outline-none"
        value={text ?? shown}
        disabled={disabled}
        onChange={(e) => setText(e.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') commit()
          else if (e.key === 'Escape') setText(null)
        }}
      />
      <span aria-hidden>{unit}</span>
    </label>
  )
}

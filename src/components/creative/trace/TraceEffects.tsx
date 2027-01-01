import { useId, useState, type ReactNode } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import {
  addEffect,
  applyStyle,
  createStyle,
  deleteStyle,
  detachStyle,
  editEffect,
  expandAppearance,
  expandSummary,
  moveEffect,
  newEffect,
  placeStyle,
  projectStyles,
  redefineStyle,
  renameStyle,
  type EffectPlace,
} from '@/lib/creative/modes/trace/editor/effects'
import { appearanceOf, paintTargets } from '@/lib/creative/modes/trace/editor/paint'
import {
  BLEND_MODES,
  DEFAULT_RASTER_PPI,
  GEOMETRIC_EFFECTS,
  RASTER_EFFECTS,
  WARP_STYLES,
  type BlendMode,
  type Effect,
  type EffectType,
  type GraphicStyle,
} from '@/lib/creative/modes/trace/model/types'
import { useProjectRecord } from '../paint/SwatchesPanel'
import { ColorEditor } from '../paint/ColorEditor'
import { usePanelVersion } from './usePanelVersion'
import { useTraceText } from './useTraceText'

/**
 * The effects of the appearance stack, graphic styles and Expand Appearance
 * (26.6), in the Properties panel.
 *
 * An effect's parameters are edited on a draft: every change previews on the
 * canvas at once, Apply commits one step, and Cancel puts the document back
 * exactly as it was — the preview never touched it. Expand says, before it
 * does anything, what will stop being editable.
 */

const BUTTON =
  'flex h-6 cursor-pointer items-center justify-center gap-1 rounded-md border border-bord bg-panel px-1.5 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40'
const FIELD =
  'h-6 min-w-0 rounded border border-bord bg-panel px-1.5 text-[11px] text-ink tabular-nums focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50'

type Tt = ReturnType<typeof useTraceText>['tt']

/* ------------------------------------------------------------------ */
/* Effect parameters                                                   */
/* ------------------------------------------------------------------ */

function NumberRow({ label, value, step = 1, scale = 1, onValue, disabled }: { label: string; value: number; step?: number; scale?: number; onValue: (v: number) => void; disabled?: boolean }) {
  const id = useId()
  return (
    <div className="grid grid-cols-[1fr_5rem] items-center gap-1">
      <label htmlFor={id} className="truncate text-[10px] text-muted">
        {label}
      </label>
      <input
        id={id}
        type="number"
        step={step}
        disabled={disabled}
        className={FIELD}
        value={Math.round(value * scale * 1000) / 1000}
        onChange={(e) => {
          const n = Number(e.currentTarget.value)
          if (Number.isFinite(n)) onValue(n / scale)
        }}
      />
    </div>
  )
}

function ChoiceRow<K extends string>({ label, value, options, names, onValue, disabled }: { label: string; value: K; options: readonly K[]; names: Record<K, string>; onValue: (v: K) => void; disabled?: boolean }) {
  const id = useId()
  return (
    <div className="grid grid-cols-[1fr_7rem] items-center gap-1">
      <label htmlFor={id} className="truncate text-[10px] text-muted">
        {label}
      </label>
      <select id={id} disabled={disabled} className={FIELD} value={value} onChange={(e) => onValue(e.currentTarget.value as K)}>
        {options.map((o) => (
          <option key={o} value={o}>
            {names[o]}
          </option>
        ))}
      </select>
    </div>
  )
}

/** The fields of one effect, on a draft. */
function EffectFields({ effect, set, tt, disabled }: { effect: Effect; set: (e: Effect) => void; tt: Tt; disabled?: boolean }) {
  const p = tt.effects.params
  const num = (label: string, key: string, options: { step?: number; scale?: number } = {}) => (
    <NumberRow
      key={key}
      label={label}
      disabled={disabled}
      value={(effect as unknown as Record<string, number>)[key]}
      step={options.step}
      scale={options.scale}
      onValue={(v) => set({ ...effect, [key]: v } as Effect)}
    />
  )
  const blendRow = (value: BlendMode) => (
    <ChoiceRow key="blend" label={p.blend} value={value} options={BLEND_MODES} names={tt.paint.blends} disabled={disabled} onValue={(blend) => set({ ...effect, blend } as Effect)} />
  )
  const smoothRow = (value: boolean) => (
    <label key="smooth" className="flex items-center gap-1.5 text-[11px] text-muted">
      <input type="checkbox" disabled={disabled} checked={value} onChange={(e) => set({ ...effect, smooth: e.currentTarget.checked } as Effect)} />
      {p.smooth}
    </label>
  )
  const reseed = (
    <button key="reseed" type="button" className={BUTTON} disabled={disabled} onClick={() => set({ ...effect, seed: Math.floor(Math.random() * 2 ** 31) } as Effect)}>
      {p.reseed}
    </button>
  )
  const colour = (color: Extract<Effect, { color: unknown }>['color']) => (
    <ColorEditor key="color" color={color} label={p.color} disabled={disabled} onPreview={(c) => set({ ...effect, color: c } as Effect)} onCommit={(c) => set({ ...effect, color: c } as Effect)} />
  )
  const rows: ReactNode[] = []
  switch (effect.type) {
    case 'transform':
      rows.push(num(p.scaleX, 'scaleX', { step: 5, scale: 100 }), num(p.scaleY, 'scaleY', { step: 5, scale: 100 }), num(p.moveX, 'moveX'), num(p.moveY, 'moveY'), num(p.rotate, 'rotate', { step: 5 }), num(p.copies, 'copies'))
      break
    case 'offset':
      rows.push(
        num(p.distance, 'distance', { step: 0.5 }),
        <ChoiceRow key="join" label={p.join} value={effect.join} options={['miter', 'round', 'bevel'] as const} names={tt.paint.joins} disabled={disabled} onValue={(join) => set({ ...effect, join })} />,
        num(p.miterLimit, 'miterLimit'),
      )
      break
    case 'warp':
      rows.push(
        <ChoiceRow key="style" label={p.style} value={effect.style} options={WARP_STYLES} names={tt.effects.warps} disabled={disabled} onValue={(style) => set({ ...effect, style })} />,
        <ChoiceRow key="axis" label={p.axis} value={effect.axis} options={['horizontal', 'vertical'] as const} names={tt.effects.axes} disabled={disabled} onValue={(axis) => set({ ...effect, axis })} />,
        num(p.bend, 'bend', { step: 5, scale: 100 }),
        num(p.horizontal, 'horizontal', { step: 5, scale: 100 }),
        num(p.vertical, 'vertical', { step: 5, scale: 100 }),
      )
      break
    case 'distort':
      effect.corners.forEach((c, i) => {
        const setCorner = (k: 'x' | 'y', v: number) => {
          const corners = effect.corners.map((q, j) => (j === i ? { ...q, [k]: v } : q)) as typeof effect.corners
          set({ ...effect, corners })
        }
        rows.push(
          <fieldset key={`c${i}`} className="grid grid-cols-2 gap-1">
            <legend className="text-[10px] text-muted">{p.corner(i)}</legend>
            <NumberRow label="x" value={c.x} scale={100} step={5} disabled={disabled} onValue={(v) => setCorner('x', v)} />
            <NumberRow label="y" value={c.y} scale={100} step={5} disabled={disabled} onValue={(v) => setCorner('y', v)} />
          </fieldset>,
        )
      })
      break
    case 'roughen':
      rows.push(num(p.size, 'size', { step: 0.5 }), num(p.detail, 'detail'), smoothRow(effect.smooth), reseed)
      break
    case 'zigzag':
      rows.push(num(p.size, 'size', { step: 0.5 }), num(p.ridges, 'ridges'), smoothRow(effect.smooth))
      break
    case 'roundCorners':
      rows.push(num(p.radius, 'radius'))
      break
    case 'scribble':
      rows.push(num(p.angle, 'angle', { step: 5 }), num(p.spacing, 'spacing', { step: 0.5 }), num(p.width, 'width', { step: 0.25 }), num(p.overlap, 'overlap', { step: 0.5 }), num(p.variation, 'variation', { step: 5, scale: 100 }), reseed)
      break
    case 'dropShadow':
    case 'innerShadow':
      rows.push(num(p.dx, 'dx'), num(p.dy, 'dy'), num(p.blur, 'blur'), num(p.opacity, 'opacity', { step: 5, scale: 100 }), blendRow(effect.blend), colour(effect.color))
      break
    case 'outerGlow':
    case 'innerGlow':
      rows.push(num(p.blur, 'blur'), num(p.opacity, 'opacity', { step: 5, scale: 100 }), blendRow(effect.blend), colour(effect.color))
      break
    case 'blur':
      rows.push(num(p.radius, 'radius', { step: 0.5 }))
      break
  }
  return <div className="flex flex-col gap-1">{rows}</div>
}

/* ------------------------------------------------------------------ */
/* The list                                                            */
/* ------------------------------------------------------------------ */

export function EffectsSection({ editor, readOnly, place, effects }: { editor: TraceEditor; readOnly: boolean; place: EffectPlace; effects: readonly Effect[] }) {
  const { tt } = useTraceText()
  const id = useId()
  const [open, setOpen] = useState<string | null>(null)
  const [draft, setDraft] = useState<Effect | null>(null)
  const payload = editor.payload
  if (!payload) return null
  const h = tt.paint.history
  const run = (edit: ReturnType<typeof addEffect>, label: string) => editor.applyPaint(edit, label)
  const index = (e: Effect) => effects.findIndex((x) => x.id === e.id)
  const preview = (next: Effect) => {
    setDraft(next)
    const i = index(next)
    if (i >= 0) editor.previewPatch(editEffect(payload, editor.selection, place, i, () => next).patch)
  }
  const closeEditor = () => {
    editor.previewPatch(null)
    setDraft(null)
    setOpen(null)
  }
  return (
    <section aria-labelledby={`${id}-t`} className="flex flex-col gap-1">
      <h4 id={`${id}-t`} className="text-[10px] font-semibold tracking-wide text-muted uppercase">
        {place.item === undefined ? tt.effects.title : tt.effects.ofItem}
      </h4>
      {effects.length ? (
        <ul className="flex flex-col gap-1" aria-labelledby={`${id}-t`}>
          {effects.map((e, i) => {
            const editing = open === e.id
            const raster = (RASTER_EFFECTS as readonly string[]).includes(e.type)
            return (
              <li key={e.id} className="rounded border border-bord p-1">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label={e.visible ? tt.paint.hide : tt.paint.show}
                    aria-pressed={e.visible}
                    disabled={readOnly}
                    className={`${BUTTON} w-6 px-0`}
                    onClick={() => run(editEffect(payload, editor.selection, place, i, (x) => ({ ...x, visible: !x.visible })), h.toggleEffect)}
                  >
                    <CreativeIcon id={e.visible ? 'ui.visible' : 'ui.hidden'} size={12} />
                  </button>
                  <button
                    type="button"
                    aria-expanded={editing}
                    disabled={readOnly}
                    className="min-w-0 flex-1 truncate text-left text-[11px] text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                    onClick={() => {
                      if (editing) closeEditor()
                      else {
                        editor.previewPatch(null)
                        setOpen(e.id)
                        setDraft(e)
                      }
                    }}
                  >
                    {tt.effects.names[e.type]}
                    {raster ? <span className="ml-1 text-muted">{tt.effects.groups.raster}</span> : null}
                  </button>
                  <button type="button" aria-label={tt.paint.up} disabled={readOnly || i === effects.length - 1} className={`${BUTTON} w-6 px-0`} onClick={() => run(moveEffect(payload, editor.selection, place, i, 1), h.moveEffect)}>
                    <CreativeIcon id="trace.ui.up" size={12} />
                  </button>
                  <button type="button" aria-label={tt.paint.down} disabled={readOnly || i === 0} className={`${BUTTON} w-6 px-0`} onClick={() => run(moveEffect(payload, editor.selection, place, i, -1), h.moveEffect)}>
                    <CreativeIcon id="trace.ui.down" size={12} />
                  </button>
                  <button type="button" aria-label={tt.paint.remove} disabled={readOnly} className={`${BUTTON} w-6 px-0`} onClick={() => run(editEffect(payload, editor.selection, place, i, () => null), h.removeEffect)}>
                    <CreativeIcon id="trace.ui.remove" size={12} />
                  </button>
                </div>
                {editing && draft ? (
                  <div className="flex flex-col gap-1.5 pt-1.5">
                    <EffectFields effect={draft} set={preview} tt={tt} disabled={readOnly} />
                    {raster ? <p className="text-[10px] text-muted">{tt.effects.rasterNote}</p> : null}
                    <p role="status" className="text-[10px] text-muted">
                      {tt.effects.previewing}
                    </p>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        className={BUTTON}
                        disabled={readOnly}
                        onClick={() => {
                          const next = draft
                          setDraft(null)
                          setOpen(null)
                          run(editEffect(payload, editor.selection, place, i, () => next), h.editEffect)
                        }}
                      >
                        {tt.effects.apply}
                      </button>
                      <button type="button" className={BUTTON} onClick={closeEditor}>
                        {tt.effects.cancel}
                      </button>
                    </div>
                  </div>
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="text-[10px] text-muted">{tt.effects.none}</p>
      )}
      <AddEffect disabled={readOnly} tt={tt} onAdd={(type) => run(addEffect(payload, editor.selection, place, newEffect(type)), h.addEffect)} />
    </section>
  )
}

function AddEffect({ onAdd, disabled, tt }: { onAdd: (t: EffectType) => void; disabled?: boolean; tt: Tt }) {
  const id = useId()
  return (
    <div className="flex items-center gap-1">
      <label htmlFor={id} className="sr-only">
        {tt.effects.add}
      </label>
      <select
        id={id}
        disabled={disabled}
        className={`${FIELD} flex-1`}
        value=""
        onChange={(e) => {
          const v = e.currentTarget.value as EffectType
          if (v) onAdd(v)
        }}
      >
        <option value="">{tt.effects.add}</option>
        <optgroup label={tt.effects.groups.geometry}>
          {GEOMETRIC_EFFECTS.map((t) => (
            <option key={t} value={t}>
              {tt.effects.names[t]}
            </option>
          ))}
        </optgroup>
        <optgroup label={tt.effects.groups.raster}>
          {RASTER_EFFECTS.map((t) => (
            <option key={t} value={t}>
              {tt.effects.names[t]}
            </option>
          ))}
        </optgroup>
      </select>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Graphic styles                                                      */
/* ------------------------------------------------------------------ */

export function StylesSection({ editor, readOnly }: { editor: TraceEditor; readOnly: boolean }) {
  const { tt } = useTraceText()
  const id = useId()
  usePanelVersion(editor)
  const shelf = useProjectRecord(projectStyles, editor.projectId)
  const [nameDraft, setNameDraft] = useState<string | null>(null)
  const payload = editor.payload
  if (!payload) return null
  const styles = payload.styles ?? []
  const targets = paintTargets(payload, editor.selection)
  const first = targets[0] ? appearanceOf(payload.tree.objects[targets[0]]) : null
  const linked = first?.styleId ? styles.find((s) => s.id === first.styleId) : undefined
  const h = tt.paint.history
  return (
    <section aria-labelledby={`${id}-t`} className="flex flex-col gap-1.5">
      <h3 id={`${id}-t`} className="text-[10px] font-semibold tracking-wide text-muted uppercase">
        {tt.styles.title}
      </h3>
      {styles.length ? (
        <div className="flex flex-wrap gap-1" role="group" aria-labelledby={`${id}-t`}>
          {styles.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-pressed={linked?.id === s.id}
              aria-label={tt.styles.apply(s.name)}
              disabled={readOnly || !targets.length}
              className={`${BUTTON} ${linked?.id === s.id ? 'border-accent text-ink' : ''}`}
              onClick={() => editor.applyPaint(applyStyle(payload, targets, s.id), h.style)}
            >
              {s.name}
            </button>
          ))}
        </div>
      ) : (
        <p className="text-[10px] text-muted">{tt.styles.none}</p>
      )}
      {linked ? (
        <>
          <p className="text-[10px] text-muted">{tt.styles.linked(linked.name)}</p>
          <div className="grid grid-cols-[3.5rem_1fr] items-center gap-1">
            <label htmlFor={`${id}-n`} className="text-[10px] text-muted">
              {tt.styles.rename}
            </label>
            <input
              id={`${id}-n`}
              type="text"
              disabled={readOnly}
              className={FIELD}
              value={nameDraft ?? linked.name}
              onChange={(e) => setNameDraft(e.currentTarget.value)}
              onBlur={() => {
                if (nameDraft !== null && nameDraft.trim()) editor.applyEdit(renameStyle(payload, linked.id, nameDraft.trim()), h.renameStyle)
                setNameDraft(null)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur()
                if (e.key === 'Escape') setNameDraft(null)
              }}
            />
          </div>
        </>
      ) : null}
      <div className="flex flex-wrap gap-1">
        <button type="button" className={BUTTON} disabled={readOnly || !targets.length} onClick={() => editor.applyEdit(createStyle(payload, editor.selection, tt.styles.defaultName(styles.length + 1)), h.newStyle)}>
          {tt.styles.create}
        </button>
        {linked ? (
          <>
            <button type="button" className={BUTTON} disabled={readOnly} onClick={() => editor.applyEdit(detachStyle(payload, targets), h.detachStyle)}>
              {tt.styles.detach}
            </button>
            <button type="button" className={BUTTON} disabled={readOnly} onClick={() => editor.applyEdit(deleteStyle(payload, linked.id), h.deleteStyle)}>
              {tt.styles.remove}
            </button>
            <button type="button" className={BUTTON} disabled={readOnly} onClick={() => projectStyles.update(editor.projectId, (list) => [...list.filter((s) => s.id !== linked.id), linked])}>
              {tt.styles.save}
            </button>
          </>
        ) : null}
        {targets.length && styles.length ? (
          <RedefineMenu editor={editor} readOnly={readOnly} styles={styles} from={targets[0]} tt={tt} />
        ) : null}
      </div>
      <section aria-label={tt.styles.project} className="flex flex-col gap-1">
        <h4 className="text-[10px] text-muted">{tt.styles.project}</h4>
        {shelf.length ? (
          <div className="flex flex-wrap gap-1">
            {shelf.map((s) => (
              <button key={s.id} type="button" className={BUTTON} disabled={readOnly} aria-label={tt.styles.place(s.name)} onClick={() => editor.applyEdit(placeStyle(payload, s), h.placeStyle)}>
                {s.name}
              </button>
            ))}
          </div>
        ) : (
          <p className="text-[10px] text-muted">{tt.styles.projectEmpty}</p>
        )}
        <p className="text-[10px] text-muted">{tt.styles.projectHint}</p>
      </section>
    </section>
  )
}

function RedefineMenu({ editor, readOnly, styles, from, tt }: { editor: TraceEditor; readOnly: boolean; styles: GraphicStyle[]; from: string; tt: Tt }) {
  const id = useId()
  return (
    <>
      <label htmlFor={id} className="sr-only">
        {tt.styles.redefine}
      </label>
      <select
        id={id}
        disabled={readOnly}
        className={FIELD}
        value=""
        onChange={(e) => {
          const styleId = e.currentTarget.value
          if (styleId && editor.payload) editor.applyEdit(redefineStyle(editor.payload, styleId, from), tt.paint.history.redefineStyle)
        }}
      >
        <option value="">{tt.styles.redefine}</option>
        {styles.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Expand Appearance                                                   */
/* ------------------------------------------------------------------ */

export function ExpandSection({ editor, readOnly }: { editor: TraceEditor; readOnly: boolean }) {
  const { tt } = useTraceText()
  const [asking, setAsking] = useState(false)
  const payload = editor.payload
  if (!payload) return null
  const summary = expandSummary(payload, editor.selection)
  if (!summary.objects) return null
  return (
    <div className="flex flex-col gap-1">
      {asking ? (
        <div role="alertdialog" aria-label={tt.expand.action} className="flex flex-col gap-1 rounded border border-bord p-1.5">
          <p className="text-[11px] text-ink">{tt.expand.summary(summary)}</p>
          <div className="flex gap-1">
            <button
              type="button"
              className={BUTTON}
              disabled={readOnly}
              onClick={() => {
                setAsking(false)
                editor.applyEdit(expandAppearance(payload, editor.selection, { group: tt.paint.group, fill: tt.paint.fill, stroke: tt.paint.stroke }), tt.paint.history.expand)
              }}
            >
              {tt.expand.confirm}
            </button>
            <button type="button" className={BUTTON} onClick={() => setAsking(false)}>
              {tt.expand.cancel}
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className={BUTTON} disabled={readOnly} onClick={() => setAsking(true)}>
          {tt.expand.action}
        </button>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* The document's raster resolution                                    */
/* ------------------------------------------------------------------ */

const PPIS = [72, 150, 300] as const

export function RasterResolution({ editor, readOnly }: { editor: TraceEditor; readOnly: boolean }) {
  const { tt } = useTraceText()
  const id = useId()
  usePanelVersion(editor)
  const payload = editor.payload
  if (!payload) return null
  const ppi = payload.settings.rasterPpi ?? DEFAULT_RASTER_PPI
  return (
    <div className="grid grid-cols-[1fr_7rem] items-center gap-1" title={tt.effects.resolutionHint}>
      <label htmlFor={id} className="text-[10px] text-muted">
        {tt.effects.resolution}
      </label>
      <select
        id={id}
        disabled={readOnly}
        className={FIELD}
        value={ppi}
        onChange={(e) => editor.commit({ op: 'setSettings', settings: { ...payload.settings, rasterPpi: Number(e.currentTarget.value) } }, tt.paint.history.rasterPpi)}
      >
        {[...new Set([...PPIS, ppi])].map((n) => (
          <option key={n} value={n}>
            {tt.effects.ppi(n)}
          </option>
        ))}
      </select>
    </div>
  )
}

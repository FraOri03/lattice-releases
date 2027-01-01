import { CONTROL_STYLES } from '@/lib/pitch/kinds'
import type { BindCase, ControlComponent, ControlStyle, PitchBinding, PitchComponent } from '@/lib/pitch/model'
import { motionCopy } from '@/lib/i18n/pitchMotionMessages'
import { useLocale } from '@/lib/i18n'
import type { ResolvedComponent } from '@/lib/pitch/steps'
import type { InteractiveCopy } from '@/lib/i18n/pitchInteractiveMessages'
import type { EditCopy } from '@/lib/i18n/pitchEditMessages'
import { Check, NumberField, Row, Section, Select, TextField } from './InspectorFields'

/**
 * The inspector's sections for galleries, controls, panels and hotspots, and
 * the data binding any other component can have (43.9).
 */

type SetPatch = (patch: Partial<PitchComponent>) => void

/** A value no option of `options` has yet: "a", "b", … then "a2". */
function freeValue(options: ControlComponent['options']): string {
  const taken = new Set(options.map((o) => o.value))
  for (let round = 1; ; round++)
    for (const letter of 'abcdefghijklmnopqrstuvwxyz') {
      const v = round === 1 ? letter : `${letter}${round}`
      if (!taken.has(v)) return v
    }
}

/** Move item `k` of a list by one place; the list as it was when there is no room. */
function shift<T>(list: T[], k: number, by: -1 | 1): T[] {
  const j = k + by
  if (j < 0 || j >= list.length) return list
  const out = list.slice()
  ;[out[k], out[j]] = [out[j], out[k]]
  return out
}

function OrderButtons({ etx, k, count, onMove }: { etx: EditCopy; k: number; count: number; onMove: (by: -1 | 1) => void }) {
  return (
    <>
      <button className="icon-btn !h-6 !w-6" aria-label={etx.moveUp} title={etx.moveUp} disabled={k === 0} onClick={() => onMove(-1)}>
        ↑
      </button>
      <button className="icon-btn !h-6 !w-6" aria-label={etx.moveDown} title={etx.moveDown} disabled={k === count - 1} onClick={() => onMove(1)}>
        ↓
      </button>
    </>
  )
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button className="btn !py-0.5 text-[11px]" onClick={onClick}>
      {label}
    </button>
  )
}

export function InteractiveFields({
  tx,
  etx,
  c,
  set,
  onPick,
  onEditOnStage,
}: {
  tx: InteractiveCopy
  etx: EditCopy
  c: ResolvedComponent
  set: SetPatch
  /** a new file for a field: `items` adds a gallery's pictures, `items.N` replaces one (after 43) */
  onPick?: (id: string, field: string, kind?: 'image' | 'video' | 'audio') => void
  onEditOnStage?: () => void
}) {
  const mx = motionCopy[useLocale()]
  switch (c.type) {
    case 'gallery':
      return (
        <Section title={tx.gallery}>
          <Row>
            <Select
              label={tx.layout}
              value={c.layout}
              options={[
                ['carousel', tx.carousel],
                ['grid', tx.grid],
                ['compare', tx.compare],
                ['stack', mx.stack],
              ]}
              onChange={(layout) => set({ layout } as Partial<PitchComponent>)}
            />
            {(c.layout === 'carousel' || c.layout === 'stack') && (
              <Select
                label={tx.shownItem}
                value={String(c.index)}
                options={c.items.map((_, k) => [String(k), tx.item(k + 1)] as [string, string])}
                onChange={(v) => set({ index: Number(v) } as Partial<PitchComponent>)}
              />
            )}
            {c.layout === 'grid' && <NumberField label={tx.columns} value={c.columns} min={1} max={6} onCommit={(columns) => set({ columns } as Partial<PitchComponent>)} />}
            {c.layout === 'compare' && (
              <NumberField label={tx.split} value={Math.round(c.split * 100)} min={0} max={100} onCommit={(v) => set({ split: v / 100 } as Partial<PitchComponent>)} />
            )}
          </Row>
          {c.items.map((item, k) => {
            const edit = (patch: Partial<typeof item>) => set({ items: c.items.map((x, i) => (i === k ? { ...x, ...patch } : x)) } as Partial<PitchComponent>)
            return (
              <div key={k} className="space-y-1.5 rounded-lg bg-panel2 p-2">
                <div className="flex items-center gap-1 text-[11px] font-semibold">
                  <span className="flex-1">{tx.item(k + 1)}</span>
                  <OrderButtons etx={etx} k={k} count={c.items.length} onMove={(by) => set({ items: shift(c.items, k, by) } as Partial<PitchComponent>)} />
                  {c.items.length > 1 && (
                    <RemoveButton
                      label={tx.remove}
                      onClick={() => set({ items: c.items.filter((_, i) => i !== k), index: Math.min(c.index, c.items.length - 2) } as Partial<PitchComponent>)}
                    />
                  )}
                </div>
                {onPick && (
                  <button className="btn !py-0.5 text-[11px]" onClick={() => onPick(c.id, `items.${k}`, 'image')}>
                    {etx.changePicture}
                  </button>
                )}
                <TextField label={tx.alt} value={item.alt} onCommit={(alt) => edit({ alt })} />
                {c.layout !== 'compare' && <TextField label={tx.caption} value={item.caption ?? ''} onCommit={(caption) => edit({ caption: caption || undefined })} />}
              </div>
            )
          })}
          {onPick && c.layout !== 'compare' && (
            <button className="btn !py-0.5" onClick={() => onPick(c.id, 'items', 'image')}>
              {etx.addPictures}
            </button>
          )}
        </Section>
      )
    case 'control':
      return (
        <Section title={tx.control}>
          <TextField label={tx.parameter} value={c.param} onCommit={(param) => param.trim() && set({ param: param.trim() } as Partial<PitchComponent>)} />
          <Select
            label={mx.controlStyle}
            value={(c.style ?? 'segmented') as ControlStyle}
            options={CONTROL_STYLES.map((k) => [k, mx.controlStyles[k]] as [ControlStyle, string])}
            onChange={(style) =>
              set({
                style: style === 'segmented' ? undefined : style,
                // a quiz starts unanswered; leaving one picks its first option again
                value: style === 'quiz' ? '' : c.value || c.options[0].value,
                answer: style === 'quiz' ? (c.answer ?? c.options[0].value) : c.answer,
              } as Partial<PitchComponent>)
            }
          />
          {c.style === 'toggle' && c.options.length !== 2 && <p className="text-[11px] text-muted">{mx.toggleNeedsTwo}</p>}
          {c.style === 'quiz' && (
            <>
              <Select
                label={mx.answer}
                value={c.answer ?? c.options[0].value}
                options={c.options.map((o) => [o.value, o.label] as [string, string])}
                onChange={(answer) => set({ answer } as Partial<PitchComponent>)}
              />
              <TextField label={mx.rightWords} value={c.feedback?.right ?? ''} onCommit={(right) => set({ feedback: { right, wrong: c.feedback?.wrong ?? '' } } as Partial<PitchComponent>)} />
              <TextField label={mx.wrongWords} value={c.feedback?.wrong ?? ''} onCommit={(wrong) => set({ feedback: { right: c.feedback?.right ?? '', wrong } } as Partial<PitchComponent>)} />
            </>
          )}
          <p className="text-[11px] text-muted">{tx.options}</p>
          {c.options.map((o, k) => {
            const write = (options: ControlComponent['options']) =>
              set({
                options,
                value: options.some((x) => x.value === c.value) || (c.style === 'quiz' && c.value === '') ? c.value : options[0].value,
                answer: c.answer === undefined || options.some((x) => x.value === c.answer) ? c.answer : options[0].value,
              } as Partial<PitchComponent>)
            return (
              <div key={`${o.value}-${k}`} className="space-y-1.5 rounded-lg bg-panel2 p-2">
                <div className="flex items-center gap-1 text-[11px] font-semibold">
                  <span className="flex-1 truncate">{o.label || etx.option(k + 1)}</span>
                  <OrderButtons etx={etx} k={k} count={c.options.length} onMove={(by) => write(shift(c.options, k, by))} />
                  {c.options.length > 1 && <RemoveButton label={etx.removeOption(o.label || o.value)} onClick={() => write(c.options.filter((_, i) => i !== k))} />}
                </div>
                <Row>
                  <TextField label={etx.optionLabel} value={o.label} onCommit={(label) => write(c.options.map((x, i) => (i === k ? { ...x, label: label || x.value } : x)))} />
                  <TextField
                    label={etx.optionValue}
                    value={o.value}
                    onCommit={(raw) => {
                      const value = raw.trim()
                      // a value is what bindings are keyed by: empty or taken is refused
                      if (!value || c.options.some((x, i) => i !== k && x.value === value)) return
                      const options = c.options.map((x, i) => (i === k ? { ...x, value } : x))
                      set({ options, value: c.value === o.value ? value : c.value, answer: c.answer === o.value ? value : c.answer } as Partial<PitchComponent>)
                    }}
                  />
                </Row>
              </div>
            )
          })}
          <button
            className="btn !py-0.5"
            onClick={() => {
              const value = freeValue(c.options)
              set({ options: [...c.options, { value, label: etx.option(c.options.length + 1) }] } as Partial<PitchComponent>)
            }}
          >
            {etx.addOption}
          </button>
          <Select
            label={tx.selected}
            value={c.value}
            options={[...(c.style === 'quiz' ? [['', mx.noPick] as [string, string]] : []), ...c.options.map((o) => [o.value, o.label] as [string, string])]}
            onChange={(value) => set({ value } as Partial<PitchComponent>)}
          />
          <p className="text-[11px] text-muted">{tx.selectedHint}</p>
        </Section>
      )
    case 'panels':
      return (
        <Section title={tx.panels}>
          <Row>
            <Select
              label={tx.layout}
              value={c.layout}
              options={[
                ['tabs', tx.tabs],
                ['accordion', tx.accordion],
                ['flip', mx.flip],
              ]}
              onChange={(layout) => {
                // a card has a front and a back: two panels, the second added if missing
                const panels = layout === 'flip' && c.panels.length < 2 ? [...c.panels, { title: mx.back, body: '' }] : c.panels
                set({ layout, panels, open: layout === 'flip' ? Math.min(1, Math.max(0, c.open)) : Math.max(0, c.open) } as Partial<PitchComponent>)
              }}
            />
            <Select
              label={tx.open}
              value={String(c.open)}
              options={
                c.layout === 'flip'
                  ? [
                      ['0', mx.front],
                      ['1', mx.back],
                    ]
                  : [...(c.layout === 'accordion' ? [['-1', tx.noneOpen] as [string, string]] : []), ...c.panels.map((_, k) => [String(k), tx.panel(k + 1)] as [string, string])]
              }
              onChange={(v) => set({ open: Number(v) } as Partial<PitchComponent>)}
            />
          </Row>
          {c.panels.map((p, k) => {
            const edit = (patch: Partial<typeof p>) => set({ panels: c.panels.map((x, i) => (i === k ? { ...x, ...patch } : x)) } as Partial<PitchComponent>)
            return (
              <div key={k} className="space-y-1.5 rounded-lg bg-panel2 p-2">
                <div className="flex items-center justify-between text-[11px] font-semibold">
                  <span>{c.layout === 'flip' ? (k === 0 ? mx.front : k === 1 ? mx.back : tx.panel(k + 1)) : tx.panel(k + 1)}</span>
                  {c.panels.length > (c.layout === 'flip' ? 2 : 1) && (
                    <RemoveButton
                      label={tx.remove}
                      onClick={() => set({ panels: c.panels.filter((_, i) => i !== k), open: Math.min(c.open, c.panels.length - 2) } as Partial<PitchComponent>)}
                    />
                  )}
                </div>
                <TextField label={tx.title} value={p.title} onCommit={(title) => edit({ title })} />
                <TextField label={tx.body} multiline rows={3} value={p.body} onCommit={(body) => edit({ body })} />
              </div>
            )
          })}
          {c.layout !== 'flip' && (
            <button className="btn !py-0.5" onClick={() => set({ panels: [...c.panels, { title: tx.panel(c.panels.length + 1), body: '' }] } as Partial<PitchComponent>)}>
              {tx.addPanel}
            </button>
          )}
        </Section>
      )
    case 'hotspot':
      return (
        <Section title={tx.hotspots}>
          {onPick && (
            <button className="btn !py-0.5" onClick={() => onPick(c.id, 'assetId', 'image')}>
              {c.assetId ? etx.changePicture : etx.choosePicture}
            </button>
          )}
          {onEditOnStage && (
            <button className="btn !py-0.5" onClick={onEditOnStage}>
              {etx.editText}
            </button>
          )}
          <p className="text-[11px] text-muted">{etx.spotsHint}</p>
          <TextField label={tx.alt} value={c.alt} onCommit={(alt) => set({ alt } as Partial<PitchComponent>)} />
          {c.spots.map((p, k) => {
            const edit = (patch: Partial<typeof p>) => set({ spots: c.spots.map((x, i) => (i === k ? { ...x, ...patch } : x)) } as Partial<PitchComponent>)
            return (
              <div key={k} className="space-y-1.5 rounded-lg bg-panel2 p-2">
                <div className="flex items-center justify-between text-[11px] font-semibold">
                  <span>{tx.spot(k + 1)}</span>
                  <RemoveButton label={tx.remove} onClick={() => set({ spots: c.spots.filter((_, i) => i !== k) } as Partial<PitchComponent>)} />
                </div>
                <Row>
                  <NumberField label="X %" value={Math.round(p.x * 100)} min={0} max={100} onCommit={(v) => edit({ x: v / 100 })} />
                  <NumberField label="Y %" value={Math.round(p.y * 100)} min={0} max={100} onCommit={(v) => edit({ y: v / 100 })} />
                </Row>
                <TextField label={tx.label} value={p.label} onCommit={(label) => edit({ label })} />
                <TextField label={tx.body} multiline rows={2} value={p.body} onCommit={(body) => edit({ body })} />
              </div>
            )
          })}
          <button className="btn !py-0.5" onClick={() => set({ spots: [...c.spots, { x: 0.5, y: 0.5, label: etx.newSpot(c.spots.length + 1), body: '' }] } as Partial<PitchComponent>)}>
            {tx.addSpot}
          </button>
        </Section>
      )
    default:
      return null
  }
}

/** The fields a binding can set for a type: the one people mean when they say "the number changes". */
function bindableFields(c: PitchComponent): { key: string; kind: 'text' | 'index' }[] {
  if (c.type === 'text') return [{ key: 'text', kind: 'text' }]
  if (c.type === 'metric') return [{ key: 'value', kind: 'text' }, { key: 'context', kind: 'text' }]
  if (c.type === 'gallery' && c.layout === 'carousel') return [{ key: 'index', kind: 'index' }]
  return []
}

/**
 * Data binding for any component but a control: pick a parameter, then say
 * what changes for each of its values. Edits the component's own binding, so
 * it holds at every step.
 */
export function BindingFields({ tx, c, controls, set }: { tx: InteractiveCopy; c: ResolvedComponent; controls: ControlComponent[]; set: SetPatch }) {
  if (c.type === 'control' || !controls.length) return null
  const bind = c.bind
  const control = bind ? controls.find((k) => k.param === bind.param) : undefined
  const params = [...new Set(controls.map((k) => k.param))]
  const write = (next: PitchBinding | undefined) => set({ bind: next } as Partial<PitchComponent>)
  const writeCase = (value: string, k: BindCase) => {
    if (!bind) return
    const cases = { ...bind.cases }
    const fields = k.fields && Object.keys(k.fields).length ? k.fields : undefined
    if (k.hidden === undefined && !fields) delete cases[value]
    else cases[value] = { ...(k.hidden !== undefined ? { hidden: k.hidden } : {}), ...(fields ? { fields } : {}) }
    write({ ...bind, cases })
  }
  const fields = bindableFields(c)
  const labelOf = (key: string) => (key === 'text' ? tx.text : key === 'value' ? tx.value : key === 'context' ? tx.context : tx.shownItem)
  return (
    <Section title={tx.binding}>
      <Select
        label={tx.follows}
        value={bind?.param ?? ''}
        options={[['', tx.notBound], ...params.map((p) => [p, p] as [string, string])]}
        onChange={(param) => write(param ? { param, cases: bind?.param === param ? bind.cases : {} } : undefined)}
      />
      {bind &&
        control?.options.map((o) => {
          const k = bind.cases[o.value] ?? {}
          const setField = (key: string, v: unknown) => {
            const next = { ...(k.fields ?? {}) }
            if (v === '' || v === undefined) delete next[key]
            else next[key] = v
            writeCase(o.value, { ...k, fields: next })
          }
          return (
            <div key={o.value} className="space-y-1.5 rounded-lg bg-panel2 p-2">
              <p className="text-[11px] font-semibold">{tx.whenValue(o.label)}</p>
              <Check label={tx.shown} checked={k.hidden !== true} onChange={(shown) => writeCase(o.value, { ...k, hidden: shown ? undefined : true })} />
              {fields.map((f) =>
                f.kind === 'index' && c.type === 'gallery' ? (
                  <Select
                    key={f.key}
                    label={labelOf(f.key)}
                    value={String(k.fields?.index ?? '')}
                    options={[['', '—'], ...c.items.map((_, i) => [String(i), tx.item(i + 1)] as [string, string])]}
                    onChange={(v) => setField('index', v === '' ? undefined : Number(v))}
                  />
                ) : (
                  <TextField key={f.key} label={labelOf(f.key)} value={String(k.fields?.[f.key] ?? '')} onCommit={(v) => setField(f.key, v)} />
                ),
              )}
            </div>
          )
        })}
      {bind && <p className="text-[11px] text-muted">{tx.bindingHint}</p>}
    </Section>
  )
}

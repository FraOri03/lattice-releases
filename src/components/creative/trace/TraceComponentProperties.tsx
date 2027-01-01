import { useId, useState } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import {
  addComponentProperty,
  addVariantProperty,
  leaveSet,
  removeComponentProperty,
  renameComponentProperty,
  renameComponentSet,
  renameVariantProperty,
  setVariantValue,
  variantsOf,
} from '@/lib/creative/modes/trace/editor/componentProperties'
import { canTarget, propertyDefault, setProperties } from '@/lib/creative/modes/trace/model/properties'
import { resolveSymbol } from '@/lib/creative/modes/trace/model/symbols'
import {
  COMPONENT_PROPERTY_KINDS,
  type ComponentProperty,
  type ComponentPropertyKind,
  type ComponentPropertyValue,
  type GroupDomain,
  type InstanceDomain,
  type TraceObject,
  type TraceSymbol,
} from '@/lib/creative/modes/trace/model/types'
import { BUTTON, DraftField, ICON_BUTTON, Line, SELECT, SELECT_SET } from './instanceFields'
import { useSymbolLibraries, type SymbolLibraries } from './useSymbolLibraries'
import { useTraceText } from './useTraceText'

/**
 * Component properties and variants in Properties (37.12), as Figma shows
 * them:
 *
 * - **an instance** lists its component's properties — a Boolean as a check,
 *   a Text as a field, an Instance swap as a chooser — each reset to the
 *   main's on its own, and, for a variant, a select per property of its set;
 * - **a main** lists the properties it declares: each renamed, its targets
 *   named, its default — what the main shows — changed from here, removed;
 *   one added by kind and target. A variant names its set, its properties
 *   and its own values, and can leave the set;
 * - **two or more mains** can be combined as variants of one set.
 */

const SUBTITLE = 'text-[10px] font-semibold tracking-wide text-muted uppercase'

/** A chooser of every component this drawing can place: its own, then the project's. */
function ComponentChooser({
  libraries,
  value,
  label,
  set,
  disabled,
  onChange,
}: {
  libraries: SymbolLibraries | null
  value: string
  label: string
  set: boolean
  disabled: boolean
  onChange: (symbolId: string) => void
}) {
  const { tt } = useTraceText()
  const all = [...(libraries?.documentSymbols ?? []), ...(libraries?.projectSymbols ?? [])]
  return (
    <select aria-label={label} disabled={disabled} className={set ? SELECT_SET : SELECT} value={value} onChange={(e) => onChange(e.currentTarget.value)}>
      {!all.some((s) => s.id === value) ? <option value={value}>{libraries?.nameOf(value) ?? value}</option> : null}
      {libraries?.documentSymbols.length ? (
        <optgroup label={tt.symbols.document}>
          {libraries.documentSymbols.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </optgroup>
      ) : null}
      {libraries?.projectSymbols.length ? (
        <optgroup label={tt.symbols.project}>
          {libraries.projectSymbols.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </optgroup>
      ) : null}
    </select>
  )
}

/** The control a property's value is set with: a check, a field, or a chooser. */
function PropertyControl({
  property,
  value,
  label,
  set,
  disabled,
  libraries,
  onChange,
}: {
  property: ComponentProperty
  value: ComponentPropertyValue
  label: string
  set: boolean
  disabled: boolean
  libraries: SymbolLibraries | null
  onChange: (value: ComponentPropertyValue) => void
}) {
  switch (property.kind) {
    case 'boolean':
      return <input type="checkbox" className="check" aria-label={label} title={label} disabled={disabled} checked={value === true} onChange={(e) => onChange(e.currentTarget.checked)} />
    case 'text':
      return <DraftField label={label} value={String(value)} set={set} disabled={disabled} onCommit={(text) => onChange(text)} />
    case 'swap':
      return <ComponentChooser libraries={libraries} value={String(value)} label={label} set={set} disabled={disabled} onChange={onChange} />
  }
}

function ResetIcon({ label, disabled, onClick }: { label: string; disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" className={ICON_BUTTON} disabled={disabled} aria-label={label} title={label} onClick={onClick}>
      <CreativeIcon id="ui.rotate" size={12} className="-scale-x-100" />
    </button>
  )
}

/* ------------------------------------------------------------------ */
/* An instance                                                         */
/* ------------------------------------------------------------------ */

/** An instance's variant, a select per property of its set, and its component's properties. */
export function InstanceProperties({ editor, instance, symbol, readOnly }: { editor: TraceEditor; instance: TraceObject; symbol: TraceSymbol; readOnly: boolean }) {
  const { tt } = useTraceText()
  const t = tt.symbols
  const libraries = useSymbolLibraries(editor)
  const tree = editor.payload!.tree
  const values = (instance.domain as InstanceDomain).properties ?? {}
  const variant = symbol.variantOf
  const set = variant ? setProperties(variantsOf(tree, variant.set)) : []
  const properties = symbol.properties ?? []
  if (!variant && !properties.length) return null
  return (
    <>
      {variant ? (
        <div role="group" aria-label={t.variant} className="flex flex-col gap-1">
          <h4 className={SUBTITLE}>{t.variant}</h4>
          {set.map((p) => (
            <Line key={p.name} label={p.name}>
              <select
                aria-label={t.variantOf(p.name)}
                disabled={readOnly}
                className={SELECT}
                value={variant.values[p.name] ?? ''}
                onChange={(e) => editor.switchSelectedVariant(p.name, e.currentTarget.value)}
              >
                {variant.values[p.name] === undefined ? <option value="" /> : null}
                {p.values.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </Line>
          ))}
        </div>
      ) : null}
      {properties.length ? (
        <div role="group" aria-label={t.instanceProperties} className="flex flex-col gap-1">
          <h4 className={SUBTITLE}>{t.instanceProperties}</h4>
          {properties.map((p) => {
            const fallback = propertyDefault(symbol, p)
            const given = values[p.id]
            return (
              <Line
                key={p.id}
                label={p.name}
                reset={given !== undefined ? <ResetIcon label={t.resetPropertyValue(p.name)} disabled={readOnly} onClick={() => editor.setInstanceProperty(instance.id, p.id, undefined)} /> : null}
              >
                {fallback === undefined ? (
                  <span className="truncate text-[10px] text-muted">{t.propertyUnbound}</span>
                ) : (
                  <PropertyControl
                    property={p}
                    value={given ?? fallback}
                    label={t.propertyValueOf(p.name)}
                    set={given !== undefined}
                    disabled={readOnly}
                    libraries={libraries}
                    onChange={(v) => editor.setInstanceProperty(instance.id, p.id, v)}
                  />
                )}
              </Line>
            )
          })}
        </div>
      ) : null}
    </>
  )
}

/* ------------------------------------------------------------------ */
/* A main                                                              */
/* ------------------------------------------------------------------ */

/** A definition object's name, as the card names a target. */
function nameOf(tt: ReturnType<typeof useTraceText>['tt'], o: TraceObject): string {
  if (o.name) return o.name
  const d = o.domain
  return tt.layers.kinds[d.type === 'trace.text' ? 'pointText' : d.type === 'trace.group' ? 'group' : d.type === 'trace.instance' ? 'instance' : 'path']
}

/** The main of a component, selected on its own: its properties, declared and changed here; its place in a set. */
export function MainComponentCard({ editor, main, readOnly }: { editor: TraceEditor; main: TraceObject; readOnly: boolean }) {
  const { tt } = useTraceText()
  const t = tt.symbols
  const h = tt.history
  const id = useId()
  const libraries = useSymbolLibraries(editor)
  const payload = editor.payload!
  const symbolId = (main.domain as GroupDomain).component!
  const symbol = resolveSymbol(payload.tree, symbolId)
  if (!symbol) return null
  const now = () => Date.now()
  const properties = symbol.properties ?? []
  const objects = new Map(symbol.objects.map((o) => [o.id, o]))
  return (
    <section aria-labelledby={`${id}-t`} className="flex flex-col gap-2">
      <h3 id={`${id}-t`} className="pb-1 text-[10px] font-semibold tracking-wide text-ink uppercase">
        {t.mainComponentTitle}
      </h3>
      <div className="flex items-center gap-1.5 rounded-md border border-bord bg-panel2 px-2 py-1.5">
        <CreativeIcon id="trace.panel.symbols" size={13} className="flex-none text-[var(--component)]" />
        <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-ink">{symbol.name}</span>
      </div>
      {symbol.variantOf ? <VariantEditor editor={editor} symbol={symbol} readOnly={readOnly} /> : null}
      <h4 className={SUBTITLE}>{t.componentProperties}</h4>
      {properties.length ? (
        <ul className="flex flex-col gap-1.5" aria-label={t.componentProperties}>
          {properties.map((p) => {
            const fallback = propertyDefault(symbol, p)
            const targets = p.targets.map((x) => objects.get(x)).filter((o): o is TraceObject => !!o)
            return (
              <li key={p.id} className="flex flex-col gap-1 rounded-md border border-bord bg-panel2 p-2">
                <div className="flex items-center gap-1">
                  <span className="flex-none rounded bg-bord px-1 text-[10px] leading-4 text-ink">{t.propertyKinds[p.kind]}</span>
                  <DraftField
                    label={t.propertyNameOf(p.name)}
                    value={p.name}
                    set={false}
                    disabled={readOnly}
                    onCommit={(name) => editor.applyEdit(renameComponentProperty(payload, symbolId, p.id, name, now()), h.propertyRename)}
                  />
                  <button
                    type="button"
                    className={ICON_BUTTON}
                    disabled={readOnly}
                    aria-label={t.removeProperty(p.name)}
                    title={t.removeProperty(p.name)}
                    onClick={() => editor.applyEdit(removeComponentProperty(payload, symbolId, p.id, now()), h.propertyRemove)}
                  >
                    <CreativeIcon id="trace.ui.remove" size={12} />
                  </button>
                </div>
                <Line label={t.propertyTarget}>
                  <span className="truncate text-[11px] text-ink">{targets.length ? targets.map((o) => nameOf(tt, o)).join(', ') : t.propertyUnbound}</span>
                </Line>
                {fallback !== undefined ? (
                  <Line label={t.newVariantValue}>
                    <PropertyControl
                      property={p}
                      value={fallback}
                      label={t.propertyDefaultOf(p.name)}
                      set={false}
                      disabled={readOnly}
                      libraries={libraries}
                      onChange={(v) => editor.setComponentPropertyDefault(symbolId, p.id, v)}
                    />
                  </Line>
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="text-[10px] leading-snug text-muted">{t.noComponentProperties}</p>
      )}
      <AddProperty editor={editor} symbol={symbol} readOnly={readOnly} />
    </section>
  )
}

/** Declare a property: its kind, and the object it drives. */
function AddProperty({ editor, symbol, readOnly }: { editor: TraceEditor; symbol: TraceSymbol; readOnly: boolean }) {
  const { tt } = useTraceText()
  const t = tt.symbols
  const id = useId()
  const [kind, setKind] = useState<ComponentPropertyKind>('boolean')
  const [target, setTarget] = useState<string | null>(null)
  const eligible = symbol.objects.filter((o) => canTarget(kind, o))
  const chosen = target && eligible.some((o) => o.id === target) ? target : (eligible[0]?.id ?? '')
  return (
    <div role="group" aria-labelledby={`${id}-t`} className="flex flex-col gap-1">
      <span id={`${id}-t`} className="sr-only">
        {t.addProperty}
      </span>
      <Line label={t.propertyKind}>
        <select aria-label={t.propertyKind} disabled={readOnly} className={SELECT} value={kind} onChange={(e) => setKind(e.currentTarget.value as ComponentPropertyKind)}>
          {COMPONENT_PROPERTY_KINDS.map((k) => (
            <option key={k} value={k}>
              {t.propertyKinds[k]}
            </option>
          ))}
        </select>
      </Line>
      <Line label={t.propertyTarget}>
        {eligible.length ? (
          <select aria-label={t.propertyTarget} disabled={readOnly} className={SELECT} value={chosen} onChange={(e) => setTarget(e.currentTarget.value)}>
            {eligible.map((o) => (
              <option key={o.id} value={o.id}>
                {nameOf(tt, o)}
              </option>
            ))}
          </select>
        ) : (
          <span className="truncate text-[10px] text-muted">{t.noTargets}</span>
        )}
      </Line>
      <button
        type="button"
        className={`${BUTTON} w-full`}
        disabled={readOnly || !chosen}
        onClick={() => {
          const payload = editor.payload
          if (!payload) return
          const n = (symbol.properties?.length ?? 0) + 1
          editor.applyEdit(addComponentProperty(payload, symbol.id, kind, [chosen], t.propertyDefaultName(n), Date.now()), tt.history.propertyAdd)
        }}
      >
        <CreativeIcon id="ui.add" size={12} />
        {t.addProperty}
      </button>
    </div>
  )
}

/** A variant's set, its properties and its own values — each renamed or changed here. */
function VariantEditor({ editor, symbol, readOnly }: { editor: TraceEditor; symbol: TraceSymbol; readOnly: boolean }) {
  const { tt } = useTraceText()
  const t = tt.symbols
  const h = tt.history
  const payload = editor.payload!
  const variant = symbol.variantOf!
  const now = () => Date.now()
  const apply = (edit: Parameters<TraceEditor['applyEdit']>[0]) => editor.applyEdit(edit, h.variantEdit)
  const count = variantsOf(payload.tree, variant.set).length
  return (
    <div role="group" aria-label={t.variant} className="flex flex-col gap-1">
      <h4 className={SUBTITLE}>
        {t.variant} <span className="font-normal normal-case tracking-normal">· {t.variantsCount(count)}</span>
      </h4>
      <Line label={t.setNameLabel}>
        <DraftField label={t.setNameLabel} value={variant.setName} set={false} disabled={readOnly} onCommit={(name) => apply(renameComponentSet(payload, variant.set, name, now()))} />
      </Line>
      {Object.entries(variant.values).map(([property, value]) => (
        <div key={property} className="grid grid-cols-2 gap-1">
          <DraftField
            label={t.variantPropertyNameOf(property)}
            value={property}
            set={false}
            disabled={readOnly}
            onCommit={(name) => apply(renameVariantProperty(payload, variant.set, property, name, now()))}
          />
          <DraftField label={t.variantValueOf(property)} value={value} set={false} disabled={readOnly} onCommit={(v) => apply(setVariantValue(payload, symbol.id, property, v, now()))} />
        </div>
      ))}
      <div className="flex flex-wrap gap-1">
        <button
          type="button"
          className={BUTTON}
          disabled={readOnly}
          onClick={() => apply(addVariantProperty(payload, variant.set, t.propertyDefaultName(Object.keys(variant.values).length + 1), t.newVariantValue, now()))}
        >
          {t.addVariantProperty}
        </button>
        <button type="button" className={BUTTON} disabled={readOnly} onClick={() => apply(leaveSet(payload, symbol.id, now()))}>
          {t.leaveSet}
        </button>
      </div>
    </div>
  )
}

/** Two or more mains, selected: they can become variants of one set. */
export function CombineVariantsCard({ editor, count, readOnly }: { editor: TraceEditor; count: number; readOnly: boolean }) {
  const { tt } = useTraceText()
  const t = tt.symbols
  const id = useId()
  return (
    <section aria-labelledby={`${id}-t`} className="flex flex-col gap-2">
      <h3 id={`${id}-t`} className="pb-1 text-[10px] font-semibold tracking-wide text-ink uppercase">
        {t.mainComponentTitle}
      </h3>
      <p className="text-[11px] text-muted">{t.selectedMains(count)}</p>
      <button type="button" className={`${BUTTON} w-full`} disabled={readOnly} title={t.combineVariantsHint} onClick={() => editor.combineSelectedAsVariants()}>
        <CreativeIcon id="trace.panel.symbols" size={12} />
        {t.combineVariants}
      </button>
    </section>
  )
}

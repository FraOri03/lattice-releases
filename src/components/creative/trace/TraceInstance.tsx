import { memo, useId, useMemo, useState, type ReactNode } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import type { Edit } from '@/lib/creative/modes/trace/editor/pathOps'
import {
  clearStaleOverrides,
  instanceRows,
  resetOverrides,
  setEffectOverride,
  setItemOverride,
  setOverride,
  setTextOverride,
  staleOverrides,
  textAttributes,
  type InstanceRow,
  type SymbolNotice as SymbolNoticeValue,
} from '@/lib/creative/modes/trace/editor/symbols'
import { solid } from '@/lib/creative/modes/trace/model/appearance'
import { appearanceIn, effectsIn, hasAddress, itemAddress, overrideApplies } from '@/lib/creative/modes/trace/model/overrides'
import { expandTree, resolveSymbol } from '@/lib/creative/modes/trace/model/symbols'
import { BLEND_MODES, type AppearanceItem, type BlendMode, type OverrideAddress, type TraceObject, type TraceSymbol } from '@/lib/creative/modes/trace/model/types'
import { creativeFonts, registerBundledFaces } from '@/lib/creative/services/fonts'
import { plainText } from '@/lib/creative/services/richText'
import type { ParagraphAlign } from '@/lib/creative/services/typeStyles'
import { requestPanel } from '@/lib/creative/shell/panelRequests'
import { ColorEditor } from '../paint/ColorEditor'
import { useTypeText } from '../type/TypePanels'
import { paintCss } from './TracePaint'
import { usePanelVersion } from './usePanelVersion'
import { useTraceText } from './useTraceText'
import { BUTTON, CHOOSER, DraftField, ICON_BUTTON, Line, parseNumber, round, SELECT, SELECT_SET } from './instanceFields'
import { useSymbolLibraries } from './useSymbolLibraries'
import { CombineVariantsCard, InstanceProperties, MainComponentCard } from './TraceComponentProperties'
import { mainSymbolOf } from '@/lib/creative/modes/trace/model/components'

/**
 * An instance, as Properties shows it above the rest (37.11) — Figma's
 * instance tools on 37.10's components:
 *
 * - **the component it shows**, named in a chooser that swaps it for another,
 *   keeping what the instance changes of the objects that match by name;
 * - **Go to main component** — or Restore it, when it is gone — **Reset all
 *   changes**, **Push changes to main component** and **Detach instance**;
 * - **every object of its content**, with what the instance changes of it:
 *   visibility, opacity and blend mode, each fill and stroke — paint,
 *   opacity, visibility, a stroke's weight and dashes — each effect, and a
 *   text's words and type. Each is set here and reset on its own; a row
 *   resets everything of its object.
 *
 * Geometry and structure are the main's, so they are not here: what the
 * instance changes is the appearance of what the main draws. The Symbols
 * panel shows the same card. Selecting a nested object on the canvas — and
 * editing it with the rest of Properties — is a follow-up.
 */

type Tt = ReturnType<typeof useTraceText>['tt']

/* ------------------------------------------------------------------ */
/* Shared with the Symbols and Assets panels                           */
/* ------------------------------------------------------------------ */

/** The words for a symbol notice: a refused operation, with symbols named — or what a swap dropped (37.11). */
export function symbolRefusalText(tt: Tt, refusal: SymbolNoticeValue, nameOf: (id: string) => string): string {
  switch (refusal.kind) {
    case 'cycle':
      return tt.symbols.refusedCycle(refusal.chain.map(nameOf).join(' → '))
    case 'empty':
      return tt.symbols.refusedEmpty
    case 'inUse':
      return tt.symbols.refusedInUse(refusal.by.map(nameOf).join(', '))
    case 'mainInsideMain':
      return tt.symbols.refusedMainInMain
    case 'mainElsewhere':
      return tt.symbols.refusedMainElsewhere
    case 'variantsNeedTwo':
      return tt.symbols.refusedVariantsNeedTwo
    case 'variantsTwoSets':
      return tt.symbols.refusedVariantsTwoSets
    case 'swapDropped':
      return tt.symbols.swapDropped(refusal.names.map((n) => n || tt.symbols.unnamed).join(', '))
  }
}

/** Why a symbol operation was refused, with the symbols named, until dismissed. */
export function SymbolNotice({ editor, nameOf }: { editor: TraceEditor; nameOf: (id: string) => string }) {
  const { tt } = useTraceText()
  if (!editor.symbolNotice) return null
  return (
    <p role="alert" className="flex items-start gap-1 rounded-lg border border-warn/60 bg-panel px-2 py-1.5 text-[11px] leading-snug text-ink">
      <span className="flex-1">{symbolRefusalText(tt, editor.symbolNotice, nameOf)}</span>
      <button type="button" className={BUTTON} onClick={() => editor.dismissSymbolNotice()}>
        {tt.symbols.dismiss}
      </button>
    </p>
  )
}

// 37.12: the libraries' hook is shared with the component properties' card
export { useSymbolLibraries, type SymbolLibraries } from './useSymbolLibraries'

/**
 * Where a component's main is, for its buttons (37.10): here, in another
 * drawing of the project, or nowhere — deleted, or never on a canvas (26.9).
 */
export function mainWhere(editor: TraceEditor, symbol: TraceSymbol | null): 'here' | 'elsewhere' | 'gone' {
  if (!symbol) return 'gone'
  if (editor.mainOf(symbol.id)) return 'here'
  // deleted wherever it was: the library says where it was, and any drawing can put it back
  if (symbol.lastMain) return 'gone'
  return symbol.home && symbol.home !== editor.documentId ? 'elsewhere' : 'gone'
}

/** Go to the main, or — when it is gone — put it back. */
export function MainButton({ editor, symbol, readOnly, className }: { editor: TraceEditor; symbol: TraceSymbol | null; readOnly: boolean; className: string }) {
  const { tt } = useTraceText()
  const t = tt.symbols
  const where = mainWhere(editor, symbol)
  if (where === 'gone') {
    return (
      <button type="button" className={className} disabled={readOnly || !symbol} title={t.restoreMainHint} onClick={() => symbol && editor.restoreMainComponent(symbol.id)}>
        {t.restoreMain}
      </button>
    )
  }
  return (
    <button type="button" className={className} title={t.goToMainHint} onClick={() => symbol && editor.goToMain(symbol.id)}>
      {t.goToMain}
    </button>
  )
}

/** The instance selected on its own, if one is. */
export function selectedInstance(editor: TraceEditor): TraceObject | null {
  const payload = editor.payload
  if (!payload || editor.selection.objects.length !== 1) return null
  const o = payload.tree.objects[editor.selection.objects[0]]
  return o && o.domain.type === 'trace.instance' ? o : null
}

/* ------------------------------------------------------------------ */
/* The card                                                            */
/* ------------------------------------------------------------------ */

/**
 * Properties' component section: an instance selected on its own (37.11), a
 * main on its own, or two or more mains to combine as variants (37.12) —
 * nothing for anything else.
 */
export const TraceInstanceCard = memo(function TraceInstanceCard({ editor, readOnly }: { editor: TraceEditor; readOnly: boolean }) {
  usePanelVersion(editor)
  const payload = editor.drawing
  if (!payload) return null
  const instance = selectedInstance(editor)
  if (instance) return <InstanceCard editor={editor} instance={instance} readOnly={readOnly} />
  const selected = editor.selection.objects.map((id) => payload.tree.objects[id])
  const mains = selected.filter((o) => mainSymbolOf(o))
  if (mains.length === 1 && selected.length === 1) return <MainComponentCard editor={editor} main={mains[0]} readOnly={readOnly} />
  if (mains.length >= 2) return <CombineVariantsCard editor={editor} count={mains.length} readOnly={readOnly} />
  return null
})

export function InstanceCard({ editor, instance, readOnly }: { editor: TraceEditor; instance: TraceObject; readOnly: boolean }) {
  const { tt } = useTraceText()
  const t = tt.symbols
  const h = tt.history
  const id = useId()
  const payload = editor.payload!
  const tree = payload.tree
  const d = instance.domain as Extract<TraceObject['domain'], { type: 'trace.instance' }>
  const symbol = resolveSymbol(tree, d.symbolId)
  const libraries = useSymbolLibraries(editor)
  const problem = expandTree(tree).problems.get(instance.id)
  const rows = useMemo(() => instanceRows(tree, instance.id), [tree, instance.id])
  const stale = staleOverrides(tree, instance)
  const overridden = Object.keys(d.overrides ?? {}).length > 0
  const shown = rows.slice(0, 200)
  const nameOf = libraries?.nameOf ?? ((s: string) => s)
  const known = !!libraries && [...libraries.documentSymbols, ...libraries.projectSymbols].some((s) => s.id === d.symbolId)
  return (
    <section aria-labelledby={`${id}-t`} className="flex flex-col gap-2">
      <h3 id={`${id}-t`} className="pb-1 text-[10px] font-semibold tracking-wide text-ink uppercase">
        {t.instanceTitle}
      </h3>
      <div className="flex items-center gap-1.5 rounded-md border border-bord bg-panel2 p-1">
        <CreativeIcon id="trace.layers.instance" size={13} className="ml-1 flex-none text-[var(--component)]" />
        <select
          aria-label={t.swap}
          title={t.swapHint}
          className={CHOOSER}
          disabled={readOnly || !libraries}
          value={d.symbolId}
          onChange={(e) => editor.swapSelectedInstances(e.currentTarget.value)}
        >
          {!known ? <option value={d.symbolId}>{symbol?.name ?? d.symbolId}</option> : null}
          {libraries?.documentSymbols.length ? (
            <optgroup label={t.document}>
              {libraries.documentSymbols.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </optgroup>
          ) : null}
          {libraries?.projectSymbols.length ? (
            <optgroup label={t.project}>
              {libraries.projectSymbols.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </optgroup>
          ) : null}
        </select>
      </div>
      <SymbolNotice editor={editor} nameOf={nameOf} />
      {/* 37.10: a main that is gone says so; its instances keep drawing it */}
      {symbol && mainWhere(editor, symbol) === 'gone' ? (
        <p role="status" className="text-[10px] leading-snug text-muted">
          {t.mainGone}
        </p>
      ) : null}
      {problem ? (
        <p role="status" className="text-[11px] text-warn">
          {problem === 'missing' ? t.missing : t.cycle}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-1">
        <MainButton editor={editor} symbol={symbol} readOnly={readOnly} className={BUTTON} />
        <button type="button" className={BUTTON} disabled={readOnly || !overridden} onClick={() => editor.applyEdit(resetOverrides(payload, [instance.id]), h.symbolReset)}>
          {t.resetAll}
        </button>
        <button type="button" className={BUTTON} disabled={readOnly || !overridden} title={t.pushToMainHint} onClick={() => editor.pushSelectedToMain()}>
          {t.pushToMain}
        </button>
        <button type="button" className={BUTTON} disabled={readOnly} title={t.breakLinkHint} onClick={() => editor.breakSelectedLinks()}>
          {t.breakLink}
        </button>
        {/* 37.6: the libraries are the Assets panel's — it opens, on the component's row */}
        <button type="button" className={BUTTON} disabled={!symbol} onClick={() => requestPanel({ panelId: 'core.assets', reveal: d.symbolId })}>
          {t.showInPanel}
        </button>
      </div>
      {/* 37.12: its variant, and its component's properties */}
      {symbol ? <InstanceProperties editor={editor} instance={instance} symbol={symbol} readOnly={readOnly} /> : null}
      <h4 className="text-[10px] font-semibold tracking-wide text-muted uppercase">{t.overrides}</h4>
      {!overridden ? <p className="text-[10px] text-muted">{t.noOverrides}</p> : null}
      {stale.length ? (
        <p role="status" className="flex items-center gap-1 text-[10px] text-muted">
          <span className="flex-1">{t.stale(stale.length)}</span>
          <button type="button" className={BUTTON} disabled={readOnly} onClick={() => editor.applyEdit(clearStaleOverrides(payload, instance.id), h.symbolReset)}>
            {t.clearStale}
          </button>
        </p>
      ) : null}
      <ul className="flex flex-col gap-1" aria-label={t.overrides}>
        {shown.map((row) => (
          <ContentRow key={row.path} editor={editor} instanceId={instance.id} row={row} readOnly={readOnly} />
        ))}
      </ul>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* One object of the content                                           */
/* ------------------------------------------------------------------ */

function kindName(tt: Tt, o: TraceObject): string {
  const d = o.domain
  return tt.layers.kinds[d.type === 'trace.text' ? 'pointText' : d.type === 'trace.group' ? 'group' : d.type === 'trace.instance' ? 'instance' : 'path']
}

function ContentRow({ editor, instanceId, row, readOnly }: { editor: TraceEditor; instanceId: string; row: InstanceRow; readOnly: boolean }) {
  const { tt } = useTraceText()
  const t = tt.symbols
  const h = tt.history
  const id = useId()
  const [open, setOpen] = useState(false)
  const payload = editor.payload!
  const shown = row.shown
  const base = row.base
  const o = row.override
  const name = shown.name || kindName(tt, shown)
  const apply = (edit: Edit, label = h.symbolOverride) => editor.applyEdit(edit, label)
  const reset = (address?: OverrideAddress | OverrideAddress[]) => apply(resetOverrides(payload, [instanceId], row.path, address), h.symbolReset)
  const resetButton = (address: OverrideAddress | OverrideAddress[], label: string) => (
    <button type="button" className={ICON_BUTTON} disabled={readOnly} aria-label={label} title={label} onClick={() => reset(address)}>
      <CreativeIcon id="ui.rotate" size={12} className="-scale-x-100" />
    </button>
  )
  const appearance = appearanceIn(shown.domain)
  const hasLook = !!base && overrideApplies(base, 'opacity')
  const text = shown.domain.type === 'trace.text' ? shown.domain : null
  const expandable = hasLook || !!text
  return (
    <li className="flex flex-col gap-1" style={{ paddingLeft: row.depth * 10 }}>
      <div className="flex items-center gap-1.5">
        <input
          type="checkbox"
          className="check"
          aria-label={t.visible(name)}
          disabled={readOnly || !base}
          checked={!shown.flags.hidden}
          onChange={(e) => apply(setOverride(payload, instanceId, row.path, 'hidden', !e.currentTarget.checked))}
        />
        {/* the name opens what the instance can change of it; that it changes something is said in words, not by the dot alone */}
        {expandable ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={`${id}-b`}
            aria-label={o ? `${name}, ${t.overridden}` : name}
            title={t.expand(name)}
            className="flex min-w-0 flex-1 items-center gap-1 rounded text-left text-[11px] focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
            onClick={() => setOpen(!open)}
          >
            <CreativeIcon id="trace.ui.down" size={10} className={`flex-none text-muted ${open ? '' : '-rotate-90'}`} />
            <span className={`min-w-0 flex-1 truncate ${o ? 'text-ink' : 'text-muted'}`}>{name}</span>
            {o ? <span className="sr-only">{`, ${t.overridden}`}</span> : null}
          </button>
        ) : (
          <span className="flex min-w-0 flex-1 items-center gap-1 pl-3.5 text-[11px]">
            <span className={`min-w-0 flex-1 truncate ${o ? 'text-ink' : 'text-muted'}`}>{name}</span>
            {o ? <span className="sr-only">{`, ${t.overridden}`}</span> : null}
          </span>
        )}
        {o ? <span aria-hidden className="h-1.5 w-1.5 flex-none rounded-full bg-accent" title={t.overridden} /> : null}
        {o ? (
          <button type="button" className={ICON_BUTTON} disabled={readOnly} aria-label={t.resetObject(name)} title={t.resetObject(name)} onClick={() => reset()}>
            <CreativeIcon id="ui.rotate" size={12} className="-scale-x-100" />
          </button>
        ) : null}
      </div>
      {open && expandable ? (
        <div id={`${id}-b`} role="group" aria-label={name} className="flex flex-col gap-1.5 rounded-md border border-bord bg-panel2 p-2">
          {hasAddress(o, 'hidden') ? (
            <Line label={t.property.hidden} reset={resetButton('hidden', t.resetProperty(t.property.hidden, name))}>
              <span className="truncate text-[11px] text-ink">{shown.flags.hidden ? t.hiddenHere : t.shownHere}</span>
            </Line>
          ) : null}
          {hasLook ? (
            <>
              <Line label={tt.paint.opacity} reset={hasAddress(o, 'opacity') ? resetButton('opacity', t.resetProperty(t.property.opacity, name)) : null}>
                <DraftField
                  label={t.opacityOf(name)}
                  value={round((appearance?.opacity ?? 1) * 100, 0)}
                  suffix="%"
                  set={hasAddress(o, 'opacity')}
                  disabled={readOnly}
                  onCommit={(v) => {
                    const n = parseNumber(v)
                    if (n !== null) apply(setOverride(payload, instanceId, row.path, 'opacity', Math.min(1, Math.max(0, n / 100))))
                  }}
                />
              </Line>
              <Line label={tt.paint.blend} reset={hasAddress(o, 'blend') ? resetButton('blend', t.resetProperty(t.property.blend, name)) : null}>
                <select
                  aria-label={t.blendOf(name)}
                  disabled={readOnly}
                  className={hasAddress(o, 'blend') ? SELECT_SET : SELECT}
                  value={appearance?.blend ?? 'normal'}
                  onChange={(e) => apply(setOverride(payload, instanceId, row.path, 'blend', e.currentTarget.value as BlendMode))}
                >
                  {BLEND_MODES.map((b) => (
                    <option key={b} value={b}>
                      {tt.paint.blends[b]}
                    </option>
                  ))}
                </select>
              </Line>
            </>
          ) : null}
          {appearance && base ? <Items editor={editor} instanceId={instanceId} row={row} name={name} items={appearance.items} readOnly={readOnly} resetButton={resetButton} /> : null}
          {appearance && base ? <Effects editor={editor} instanceId={instanceId} row={row} name={name} readOnly={readOnly} resetButton={resetButton} /> : null}
          {text && base ? <TextLines editor={editor} instanceId={instanceId} row={row} name={name} readOnly={readOnly} resetButton={resetButton} /> : null}
        </div>
      ) : null}
    </li>
  )
}

type ResetButton = (address: OverrideAddress | OverrideAddress[], label: string) => ReactNode

/** Each fill and stroke, top first as the Appearance panel lists them. */
function Items(props: { editor: TraceEditor; instanceId: string; row: InstanceRow; name: string; items: AppearanceItem[]; readOnly: boolean; resetButton: ResetButton }) {
  const { tt } = useTraceText()
  const t = tt.symbols
  const counts = { fill: 0, stroke: 0 }
  const top = [...props.items].reverse()
  return (
    <>
      {top.map((item) => {
        const n = ++counts[item.kind]
        const label = item.kind === 'fill' ? t.fillN(n) : t.strokeN(n)
        // 26.9's override of the topmost paint of each kind stands for this item's paint
        const legacy = n === 1 && props.row.override?.[item.kind] !== undefined
        return <ItemLine key={item.id} {...props} item={item} label={label} legacy={legacy} />
      })}
    </>
  )
}

function ItemLine({
  editor,
  instanceId,
  row,
  name,
  item,
  label,
  legacy,
  readOnly,
  resetButton,
}: {
  editor: TraceEditor
  instanceId: string
  row: InstanceRow
  name: string
  item: AppearanceItem
  label: string
  legacy: boolean
  readOnly: boolean
  resetButton: ResetButton
}) {
  const { tt } = useTraceText()
  const t = tt.symbols
  const h = tt.history
  const [picking, setPicking] = useState(false)
  const payload = editor.payload!
  const o = row.override
  const set = hasAddress(o, itemAddress(item.id)) || legacy
  const paintSet = hasAddress(o, itemAddress(item.id, 'paint')) || legacy
  const change = (c: Parameters<typeof setItemOverride>[4]) => editor.applyEdit(setItemOverride(payload, instanceId, row.path, item.id, c), h.symbolOverride)
  const color = item.paint.type === 'solid' ? item.paint.color : null
  return (
    <div className="flex flex-col gap-1">
      <Line label={label} reset={set ? resetButton(legacy ? [itemAddress(item.id), item.kind] : itemAddress(item.id), t.resetProperty(label, name)) : null}>
        <button
          type="button"
          className={ICON_BUTTON}
          aria-label={t.itemVisible(label, name)}
          aria-pressed={item.visible}
          disabled={readOnly}
          onClick={() => change({ visible: !item.visible })}
        >
          <CreativeIcon id={item.visible ? 'ui.visible' : 'ui.hidden'} size={12} />
        </button>
        <button
          type="button"
          aria-label={t.paintOf(label, name)}
          title={t.paintOf(label, name)}
          aria-expanded={picking}
          disabled={readOnly}
          className={`h-5 w-5 flex-none rounded border ${paintSet ? 'border-accent ring-1 ring-accent' : 'border-bord'} focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none`}
          style={item.kind === 'fill' ? { background: paintCss(item.paint, editor) } : { boxShadow: `inset 0 0 0 3px ${paintCss(item.paint, editor)}` }}
          onClick={() => setPicking(!picking)}
        />
        <DraftField
          label={t.itemOpacity(label, name)}
          value={round(item.opacity * 100, 0)}
          suffix="%"
          set={hasAddress(o, itemAddress(item.id, 'opacity'))}
          disabled={readOnly}
          onCommit={(v) => {
            const n = parseNumber(v)
            if (n !== null) change({ opacity: Math.min(1, Math.max(0, n / 100)) })
          }}
        />
      </Line>
      {item.kind === 'stroke' ? (
        <Line label="">
          <DraftField
            label={t.weightOf(label, name)}
            value={round(item.stroke.width)}
            suffix={payload.settings.unit}
            set={o?.items?.[item.id]?.stroke?.width !== undefined}
            disabled={readOnly}
            onCommit={(v) => {
              const n = parseNumber(v)
              if (n !== null && n >= 0) change({ stroke: { width: n } })
            }}
          />
          <DraftField
            label={t.dashOf(label, name)}
            value={item.stroke.dash.join(' ')}
            set={o?.items?.[item.id]?.stroke?.dash !== undefined}
            disabled={readOnly}
            onCommit={(v) => {
              const dash = v
                .split(/[\s;]+/)
                .map((x) => Number(x.replace(',', '.')))
                .filter((x) => Number.isFinite(x) && x >= 0)
              change({ stroke: { dash: dash.some((x) => x > 0) ? dash : [] } })
            }}
          />
        </Line>
      ) : null}
      {picking ? <ColorEditor color={color} label={t.paintOf(label, name)} disabled={readOnly} onCommit={(c) => change({ paint: solid(c) })} /> : null}
    </div>
  )
}

/** Each effect — the object's, then each fill's and stroke's — shown or hidden in this instance. */
function Effects({ editor, instanceId, row, name, readOnly, resetButton }: { editor: TraceEditor; instanceId: string; row: InstanceRow; name: string; readOnly: boolean; resetButton: ResetButton }) {
  const { tt } = useTraceText()
  const t = tt.symbols
  const h = tt.history
  const payload = editor.payload!
  const found = effectsIn(appearanceIn(row.shown.domain))
  if (!found.length) return null
  return (
    <>
      {found.map(({ effect }) => {
        const label = tt.effects.names[effect.type]
        const address = `effect:${effect.id}` as OverrideAddress
        return (
          <Line key={effect.id} label={tt.effects.title} reset={hasAddress(row.override, address) ? resetButton(address, t.resetProperty(label, name)) : null}>
            <label className="flex min-w-0 flex-1 items-center gap-1.5 text-[11px] text-ink">
              <input
                type="checkbox"
                className="check"
                aria-label={t.effectVisible(label, name)}
                disabled={readOnly}
                checked={effect.visible}
                onChange={(e) => editor.applyEdit(setEffectOverride(payload, instanceId, row.path, effect.id, { visible: e.currentTarget.checked }), h.symbolOverride)}
              />
              <span className="truncate">{label}</span>
            </label>
          </Line>
        )
      })}
    </>
  )
}

const WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900] as const
const ALIGNS: readonly ParagraphAlign[] = ['start', 'center', 'end', 'justify', 'justifyAll']

/** A text's words and its type: the font, its size and weight, italic, and the paragraphs' alignment. */
function TextLines({ editor, instanceId, row, name, readOnly, resetButton }: { editor: TraceEditor; instanceId: string; row: InstanceRow; name: string; readOnly: boolean; resetButton: ResetButton }) {
  const { tt } = useTraceText()
  const ty = useTypeText()
  const t = tt.symbols
  const h = tt.history
  const payload = editor.payload!
  const o = row.override
  const text = row.shown.domain as Extract<TraceObject['domain'], { type: 'trace.text' }>
  const character = textAttributes(payload.tree, text.content, 'character')[0]
  const paragraph = textAttributes(payload.tree, text.content, 'paragraph')[0]
  registerBundledFaces()
  const families = [...new Set(creativeFonts.available().filter((f) => f.source !== 'system').map((f) => f.family))].sort((a, b) => a.localeCompare(b))
  if (character && !families.includes(character.family)) families.unshift(character.family)
  const typeSet = (k: string) => (o?.character as Record<string, unknown> | undefined)?.[k] !== undefined
  const setCharacter = (change: Record<string, unknown>) => editor.applyEdit(setTextOverride(payload, instanceId, row.path, 'character', change), h.symbolOverride)
  const wordsSet = hasAddress(o, 'words') || hasAddress(o, 'content')
  return (
    <>
      <Line label={t.property.words} reset={wordsSet ? resetButton(['words', 'content'], t.resetProperty(t.property.words, name)) : null}>
        <DraftField
          label={t.textOf(name)}
          value={plainText(text.content).replace(/\n$/, '')}
          set={wordsSet}
          disabled={readOnly}
          onCommit={(v) => editor.applyEdit(setOverride(payload, instanceId, row.path, 'words', v), h.symbolOverride)}
        />
      </Line>
      {character ? (
        <>
          <Line label={ty.font} reset={hasAddress(o, 'character') ? resetButton('character', t.resetProperty(t.property.character, name)) : null}>
            <select aria-label={t.fontOf(name)} disabled={readOnly} className={typeSet('family') ? SELECT_SET : SELECT} value={character.family} onChange={(e) => setCharacter({ family: e.currentTarget.value })}>
              {families.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </Line>
          <Line label={ty.size}>
            <DraftField
              label={t.sizeOf(name)}
              value={round(character.size)}
              suffix="pt"
              set={typeSet('size')}
              disabled={readOnly}
              onCommit={(v) => {
                const n = parseNumber(v)
                if (n !== null && n > 0) setCharacter({ size: n })
              }}
            />
            <select aria-label={t.fontWeightOf(name)} disabled={readOnly} className={typeSet('weight') ? SELECT_SET : SELECT} value={character.weight} onChange={(e) => setCharacter({ weight: Number(e.currentTarget.value) })}>
              {(WEIGHTS as readonly number[]).includes(character.weight) ? null : <option value={character.weight}>{character.weight}</option>}
              {WEIGHTS.map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
          </Line>
          <Line label={ty.italic}>
            <input type="checkbox" className="check" aria-label={t.italicOf(name)} disabled={readOnly} checked={character.italic} onChange={(e) => setCharacter({ italic: e.currentTarget.checked })} />
          </Line>
        </>
      ) : null}
      {paragraph ? (
        <Line label={ty.align} reset={hasAddress(o, 'paragraph') ? resetButton('paragraph', t.resetProperty(t.property.paragraph, name)) : null}>
          <select
            aria-label={t.alignOf(name)}
            disabled={readOnly}
            className={hasAddress(o, 'paragraph') ? SELECT_SET : SELECT}
            value={paragraph.align}
            onChange={(e) => editor.applyEdit(setTextOverride(payload, instanceId, row.path, 'paragraph', { align: e.currentTarget.value as ParagraphAlign }), h.symbolOverride)}
          >
            {ALIGNS.map((a) => (
              <option key={a} value={a}>
                {ty.aligns[a]}
              </option>
            ))}
          </select>
        </Line>
      ) : null}
    </>
  )
}

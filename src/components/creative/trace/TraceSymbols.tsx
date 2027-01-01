import { useEffect, useId, useRef, useState } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import type { SymbolUsage } from '@/lib/creative/modes/trace/editor/symbolLibrary'
import { deleteSymbol, promoteSymbol, renameSymbol } from '@/lib/creative/modes/trace/editor/symbols'
import type { TraceSymbol } from '@/lib/creative/modes/trace/model/types'
import { variantLabel } from '@/lib/creative/modes/trace/model/properties'
import { InstanceCard, MainButton, selectedInstance } from './TraceInstance'
import { usePanelVersion } from './usePanelVersion'
import { useTraceText } from './useTraceText'

// 37.11: what the selected instance shows and the notices are the instance card's, lent to the Assets panel from there
export { SymbolNotice, symbolRefusalText, useSymbolLibraries, type SymbolLibraries } from './TraceInstance'

/**
 * The Symbols panel (26.9), and the symbol library the Assets panel shows (37.6).
 *
 * - **The selected instance**, when one is: the instance card Properties
 *   shows above the rest since 37.11 (`TraceInstance.tsx`) — its component,
 *   swapped, gone to, pushed to, detached from, and what it changes of every
 *   object of its content. This is what the Symbols panel still holds.
 * - **New asset** from the selection, kept in this document or the project,
 *   and **the libraries**: this document's symbols and the project's, each
 *   placed, edited, renamed, moved to the project, deleted, and asked where it
 *   is used. Since 37.6 they are the Assets panel's, as the owner's v3 frame
 *   draws it — cards, where components will live (37.10) — and this file lends
 *   them to it.
 */

const BUTTON =
  'flex h-6 cursor-pointer items-center justify-center gap-1 rounded-md border border-bord bg-panel px-1.5 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40'
const FIELD =
  'h-6 min-w-0 rounded border border-bord bg-panel px-1.5 text-[11px] text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50'
/** The Assets panel's controls (37.6): 28 px with 8 px corners, as the v3 frame draws them. */
const CARD_BUTTON = BUTTON.replace('h-6 ', 'h-7 ').replace('rounded-md', 'rounded-lg').replace('px-1.5', 'px-2.5')
const CARD_FIELD = FIELD.replace('h-6 ', 'h-7 ').replace(' rounded ', ' rounded-lg ').replace('px-1.5', 'px-2')
/** The one that is on: the card's fill and ink, as the frame's Keep in draws Document. */
const CARD_BUTTON_ON = CARD_BUTTON.replace('bg-panel', 'bg-panel2').replace('text-muted', 'text-ink')
/** Create: its words in ink, its glyph 6 px from them. */
const CARD_ACTION = CARD_BUTTON.replace('gap-1 ', 'gap-1.5 ').replace('text-muted', 'text-ink')
/** A card of the Assets panel: the panel's second fill, a hairline, 10 px corners. */
const CARD = 'flex flex-col rounded-[10px] border border-bord bg-panel2 p-2.5'

export function TraceSymbolsPanel({ editor, readOnly }: { editor: TraceEditor; readOnly: boolean }) {
  const { tt } = useTraceText()
  usePanelVersion(editor)
  if (!editor.drawing) return null
  const instance = selectedInstance(editor)
  // 37.6: making symbols and their libraries are the Assets panel's; this one keeps the instance
  return instance ? (
    <InstanceCard editor={editor} instance={instance} readOnly={readOnly} />
  ) : (
    <p className="text-[11px] leading-snug text-muted">{tt.symbols.inAssets}</p>
  )
}

/* ------------------------------------------------------------------ */
/* New symbol                                                          */
/* ------------------------------------------------------------------ */

/**
 * The New asset card (37.6): the name, where to keep it, and Create. Its badge
 * says what Create would make an asset of — the frame's "Empty" while nothing
 * is selected.
 */
export function NewSymbol({ editor, readOnly, count }: { editor: TraceEditor; readOnly: boolean; count: number }) {
  const { tt } = useTraceText()
  const t = tt.symbols
  const id = useId()
  const [name, setName] = useState<string | null>(null)
  const [scope, setScope] = useState<'document' | 'project'>('document')
  const selected = editor.selection.objects.length
  const nothing = !selected
  const create = () => {
    const chosen = (name ?? '').trim() || t.defaultName(count + 1)
    // 37.10: in place — the selection becomes the component's main
    if (editor.makeComponent(chosen, scope)) setName(null)
  }
  return (
    <section aria-labelledby={`${id}-t`} className={`${CARD} gap-2`}>
      <div className="flex items-center justify-between gap-2">
        <h3 id={`${id}-t`} className="text-[11px] font-semibold text-ink">
          {t.newSymbol}
        </h3>
        {/* ink, not the frame's muted grey: on the badge's fill that is 4.0:1, under 1.4.3's 4.5 */}
        <span className="rounded-full bg-bord px-1.5 py-0.5 text-[10px] leading-3 font-semibold text-ink">{nothing ? t.empty : tt.doc.objects(selected)}</span>
      </div>
      <label htmlFor={`${id}-n`} className="flex flex-col gap-1">
        <span className="text-[10px] text-muted">{t.name}</span>
        <input
          id={`${id}-n`}
          type="text"
          className={`${CARD_FIELD} w-full`}
          disabled={readOnly}
          placeholder={t.defaultName(count + 1)}
          value={name ?? ''}
          onChange={(e) => setName(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !nothing) create()
          }}
        />
      </label>
      <div className="flex flex-col gap-1">
        <span id={`${id}-k`} className="text-[10px] text-muted">
          {t.keepIn}
        </span>
        <div role="radiogroup" aria-labelledby={`${id}-k`} className="flex gap-1.5">
          {(['document', 'project'] as const).map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={scope === s}
              disabled={readOnly}
              className={`${scope === s ? CARD_BUTTON_ON : CARD_BUTTON} flex-1`}
              onClick={() => setScope(s)}
            >
              {s === 'document' ? t.scopeDocument : t.scopeProject}
            </button>
          ))}
        </div>
      </div>
      <button type="button" className={`${CARD_ACTION} w-full`} disabled={readOnly || nothing} title={t.newHint} onClick={create}>
        <CreativeIcon id="trace.panel.symbols" size={12} />
        {t.create}
      </button>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* The libraries                                                       */
/* ------------------------------------------------------------------ */

/** One library as a card of the Assets panel (37.6): its symbols, or the sentence that says it has none. */
export function SymbolList(props: {
  editor: TraceEditor
  readOnly: boolean
  title: string
  empty: string
  symbols: TraceSymbol[]
  counts: Map<string, number>
  focused: string | null
  onFocus: (id: string | null) => void
}) {
  const { editor, readOnly, title, empty, symbols, counts, focused, onFocus } = props
  const { tt } = useTraceText()
  const id = useId()
  return (
    <section aria-labelledby={`${id}-t`} className={`${CARD} gap-1.5`}>
      <h3 id={`${id}-t`} className="text-[11px] font-semibold text-ink">
        {title}
      </h3>
      {symbols.length ? (
        <ul className="flex flex-col gap-1" aria-labelledby={`${id}-t`}>
          {listed(symbols).map((e) =>
            e.kind === 'set' ? (
              <SetRow key={e.set} editor={editor} readOnly={readOnly} name={e.name} variants={e.variants} counts={counts} focused={focused} onFocus={onFocus} />
            ) : (
              <SymbolRow
                key={e.symbol.id}
                editor={editor}
                readOnly={readOnly}
                symbol={e.symbol}
                count={counts.get(e.symbol.id) ?? 0}
                open={focused === e.symbol.id}
                onToggle={() => onFocus(focused === e.symbol.id ? null : e.symbol.id)}
              />
            ),
          )}
        </ul>
      ) : (
        <p className="text-[10px] leading-snug text-muted">{empty}</p>
      )}
      <span className="sr-only">{tt.symbols.instances(symbols.reduce((n, s) => n + (counts.get(s.id) ?? 0), 0))}</span>
    </section>
  )
}

type Listed = { kind: 'symbol'; symbol: TraceSymbol } | { kind: 'set'; set: string; name: string; variants: TraceSymbol[] }

/** A library's components as the list shows them: a component set once, where its first variant would be (37.12). */
function listed(symbols: readonly TraceSymbol[]): Listed[] {
  const out: Listed[] = []
  const sets = new Map<string, Extract<Listed, { kind: 'set' }>>()
  for (const symbol of symbols) {
    const v = symbol.variantOf
    if (!v) {
      out.push({ kind: 'symbol', symbol })
      continue
    }
    let set = sets.get(v.set)
    if (!set) {
      set = { kind: 'set', set: v.set, name: v.setName || symbol.name, variants: [] }
      sets.set(v.set, set)
      out.push(set)
    }
    set.variants.push(symbol)
  }
  return out
}

/** A component set (37.12): its name and how many variants, opening on its variants, each named by its values. */
function SetRow(props: {
  editor: TraceEditor
  readOnly: boolean
  name: string
  variants: TraceSymbol[]
  counts: Map<string, number>
  focused: string | null
  onFocus: (id: string | null) => void
}) {
  const { editor, readOnly, name, variants, counts, focused, onFocus } = props
  const { tt } = useTraceText()
  const t = tt.symbols
  const id = useId()
  const holds = variants.some((v) => v.id === focused)
  const [open, setOpen] = useState(holds)
  useEffect(() => {
    // "Show in Assets" of a variant opens its set
    if (holds) setOpen(true)
  }, [holds])
  const total = variants.reduce((n, v) => n + (counts.get(v.id) ?? 0), 0)
  return (
    <li className="flex flex-col gap-1">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-v`}
        aria-label={`${name}, ${t.variantsCount(variants.length)}, ${t.instances(total)}`}
        className="flex h-7 w-full items-center gap-1.5 rounded-lg border border-bord bg-panel px-2 text-left text-[11px] text-ink hover:border-accent/40 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        onClick={() => setOpen(!open)}
      >
        <CreativeIcon id="trace.ui.down" size={10} className={`flex-none text-muted ${open ? '' : '-rotate-90'}`} />
        <CreativeIcon id="trace.panel.symbols" size={12} />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <span className="text-[10px] text-muted tabular-nums">{t.variantsCount(variants.length)}</span>
      </button>
      {open ? (
        <ul id={`${id}-v`} className="flex flex-col gap-1 pl-3" aria-label={name}>
          {variants.map((v) => (
            <SymbolRow
              key={v.id}
              editor={editor}
              readOnly={readOnly}
              symbol={v}
              label={variantLabel(v.variantOf!.values)}
              count={counts.get(v.id) ?? 0}
              open={focused === v.id}
              onToggle={() => onFocus(focused === v.id ? null : v.id)}
            />
          ))}
        </ul>
      ) : null}
    </li>
  )
}

function SymbolRow({
  editor,
  readOnly,
  symbol,
  label,
  count,
  open,
  onToggle,
}: {
  editor: TraceEditor
  readOnly: boolean
  symbol: TraceSymbol
  /** What the row says: the component's name, or — for a variant — its values (37.12). */
  label?: string
  count: number
  open: boolean
  onToggle: () => void
}) {
  const { tt } = useTraceText()
  const t = tt.symbols
  const h = tt.history
  const id = useId()
  const row = useRef<HTMLLIElement>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [usage, setUsage] = useState<SymbolUsage | 'counting' | null>(null)
  const [refused, setRefused] = useState(false)
  const drawing = editor.drawing!
  const inDocument = (drawing.symbols ?? []).some((s) => s.id === symbol.id)
  useEffect(() => {
    // "Show in Symbols" opens a row and brings it into view
    if (open) row.current?.scrollIntoView?.({ block: 'nearest' })
  }, [open])
  const findUsages = () => {
    setUsage('counting')
    editor.symbolUsage(symbol.id).then(setUsage, () => setUsage(null))
  }
  const now = () => Date.now()
  return (
    <li ref={row} className="flex flex-col gap-1">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-a`}
        aria-label={`${label ?? symbol.name}, ${symbol.scope === 'project' ? t.scopeProject : t.scopeDocument}, ${t.instances(count)}`}
        className={`flex h-7 w-full items-center gap-1.5 rounded-lg border px-2 text-left text-[11px] text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
          open ? 'border-accent/60 bg-[var(--accent-soft)]' : 'border-bord bg-panel hover:border-accent/40'
        }`}
        onClick={onToggle}
      >
        <CreativeIcon id="trace.panel.symbols" size={12} />
        <span className="min-w-0 flex-1 truncate">{label ?? symbol.name}</span>
        <span className="text-[10px] text-muted">{symbol.scope === 'project' ? t.scopeProject : t.scopeDocument}</span>
        <span className="text-[10px] text-muted tabular-nums">{t.instances(count)}</span>
      </button>
      {open ? (
        <div id={`${id}-a`} role="group" aria-label={symbol.name} className="flex flex-col gap-1 pl-2">
          <div className="flex flex-wrap gap-1">
            <button type="button" className={CARD_BUTTON} disabled={readOnly} title={t.placeHint(symbol.name)} onClick={() => editor.placeSymbolAt(symbol.id)}>
              {t.place}
            </button>
            {/* 37.10: the component is edited in place, at its main */}
            <MainButton editor={editor} symbol={symbol} readOnly={readOnly} className={CARD_BUTTON} />
            <button type="button" className={CARD_BUTTON} disabled={readOnly || !inDocument} onClick={() => setRenaming(symbol.name)}>
              {t.rename}
            </button>
            {symbol.scope === 'document' ? (
              <button type="button" className={CARD_BUTTON} disabled={readOnly} title={t.promoteHint} onClick={() => editor.applyEdit(promoteSymbol(editor.payload!, symbol.id, now()), h.symbolPromote)}>
                {t.promote}
              </button>
            ) : null}
            {inDocument ? (
              <button
                type="button"
                className={CARD_BUTTON}
                disabled={readOnly}
                title={t.removeHint(count)}
                onClick={() => {
                  const edit = deleteSymbol(editor.payload!, symbol.id)
                  if (edit.refused) editor.setSymbolNotice(edit.refused)
                  else editor.applyEdit(edit, h.symbolDelete)
                }}
              >
                {t.remove}
              </button>
            ) : null}
            {symbol.scope === 'project' ? (
              <button
                type="button"
                className={CARD_BUTTON}
                disabled={readOnly}
                onClick={() => {
                  void editor.removeFromLibrary(symbol.id).then((done) => setRefused(!done))
                }}
              >
                {t.removeFromLibrary}
              </button>
            ) : null}
            <button type="button" className={CARD_BUTTON} aria-expanded={!!usage} onClick={findUsages}>
              {t.findUsages}
            </button>
          </div>
          {renaming !== null ? (
            <input
              type="text"
              aria-label={t.renameLabel(symbol.name)}
              className={CARD_FIELD}
              autoFocus
              value={renaming}
              onChange={(e) => setRenaming(e.currentTarget.value)}
              onBlur={() => {
                if (renaming.trim() && editor.payload) editor.applyEdit(renameSymbol(editor.payload, symbol.id, renaming, now()), h.symbolRename)
                setRenaming(null)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur()
                if (e.key === 'Escape') setRenaming(null)
              }}
            />
          ) : null}
          {refused ? (
            <p role="status" className="text-[10px] text-muted">
              {t.removeRefused}
            </p>
          ) : null}
          {usage ? <UsageList editor={editor} usage={usage} /> : null}
        </div>
      ) : null}
    </li>
  )
}

function UsageList({ editor, usage }: { editor: TraceEditor; usage: SymbolUsage | 'counting' }) {
  const { tt } = useTraceText()
  const t = tt.symbols
  if (usage === 'counting') {
    return (
      <p role="status" className="text-[10px] text-muted">
        {t.counting}
      </p>
    )
  }
  return (
    <div role="status" className="flex flex-col gap-0.5">
      <p className="text-[10px] text-muted">{usage.instances ? t.usageSummary(usage.instances, usage.documents) : t.unused}</p>
      <ul className="flex flex-col gap-0.5">
        {usage.rows.map((r) => {
          const inside = r.documentId.startsWith('symbol:')
          const title = inside
            ? t.insideSymbol(r.documentTitle ?? '')
            : r.documentId === editor.documentId
              ? t.thisDocument
              : (r.documentTitle ?? t.untitled)
          return (
            <li key={r.referenceId} className="flex items-center gap-1 text-[11px] text-ink">
              <span className="min-w-0 flex-1 truncate">{title}</span>
              <span className="text-[10px] text-muted tabular-nums">{t.instances(r.count)}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { nid } from '@/lib/id'
import { useI18n } from '@/lib/i18n'
import { IcViewLargeGrid, IcViewList, IcViewSmallGrid } from '@/components/Icons'
import { toCss, type CreativeColor } from '@/lib/creative/services/color'
import type { Gradient } from '@/lib/creative/services/gradients'
import { paintText, type PaintCatalog } from '@/lib/creative/services/paintMessages'
import { readAse } from '@/lib/creative/services/ase'
import { fileBytes } from './fileBytes'
import type { ProjectPalettes, ProjectRecords } from '@/lib/creative/services/projectPalette'
import {
  addSwatch,
  editSwatch,
  promoteSwatch,
  removeSwatch,
  renameSwatch,
  setSwatchSpot,
  type Palette,
  type Swatch,
} from '@/lib/creative/services/swatches'
import { rampCss } from './GradientEditor'
import { ColorPickerDialog, type ColorPickerDialogProps } from './ColorPickerDialog'

/**
 * The shared Swatches panel (26.5), as Illustrator's (36.24).
 *
 * Every kind of swatch in one place, each recognisable at a glance — by
 * shape, not only by color, so it reads with color vision off too:
 *
 * - **None** first: paints nothing;
 * - a **process color**: its color, nothing else;
 * - a **global color** — a project swatch, a reference every use follows — a
 *   white corner, as Illustrator marks one;
 * - a **spot ink**: the white corner with a dot in it;
 * - a **gradient**: its ramp;
 * - a **pattern**: its tile, drawn by the environment that owns patterns.
 *
 * *Show* narrows the panel to one kind, *View* chooses small or large
 * thumbnails or a list that says each kind in words; both are remembered in
 * this browser. Two shelves stay: **this document's** swatches, copies kept in
 * one file, and the **project's**, which every document and environment share
 * — editing one repaints everything that uses it, wherever it is. A swatch is
 * applied by clicking it, edited in the picker by double-clicking it, and its
 * name, its update and its deletion are beside the shelf.
 */

const BUTTON =
  'flex h-6 cursor-pointer items-center justify-center rounded-md border border-bord bg-panel px-1.5 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40'
const FIELD =
  'h-6 min-w-0 rounded border border-bord bg-panel px-1.5 text-[11px] text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50'
const ICON =
  'flex h-6 w-6 cursor-pointer items-center justify-center rounded text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none'

/** What a swatch is, for the marks, the filter and the words (36.24). */
type Kind = 'process' | 'global' | 'spot' | 'gradient' | 'pattern'
export type SwatchShow = 'all' | 'colors' | 'gradients' | 'patterns' | 'spots'
export type SwatchView = 'small' | 'large' | 'list'
const SHOWS: readonly SwatchShow[] = ['all', 'colors', 'gradients', 'patterns', 'spots']
const VIEWS: readonly SwatchView[] = ['small', 'large', 'list']
const SHOW_KEY = 'lattice.swatches.show'
const VIEW_KEY = 'lattice.swatches.view'

const kindOf = (s: Swatch): Kind => (s.gradient ? 'gradient' : s.spot ? 'spot' : s.scope === 'global' ? 'global' : 'process')

const shown = (kind: Kind, show: SwatchShow) =>
  show === 'all' ||
  (show === 'colors' && (kind === 'process' || kind === 'global')) ||
  (show === 'gradients' && kind === 'gradient') ||
  (show === 'patterns' && kind === 'pattern') ||
  (show === 'spots' && kind === 'spot')

/** A choice kept in this browser: a viewer's convenience, never the document's. */
function useRemembered<T extends string>(key: string, options: readonly T[], fallback: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = localStorage.getItem(key) as T | null
      return stored && options.includes(stored) ? stored : fallback
    } catch {
      return fallback
    }
  })
  const set = (v: T) => {
    setValue(v)
    try {
      localStorage.setItem(key, v)
    } catch {
      // private browsing: it lasts as long as the panel
    }
  }
  return [value, set]
}

function swatchCss(s: Swatch): string {
  try {
    return s.gradient ? rampCss(s.gradient) : toCss(s.color)
  } catch {
    return 'transparent'
  }
}

/**
 * The marks that say a swatch's kind by shape (36.24), drawn over its chip: a
 * global color's white corner; a spot ink's, with a dot in it.
 */
function KindMark({ kind }: { kind: Kind }) {
  if (kind !== 'global' && kind !== 'spot') return null
  return (
    <span aria-hidden data-swatch-mark={kind} className="pointer-events-none absolute right-0 bottom-0 h-2.5 w-2.5">
      <span className="absolute inset-0 bg-white" style={{ clipPath: 'polygon(100% 0, 100% 100%, 0 100%)', filter: 'drop-shadow(0 0 0.5px rgba(0,0,0,0.9))' }} />
      {kind === 'spot' ? <span className="absolute right-[1px] bottom-[1px] h-[4px] w-[4px] rounded-full bg-black" /> : null}
    </span>
  )
}

/** A pattern as a swatch: its tile, drawn by the environment that owns patterns (36.24). */
export interface PatternSwatch {
  id: string
  /** User-authored, so not an i18n key. */
  name: string
  /** The tile, as the environment draws it. */
  chip: ReactNode
  apply: () => void
  /** The selection is painted with it. */
  active?: boolean
}

/** A project record — the palette, a shelf — kept current by subscription. */
export function useProjectRecord<T>(records: ProjectRecords<T>, projectId: string): T {
  const [value, setValue] = useState(() => records.get(projectId))
  useEffect(() => {
    setValue(records.get(projectId))
    return records.subscribe(projectId, (v) => setValue(() => v))
  }, [records, projectId])
  return value
}

/** The palette, kept current by subscription. */
export function usePalette(palettes: ProjectPalettes, projectId: string): Palette {
  return useProjectRecord<Palette>(palettes, projectId)
}

export interface SwatchesPanelProps {
  palettes: ProjectPalettes
  projectId: string
  documentId: string | null
  /** What "add as swatch" and "update from current" take. */
  current: { color: CreativeColor | null; gradient: Gradient | null }
  /** The swatch the selection is painted with, when it is one. */
  activeId?: string | null
  onApply: (swatch: Swatch) => void
  readOnly?: boolean
  /**
   * The document's color management (26.11), for the picker a swatch opens:
   * a CMYK swatch is read through the document's profile, as every other
   * picker reads its color — without it, there is nothing to show of one.
   */
  manager?: ColorPickerDialogProps['manager']
  /** The document's patterns, as swatches (36.24); an environment without patterns has none. */
  patterns?: readonly PatternSwatch[]
  /** Make a pattern from the selection, where the environment can. */
  onNewPattern?: () => void
  /** Paint with nothing: the None swatch (36.24). */
  onNone?: () => void
  /** The selection paints nothing. */
  noneActive?: boolean
}

export function SwatchesPanel({ palettes, projectId, documentId, current, activeId, onApply, readOnly, manager, patterns, onNewPattern, onNone, noneActive }: SwatchesPanelProps) {
  const t = useI18n()
  const pt = paintText(t)
  const sw = pt.swatches
  const id = useId()
  const palette = usePalette(palettes, projectId)
  const [selected, setSelected] = useState<string | null>(null)
  const [nameDraft, setNameDraft] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  // a swatch double-clicked is edited in the picker (26.16): a project swatch changes everywhere it is used
  const [editing, setEditing] = useState<Swatch | null>(null)
  const [show, setShow] = useRemembered<SwatchShow>(SHOW_KEY, SHOWS, 'all')
  const [view, setView] = useRemembered<SwatchView>(VIEW_KEY, VIEWS, 'small')
  const file = useRef<HTMLInputElement>(null)
  const local = documentId ? (palette.local[documentId] ?? []) : []
  const all = [...palette.global, ...local]
  const chosen = all.find((s) => s.id === selected) ?? null
  const update = (change: (p: Palette) => Palette) => palettes.update(projectId, change)
  const kindWord = (kind: Kind) => sw.kindWords[kind]

  const add = (scope: 'global' | 'local') => {
    const color = current.gradient?.stops[0]?.color ?? current.color
    if (!color) return
    const swatch: Swatch = {
      id: nid('sw'),
      name: sw.defaultName(all.length + 1),
      scope,
      color,
      ...(current.gradient ? { gradient: current.gradient } : {}),
    }
    update((p) => addSwatch(p, swatch, documentId ?? undefined))
    setSelected(swatch.id)
  }

  /** A library the person owns, read from its .ase file (26.11): spot colours come in as spot inks. */
  const importLibrary = async (f: File) => {
    const read = readAse(await fileBytes(f))
    if (!read.ok) {
      setMessage(sw.importRefused)
      return
    }
    const scope: 'global' | 'local' = documentId ? 'local' : 'global'
    const spotNames = new Set(all.filter((s) => s.spot).map((s) => s.name))
    let added = 0
    let spots = 0
    update((p) => {
      let next = p
      for (const c of read.colors) {
        const spot = c.type === 'spot' && !spotNames.has(c.name)
        if (spot) {
          spotNames.add(c.name)
          spots++
        }
        added++
        next = addSwatch(next, { id: nid('sw'), name: c.name || sw.defaultName(all.length + added), scope, color: c.color, ...(c.group ? { group: c.group } : {}), ...(spot ? { spot: true } : {}) }, documentId ?? undefined)
      }
      return next
    })
    setMessage(sw.imported(added, spots))
  }

  const chipSize = view === 'large' ? 'h-9 w-9' : 'h-5 w-5'
  const listRow = 'flex w-full items-center gap-2 rounded px-1 py-0.5 text-left text-[11px] text-ink hover:bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none'

  /** One swatch: a chip in the grids, a row with its kind in words in the list. */
  const swatchOption = (s: Swatch) => {
    const kind = kindOf(s)
    // the kind said inside the name, as a phrase: "Orange 021, spot ink"
    const name = sw.named(s.name, kindWord(kind).toLocaleLowerCase())
    const isSelected = selected === s.id
    const common = {
      role: 'option' as const,
      'aria-selected': isSelected,
      'aria-label': isSelected ? sw.selected(name) : sw.apply(name),
      title: name,
      onClick: () => {
        setSelected(s.id)
        setNameDraft(null)
        setMessage(null)
        if (!readOnly) onApply(s)
      },
      // read-only, the picker shows the swatch's values and changes nothing
      onDoubleClick: () => {
        if (!s.gradient) setEditing(s)
      },
    }
    const ring = activeId === s.id ? 'border-accent ring-1 ring-accent' : isSelected ? 'border-ink' : 'border-bord'
    if (view === 'list') {
      return (
        <button key={s.id} type="button" {...common} className={`${listRow} ${isSelected ? 'bg-panel2' : ''}`}>
          <span className={`relative h-4 w-4 flex-none rounded-sm border ${ring}`} style={{ background: swatchCss(s) }}>
            <KindMark kind={kind} />
          </span>
          <span className="min-w-0 flex-1 truncate">{s.name}</span>
          <span className="flex-none text-[10px] text-muted">{kindWord(kind)}</span>
        </button>
      )
    }
    return (
      <button key={s.id} type="button" {...common} className={`relative ${chipSize} flex-none rounded border focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${ring}`} style={{ background: swatchCss(s) }}>
        <KindMark kind={kind} />
      </button>
    )
  }

  const patternOption = (p: PatternSwatch) => {
    const name = sw.named(p.name, kindWord('pattern').toLocaleLowerCase())
    const common = {
      role: 'option' as const,
      'aria-selected': !!p.active,
      'aria-label': p.active ? sw.selected(name) : sw.apply(name),
      title: name,
      disabled: readOnly,
      onClick: () => p.apply(),
    }
    if (view === 'list') {
      return (
        <button key={p.id} type="button" {...common} className={listRow}>
          <span className="h-4 w-4 flex-none overflow-hidden rounded-sm border border-bord">{p.chip}</span>
          <span className="min-w-0 flex-1 truncate">{p.name}</span>
          <span className="flex-none text-[10px] text-muted">{kindWord('pattern')}</span>
        </button>
      )
    }
    return (
      <button key={p.id} type="button" {...common} className={`${chipSize} flex-none overflow-hidden rounded border focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${p.active ? 'border-accent ring-1 ring-accent' : 'border-bord'}`}>
        {p.chip}
      </button>
    )
  }

  const noneOption = onNone ? (
    view === 'list' ? (
      <button key="none" type="button" role="option" aria-selected={!!noneActive} aria-label={sw.apply(sw.none)} title={sw.noneHint} disabled={readOnly} className={listRow} onClick={onNone}>
        <span aria-hidden className="relative h-4 w-4 flex-none overflow-hidden rounded-sm border border-bord bg-white">
          <span className="absolute top-1/2 left-[-20%] h-[1.5px] w-[140%] -rotate-45 bg-[#e5484d]" />
        </span>
        <span className="flex-1">{sw.none}</span>
      </button>
    ) : (
      <button key="none" type="button" role="option" aria-selected={!!noneActive} aria-label={sw.apply(sw.none)} title={sw.noneHint} disabled={readOnly} className={`relative ${chipSize} flex-none overflow-hidden rounded border bg-white focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${noneActive ? 'border-accent ring-1 ring-accent' : 'border-bord'}`} onClick={onNone}>
        <span aria-hidden className="absolute top-1/2 left-[-20%] h-[1.5px] w-[140%] -rotate-45 bg-[#e5484d]" />
      </button>
    )
  ) : null

  /** A shelf, its swatches by group, narrowed by Show. */
  const shelf = (title: string, list: Swatch[], lead: ReactNode = null) => {
    const visible = list.filter((s) => shown(kindOf(s), show))
    if (!visible.length && !lead) {
      return show === 'all' ? (
        <section aria-label={title} className="flex flex-col gap-1">
          <h3 className="text-[10px] font-semibold tracking-wide text-muted uppercase">{title}</h3>
          <p className="text-[10px] text-muted">{sw.empty}</p>
        </section>
      ) : null
    }
    const groups = new Map<string, Swatch[]>()
    for (const s of visible) groups.set(s.group ?? '', [...(groups.get(s.group ?? '') ?? []), s])
    return (
      <section aria-label={title} className="flex flex-col gap-1">
        <h3 className="text-[10px] font-semibold tracking-wide text-muted uppercase">{title}</h3>
        <div className={view === 'list' ? 'flex flex-col' : 'flex flex-wrap gap-1'} role="listbox" aria-label={title}>
          {lead}
          {[...groups.entries()].map(([group, items]) =>
            group ? (
              <div key={group} role="group" aria-label={group} className={view === 'list' ? 'flex flex-col' : 'flex w-full flex-wrap items-center gap-1'}>
                <span className={`text-[10px] text-muted ${view === 'list' ? 'px-1 pt-1' : 'w-full'}`}>{group}</span>
                {items.map(swatchOption)}
              </div>
            ) : (
              items.map(swatchOption)
            ),
          )}
        </div>
      </section>
    )
  }

  const showPatterns = (show === 'all' || show === 'patterns') && patterns !== undefined
  const shelves = (
    <>
      {documentId ? shelf(sw.document, local, show === 'all' || show === 'colors' ? noneOption : null) : null}
      {shelf(sw.project, palette.global, !documentId && (show === 'all' || show === 'colors') ? noneOption : null)}
      {showPatterns ? (
        <section aria-label={sw.patterns} className="flex flex-col gap-1">
          <h3 className="text-[10px] font-semibold tracking-wide text-muted uppercase">{sw.patterns}</h3>
          {patterns!.length ? (
            <div className={view === 'list' ? 'flex flex-col' : 'flex flex-wrap gap-1'} role="listbox" aria-label={sw.patterns}>
              {patterns!.map(patternOption)}
            </div>
          ) : (
            <p className="text-[10px] text-muted">{sw.noPatterns}</p>
          )}
        </section>
      ) : null}
    </>
  )
  const nothing =
    show !== 'all' &&
    !all.some((s) => shown(kindOf(s), show)) &&
    !(show === 'patterns' && patterns !== undefined) &&
    !(show === 'colors' && onNone)

  return (
    <div className="flex flex-col gap-3">
      {editing ? (
        <ColorPickerDialog
          color={editing.color}
          label={editing.name}
          swatches={all.filter((s) => s.id !== editing.id)}
          manager={manager}
          disabled={readOnly}
          onCommit={(color) => {
            if (!readOnly) update((p) => editSwatch(p, editing.id, color))
          }}
          onClose={() => setEditing(null)}
        />
      ) : null}

      <div className="flex items-center gap-2">
        <label htmlFor={`${id}-show`} className="sr-only">
          {sw.show}
        </label>
        <select id={`${id}-show`} className={`${FIELD} flex-1`} aria-label={sw.show} value={show} onChange={(e) => setShow(e.currentTarget.value as SwatchShow)}>
          {SHOWS.map((s) => (
            <option key={s} value={s}>
              {sw.shows[s]}
            </option>
          ))}
        </select>
        <div role="radiogroup" aria-label={sw.view} className="flex items-center gap-1">
          {VIEWS.map((v) => {
            const Icon = v === 'small' ? IcViewSmallGrid : v === 'large' ? IcViewLargeGrid : IcViewList
            return (
              <button key={v} type="button" role="radio" aria-checked={view === v} aria-label={sw.views[v]} title={sw.views[v]} className={`${ICON} border ${view === v ? 'border-bord bg-panel2 text-ink' : 'border-transparent'}`} onClick={() => setView(v)}>
                <Icon size={14} />
              </button>
            )
          })}
        </div>
      </div>

      {shelves}
      {nothing ? (
        // 37.4: what Show narrowed to is empty — said as a card, with what project swatches are
        <div className="flex flex-col gap-1.5 rounded-md border border-bord bg-panel2 p-3">
          <p className="text-[11px] font-semibold text-ink">{sw.nothingShown}</p>
          <p className="text-[10px] leading-snug text-muted">{sw.projectHint}</p>
        </div>
      ) : (
        <p className="text-[10px] text-muted">{sw.projectHint}</p>
      )}

      {/* 37.4: one action a row, the panel's width */}
      <div className="flex flex-col gap-1 [&>button]:w-full">
        <button type="button" className={BUTTON} disabled={readOnly || !(current.color || current.gradient)} onClick={() => add('global')}>
          {sw.addTo(sw.project)}
        </button>
        {documentId ? (
          <button type="button" className={BUTTON} disabled={readOnly || !(current.color || current.gradient)} onClick={() => add('local')}>
            {sw.addTo(sw.document)}
          </button>
        ) : null}
        {onNewPattern ? (
          <button type="button" className={BUTTON} disabled={readOnly} onClick={onNewPattern}>
            {sw.newPattern}
          </button>
        ) : null}
        <button type="button" className={BUTTON} disabled={readOnly} title={sw.importHint} onClick={() => file.current?.click()}>
          {sw.importLibrary}
        </button>
        <input
          ref={file}
          type="file"
          accept=".ase"
          className="hidden"
          aria-label={sw.importLibrary}
          onChange={(e) => {
            const f = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (f) void importLibrary(f)
          }}
        />
      </div>
      {message ? (
        <p role="status" className="text-[10px] text-ink">
          {message}
        </p>
      ) : null}
      {chosen ? <ChosenSwatch chosen={chosen} all={all} pt={pt} readOnly={readOnly} documentId={documentId} current={current} nameDraft={nameDraft} setNameDraft={setNameDraft} setMessage={setMessage} update={update} onRemoved={() => setSelected(null)} /> : null}
    </div>
  )
}

/** The selected swatch: its name, whether it is a spot ink, and what can be done with it. */
function ChosenSwatch({
  chosen,
  all,
  pt,
  readOnly,
  documentId,
  current,
  nameDraft,
  setNameDraft,
  setMessage,
  update,
  onRemoved,
}: {
  chosen: Swatch
  all: Swatch[]
  pt: PaintCatalog
  readOnly?: boolean
  documentId: string | null
  current: { color: CreativeColor | null; gradient: Gradient | null }
  nameDraft: string | null
  setNameDraft: (v: string | null) => void
  setMessage: (v: string | null) => void
  update: (change: (p: Palette) => Palette) => void
  onRemoved: () => void
}) {
  const id = useId()
  const sw = pt.swatches
  return (
    <div className="flex flex-col gap-1.5 border-t border-bord pt-2">
      <div className="grid grid-cols-[3.5rem_1fr] items-center gap-1">
        <label htmlFor={`${id}-name`} className="text-[10px] text-muted">
          {sw.rename}
        </label>
        <input
          id={`${id}-name`}
          type="text"
          disabled={readOnly}
          className={FIELD}
          value={nameDraft ?? chosen.name}
          onChange={(e) => setNameDraft(e.currentTarget.value)}
          onBlur={() => {
            if (nameDraft !== null && nameDraft.trim()) update((p) => renameSwatch(p, chosen.id, nameDraft.trim()))
            setNameDraft(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur()
            if (e.key === 'Escape') setNameDraft(null)
          }}
        />
      </div>
      {chosen.scope === 'global' ? <p className="text-[10px] text-muted">{sw.global}</p> : null}
      {!chosen.gradient ? (
        <label className="flex items-center gap-1.5 text-[11px] text-ink" title={sw.spotHint}>
          <input
            type="checkbox"
            disabled={readOnly}
            checked={!!chosen.spot}
            onChange={(e) => {
              const on = e.currentTarget.checked
              if (on && all.some((s) => s.id !== chosen.id && s.spot && s.name === chosen.name)) {
                setMessage(sw.duplicateSpot(chosen.name))
                return
              }
              setMessage(null)
              update((p) => setSwatchSpot(p, chosen.id, on))
            }}
          />
          {sw.spot}
        </label>
      ) : null}
      <div className="flex flex-wrap gap-1">
        <button
          type="button"
          className={BUTTON}
          disabled={readOnly || !(chosen.gradient ? current.gradient : current.color)}
          onClick={() => {
            if (chosen.gradient && current.gradient) update((p) => editSwatch(p, chosen.id, current.gradient!.stops[0]?.color ?? chosen.color, current.gradient!))
            else if (current.color) update((p) => editSwatch(p, chosen.id, current.color!))
          }}
        >
          {sw.update}
        </button>
        {chosen.scope === 'local' && documentId ? (
          <button type="button" className={BUTTON} disabled={readOnly} onClick={() => update((p) => promoteSwatch(p, documentId, chosen.id))}>
            {sw.promote}
          </button>
        ) : null}
        <button
          type="button"
          className={BUTTON}
          disabled={readOnly}
          onClick={() => {
            update((p) => removeSwatch(p, chosen.id))
            onRemoved()
          }}
        >
          {sw.remove}
        </button>
      </div>
    </div>
  )
}

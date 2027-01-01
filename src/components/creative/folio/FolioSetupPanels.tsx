import { useEffect, useState } from 'react'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import { formatStoryParagraphs, formattedStories, insertVariable } from '@/lib/creative/modes/folio/editor/story'
import { createGuides, currentMaster, gridPatch, removeGuide, setGuide, setPages, setSetup, targetPages, type GridScope } from '@/lib/creative/modes/folio/editor/pages'
import { gridOf } from '@/lib/creative/modes/folio/editor/snap'
import { applyFolioPatch } from '@/lib/creative/modes/folio/model/patch'
import { MAX_PAGE, MIN_PAGE, PAGE_PRESETS } from '@/lib/creative/modes/folio/model/document'
import { formatPageNumber, pagesOf } from '@/lib/creative/modes/folio/model/spreads'
import { isPage, VAR_PAGE_COUNT, VAR_PAGE_NUMBER, VAR_SECTION_MARKER, type ColumnGrid, type PageSection, type PageSides } from '@/lib/creative/modes/folio/model/types'
import { richParagraphs } from '@/lib/creative/services/richText'
import type { GridAlign } from '@/lib/creative/services/typeStyles'
import type { SpatialUnit } from '@/lib/creative/services/rulers'
import { Action, Measure, Note, Num, optionsOf, Pair, Panel, Section, Select, Toggle, Words, Primary } from './folioFields'
import { useFolio, useFolioText } from './useFolioText'

/** What pages are ruled with and numbered by (29.1, 29.2, 29.7): margins and columns, guides, grids, the document itself and its sections. */

interface PanelProps {
  editor: FolioEditor
  readOnly: boolean
}

/** The four distances of a page's edge, named for the pages it is on. */
function Sides({ editor, value, disabled, onChange }: { editor: FolioEditor; value: PageSides; disabled: boolean; onChange: (v: PageSides) => void }) {
  const c = useFolioText().common
  const facing = editor.payload!.setup.facing
  const field = (key: keyof PageSides, label: string) => <Measure label={label} unit={editor.unit} min={0} disabled={disabled} value={value[key]} onCommit={(v) => onChange({ ...value, [key]: v })} />
  return (
    <Pair>
      {field('top', c.top)}
      {field('bottom', c.bottom)}
      {field('inside', facing ? c.inside : c.left)}
      {field('outside', facing ? c.outside : c.right)}
    </Pair>
  )
}

export function FolioMarginsPanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const text = useFolioText()
  const m = text.margins
  const master = currentMaster(editor)
  const [wanted, setScope] = useState<GridScope>('pages')
  const scope: GridScope = editor.scope.kind === 'master' ? 'master' : wanted === 'master' && !master ? 'pages' : wanted
  const [adjust, setAdjust] = useState(false)
  const [draft, setDraft] = useState<{ margins: PageSides; columns: ColumnGrid } | null>(null)
  const p = editor.payload!
  const page = editor.currentPage!
  const base = scope === 'document' ? p.setup : gridOf(editor, page)
  const grid = draft ?? { margins: base.margins, columns: base.columns }
  // the change is on the pages as it is typed, and becomes a step on Apply
  const change = (next: Partial<typeof grid>) => {
    const all = { ...grid, ...next }
    setDraft(all)
    show(all, adjust)
  }
  const show = (g: typeof grid, withLayout: boolean) => {
    const patch = gridPatch(editor, scope, g, withLayout)
    editor.setPreview(patch && applyFolioPatch(editor.payload!, patch))
  }
  const drop = () => {
    setDraft(null)
    editor.setPreview(null)
  }
  const target = `${scope}|${page.page.id}|${[...editor.pageSelection].join()}`
  useEffect(() => () => editor.setPreview(null), [editor])
  useEffect(() => {
    setDraft(null)
    editor.setPreview(null)
  }, [target, editor])
  const own = scope === 'pages' && targetPages(editor).some((id) => {
    const o = p.tree.objects[id]
    return isPage(o) && (o.domain.margins || o.domain.columns) && o.domain.masterId
  })
  const scopes = Object.entries(m.scopes).filter(([k]) => (editor.scope.kind === 'master' ? k === 'master' : k !== 'master' || master))
  return (
    <Panel>
      <Select label={m.scope} value={scope} options={scopes.map(([value, label]) => ({ value: value as GridScope, label }))} onChange={setScope} />
      <Sides editor={editor} value={grid.margins} disabled={readOnly} onChange={(margins) => change({ margins })} />
      <Pair>
        <Num label={text.common.columns} min={1} max={216} disabled={readOnly} value={grid.columns.count} onCommit={(v) => change({ columns: { ...grid.columns, count: Math.round(v) } })} />
        <Measure label={text.common.gutter} unit={editor.unit} min={0} disabled={readOnly} value={grid.columns.gutter} onCommit={(gutter) => change({ columns: { ...grid.columns, gutter } })} />
      </Pair>
      <Toggle
        label={m.adjust}
        on={adjust}
        disabled={readOnly}
        onChange={(on) => {
          setAdjust(on)
          if (draft) show(draft, on)
        }}
      />
      {own && (
        <div className="flex flex-col gap-1">
          <Note>{m.own}</Note>
          <Action label={m.follow} disabled={readOnly} onClick={() => void setPages(editor, targetPages(editor), { margins: null, columns: null }, editor.text.margins, adjust)} />
        </div>
      )}
      <div className="flex gap-2">
        <Primary
          label={text.common.apply}
          disabled={readOnly || !draft}
          onClick={() => {
            const patch = gridPatch(editor, scope, grid, adjust)
            drop()
            editor.apply(patch, editor.text.margins)
          }}
        />
        {draft && <Action label={text.canvas.dismiss} onClick={drop} />}
      </div>
    </Panel>
  )
}

export function FolioGuidesPanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const text = useFolioText()
  const g = text.guides
  const p = editor.payload!
  const view = p.setup.guides
  const set = (change: Partial<typeof view>) => void setSetup(editor, { guides: { ...view, ...change } }, editor.text.guides)
  const chosen = editor.guide
  const owner = chosen ? p.tree.objects[chosen.pageId] : undefined
  const guide = isPage(owner) ? owner.domain.guides.find((q) => q.id === chosen!.guideId) : undefined
  const change = (c: Parameters<typeof setGuide>[3]) => void setGuide(editor, chosen!.pageId, chosen!.guideId, c)
  const [make, setMake] = useState({ rows: 1, columns: 6, gutter: p.setup.columns.gutter, within: 'margins' as 'margins' | 'page', replace: false })
  return (
    <Panel>
      <Toggle label={g.visible} on={view.visible} disabled={readOnly} onChange={(visible) => set({ visible })} />
      <Toggle label={g.lock} on={view.locked} disabled={readOnly} onChange={(locked) => set({ locked })} />
      <Toggle label={g.snap} on={view.snap} disabled={readOnly} onChange={(snap) => set({ snap })} />
      <Section title={g.selected}>
        {!guide ? (
          <Note>{g.noneSelected}</Note>
        ) : (
          <>
            <Pair>
              <Measure label={g.position} unit={editor.unit} disabled={readOnly || guide.locked} value={guide.at} onCommit={(at) => change({ at })} />
              <Select label={g.direction} disabled={readOnly || guide.locked} value={guide.axis} options={[{ value: 'x', label: g.vertical }, { value: 'y', label: g.horizontal }]} onChange={(axis) => change({ axis })} />
            </Pair>
            <Toggle label={g.spread} on={guide.spread} disabled={readOnly || guide.locked} onChange={(spread) => change({ spread })} />
            <Toggle label={g.lockOne} on={guide.locked} disabled={readOnly} onChange={(locked) => change({ locked })} />
            <Action
              icon="folio.delete"
              label={g.remove}
              disabled={readOnly || guide.locked}
              onClick={() => {
                editor.guide = null
                removeGuide(editor, chosen!.pageId, chosen!.guideId)
              }}
            />
          </>
        )}
      </Section>
      <Section title={g.create}>
        <Pair>
          <Num label={g.rows} min={1} max={40} disabled={readOnly} value={make.rows} onCommit={(v) => setMake({ ...make, rows: Math.round(v) })} />
          <Num label={text.common.columns} min={1} max={40} disabled={readOnly} value={make.columns} onCommit={(v) => setMake({ ...make, columns: Math.round(v) })} />
          <Measure label={text.common.gutter} unit={editor.unit} min={0} disabled={readOnly} value={make.gutter} onCommit={(gutter) => setMake({ ...make, gutter })} />
          <Select label={g.within} disabled={readOnly} value={make.within} options={optionsOf(g.withins)} onChange={(within) => setMake({ ...make, within })} />
        </Pair>
        <Toggle label={g.replace} on={make.replace} disabled={readOnly} onChange={(replace) => setMake({ ...make, replace })} />
        <div>
          <Primary label={g.create} disabled={readOnly || (make.rows < 2 && make.columns < 2)} onClick={() => void createGuides(editor, make)} />
        </div>
      </Section>
    </Panel>
  )
}

export function FolioGridsPanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const text = useFolioText()
  const g = text.grids
  const { baseline, grid } = editor.payload!.setup
  const setBase = (c: Partial<typeof baseline>) => void setSetup(editor, { baseline: { ...baseline, ...c } }, editor.text.baseline)
  const setGrid = (c: Partial<typeof grid>) => void setSetup(editor, { grid: { ...grid, ...c } }, editor.text.documentGrid)
  const paragraphs = formattedStories(editor).flatMap((s) => richParagraphs(s.content).filter((q) => q.end >= s.from && q.start <= s.to))
  const aligned = new Set(paragraphs.map((q) => q.p?.alignToGrid ?? 'none'))
  return (
    <Panel>
      <h3 className="text-[10px] font-semibold tracking-widest text-muted uppercase">{g.baseline}</h3>
      <Toggle label={g.show} on={baseline.visible} disabled={readOnly} onChange={(visible) => setBase({ visible })} />
      <Pair>
        <Measure label={g.start} unit={editor.unit} disabled={readOnly} min={0} value={baseline.start} onCommit={(start) => setBase({ start })} />
        <Measure label={g.step} unit="pt" disabled={readOnly} min={1} value={baseline.step} onCommit={(step) => setBase({ step })} />
        <Select label={g.relativeTo} disabled={readOnly} value={baseline.relativeTo} options={optionsOf(g.relatives)} onChange={(relativeTo) => setBase({ relativeTo })} />
        <Num label={g.threshold} suffix="%" disabled={readOnly} min={5} max={4000} value={Math.round(baseline.threshold * 100)} onCommit={(v) => setBase({ threshold: v / 100 })} />
      </Pair>
      {paragraphs.length > 0 ? (
        <Select label={g.paragraph} disabled={readOnly} value={aligned.size === 1 ? [...aligned][0] : null} options={optionsOf<GridAlign>(g.aligns)} onChange={(alignToGrid) => void formatStoryParagraphs(editor, { p: { alignToGrid } })} />
      ) : (
        <Note>{g.hint}</Note>
      )}
      <Section title={g.document}>
        <Toggle label={g.show} on={grid.visible} disabled={readOnly} onChange={(visible) => setGrid({ visible })} />
        <Pair>
          <Measure label={g.spacing} unit={editor.unit} disabled={readOnly} min={1} value={grid.spacing} onCommit={(spacing) => setGrid({ spacing })} />
          <Num label={g.subdivisions} disabled={readOnly} min={1} max={100} value={grid.subdivisions} onCommit={(v) => setGrid({ subdivisions: Math.round(v) })} />
        </Pair>
      </Section>
    </Panel>
  )
}

export function FolioDocumentPanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const text = useFolioText()
  const d = text.document
  const c = text.common
  const { setup } = editor.payload!
  const [adjust, setAdjust] = useState(true)
  const landscape = setup.width > setup.height
  const [short, long] = [Math.min(setup.width, setup.height), Math.max(setup.width, setup.height)]
  const preset = PAGE_PRESETS.find((q) => Math.abs(q.width - short) < 0.5 && Math.abs(q.height - long) < 0.5)?.id ?? 'custom'
  const size = (width: number, height: number) => void setSetup(editor, { width, height }, editor.text.documentSetup, { adjust })
  return (
    <Panel>
      <Select
        label={d.preset}
        disabled={readOnly}
        value={preset}
        options={[...PAGE_PRESETS.map((q) => q.id), ...(preset === 'custom' ? ['custom'] : [])].map((id) => ({ value: id, label: d.presets[id] }))}
        onChange={(id) => {
          const q = PAGE_PRESETS.find((r) => r.id === id)
          if (q) size(landscape ? q.height : q.width, landscape ? q.width : q.height)
        }}
      />
      <Pair>
        <Measure label={c.width} unit={editor.unit} disabled={readOnly} min={MIN_PAGE} max={MAX_PAGE} value={setup.width} onCommit={(w) => size(w, setup.height)} />
        <Measure label={c.height} unit={editor.unit} disabled={readOnly} min={MIN_PAGE} max={MAX_PAGE} value={setup.height} onCommit={(h) => size(setup.width, h)} />
        <Select label={d.orientation} disabled={readOnly || setup.width === setup.height} value={landscape ? 'landscape' : 'portrait'} options={[{ value: 'portrait', label: d.portrait }, { value: 'landscape', label: d.landscape }]} onChange={(o) => size(o === 'landscape' ? long : short, o === 'landscape' ? short : long)} />
        <Select label={d.unit} value={editor.unit} options={optionsOf(d.units)} onChange={(u) => setUnit(editor, u as SpatialUnit)} />
      </Pair>
      <Toggle label={d.adjust} on={adjust} disabled={readOnly} onChange={setAdjust} />
      <Toggle label={d.facing} on={setup.facing} disabled={readOnly} onChange={(facing) => void setSetup(editor, { facing }, editor.text.documentSetup)} />
      <Pair>
        <Select label={d.binding} disabled={readOnly || !setup.facing} value={setup.binding} options={optionsOf(d.bindings)} onChange={(binding) => void setSetup(editor, { binding }, editor.text.documentSetup)} />
        <Num label={d.start} disabled={readOnly} min={1} max={999999} value={setup.startNumber} onCommit={(v) => void setSetup(editor, { startNumber: Math.round(v) }, editor.text.documentSetup)} />
      </Pair>
      <Toggle label={d.smartQuotes} on={setup.smartQuotes} disabled={readOnly} onChange={(smartQuotes) => void setSetup(editor, { smartQuotes }, editor.text.documentSetup)} />
      <Section title={d.bleed}>
        <Sides editor={editor} disabled={readOnly} value={setup.bleed} onChange={(bleed) => void setSetup(editor, { bleed }, editor.text.documentSetup)} />
      </Section>
      <Section title={d.slug}>
        <Sides editor={editor} disabled={readOnly} value={setup.slug} onChange={(slug) => void setSetup(editor, { slug }, editor.text.documentSetup)} />
      </Section>
    </Panel>
  )
}

const UNIT_KEY = 'lattice.folio.unit'

/** The unit is the reader's, not the publication's: it is kept on this machine. */
export function setUnit(editor: FolioEditor, unit: SpatialUnit): void {
  editor.unit = unit
  try {
    localStorage.setItem(UNIT_KEY, unit)
  } catch {
    // private browsing: the choice lasts as long as the tab
  }
  editor.touch()
}

export function savedUnit(known: Readonly<Record<string, string>>): SpatialUnit | null {
  try {
    const u = localStorage.getItem(UNIT_KEY)
    return u && u in known ? (u as SpatialUnit) : null
  } catch {
    return null
  }
}

const NEW_SECTION: PageSection = { name: '', prefix: '', numbering: 'decimal', start: 1, marker: '' }

export function FolioSectionsPanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const text = useFolioText()
  const s = text.sections
  const p = editor.payload!
  const sections = pagesOf(p.tree).filter((q) => q.domain.section)
  const [target] = targetPages(editor)
  const page = target ? p.tree.objects[target] : undefined
  const placed = target ? editor.layout.pages.byId.get(target) : undefined
  const section = isPage(page) ? page.domain.section : null
  const set = (next: PageSection | null) => void setPages(editor, [target], { section: next }, editor.text.section)
  const field = (change: Partial<PageSection>) => section && set({ ...section, ...change })
  return (
    <Panel>
      {isPage(page) && placed && (
        <>
          <p className="font-medium">{s.page(placed.label)}</p>
          <Toggle label={s.starts} on={!!section} disabled={readOnly} onChange={(on) => set(on ? { ...NEW_SECTION, start: placed.index === 0 ? null : 1 } : null)} />
          {section && (
            <>
              <Words label={text.common.name} disabled={readOnly} value={section.name} onCommit={(name) => field({ name })} />
              <Pair>
                <Select label={s.numbering} disabled={readOnly} value={section.numbering} options={optionsOf(s.styles)} onChange={(n) => field({ numbering: n as PageSection['numbering'] })} />
                <Words label={s.prefix} disabled={readOnly} value={section.prefix} onCommit={(prefix) => field({ prefix: prefix.slice(0, 16) })} />
              </Pair>
              <Toggle label={s.carryOn} disabled={readOnly} on={section.start === null} onChange={(on) => field({ start: on ? null : placed.number })} />
              {section.start !== null && <Num label={s.from} min={1} max={999999} disabled={readOnly} value={section.start} onCommit={(v) => field({ start: Math.round(v) })} />}
              <Words label={s.marker} disabled={readOnly} value={section.marker} onCommit={(marker) => field({ marker })} />
            </>
          )}
        </>
      )}
      <Section title={s.insert}>
        {!editor.textEdit && <Note>{s.needText}</Note>}
        <div className="flex flex-wrap gap-1">
          <Action label={text.commands.pageNumber} disabled={readOnly || !editor.textEdit} onClick={() => void insertVariable(editor, VAR_PAGE_NUMBER)} />
          <Action label={text.commands.sectionMarker} disabled={readOnly || !editor.textEdit} onClick={() => void insertVariable(editor, VAR_SECTION_MARKER)} />
          <Action label={text.commands.pageCount} disabled={readOnly || !editor.textEdit} onClick={() => void insertVariable(editor, VAR_PAGE_COUNT)} />
        </div>
      </Section>
      <Section title={s.list}>
        {!sections.length && <Note>{s.none}</Note>}
        <ul className="flex flex-col gap-0.5">
          {sections.map((q) => {
            const at = editor.layout.pages.byId.get(q.id)
            const { name, marker, numbering } = q.domain.section!
            return (
              <li key={q.id}>
                <button
                  type="button"
                  className="flex h-7 w-full cursor-pointer items-center justify-between gap-2 rounded-md px-1.5 text-left hover:bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                  onClick={() => {
                    editor.pageSelection = new Set([q.id])
                    if (editor.scope.kind === 'master') editor.editMaster(null)
                    editor.revealPage(q.id)
                  }}
                >
                  <span className="truncate">{name || marker || s.styles[numbering]}</span>
                  <span className="flex-none text-[11px] text-muted">{at?.label ?? formatPageNumber(q.domain.section!.start ?? 1, numbering)}</span>
                </button>
              </li>
            )
          })}
        </ul>
      </Section>
    </Panel>
  )
}

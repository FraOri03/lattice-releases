import { useEffect, useMemo, useRef, useState } from 'react'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import { bleedOf, engineOf } from '@/lib/creative/modes/folio/editor/output'
import { openPdfDialog, pdfGate, pdfName, pdfPresets, pdfSettings, savePdfPreset, setPdf, setPdfName, takePreset, type PdfGate } from '@/lib/creative/modes/folio/editor/pdf'
import { pagesIn, PRINT_JOB, printPage, printSheets, sourcesOf, type PrintJob } from '@/lib/creative/modes/folio/editor/printing'
import { isPicture, moveReading, readingOrder, setAlt, setRole, setStructure, structureProblems, type StructureProblem } from '@/lib/creative/modes/folio/editor/structure'
import { frameTitle } from '@/lib/creative/modes/folio/editor/describe'
import { goToText } from '@/lib/creative/modes/folio/editor/long'
import type { PdfCatalog, PdfTab } from '@/lib/creative/modes/folio/i18n/pdf'
import { fontStates, PDF_PRESETS, presetIn, presetSettings, type Paper, type PdfPreset, type PdfSettings } from '@/lib/creative/modes/folio/io/settings'
import { sheetsOf, type Sheet } from '@/lib/creative/modes/folio/io/sheets'
import { headingLevel } from '@/lib/creative/modes/folio/model/structure'
import type { PlacedPage } from '@/lib/creative/modes/folio/model/spreads'
import { exportPresets } from '@/lib/creative/services/exportPresets'
import { formatInUnit } from '@/lib/creative/services/measure'
import { useProjectRecord } from '../paint/SwatchesPanel'
import { Action, Measure, Note, Num, optionsOf, Pair, Panel, Primary, Section, Select, Toggle, Words } from './folioFields'
import { List, Row, type PanelProps } from './FolioLongPanels'
import { PageThumb } from './PageThumb'
import { useFolio, useFolioText } from './useFolioText'

/** What a publication leaves the app as (29.13): the file, the sheets, the paper, and what it says to who does not see it. */

const named = <T extends string>(words: { label: string } & Record<T, string>, keys: readonly T[]) => keys.map((value) => ({ value, label: words[value] }))

/** One of the settings, by hand. */
const use = (editor: FolioEditor) => {
  const s = pdfSettings(editor)
  return { s, set: (change: Partial<PdfSettings>) => setPdf(editor, change) }
}

/* ------------------------------ parts, in a panel and in the dialogue ------------------------------ */

export function PresetChoice({ editor, readOnly }: PanelProps) {
  const w = useFolioText().pdf
  const { s } = use(editor)
  const list = pdfPresets(useProjectRecord(exportPresets, editor.projectId))
  const [saving, setSaving] = useState(false)
  const own = presetIn(s)
  const plain = JSON.stringify({ ...s, pages: '' })
  const shared = list.find((p) => JSON.stringify({ ...presetSettings('x4'), ...p.options, pages: '' }) === plain)
  const value = own ?? (shared ? `=${shared.id}` : 'custom')
  return (
    <>
      <Select
        label={w.preset}
        value={value}
        options={[...optionsOf(w.presets), ...list.map((p) => ({ value: `=${p.id}`, label: p.name })), ...(value === 'custom' ? [{ value: 'custom', label: w.custom }] : [])]}
        onChange={(id) => {
          const preset = list.find((p) => `=${p.id}` === id)
          if (preset) takePreset(editor, preset)
          else if (id in PDF_PRESETS) takePreset(editor, { options: { ...presetSettings(id as PdfPreset) } })
        }}
      />
      {!readOnly && (saving ? <Words label={w.presetName} value="" onCommit={(name) => (name.trim() && savePdfPreset(editor, name), setSaving(false))} /> : value === 'custom' && <Action label={w.save} onClick={() => setSaving(true)} />)}
      {!readOnly && !own && shared && <Action icon="folio.delete" label={w.remove} onClick={() => exportPresets.remove(editor.projectId, shared.id)} />}
    </>
  )
}

export function PagesField({ editor, value, onCommit }: { editor: FolioEditor; value: string; onCommit: (range: string) => void }) {
  const w = useFolioText().pdf
  const known = pagesIn(editor, value)
  return (
    <>
      <Words label={w.pages} value={value} placeholder={w.allPages} onCommit={(v) => onCommit(v.trim())} />
      {!known && (
        <p role="alert" className="text-[11px] font-medium">
          {w.badPages}
        </p>
      )}
    </>
  )
}

export function GeneralPart({ editor, readOnly }: PanelProps) {
  const text = useFolioText()
  const w = text.pdf
  const { s, set } = use(editor)
  const whole = s.layout !== 'booklet' && !s.tile
  return (
    <>
      <PresetChoice editor={editor} readOnly={readOnly} />
      <Note>{w.shared}</Note>
      <Select label={w.standard.label} value={s.standard} options={named(w.standard, ['x4', 'x1a', 'x3', 'screen'])} onChange={(standard) => set({ standard })} />
      <Words label={w.fileName} value={pdfName(editor)} onCommit={(v) => setPdfName(editor, v)} />
      <PagesField editor={editor} value={s.pages} onCommit={(pages) => set({ pages })} />
      <Note>{w.pagesHint}</Note>
      <Section title={w.sheet}>
        <Select label={w.layout.label} value={s.layout} options={named(w.layout, ['pages', 'spreads', 'booklet'])} onChange={(layout) => set({ layout })} />
        {s.layout === 'booklet' && <BookletFields editor={editor} />}
        <Pair>
          <Num label={w.scale} suffix="%" value={s.scale} min={10} max={1000} onCommit={(scale) => set({ scale })} />
          <Select label={w.paper} value={s.paper} options={optionsOf<Paper | 'own'>(w.papers)} onChange={(paper) => set({ paper, ...(paper === 'own' ? { tile: false } : {}) })} />
        </Pair>
        <Toggle label={w.tile} on={s.tile} disabled={s.paper === 'own'} onChange={(tile) => set({ tile })} />
        {s.tile && <Measure label={w.overlap} unit={editor.unit} value={s.overlap} min={0} max={288} onCommit={(overlap) => set({ overlap })} />}
      </Section>
      <Section title={w.reading}>
        <Toggle label={w.options.tagged} on={s.tagged && whole} disabled={!whole} onChange={(tagged) => set({ tagged })} />
        <Toggle label={w.options.bookmarks} on={s.bookmarks && whole} disabled={!whole} onChange={(bookmarks) => set({ bookmarks })} />
        <Toggle label={w.options.links} on={s.links && s.standard === 'screen'} disabled={s.standard !== 'screen'} onChange={(links) => set({ links })} />
        <Note>{w.readingNote}</Note>
      </Section>
    </>
  )
}

function BookletFields({ editor }: { editor: FolioEditor }) {
  const b = useFolioText().pdf.booklet
  const { s, set } = use(editor)
  return (
    <>
      <Select label={b.kind} value={s.booklet} options={[{ value: 'saddle', label: b.saddle }, { value: 'perfect', label: b.perfect }]} onChange={(booklet) => set({ booklet })} />
      {s.booklet === 'perfect' && <Num label={b.signature} value={s.signature} min={4} max={128} step={4} onCommit={(n) => set({ signature: Math.max(4, Math.ceil(n / 4) * 4) })} />}
      <Pair>
        <Measure label={b.creep} unit={editor.unit} value={s.creep} min={0} max={72} onCommit={(creep) => set({ creep })} />
        <Measure label={b.gap} unit={editor.unit} value={s.gap} min={0} max={288} onCommit={(gap) => set({ gap })} />
      </Pair>
    </>
  )
}

export function ImagesPart({ editor }: { editor: FolioEditor }) {
  const w = useFolioText().pdf
  const { s, set } = use(editor)
  const p = editor.payload!
  const fonts = useMemo(() => fontStates(p), [p])
  return (
    <>
      <Section title={w.colour}>
        <Pair>
          <Num label={w.to} suffix="ppi" value={s.ppi} min={36} max={2400} onCommit={(ppi) => set({ ppi, over: Math.max(ppi, s.over) })} />
          <Num label={w.over} suffix="ppi" value={s.over} min={s.ppi} max={4800} onCommit={(over) => set({ over })} />
        </Pair>
        <Select label={w.compression.label} value={s.compression} options={named(w.compression, ['lossless', 'max', 'high', 'medium'])} onChange={(compression) => set({ compression })} />
      </Section>
      <Section title={w.mono}>
        <Num label={w.monoTo} suffix="ppi" value={s.monoPpi} min={72} max={4800} onCommit={(monoPpi) => set({ monoPpi })} />
        <Note>{w.imagesNote}</Note>
      </Section>
      <Section title={w.text.label}>
        <Select label={w.text.label} value={s.text} options={named(w.text, ['subset', 'live', 'outline'])} onChange={(t) => set({ text: t })} />
        <List>
          {fonts.map((f) => (
            <Row key={f.family} label={f.family} detail={[w.fontStates[f.state], f.check ? w.licence : ''].filter(Boolean).join(' · ')} warn={f.state === 'missing' || f.state === 'outline'} />
          ))}
        </List>
        <Note>{w.fontsNote}</Note>
      </Section>
    </>
  )
}

/** The facts of the file, one to a line. */
export function Facts({ of }: { of: readonly (readonly [string, string])[] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
      {of.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted">{k}</dt>
          <dd className="min-w-0 text-right break-words">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

export function SummaryPart({ editor, gate }: { editor: FolioEditor; gate: PdfGate }) {
  const text = useFolioText()
  const w = text.pdf
  const m = w.summary
  const { s } = use(editor)
  const p = editor.payload!
  const { marks, flattener } = p.print
  const page = pagesIn(editor, s.pages)
  const n = (v: number) => formatInUnit(v, editor.unit, 1)
  const first = page?.[0]
  const bleed = first ? bleedOf(p, first) : null
  const k = text.prepress.marks
  const fonts = fontStates(p)
  const flat = s.standard === 'x1a' || s.standard === 'x3' || flattener.mode === 'flat'
  const on = s.marks ? (['crop', 'registration', 'bars', 'info'] as const).filter((x) => marks[x]).map((x) => k[x]) : []
  return (
    <>
      <Facts
        of={[
          [m.document, editor.title],
          [m.pages, `${s.pages || w.allPages} · ${w.layout[s.layout]}`],
          [m.size, first ? `${n(first.width)} × ${n(first.height)} ${editor.unit}` : '—'],
          [m.output, w.standard[s.standard]],
          [m.profile, s.standard === 'screen' ? 'sRGB' : (engineOf(p).cmykProfile?.name ?? w.dialog.noProfile)],
          [m.bleed, s.bleed && bleed ? `${n(Math.max(...Object.values(bleed)))} ${editor.unit}` : m.noMarks],
          [m.marks, on.join(', ') || m.noMarks],
          ...(s.standard === 'screen' ? [] : [[m.transparency, flat ? m.flat(flattener.linePpi, flattener.tonePpi) : m.native] as const]),
          [m.images, m.imagesAt(s.ppi, s.over)],
          [m.fonts, s.text === 'outline' ? w.text.outline : m.embedded(fonts.filter((f) => f.state === 'embed' || f.state === 'whole').length, fonts.length)],
        ]}
      />
      <Section title={m.checks}>
        <p className="font-medium">{w.dialog.counted(gate.blocking.length, gate.warnings.length)}</p>
        <ul className="flex flex-col gap-1">
          {gate.blocking.slice(0, 5).map((q, i) => (
            <li key={i} className="truncate">
              {text.checks.kinds[q.kind]}
              {q.detail && <span className="text-muted"> · {q.detail}</span>}
            </li>
          ))}
        </ul>
      </Section>
      <Section title={m.changes}>
        <Changes gate={gate} w={w} />
      </Section>
    </>
  )
}

/** What the file will not have, or will have otherwise; what cannot be done first. */
export function Changes({ gate, w }: { gate: PdfGate; w: PdfCatalog }) {
  const all = [...gate.refused, ...gate.notes]
  if (!all.length) return <p>{w.summary.unchanged}</p>
  return (
    <ul className="flex flex-col gap-1.5">
      {all.map((x) => (
        <li key={x.key} className={x.blocks ? 'font-medium' : undefined}>
          {w.notes[x.key.split('.').pop()!]?.(x.count ?? 1, x.values ?? {})}
        </li>
      ))}
    </ul>
  )
}

/* ------------------------------ panels ------------------------------ */

type OpenProps = PanelProps & { onOpen: (panel: string) => void }

export function FolioPdfPanel({ editor, readOnly, onOpen }: OpenProps) {
  useFolio(editor)
  const text = useFolioText()
  const w = text.pdf
  const { s, set } = use(editor)
  const gate = pdfGate(editor)
  const go = (tab: PdfTab) => () => openPdfDialog(editor, tab)
  return (
    <Panel>
      <PresetChoice editor={editor} readOnly={readOnly} />
      <PagesField editor={editor} value={s.pages} onCommit={(pages) => set({ pages })} />
      <Select label={w.layout.label} value={s.layout} options={named(w.layout, ['pages', 'spreads', 'booklet'])} onChange={(layout) => set({ layout })} />
      <Words label={w.fileName} value={pdfName(editor)} onCommit={(v) => setPdfName(editor, v)} />
      <Section title={w.settings}>
        <Action label={`${w.tabs.images}…`} onClick={() => onOpen('folio.imagesFonts')} />
        <Action label={`${w.tabs.marks}…`} onClick={() => onOpen('folio.marks')} />
        <Action label={`${w.tabs.output}…`} onClick={() => onOpen('folio.colour')} />
        <Action label={`${w.tabs.transparency}…`} onClick={() => onOpen('folio.flattener')} />
        <Action label={`${w.tabs.summary}…`} onClick={() => onOpen('folio.summary')} />
      </Section>
      <Section title={w.tabs.checks}>
        <p>{w.dialog.counted(gate.blocking.length, gate.warnings.length)}</p>
        {gate.refused.length > 0 && <Changes gate={{ ...gate, notes: [] }} w={w} />}
        {gate.blocking.length > 0 && <Note>{w.dialog.blocked(gate.blocking.length)}</Note>}
      </Section>
      <Primary label={w.configure} onClick={go('general')} />
    </Panel>
  )
}

export function FolioImagesPanel({ editor }: PanelProps) {
  useFolio(editor)
  return (
    <Panel>
      <ImagesPart editor={editor} />
    </Panel>
  )
}

export function FolioSummaryPanel({ editor, onOpen }: OpenProps) {
  useFolio(editor)
  const m = useFolioText().pdf.summary
  return (
    <Panel>
      <SummaryPart editor={editor} gate={pdfGate(editor)} />
      <Action label={m.openChecks} onClick={() => onOpen('folio.checks')} />
      <Action label={m.collect} onClick={() => onOpen('folio.package')} />
    </Panel>
  )
}

/** The words for a picture: as many lines as they need. */
function AltField({ value, disabled, onCommit }: { value: string; disabled: boolean; onCommit: (v: string) => void }) {
  const w = useFolioText().pdf.structure
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[10px] leading-[14px] text-muted">{w.alt}</span>
      <textarea
        rows={3}
        disabled={disabled}
        placeholder={w.altHint}
        value={draft}
        className="resize-y rounded-md border border-bord bg-panel2 px-2 py-1 text-[12px] text-ink outline-none focus:border-accent disabled:opacity-50"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => draft !== value && onCommit(draft)}
      />
    </label>
  )
}

export function FolioStructurePanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const text = useFolioText()
  const w = text.pdf.structure
  const steps = text.pdf.steps13
  const [found, setFound] = useState<StructureProblem[] | null>(null)
  const p = editor.payload!
  const { structure } = p
  const page = editor.currentPage
  const items = page ? readingOrder(editor, page) : []
  const ids = [...editor.selected]
  const [one] = ids
  const role = ids.length ? (ids.every((id) => structure.roles[id] === structure.roles[one]) ? (structure.roles[one] ?? 'auto') : null) : null
  const frame = ids.length === 1 && isPicture(editor, one) ? p.tree.objects[one] : null
  const alt = frame && 'domain' in frame ? ((frame.domain as { image?: { alt: string } | null }).image?.alt ?? '') : ''
  const headings = p.styles.paragraph
  const reveal = (q: StructureProblem) => {
    if (q.at) return void goToText(editor, q.at.storyId, q.at.offset)
    if (q.frameId) editor.select([q.frameId])
    if (q.pageId) editor.revealPage(q.pageId)
  }
  return (
    <Panel>
      {ids.length ? (
        <>
          <Select label={w.role} value={role} disabled={readOnly} options={optionsOf(text.pdf.roles)} onChange={(r) => void setRole(editor, ids, r, steps.structure)} />
          {frame && (
            <>
              <AltField value={alt} disabled={readOnly || role === 'artifact'} onCommit={(v) => void setAlt(editor, one, v, steps.alt)} />
              <Toggle label={w.decorative} on={role === 'artifact'} disabled={readOnly} onChange={(on) => void setRole(editor, ids, on ? 'artifact' : 'auto', steps.structure)} />
            </>
          )}
        </>
      ) : (
        <Note>{w.none}</Note>
      )}
      {page && (
        <Section title={w.order(page.label)}>
          {!items.length && <Note>{w.empty}</Note>}
          <ol className="flex flex-col gap-0.5">
            {items.map(({ frame: f }, i) => {
              const { image } = f.domain
              const its = structure.roles[f.id]
              const label = frameTitle(editor, f)
              const kind = its ? text.pdf.roles[its] : image ? text.pdf.roles.figure : w.text
              return (
                <Row key={f.id} label={label} detail={[kind, image && its !== 'artifact' && !image.alt.trim() ? w.noAlt : w.item(i + 1)].join(' · ')} current={editor.selected.has(f.id)} onClick={() => editor.select([f.id])}>
                  <Action icon="folio.up" hideLabel label={`${w.up}: ${label}`} disabled={readOnly || i === 0} onClick={() => void moveReading(editor, page, f.id, -1, steps.structure)} />
                  <Action icon="folio.down" hideLabel label={`${w.down}: ${label}`} disabled={readOnly || i === items.length - 1} onClick={() => void moveReading(editor, page, f.id, 1, steps.structure)} />
                </Row>
              )
            })}
          </ol>
          {structure.order[page.page.id] && <Action label={w.byPlace} disabled={readOnly} onClick={() => void setStructure(editor, { order: Object.fromEntries(Object.entries(structure.order).filter(([id]) => id !== page.page.id)) }, steps.structure)} />}
        </Section>
      )}
      <Section title={w.headings}>
        {headings.map((s) => (
          <Select key={s.id} label={s.name} disabled={readOnly} value={String(headingLevel(p, s.id))} options={[0, 1, 2, 3, 4, 5, 6].map((n) => ({ value: String(n), label: w.level(n) }))} onChange={(n) => void setStructure(editor, { headings: { ...structure.headings, [s.id]: Number(n) } }, steps.structure)} />
        ))}
        <Words label={w.language} value={structure.language} placeholder={`${w.languageHint} (${editor.layout.speech.facts.locale})`} disabled={readOnly} onCommit={(v) => void setStructure(editor, { language: /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(v.trim()) ? v.trim() : '' }, steps.structure)} />
      </Section>
      <Action label={w.check} onClick={() => setFound(structureProblems(editor))} />
      {found && (
        <div role="status">
          <p>{found.length ? w.found(found.length) : w.fine}</p>
          <List>
            {found.map((q, i) => (
              <Row key={i} label={w.problems[q.kind]} detail={q.detail} side={q.page} onClick={q.pageId ? () => reveal(q) : undefined} />
            ))}
          </List>
        </div>
      )}
      <Note>{w.note}</Note>
    </Panel>
  )
}

/** A sheet, with its pages on it. */
function SheetPreview({ editor, sheet, pages, height, blank }: { editor: FolioEditor; sheet: Pick<Sheet, 'width' | 'height' | 'pages'>; pages: readonly PlacedPage[]; height: number; blank: string }) {
  const k = height / sheet.height
  return (
    <div className="relative mx-auto border border-bord bg-white" style={{ width: sheet.width * k, height }}>
      {sheet.pages.map(({ index, matrix }) => {
        const page = pages[index]
        const h = page.height * matrix[3] * k
        return (
          <div key={index} className="absolute" style={{ left: matrix[4] * k, top: matrix[5] * k }}>
            <PageThumb editor={editor} placed={page} height={h} version={editor.panelVersion()} />
            <span className="absolute inset-x-0 bottom-0.5 text-center text-[10px] text-[#444]">{page.label}</span>
          </div>
        )
      })}
      {!sheet.pages.length && <span className="sr-only">{blank}</span>}
    </div>
  )
}

export function FolioBookletPanel({ editor }: PanelProps) {
  useFolio(editor)
  const w = useFolioText().pdf
  const b = w.booklet
  const { s, set } = use(editor)
  const [at, setAt] = useState(0)
  const pages = pagesIn(editor, s.pages)
  const sheets = pages ? sheetsOf(sourcesOf(pages), { layout: 'booklet', booklet: s.booklet, signature: s.signature, creep: s.creep, gap: s.gap, rtl: editor.payload!.setup.binding === 'right' }) : []
  const papers = sheets.length ? sheets[sheets.length - 1].leaf!.sheet : 0
  const on = Math.min(Math.max(1, papers), Math.max(1, at + 1))
  const sides = sheets.filter((x) => x.leaf!.sheet === on)
  return (
    <Panel>
      <BookletFields editor={editor} />
      <PagesField editor={editor} value={s.pages} onCommit={(range) => set({ pages: range })} />
      <Toggle label={b.marks} on={s.marks && s.bleed} onChange={(v) => set({ marks: v, bleed: v })} />
      {pages && papers > 0 && (
        <>
          <p role="status">{b.counted(papers, papers * 4 - pages.length)}</p>
          {sides.map((side) => (
            <figure key={side.leaf!.side} className="flex flex-col gap-1">
              <figcaption className="text-[11px] text-muted">
                {side.leaf!.side === 'front' ? b.front(on, papers) : b.back(on)}
                <span className="sr-only">: {side.pages.map((x) => pages[x.index].label).join(', ') || b.blank}</span>
              </figcaption>
              <SheetPreview editor={editor} sheet={side} pages={pages} height={130} blank={b.blank} />
            </figure>
          ))}
          <Pair>
            <Action label={b.previous} disabled={on <= 1} onClick={() => setAt(on - 2)} />
            <Action label={b.next} disabled={on >= papers} onClick={() => setAt(on)} />
          </Pair>
        </>
      )}
      <Note>{b.note}</Note>
      <Primary
        label={b.make}
        onClick={() => {
          set({ layout: 'booklet' })
          openPdfDialog(editor, 'general')
        }}
      />
    </Panel>
  )
}

export function FolioPrintingPanel({ editor }: PanelProps) {
  useFolio(editor)
  const text = useFolioText()
  const w = text.pdf
  const c = w.printing
  const [job, setJob] = useState<PrintJob>(PRINT_JOB)
  const [state, setState] = useState<'idle' | 'failed' | number>('idle')
  const work = useRef<AbortController | null>(null)
  useEffect(() => () => work.current?.abort(), [])
  const set = (change: Partial<PrintJob>) => setJob({ ...job, ...change })
  const plan = printSheets(editor, job)
  const busy = typeof state === 'number'
  const print = async () => {
    const control = new AbortController()
    work.current = control
    setState(0)
    try {
      const page = await printPage(editor, job, control.signal, setState)
      if (page) sendToPrinter(page.html, page.free)
      setState('idle')
    } catch {
      setState(control.signal.aborted ? 'idle' : 'failed')
    }
  }
  return (
    <Panel>
      <PagesField editor={editor} value={job.pages} onCommit={(pages) => set({ pages })} />
      <Select label={c.as} value={job.layout} options={named(w.layout, ['pages', 'spreads', 'booklet'])} onChange={(layout) => set({ layout })} />
      <Select label={c.paper} value={job.paper} options={optionsOf<Paper | 'own'>(w.papers)} onChange={(paper) => set({ paper })} />
      <Toggle label={c.fit} on={job.fit && job.paper !== 'own'} disabled={job.paper === 'own'} onChange={(fit) => set({ fit })} />
      {!job.fit && <Num label={c.scale} suffix="%" value={job.scale} min={10} max={1000} disabled={job.paper === 'own'} onCommit={(scale) => set({ scale })} />}
      <Toggle label={c.blank} on={job.blank} disabled={job.layout !== 'pages'} onChange={(blank) => set({ blank })} />
      <Toggle label={c.reverse} on={job.reverse} onChange={(reverse) => set({ reverse })} />
      {plan && <p>{w.pageCount(plan.sheets.length)}</p>}
      <p role="status" className="empty:hidden">
        {busy ? `${c.working} ${Math.round(state * 100)}%` : state === 'failed' ? c.failed : ''}
      </p>
      {busy ? <Action label={c.cancel} onClick={() => work.current?.abort()} /> : <Primary label={c.print} disabled={!plan?.sheets.length} onClick={() => void print()} />}
      <Note>{c.note}</Note>
    </Panel>
  )
}

/** The browser's own printing, of a page nobody sees: it asks which printer. */
function sendToPrinter(html: string, free: () => void): void {
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.tabIndex = -1
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  let gone = false
  const done = () => {
    if (gone) return
    gone = true
    // Safari prints after `afterprint` is told
    setTimeout(() => (frame.remove(), free()), 1000)
  }
  frame.onload = () => {
    const win = frame.contentWindow
    if (!win) return done()
    win.addEventListener('afterprint', done, { once: true })
    // decoded first: what is not is printed blank
    void Promise.all([...win.document.images].map((i) => i.decode().catch(() => undefined))).then(() => {
      win.focus()
      win.print()
      setTimeout(done, 5 * 60_000)
    })
  }
  frame.srcdoc = html
  document.body.append(frame)
}


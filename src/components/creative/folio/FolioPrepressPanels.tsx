import { useEffect, useRef, useState } from 'react'
import type { CreativeColor } from '@/lib/creative/services/color'
import { iccProfiles, type DocumentColor } from '@/lib/creative/services/colorManagement'
import { RENDERING_INTENTS } from '@/lib/creative/services/icc'
import { projectPalettes } from '@/lib/creative/services/projectPalette'
import { projectProfiles } from '@/lib/creative/services/projectProfiles'
import { REGISTRATION } from '@/lib/creative/services/separations'
import { formatInUnit } from '@/lib/creative/services/measure'
import { colorCount, flatAreasOf, hasPress, inkUses, planOf, runPrintChecks, setDocumentColor, setInk, setMarks, setOutput, setPrint, setPrintAttributes, spots, type OutputMode } from '@/lib/creative/modes/folio/editor/output'
import { FLATTENER_PRESETS, NO_RULE, presetOf, PRINT_CHECKS, type FlattenerPreset, type InkRule } from '@/lib/creative/modes/folio/model/print'
import { SwatchesPanel, useProjectRecord } from '../paint/SwatchesPanel'
import { applyColour, colourOf, spotColour, useFolioColours } from './folioColour'
import { Action, Measure, Note, Num, optionsOf, Pair, Panel, Primary, Section, Select, Toggle, Words } from './folioFields'
import { List, type PanelProps } from './FolioLongPanels'
import { useFolio, useFolioText } from './useFolioText'

/** How a publication is printed (29.12): its colours, plates, inks, marks, and what is looked for before it goes. */

const PAPER: CreativeColor = { space: 'cmyk', components: [0, 0, 0, 0], alpha: 1 }
const K100: CreativeColor = { space: 'cmyk', components: [0, 0, 0, 1], alpha: 1 }
const REGISTER: CreativeColor = spotColour(REGISTRATION, { space: 'cmyk', components: [1, 1, 1, 1], alpha: 1 })

const Chip = ({ color }: { color: string }) => <span aria-hidden className="h-4 w-4 flex-none rounded-sm border border-bord" style={{ background: color }} />

/* ------------------------------ colour and swatches ------------------------------ */

export function FolioSwatchesPanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const w = useFolioText().prepress.swatches
  const [which, setWhich] = useState<'fill' | 'stroke'>('fill')
  const colours = useFolioColours(editor)
  const { css } = colours
  const first = editor.selection()[0]?.frame.domain
  const typing = !!editor.textEdit
  const target = typing ? 'fill' : which
  const color = first?.[target] ?? null
  const off = readOnly || (!first && !typing)
  const put = (c: CreativeColor | null) => applyColour(editor, target, c)
  const { spot } = color ?? {}
  const fixed: readonly [string, CreativeColor][] = [
    [w.paper, PAPER],
    [w.black, K100],
    [w.registration, REGISTER],
  ]
  return (
    <Panel>
      {off && !readOnly && <Note>{w.none}</Note>}
      <Select label={w.target} value={target} disabled={typing} options={[{ value: 'fill', label: w.fill }, { value: 'stroke', label: w.stroke }]} onChange={setWhich} />
      <div className="flex flex-wrap gap-1">
        {fixed.map(([label, c]) => (
          <button
            key={label}
            type="button"
            disabled={off}
            title={label}
            className="flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-bord bg-panel2 px-1.5 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            onClick={() => put(c)}
          >
            <Chip color={css(c)} />
            {label}
          </button>
        ))}
      </div>
      {spot?.name === REGISTRATION ? <Note>{w.registrationNote}</Note> : null}
      {spot && spot.name !== REGISTRATION && (
        <>
          <p>{w.ink(spot.name)}</p>
          <Num label={w.tint} suffix="%" value={Math.round(spot.tint * 100)} min={0} max={100} disabled={off} onCommit={(v) => put(spotColour(spot.name, spot.alternate, v / 100))} />
        </>
      )}
      <SwatchesPanel
        palettes={projectPalettes}
        projectId={editor.projectId}
        documentId={editor.documentId}
        current={{ color: spot ? spot.alternate : color, gradient: null }}
        readOnly={readOnly}
        manager={colours}
        onApply={(s) => !off && put(colourOf(s))}
        onNone={() => !off && !typing && put(null)}
        noneActive={!!first && !color}
      />
      <Note>{w.spotNote}</Note>
    </Panel>
  )
}

/* ------------------------------ separations ------------------------------ */

export function FolioSeparationsPanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const text = useFolioText()
  const w = text.prepress.preview
  const { css } = useFolioColours(editor)
  const p = editor.payload!
  const { output } = editor
  const { inks } = planOf(p, editor)
  const { print } = p
  const page = editor.currentPage
  const ink = page && editor.pageInk.get(page.page.id)
  const on = output.mode !== 'off'
  const names: Record<string, string> = text.prepress.plateNames
  return (
    <Panel>
      <Select label={w.view} value={output.mode} options={optionsOf<OutputMode>(w.modes)} onChange={(mode) => setOutput(editor, { mode })} />
      <Section title={w.channels(inks.length)}>
        <ul className="flex flex-col gap-0.5">
          {inks.map((i) => {
            const shown = !output.hidden.includes(i.name)
            const only = () => setOutput(editor, { mode: 'separations', hidden: inks.filter((x) => x.name !== i.name).map((x) => x.name) })
            return (
              <li key={i.name} className="flex items-center gap-1.5">
                <label className="flex min-h-7 min-w-0 flex-1 cursor-pointer items-center gap-2">
                  <input type="checkbox" checked={shown} onChange={() => setOutput(editor, { mode: 'separations', hidden: shown ? [...output.hidden, i.name] : output.hidden.filter((n) => n !== i.name) })} />
                  <Chip color={css(i.appearance)} />
                  <span className="truncate">{names[i.name] ?? i.name}</span>
                  <span className="ml-auto flex-none text-[10px] text-muted">{i.kind === 'spot' ? w.spot : w.process}</span>
                </label>
                <Action icon="folio.look" label={w.only(names[i.name] ?? i.name)} hideLabel onClick={only} />
              </li>
            )
          })}
        </ul>
        {output.hidden.length > 0 && <Action label={w.all} onClick={() => setOutput(editor, { hidden: [] })} />}
        <Toggle label={w.grey} on={output.grey} onChange={(grey) => setOutput(editor, { grey })} />
      </Section>
      <Section title={w.limit}>
        <Num label={w.limit} suffix="%" value={Math.round(print.limit * 100)} min={50} max={800} step={5} disabled={readOnly} onCommit={(v) => setPrint(editor, { limit: v / 100 }, text.prepress.steps.ink)} />
        <Toggle label={w.highlight} on={output.highlight} onChange={(highlight) => setOutput(editor, { highlight })} />
        {on && (
          <div role="status" className="flex flex-col gap-1">
            {ink ? (
              <>
                <p className="font-medium">{w.max(page.label, Math.round(ink.max * 100), Math.round(print.limit * 100))}</p>
                <p>{ink.overShare > 0 ? w.over(formatShare(ink.overShare)) : w.within}</p>
                {ink.reduced && <Note>{w.reduced}</Note>}
              </>
            ) : (
              <p>{w.making}</p>
            )}
          </div>
        )}
      </Section>
      {!hasPress(p) && (
        <p role="alert" className="font-medium">
          {w.approximate}
        </p>
      )}
      <Note>{w.note}</Note>
    </Panel>
  )
}

const formatShare = (v: number) => (v < 0.001 ? '< 0,1' : (v * 100).toFixed(1).replace(/\.0$/, ''))

/* ------------------------------ inks ------------------------------ */

export function FolioInksPanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const text = useFolioText()
  const w = text.prepress.inks
  const { css } = useFolioColours(editor)
  const p = editor.payload!
  const found = spots(editor)
  const plan = planOf(p, editor)
  const [name, setName] = useState<string | null>(null)
  // a change waits here, with what it does written beside it
  const [draft, setDraft] = useState<InkRule | null>(null)
  const chosen = found.find((s) => s.name === name) ?? null
  const rule = (n: string): InkRule => p.print.inks[n] ?? NO_RULE
  const now = chosen ? (draft ?? rule(chosen.name)) : null
  const how = (r: InkRule) => (r.process ? 'process' : r.alias ? `as:${r.alias}` : 'own')
  const said = (r: InkRule) => (r.process ? w.effects.process : r.alias ? w.effects.alias(r.alias) : w.effects.own)
  const toProcess = found.filter((s) => !rule(s.name).process)
  return (
    <Panel>
      <p className="font-medium">{w.plates(4, plan.inks.length - 4)}</p>
      {found.length === 0 ? (
        <Note>{w.none}</Note>
      ) : (
        <List>
          {found.map((s) => {
            const r = rule(s.name)
            return (
              <li key={s.name}>
                <button
                  type="button"
                  aria-pressed={s.name === name}
                  className={`flex min-h-7 w-full cursor-pointer items-center gap-2 rounded-md px-1.5 text-left hover:bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${s.name === name ? 'bg-panel2' : ''}`}
                  onClick={() => {
                    setName(s.name)
                    setDraft(null)
                  }}
                >
                  <Chip color={css(s.appearance)} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{s.name}</span>
                    <span className="truncate text-[10px] text-muted">{[r.process ? w.built : r.alias ? w.as(r.alias) : w.own, s.placed ? w.placed : ''].filter(Boolean).join(' · ')}</span>
                  </span>
                </button>
              </li>
            )
          })}
        </List>
      )}
      {chosen && now && (
        <Section title={chosen.name}>
          <Select
            label={w.printed}
            value={how(now)}
            disabled={readOnly}
            options={[{ value: 'own', label: w.own }, { value: 'process', label: w.toProcess }, ...found.filter((s) => s.name !== chosen.name).map((s) => ({ value: `as:${s.name}`, label: w.as(s.name) }))]}
            onChange={(v) => setDraft({ ...now, process: v === 'process', alias: v.startsWith('as:') ? v.slice(3) : null })}
          />
          <Num label={w.solidity} suffix="%" value={Math.round(now.solidity * 100)} min={0} max={100} disabled={readOnly || now.process || !!now.alias} onCommit={(v) => setDraft({ ...now, solidity: v / 100 })} />
          <Note>{w.solidityNote}</Note>
          {draft && (
            <>
              <p role="status">{w.effect(inkUses(p, chosen.name), said(draft))}</p>
              <div className="flex gap-1.5">
                <Primary
                  label={w.apply}
                  disabled={readOnly}
                  onClick={() => {
                    setInk(editor, chosen.name, draft, text.prepress.steps.ink)
                    setDraft(null)
                  }}
                />
                <Action label={text.common.cancel} onClick={() => setDraft(null)} />
              </div>
            </>
          )}
        </Section>
      )}
      {toProcess.length > 0 && (
        <>
          <Action label={w.allProcess} disabled={readOnly} onClick={() => setPrint(editor, { inks: { ...p.print.inks, ...Object.fromEntries(found.map((s) => [s.name, { ...rule(s.name), process: true, alias: null }])) } }, text.prepress.steps.ink)} />
          <Note>{w.effect(toProcess.reduce((n, s) => n + inkUses(p, s.name), 0), w.effects.process)}</Note>
        </>
      )}
      <Note>{w.trapping}</Note>
    </Panel>
  )
}

/* ------------------------------ print attributes ------------------------------ */

export function FolioAttributesPanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const text = useFolioText()
  const w = text.prepress.attributes
  const frames = editor.selection().map((l) => l.frame.domain)
  const off = readOnly || !frames.length
  const all = (of: (d: (typeof frames)[number]) => boolean) => frames.length > 0 && frames.every(of)
  const label = text.prepress.steps.attributes
  const { mode } = editor.output
  return (
    <Panel>
      {!frames.length && <Note>{w.none}</Note>}
      <Toggle label={w.fill} on={all((d) => d.overprint.fill)} disabled={off} onChange={(fill) => void setPrintAttributes(editor, { fill }, label)} />
      <Toggle label={w.stroke} on={all((d) => d.overprint.stroke)} disabled={off} onChange={(stroke) => void setPrintAttributes(editor, { stroke }, label)} />
      <Toggle label={w.nonprinting} on={all((d) => d.nonprinting)} disabled={off} onChange={(nonprinting) => void setPrintAttributes(editor, { nonprinting }, label)} />
      <Toggle label={w.preview} on={mode === 'overprint'} onChange={(on) => setOutput(editor, { mode: on ? 'overprint' : 'off' })} />
      <Toggle label={w.pureBlack} on={editor.payload!.print.pureBlack} disabled={readOnly} onChange={(pureBlack) => void setPrint(editor, { pureBlack }, label)} />
      <Note>{w.pureBlackNote}</Note>
    </Panel>
  )
}

/* ------------------------------ colour ------------------------------ */

export function FolioColourPanel({ editor, readOnly, onOpen }: PanelProps & { onOpen: (panel: string) => void }) {
  useFolio(editor)
  const text = useFolioText()
  const w = text.prepress.colour
  const profiles = useProjectRecord(projectProfiles, editor.projectId)
  const file = useRef<HTMLInputElement>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [pending, setPending] = useState<string | null>(null)
  const p = editor.payload!
  const doc = p.color
  const label = text.prepress.steps.colour
  const presses = profiles.filter((x) => x.space === 'CMYK')
  const known = presses.some((x) => x.id === doc.cmyk?.id) || !doc.cmyk ? presses : [...presses, { id: doc.cmyk.id, name: doc.cmyk.name }]
  const set = (change: Partial<DocumentColor>) => void setDocumentColor(editor, change, label)
  const take = (id: string) => {
    const q = known.find((x) => x.id === id)
    set({ cmyk: q ? { id: q.id, name: q.name } : null })
    setPending(null)
  }
  const counts = pending === null ? null : colorCount(p)
  return (
    <Panel>
      <Select label={w.blend} value={doc.mode} disabled={readOnly} options={optionsOf<DocumentColor['mode']>(w.modes)} onChange={(mode) => set({ mode })} />
      <Select label={w.cmyk} value={pending ?? doc.cmyk?.id ?? ''} disabled={readOnly} options={[{ value: '', label: w.noProfile }, ...known.map((x) => ({ value: x.id, label: x.name }))]} onChange={(id) => setPending(id === (doc.cmyk?.id ?? '') ? null : id)} />
      {counts && (
        <div className="flex flex-col gap-1.5 rounded-md border border-bord p-2">
          <p role="status">{w.effect(counts.rgb, counts.cmyk, counts.spot)}</p>
          <div className="flex gap-1.5">
            <Primary label={w.apply} onClick={() => take(pending!)} />
            <Action label={text.common.cancel} onClick={() => setPending(null)} />
          </div>
        </div>
      )}
      {doc.cmyk && !iccProfiles.has(doc.cmyk.id) && (
        <p role="alert" className="font-medium">
          {w.missing(doc.cmyk.name)}
        </p>
      )}
      <Select label={w.rgb} value={doc.rgb} disabled={readOnly} options={optionsOf<DocumentColor['rgb']>(w.spaces)} onChange={(rgb) => set({ rgb })} />
      <Select label={w.intent} value={doc.intent} disabled={readOnly} options={RENDERING_INTENTS.map((i) => ({ value: i, label: w.intents[i] }))} onChange={(intent) => set({ intent })} />
      <Toggle label={w.bpc} on={doc.bpc} disabled={readOnly} onChange={(bpc) => set({ bpc })} />
      <Action label={w.add} disabled={readOnly} onClick={() => file.current?.click()} />
      <input
        ref={file}
        type="file"
        accept=".icc,.icm,application/vnd.iccprofile"
        className="hidden"
        aria-label={w.add}
        onChange={(e) => {
          const f = e.currentTarget.files?.[0]
          e.currentTarget.value = ''
          if (f) void f.arrayBuffer().then(async (bytes) => {
            const added = await projectProfiles.add(editor.projectId, bytes, f.name)
            setMessage(added.ok ? w.added(added.profile.name) : w.refused)
          })
        }}
      />
      {message && <p role="status">{message}</p>}
      <Note>{w.addNote}</Note>
      <Action label={w.inks} onClick={() => onOpen('folio.inks')} />
      <Note>{w.output}</Note>
    </Panel>
  )
}

/* ------------------------------ transparency ------------------------------ */

export function FolioFlattenerPanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const text = useFolioText()
  const w = text.prepress.flattener
  const f = editor.payload!.print.flattener
  const label = text.prepress.steps.transparency
  const preset = presetOf(f)
  const set = (change: Partial<typeof f>) => void setPrint(editor, { flattener: { ...f, ...change } }, label)
  const page = editor.scope.kind === 'document' ? editor.currentPage : null
  const showing = editor.output.mode === 'flattened'
  return (
    <Panel>
      <Select label={w.preset} value={preset ?? 'custom'} disabled={readOnly} options={[...optionsOf<FlattenerPreset>(w.presets), ...(preset ? [] : [{ value: 'custom' as never, label: w.custom }])]} onChange={(k) => k in FLATTENER_PRESETS && set(FLATTENER_PRESETS[k as FlattenerPreset])} />
      <Pair>
        <Num label={w.line} suffix="ppi" value={f.linePpi} min={72} max={2400} step={100} disabled={readOnly || f.mode === 'live'} onCommit={(linePpi) => set({ linePpi })} />
        <Num label={w.tone} suffix="ppi" value={f.tonePpi} min={36} max={1200} step={50} disabled={readOnly || f.mode === 'live'} onCommit={(tonePpi) => set({ tonePpi })} />
      </Pair>
      <Toggle label={w.outlineText} on={f.outlineText} disabled={readOnly} onChange={(outlineText) => set({ outlineText })} />
      <Toggle label={w.outlineStrokes} on={f.outlineStrokes} disabled={readOnly} onChange={(outlineStrokes) => set({ outlineStrokes })} />
      <Toggle label={w.show} on={showing} onChange={(on) => setOutput(editor, { mode: on ? 'flattened' : 'off' })} />
      {showing && page && <p role="status">{w.areas(page.label, flatAreasOf(editor, page).length)}</p>}
      <Note>{f.mode === 'live' ? w.liveNote : w.flatNote}</Note>
    </Panel>
  )
}

/* ------------------------------ marks and bleed ------------------------------ */

export function FolioMarksPanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const text = useFolioText()
  const w = text.prepress.marks
  const { setup, print } = editor.payload!
  const { marks } = print
  const { unit } = editor
  const label = text.prepress.steps.marks
  const set = (change: Partial<typeof marks>) => void setMarks(editor, change, label)
  const bleed = marks.bleed ?? setup.bleed
  const slug = Math.max(...Object.values(setup.slug))
  return (
    <Panel>
      {(['crop', 'registration', 'bars', 'info'] as const).map((k) => (
        <Toggle key={k} label={w[k]} on={marks[k]} disabled={readOnly} onChange={(on) => set({ [k]: on })} />
      ))}
      <Pair>
        <Num label={w.weight} suffix="pt" value={marks.weight} min={0.05} max={5} step={0.05} disabled={readOnly} onCommit={(weight) => set({ weight })} />
        <Measure label={w.offset} unit={unit} value={marks.offset} min={0} max={144} disabled={readOnly} onCommit={(offset) => set({ offset })} />
      </Pair>
      <Note>{w.clear}</Note>
      <Section title={w.bleed}>
        <Toggle label={w.own} on={!marks.bleed} disabled={readOnly} onChange={(own) => set({ bleed: own ? null : { ...setup.bleed } })} />
        <Pair>
          {(['top', 'bottom', 'inside', 'outside'] as const).map((side) => (
            <Measure key={side} label={text.common[side]} unit={unit} value={bleed[side]} min={0} max={216} disabled={readOnly || !marks.bleed} onCommit={(v) => set({ bleed: { ...bleed, [side]: v } })} />
          ))}
        </Pair>
        <Toggle label={w.slug} on={marks.slug && slug > 0} disabled={readOnly || !slug} onChange={(on) => set({ slug: on })} />
        <Note>{slug ? w.slugNote(`${formatInUnit(slug, unit, 1)} ${unit}`) : w.noSlug}</Note>
      </Section>
      <Toggle label={w.preview} on={editor.output.marks} onChange={(on) => setOutput(editor, { marks: on })} />
    </Panel>
  )
}

/* ------------------------------ the print profile ------------------------------ */

export function FolioPrintProfilePanel({ editor, readOnly, onOpen }: PanelProps & { onOpen: (panel: string) => void }) {
  useFolio(editor)
  const text = useFolioText()
  const w = text.prepress.profile
  const { profile, limit } = editor.payload!.print
  const label = text.prepress.steps.profile
  const set = (change: Partial<typeof profile>) => void setPrint(editor, { profile: { ...profile, ...change } }, label)
  const { printed } = editor
  const pages = editor.layout.pages.pages.length
  const stop = useRef<AbortController | null>(null)
  useEffect(() => () => stop.current?.abort(), [])
  const running = !!printed && !printed.done
  return (
    <Panel>
      <Words label={w.name} value={profile.name} placeholder={w.unnamed} disabled={readOnly} onCommit={(name) => set({ name })} />
      <Toggle label={w.live} on={profile.live} disabled={readOnly} onChange={(live) => set({ live })} />
      <div className="flex flex-col">
        {PRINT_CHECKS.map((k) => (
          <Toggle key={k} label={w.checks[k]} on={profile.checks[k]} disabled={readOnly} onChange={(on) => set({ checks: { ...profile.checks, [k]: on } })} />
        ))}
      </div>
      <Pair>
        <Num label={w.colourPpi} suffix="ppi" value={profile.colourPpi} min={1} max={2400} step={50} disabled={readOnly || !profile.checks.colourPpi} onCommit={(colourPpi) => set({ colourPpi })} />
        <Num label={w.monoPpi} suffix="ppi" value={profile.monoPpi} min={1} max={4800} step={100} disabled={readOnly || !profile.checks.monoPpi} onCommit={(monoPpi) => set({ monoPpi })} />
        <Num label={text.prepress.preview.limit} suffix="%" value={Math.round(limit * 100)} min={50} max={800} step={5} disabled={readOnly || !profile.checks.ink} onCommit={(v) => void setPrint(editor, { limit: v / 100 }, label)} />
        <Num label={w.hairline} suffix="pt" value={profile.hairline} min={0} max={10} step={0.05} disabled={readOnly || !profile.checks.hairline} onCommit={(hairline) => set({ hairline })} />
        <Num label={w.spots} value={profile.spots} min={0} max={32} disabled={readOnly || !profile.checks.spots} onCommit={(v) => set({ spots: v })} />
      </Pair>
      <div className="flex gap-1.5">
        <Primary
          label={w.run}
          disabled={running}
          onClick={() => {
            stop.current?.abort()
            stop.current = new AbortController()
            void runPrintChecks(editor, { ink: true, signal: stop.current.signal })
          }}
        />
        {running && <Action label={text.common.cancel} onClick={() => stop.current?.abort()} />}
        {printed?.done && printed.list.length > 0 && <Action label={text.panel.checks} onClick={() => onOpen('folio.checks')} />}
      </div>
      {printed && (
        <p role="status">
          {running ? w.running(Math.min(printed.pages, pages), pages) : w.ran(printed.list.length)}
          {printed.done && printed.payload !== editor.payload && ` ${w.stale}`}
        </p>
      )}
      <Note>{w.note}</Note>
    </Panel>
  )
}


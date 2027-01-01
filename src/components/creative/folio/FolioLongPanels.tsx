import { useState, type ReactNode } from 'react'
import { nid } from '@/lib/id'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import { updateAll } from '@/lib/creative/modes/folio/editor/book'
import {
  addAnchor,
  addCondition,
  addVariable,
  applyCondition,
  conditionsOf,
  editCondition,
  editVariable,
  followRefs,
  goToField,
  goToTarget,
  goToText,
  headings,
  insertNote,
  insertRef,
  insertVariableField,
  noteRows,
  refRows,
  removeCondition,
  removeField,
  removeVariable,
  setLong,
  setRef,
  type RefChoice,
} from '@/lib/creative/modes/folio/editor/long'
import { insertVariable } from '@/lib/creative/modes/folio/editor/story'
import type { NoteNumbering, NoteRestart, NoteSettings, TextVariable } from '@/lib/creative/modes/folio/model/longTypes'
import { VAR_PAGE_COUNT, VAR_PAGE_NUMBER, VAR_SECTION_MARKER } from '@/lib/creative/modes/folio/model/types'
import { Action, Measure, Note, Num, optionsOf, Pair, Panel, Primary, Section, Select, Toggle, Words } from './folioFields'
import { useFolio, useFolioText } from './useFolioText'

/** What a long text is written with (29.11): notes, cross-references, variables, conditions. */

export interface PanelProps {
  editor: FolioEditor
  readOnly: boolean
}

/** A row of a list that leads somewhere: what it is, and beside it where or how. */
export function Row({ label, detail, side, current, warn, onClick, children }: { label: string; detail?: string; side?: string | null; current?: boolean; warn?: boolean; onClick?: () => void; children?: ReactNode }) {
  return (
    <li className="flex items-center gap-1">
      <button
        type="button"
        disabled={!onClick}
        aria-current={current || undefined}
        className={`flex min-h-7 min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 rounded-md px-1.5 py-0.5 text-left hover:bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-default ${current ? 'bg-panel2' : ''}`}
        onClick={onClick}
      >
        <span className="flex min-w-0 flex-col">
          <span className="truncate">{label}</span>
          {detail && <span className={`truncate text-[10px] ${warn ? 'font-medium text-ink' : 'text-muted'}`}>{detail}</span>}
        </span>
        {side && <span className="flex-none text-[11px] text-muted">{side}</span>}
      </button>
      {children}
    </li>
  )
}

export const List = ({ children }: { children: ReactNode }) => <ul className="flex max-h-72 flex-col gap-0.5 overflow-y-auto">{children}</ul>

export function useParagraphStyles(editor: FolioEditor, none: string): { value: string; label: string }[] {
  return [{ value: '', label: none }, ...editor.payload!.styles.paragraph.map((s) => ({ value: s.id, label: s.name }))]
}

/* ------------------------------ notes ------------------------------ */

export function FolioNotesPanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const w = useFolioText().long
  const n = w.notes
  const [kind, setKind] = useState<'footnotes' | 'endnotes'>('footnotes')
  const styles = useParagraphStyles(editor, w.none)
  const { long } = editor.payload!
  const now: NoteSettings = long[kind]
  const { footnotes: foot } = long
  const label = editor.text[kind === 'footnotes' ? 'footnote' : 'endnote']
  const set = (change: Partial<typeof foot>) => void setLong(editor, { [kind]: { ...long[kind], ...change } }, label, `${kind}:${Object.keys(change).join()}`)
  const rows = noteRows(editor)
  return (
    <Panel>
      <div className="flex flex-wrap gap-1">
        <Primary label={n.insertFoot} disabled={readOnly} onClick={() => void insertNote(editor, 'footnote')} />
        <Action label={n.insertEnd} disabled={readOnly} onClick={() => void insertNote(editor, 'endnote')} />
      </div>
      <Select label={w.menu} value={kind} options={[{ value: 'footnotes', label: n.foot }, { value: 'endnotes', label: n.end }]} onChange={setKind} />
      <Pair>
        <Select label={n.numbering} disabled={readOnly} value={now.numbering} options={optionsOf(n.styles)} onChange={(v) => set({ numbering: v as NoteNumbering })} />
        <Num label={n.start} min={1} max={9999} disabled={readOnly} value={now.start} onCommit={(v) => set({ start: Math.round(v) })} />
      </Pair>
      <Select label={n.restart} disabled={readOnly} value={now.restart} options={optionsOf(n.restarts)} onChange={(v) => set({ restart: v as NoteRestart })} />
      <Toggle label={n.raised} disabled={readOnly} on={now.raised} onChange={(raised) => set({ raised })} />
      <Select label={n.style} disabled={readOnly} value={now.style ?? ''} options={styles} onChange={(v) => set({ style: v || null })} />
      {kind === 'footnotes' && (
        <>
          <Pair>
            <Measure label={n.rule} unit={editor.unit} min={0} disabled={readOnly} value={foot.ruleLength} onCommit={(ruleLength) => set({ ruleLength })} />
            <Num label={n.weight} suffix="pt" min={0} max={20} step={0.25} disabled={readOnly} value={foot.ruleWeight} onCommit={(ruleWeight) => set({ ruleWeight })} />
          </Pair>
          <Pair>
            <Measure label={n.gap} unit={editor.unit} min={0} disabled={readOnly} value={foot.gap} onCommit={(gap) => set({ gap })} />
            <Measure label={n.between} unit={editor.unit} min={0} disabled={readOnly} value={foot.between} onCommit={(between) => set({ between })} />
          </Pair>
          <Toggle label={n.split} disabled={readOnly} on={foot.split} onChange={(split) => set({ split })} />
        </>
      )}
      <Section title={n.list}>
        {!rows.length && <Note>{n.empty}</Note>}
        <List>
          {rows.map((r) => (
            <Row key={r.id} label={`${r.number}  ${r.text}`} current={editor.textEdit?.storyId === r.id} onClick={() => void goToText(editor, r.kind === 'footnote' ? r.id : r.storyId, r.kind === 'footnote' ? 0 : r.offset)}>
              <Action icon="folio.delete" hideLabel label={`${w.remove}: ${r.number}`} disabled={readOnly} onClick={() => void removeField(editor, r.kind, r.id, label)} />
            </Row>
          ))}
        </List>
      </Section>
    </Panel>
  )
}

/* ------------------------------ references ------------------------------ */

export function FolioReferencesPanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const text = useFolioText()
  const w = text.long
  const r = w.refs
  const [kind, setKind] = useState<RefChoice['kind']>('heading')
  const [style, setStyle] = useState('')
  const [target, setTarget] = useState('')
  const [format, setFormat] = useState(r.patterns.page)
  const [name, setName] = useState('')
  const [chosen, setChosen] = useState<string | null>(null)
  const { long } = editor.payload!
  const headingStyles = useParagraphStyles(editor, r.anyStyle)
  const rows = refRows(editor)
  const on = rows.find((x) => x.id === chosen)
  const found = kind === 'heading' ? headings(editor, style || null) : []
  const targets =
    kind === 'heading'
      ? found.map((h) => ({ value: `${h.storyId}:${h.at}`, label: `${h.text.slice(0, 60)}${h.page ? ` · ${h.page}` : ''}` }))
      : kind === 'page'
        ? editor.layout.pages.pages.map((p) => ({ value: p.page.id, label: text.common.page(p.label) }))
        : Object.entries(long.anchors).flatMap(([id, a]) => (a.name ? [{ value: id, label: a.name }] : []))
  const to = targets.some((t) => t.value === target) ? target : (targets[0]?.value ?? '')
  const pattern = Object.entries(r.patterns).find(([, v]) => v === format)?.[0] ?? null
  const insert = () => {
    const at = to.lastIndexOf(':')
    const choice: RefChoice = kind === 'heading' ? { kind, storyId: to.slice(0, at), at: Number(to.slice(at + 1)) } : { kind, id: to }
    setChosen(insertRef(editor, choice, format))
  }
  return (
    <Panel>
      <Section title={r.list}>
        {!rows.length && <Note>{r.empty}</Note>}
        <List>
          {rows.map((x) => (
            <Row
              key={x.id}
              label={`${x.target || r.lost} → ${x.state === 'broken' ? '—' : x.says}`}
              detail={r.states[x.state]}
              warn={x.state !== 'current'}
              side={x.page}
              current={x.id === chosen}
              onClick={() => {
                setChosen(x.id)
                goToField(editor, 'ref', x.id)
              }}
            />
          ))}
        </List>
        {on && (
          <>
            <Words label={r.custom} disabled={readOnly} value={on.ref.format} onCommit={(v) => void setRef(editor, on.id, { format: v })} />
            <div className="flex flex-wrap gap-1">
              <Action label={r.goTarget} disabled={on.state === 'broken'} onClick={() => void goToTarget(editor, on.ref.target)} />
              <Action label={w.remove} disabled={readOnly} onClick={() => void removeField(editor, 'ref', on.id, editor.text.reference)} />
            </div>
          </>
        )}
        <Toggle label={r.auto} disabled={readOnly} on={long.autoRefs} onChange={(v) => void followRefs(editor, v)} />
        {rows.some((x) => x.state === 'stale') && <Primary label={w.update} disabled={readOnly} onClick={() => void updateAll(editor)} />}
      </Section>
      <Section title={r.insert}>
        <Select label={r.to} value={kind} options={optionsOf(r.kinds) as { value: RefChoice['kind']; label: string }[]} onChange={setKind} />
        {kind === 'heading' && <Select label={r.style} value={style} options={headingStyles} onChange={setStyle} />}
        <Select label={r.target} value={to || null} disabled={!targets.length} options={targets} onChange={setTarget} />
        <Select label={r.format} value={pattern} options={optionsOf(r.formats)} onChange={(v) => setFormat(r.patterns[v])} />
        <Words label={r.custom} value={format} onCommit={setFormat} />
        <Primary label={r.insert} disabled={readOnly || !to || !format} onClick={insert} />
      </Section>
      <Section title={r.kinds.anchor}>
        <Words label={r.anchorName} value={name} disabled={readOnly} onCommit={setName} />
        <Action
          label={r.anchor}
          disabled={readOnly || !name.trim()}
          onClick={() => {
            if (addAnchor(editor, name.trim())) setName('')
          }}
        />
      </Section>
    </Panel>
  )
}

/* ------------------------------ variables ------------------------------ */

export function FolioVariablesPanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const text = useFolioText()
  const v = text.long.vars
  const [chosen, setChosen] = useState<string | null>(null)
  const { variables } = editor.payload!.long
  const styles = useParagraphStyles(editor, text.long.none)
  const on = variables.find((x) => x.id === chosen)
  const says = (id: string) => editor.layout.speech.field({ kind: 'var', id }, () => editor.layout.words(editor.currentPage ?? undefined))?.text ?? ''
  const fresh = (type: TextVariable['type'], keep?: Pick<TextVariable, 'id' | 'name'>): TextVariable => {
    const base = keep ?? { id: nid('var'), name: v.names[type] }
    if (type === 'text') return { ...base, type, text: '' }
    if (type === 'file') return { ...base, type }
    if (type === 'date') return { ...base, type, of: 'modified', format: 'long' }
    return { ...base, type, style: editor.payload!.styles.paragraph[0]?.id ?? '', pick: 'first' }
  }
  const change = (c: Partial<TextVariable>) => on && void editVariable(editor, on.id, c)
  return (
    <Panel>
      <Section title={v.list}>
        <List>
          <Row label={text.commands.pageNumber} side={editor.currentPage?.label} onClick={readOnly || !editor.textEdit ? undefined : () => void insertVariable(editor, VAR_PAGE_NUMBER)} />
          <Row label={text.commands.sectionMarker} onClick={readOnly || !editor.textEdit ? undefined : () => void insertVariable(editor, VAR_SECTION_MARKER)} />
          <Row label={text.commands.pageCount} side={String(editor.layout.pages.pages.length)} onClick={readOnly || !editor.textEdit ? undefined : () => void insertVariable(editor, VAR_PAGE_COUNT)} />
          {variables.map((x) => (
            <Row key={x.id} label={x.name} detail={v.types[x.type]} side={says(x.id).slice(0, 24)} current={x.id === chosen} onClick={() => setChosen(x.id)} />
          ))}
        </List>
        <div className="flex flex-wrap gap-1">
          <Primary label={v.insert} disabled={readOnly || !on} onClick={() => on && void insertVariableField(editor, on.id)} />
          <Action
            label={v.add}
            disabled={readOnly}
            onClick={() => {
              const made = fresh('running')
              if (addVariable(editor, made)) setChosen(made.id)
            }}
          />
        </div>
      </Section>
      {on && (
        <Section title={on.name}>
          <Words label={text.common.name} disabled={readOnly} value={on.name} onCommit={(name) => name.trim() && change({ name: name.trim() })} />
          <Select label={v.type} disabled={readOnly} value={on.type} options={optionsOf(v.types) as { value: TextVariable['type']; label: string }[]} onChange={(type) => change(fresh(type, on))} />
          {on.type === 'text' && <Words label={v.text} disabled={readOnly} value={on.text} onCommit={(t) => change({ text: t })} />}
          {on.type === 'date' && (
            <Pair>
              <Select label={v.of} disabled={readOnly} value={on.of} options={optionsOf(v.dates) as { value: typeof on.of; label: string }[]} onChange={(of) => change({ of })} />
              <Select label={v.format} disabled={readOnly} value={on.format} options={optionsOf(v.formats) as { value: typeof on.format; label: string }[]} onChange={(format) => change({ format })} />
            </Pair>
          )}
          {on.type === 'running' && (
            <>
              <Select label={v.source} disabled={readOnly} value={on.style ?? ''} options={styles} onChange={(style) => change({ style: style || null })} />
              <Select label={v.pick} disabled={readOnly} value={on.pick} options={optionsOf(v.picks) as { value: typeof on.pick; label: string }[]} onChange={(pick) => change({ pick })} />
            </>
          )}
          <Note>{`${v.says}: ${says(on.id) || '—'}`}</Note>
          <Action label={text.long.remove} disabled={readOnly} onClick={() => void removeVariable(editor, on.id)} />
        </Section>
      )}
    </Panel>
  )
}

/* ------------------------------ conditions ------------------------------ */

export function FolioConditionsPanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const text = useFolioText()
  const w = text.long.conditions
  const { conditions, showConditions } = editor.payload!.long
  const [chosen, setChosen] = useState<string | null>(null)
  const on = conditions.find((c) => c.id === chosen)
  const applied = editor.textEdit ? conditionsOf(editor) : new Set<string>()
  const some = !!editor.textEdit && editor.textEdit.caret.anchor !== editor.textEdit.caret.focus
  return (
    <Panel>
      {!conditions.length && <Note>{w.empty}</Note>}
      <Section title={w.list}>
        <List>
          {conditions.map((c) => (
            <Row key={c.id} label={c.name} detail={c.visible ? w.visible : w.hidden} current={c.id === chosen} onClick={() => setChosen(c.id)}>
              <Action label={w.show(c.name)} icon={c.visible ? 'folio.shown' : 'folio.hidden'} hideLabel disabled={readOnly} onClick={() => void editCondition(editor, c.id, { visible: !c.visible })} />
            </Row>
          ))}
        </List>
        <Action label={w.add} disabled={readOnly} onClick={() => setChosen(addCondition(editor, w.fallback(conditions.length + 1)))} />
      </Section>
      {on && (
        <Section title={on.name}>
          <Words label={text.common.name} disabled={readOnly} value={on.name} onCommit={(name) => name.trim() && void editCondition(editor, on.id, { name: name.trim() })} />
          <Toggle label={w.visible} disabled={readOnly} on={on.visible} onChange={(visible) => void editCondition(editor, on.id, { visible })} />
          <Toggle label={w.apply} disabled={readOnly || !some} on={applied.has(on.id)} onChange={(v) => void applyCondition(editor, on.id, v)} />
          <Action
            label={text.long.remove}
            disabled={readOnly}
            onClick={() => {
              if (removeCondition(editor, on.id)) setChosen(null)
            }}
          />
        </Section>
      )}
      <Toggle label={w.indicators} disabled={readOnly} on={showConditions} onChange={(v) => void setLong(editor, { showConditions: v }, editor.text.condition)} />
    </Panel>
  )
}

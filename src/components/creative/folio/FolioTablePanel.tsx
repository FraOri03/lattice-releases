import { useRef, useState } from 'react'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import { commonValue } from '@/lib/creative/modes/folio/editor/common'
import { runFolioCommand } from '@/lib/creative/modes/folio/editor/commands'
import { applyStyle } from '@/lib/creative/modes/folio/editor/styles'
import { activeTable, clearCells, columnWidths, distribute, insertTable, merge, mergeable, resizeTable, rowHeights, setCellBorders, setCellLook, setColumn, setHeaders, setRow, setTable, setTableLook, split, splittable, type ActiveTable } from '@/lib/creative/modes/folio/editor/tables'
import { linkTable, updateTables } from '@/lib/creative/modes/folio/editor/tableSource'
import { evenSides } from '@/lib/creative/modes/folio/model/document'
import { cellsIn, HAIRLINE, MOST_COLUMNS, MOST_ROWS, parseValues, readCell, tableFrom, tableLook, type BorderSet } from '@/lib/creative/modes/folio/model/tables'
import type { TableStroke } from '@/lib/creative/modes/folio/model/tableTypes'
import { formatInUnit } from '@/lib/creative/services/measure'
import type { CreativeColor } from '@/lib/creative/services/color'
import { Action, Measure, Note, Num, optionsOf, Paint, Pair, Panel, Primary, Section, Select, Toggle, Words } from './folioFields'
import { useFolio, useFolioText } from './useFolioText'

interface Props {
  editor: FolioEditor
  readOnly: boolean
}

/** The table being worked on, its cells, and new ones (29.10), as the frame "Tabella e celle" lays it out. */
export function FolioTablePanel({ editor, readOnly }: Props) {
  useFolio(editor)
  const on = activeTable(editor)
  return (
    <Panel>
      {on && <Table editor={editor} readOnly={readOnly} on={on} />}
      <NewTable editor={editor} readOnly={readOnly} table={on} />
    </Panel>
  )
}

/** What all of them have; nothing where they differ. */
const shared = <T,>(list: readonly (T | null)[]): T | null => (list.every((x) => JSON.stringify(x) === JSON.stringify(list[0])) ? list[0] : null)

const styleOptions = (list: readonly { id: string; name: string }[], none: string) => [{ value: '', label: none }, ...list.map((s) => ({ value: s.id, label: s.name }))]

function Table({ editor, readOnly: disabled, on }: Props & { on: ActiveTable }) {
  const text = useFolioText()
  const t = text.tables
  const { unit } = editor
  const p = editor.payload!
  const { table } = on
  const all = { r0: 0, c0: 0, r1: table.rows.length - 1, c1: table.columns.length - 1 }
  const range = on.range ?? all
  const cells = cellsIn(table, range)
  const styles = { tables: p.tableStyles, cells: p.cellStyles }
  const look = tableLook(table, styles)
  const read = cells.map((c) => readCell(table, look, styles, c.row, c.column))
  const columns = table.columns.slice(range.c0, range.c1 + 1)
  const rows = table.rows.slice(range.r0, range.r1 + 1)
  const fit = commonValue(columns, (c) => c.sizing)
  const sizing = commonValue(rows, (r) => r.sizing)
  const widths = columnWidths(editor, on).slice(range.c0, range.c1 + 1)
  const heights = rowHeights(editor, on).slice(range.r0, range.r1 + 1)
  const inset = commonValue(read, (r) => (new Set(Object.values(r.insets)).size === 1 ? r.insets.top : NaN))
  return (
    <>
      <p className="font-semibold" role="status">
        {t.title(table.rows.length, table.columns.length)} <span className="font-normal text-muted">{on.range ? t.part(cells.length) : ''}</span>
      </p>
      {!on.range && <Note>{t.whole}</Note>}
      <Pair>
        <Num label={t.rows} min={1 + table.headerRows + table.footerRows} max={MOST_ROWS} disabled={disabled} value={table.rows.length} onCommit={(v) => void resizeTable(editor, Math.round(v), table.columns.length)} />
        <Num label={t.columns} min={1} max={MOST_COLUMNS} disabled={disabled} value={table.columns.length} onCommit={(v) => void resizeTable(editor, table.rows.length, Math.round(v))} />
        <Num label={t.header} min={0} max={table.rows.length - 1} disabled={disabled} value={table.headerRows} onCommit={(v) => void setHeaders(editor, v, table.footerRows)} />
        <Num label={t.footer} min={0} max={table.rows.length - 1} disabled={disabled} value={table.footerRows} onCommit={(v) => void setHeaders(editor, table.headerRows, v)} />
      </Pair>
      <Toggle label={t.repeatHeader} disabled={disabled || !table.headerRows} on={table.repeatHeader} onChange={(repeatHeader) => void setTable(editor, { repeatHeader })} />
      {table.footerRows > 0 && <Toggle label={t.repeatFooter} disabled={disabled} on={table.repeatFooter} onChange={(repeatFooter) => void setTable(editor, { repeatFooter })} />}
      <Toggle label={t.divideRows} disabled={disabled} on={!!table.divideRows} onChange={(on) => void setTable(editor, { divideRows: on || undefined })} />
      <Select label={t.tableStyle} disabled={disabled} value={table.style ?? ''} options={styleOptions(p.tableStyles, t.noStyle)} onChange={(v) => void applyStyle(editor, 'table', v || null)} />
      <Select label={t.cellStyle} disabled={disabled} value={commonValue(cells, (c) => c.cell.style ?? '')} options={styleOptions(p.cellStyles, t.noStyle)} onChange={(v) => void applyStyle(editor, 'cell', v || null)} />
      <Pair>
        <Select label={t.sizing} disabled={disabled} value={fit} options={optionsOf(t.sizings)} onChange={(v) => void setColumn(editor, { sizing: v })} />
        <Measure label={fit === 'fit' ? t.leastWidth : t.columnWidth} unit={unit} min={4} disabled={disabled} value={fit === 'fit' ? commonValue(columns, (c) => c.width) : commonValue(widths, (w) => Math.round(w * 100) / 100)} onCommit={(width) => void setColumn(editor, fit === 'fit' ? { width } : { width, sizing: 'fixed' })} />
        <Select label={t.rowSizing} disabled={disabled} value={sizing} options={optionsOf(t.rowSizings)} onChange={(v) => void setRow(editor, v === 'exact' && heights.length === 1 ? { sizing: v, height: heights[0] } : { sizing: v })} />
        <Measure label={t.rowHeight[sizing ?? 'atLeast']} unit={unit} min={2} disabled={disabled} value={commonValue(rows, (r) => r.height)} onCommit={(height) => void setRow(editor, { height })} />
        {fit === 'fit' && <Most label={`${t.sizing}: ${t.most}`} editor={editor} disabled={disabled} value={shared(columns.map((c) => c.max))} onCommit={(max) => void setColumn(editor, { max })} />}
        {sizing === 'atLeast' && <Most label={`${t.rowSizing}: ${t.most}`} editor={editor} disabled={disabled} value={shared(rows.map((r) => r.max))} onCommit={(max) => void setRow(editor, { max })} />}
        <Measure label={t.insets} unit={unit} min={0} disabled={disabled} value={inset !== null && Number.isFinite(inset) ? inset : null} onCommit={(v) => void setCellLook(editor, { insets: evenSides(v) })} />
        <Select label={t.align} disabled={disabled} value={commonValue(read, (r) => r.align)} options={optionsOf(t.aligns)} onChange={(align) => void setCellLook(editor, { align })} />
      </Pair>
      <Toggle label={t.keep} disabled={disabled} on={rows.every((r) => r.keep)} onChange={(keep) => void setRow(editor, { keep })} />
      <div className="flex flex-wrap gap-1">
        <Action label={t.merge} disabled={disabled || !mergeable(editor)} onClick={() => void merge(editor)} />
        <Action label={t.split} disabled={disabled || !splittable(editor)} onClick={() => void split(editor)} />
        <Action label={t.evenColumns} disabled={disabled || columns.length < 2} onClick={() => void distribute(editor, 'columns')} />
        <Action label={t.evenRows} disabled={disabled || rows.length < 2} onClick={() => void distribute(editor, 'rows')} />
        {(['rowAbove', 'rowBelow', 'columnBefore', 'columnAfter', 'deleteRows', 'deleteColumns', 'sortUp', 'sortDown', 'fitTable', 'fitTableFrame'] as const).map((name) => (
          <Action key={name} label={text.commands[name]} disabled={disabled || (name.startsWith('delete') && !on.range)} onClick={() => void runFolioCommand(editor, `folio.${name}`, !disabled)} />
        ))}
        {on.range && <Action icon="folio.delete" label={t.empty} disabled={disabled} onClick={() => void clearCells(editor)} />}
      </div>
      <Paint editor={editor} label={t.fill} disabled={disabled} color={shared(read.map((r) => r.fill))} onChange={(fill) => void setCellLook(editor, { fill })} />
      <Pair>
        <Select label={t.paragraph} disabled={disabled} value={commonValue(read, (r) => r.paragraph ?? '')} options={styleOptions(p.styles.paragraph, t.asText)} onChange={(v) => void setCellLook(editor, { paragraph: v || null })} />
        <Select label={t.diagonal} disabled={disabled} value={commonValue(read, (r) => r.diagonal)} options={optionsOf(t.diagonals)} onChange={(diagonal) => void setCellLook(editor, { diagonal })} />
      </Pair>
      <Borders editor={editor} disabled={disabled} />
      <Section title={t.look}>
        {(['outer', 'rowLine', 'columnLine', 'headLine'] as const).map((k) => (
          <StrokeField editor={editor} key={k} label={t[k]} disabled={disabled} stroke={look[k]} onChange={(s) => void setTableLook(editor, { [k]: s })} />
        ))}
        <Select label={t.pattern} disabled={disabled} value={look.pattern.by} options={optionsOf(t.patterns)} onChange={(by) => void setTableLook(editor, { pattern: { ...look.pattern, by } })} />
        {look.pattern.by !== 'none' && (
          <>
            <Pair>
              <Num label={t.first} min={1} max={999} disabled={disabled} value={look.pattern.first} onCommit={(v) => void setTableLook(editor, { pattern: { ...look.pattern, first: Math.round(v) } })} />
              <Num label={t.then} min={0} max={999} disabled={disabled} value={look.pattern.then} onCommit={(v) => void setTableLook(editor, { pattern: { ...look.pattern, then: Math.round(v) } })} />
              <Num label={t.skip} min={0} max={MOST_ROWS} disabled={disabled} value={look.pattern.skip} onCommit={(v) => void setTableLook(editor, { pattern: { ...look.pattern, skip: Math.round(v) } })} />
            </Pair>
            <Paint editor={editor} label={t.firstFill} disabled={disabled} color={look.pattern.firstFill} onChange={(firstFill) => void setTableLook(editor, { pattern: { ...look.pattern, firstFill } })} />
            <Paint editor={editor} label={t.thenFill} disabled={disabled} color={look.pattern.thenFill} onChange={(thenFill) => void setTableLook(editor, { pattern: { ...look.pattern, thenFill } })} />
          </>
        )}
      </Section>
      {p.cellStyles.length > 0 && (
        <Section title={t.regions}>
          {(Object.keys(t.regionNames) as (keyof typeof t.regionNames)[]).map((k) => (
            <Select key={k} label={t.regionNames[k]} disabled={disabled} value={look[k] ?? ''} options={styleOptions(p.cellStyles, t.noStyle)} onChange={(v) => void setTableLook(editor, { [k]: v || null })} />
          ))}
        </Section>
      )}
      {table.link && <Linked editor={editor} readOnly={disabled} on={on} />}
    </>
  )
}

/** A limit that may be none: empty, or a length. */
function Most({ label, editor, value, disabled, onCommit }: { label: string; editor: FolioEditor; value: number | null; disabled: boolean; onCommit: (v: number | null) => void }) {
  const t = useFolioText().tables
  return value === null ? <Words label={label} placeholder={t.mostHint} disabled={disabled} value="" onCommit={(s) => onCommit(Number.parseFloat(s.replace(',', '.')) > 0 ? parseLength(s, editor) : null)} /> : <Measure label={label} unit={editor.unit} min={0} disabled={disabled} value={value} onCommit={(v) => onCommit(v || null)} />
}

function parseLength(s: string, editor: FolioEditor): number | null {
  const one = Number.parseFloat(formatInUnit(1000, editor.unit, 6))
  const v = Number.parseFloat(s.replace(',', '.'))
  return Number.isFinite(v) && one ? (v * 1000) / one : null
}

function StrokeField({ editor, label, stroke, disabled, onChange }: { editor: FolioEditor; label: string; stroke: TableStroke | null; disabled: boolean; onChange: (s: TableStroke | null) => void }) {
  const t = useFolioText().tables
  return (
    <div role="group" aria-label={label} className="grid grid-cols-2 items-end gap-2">
      <Paint editor={editor} label={label} disabled={disabled} color={stroke?.color ?? null} onChange={(color) => onChange(color && { color, width: stroke?.width ?? HAIRLINE.width })} />
      <Num label={t.weight} suffix="pt" min={0} max={100} step={0.25} disabled={disabled} value={stroke?.width ?? 0} onCommit={(width) => onChange(width > 0 ? { color: stroke?.color ?? HAIRLINE.color, width } : null)} />
    </div>
  )
}

function Borders({ editor, disabled }: { editor: FolioEditor; disabled: boolean }) {
  const t = useFolioText().tables
  const [where, setWhere] = useState<BorderSet>('all')
  const [width, setWidth] = useState(HAIRLINE.width)
  const [color, setColor] = useState<CreativeColor>(HAIRLINE.color)
  return (
    <Section title={t.borders}>
      <Select label={t.where} disabled={disabled} value={where} options={optionsOf(t.wheres)} onChange={setWhere} />
      <Pair>
        <Num label={t.weight} suffix="pt" min={0.1} max={100} step={0.25} disabled={disabled} value={width} onCommit={setWidth} />
        <Paint editor={editor} label={t.color} disabled={disabled} color={color} onChange={(c) => c && setColor(c)} />
      </Pair>
      <div className="flex flex-wrap gap-1">
        <Action label={t.draw} disabled={disabled} onClick={() => void setCellBorders(editor, where, { color, width })} />
        <Action label={t.erase} disabled={disabled} onClick={() => void setCellBorders(editor, where, null)} />
        <Action label={t.asStyle} disabled={disabled} onClick={() => void setCellBorders(editor, where, undefined)} />
      </div>
    </Section>
  )
}

function Linked({ editor, readOnly, on }: Props & { on: ActiveTable }) {
  const t = useFolioText().tables
  const link = on.table.link!
  const sheet = editor.sheets?.list().find((s) => s.id === link.sheetId)
  const state = editor.tableSources.get(on.story.id)
  return (
    <Section title={t.sheet}>
      <Note>
        {t.linked([sheet?.title ?? t.gone, link.tab, link.range].filter(Boolean).join(' · '))}. {state && t.states[state]}
      </Note>
      <Toggle label={t.follow} disabled={readOnly} on={link.follow} onChange={(follow) => void setTable(editor, { link: { ...link, follow } })} />
      <div className="flex flex-wrap gap-1">
        <Action label={t.update} disabled={readOnly || state !== 'stale'} onClick={() => void updateTables(editor)} />
        <Action icon="folio.unlink" label={t.unlink} disabled={readOnly} onClick={() => void setTable(editor, { link: null })} />
      </div>
      <Note>{t.linkNote}</Note>
    </Section>
  )
}

function NewTable({ editor, readOnly, table }: Props & { table: ActiveTable | null }) {
  const t = useFolioText().tables
  const [size, setSize] = useState({ rows: 4, columns: 3, header: 1 })
  const file = useRef<HTMLInputElement | null>(null)
  const sheets = editor.sheets?.list() ?? []
  const [chosen, setChosen] = useState('')
  const [tab, setTab] = useState('')
  const [range, setRange] = useState('')
  const [follow, setFollow] = useState(true)
  const sheet = sheets.find((s) => s.id === chosen)
  const from = sheet && { sheetId: sheet.id, tab: sheet.tabs.includes(tab) ? tab : (sheet.tabs[0] ?? ''), range, follow }
  return (
    <>
      <Section title={t.fresh}>
        <Pair>
          <Num label={t.rows} min={1} max={MOST_ROWS} disabled={readOnly} value={size.rows} onCommit={(v) => setSize({ ...size, rows: Math.round(v) })} />
          <Num label={t.columns} min={1} max={MOST_COLUMNS} disabled={readOnly} value={size.columns} onCommit={(v) => setSize({ ...size, columns: Math.round(v) })} />
          <Num label={t.header} min={0} max={size.rows - 1} disabled={readOnly} value={Math.min(size.header, size.rows - 1)} onCommit={(v) => setSize({ ...size, header: Math.round(v) })} />
        </Pair>
        <Primary label={t.insert} disabled={readOnly} onClick={() => void insertTable(editor, size.rows, size.columns, Math.min(size.header, size.rows - 1))} />
        <Note>{t.insertNote}</Note>
      </Section>
      <Section title={t.data}>
        {sheets.length ? (
          <>
            <Select label={t.sheet} disabled={readOnly} value={chosen} options={[{ value: '', label: t.chooseSheet }, ...sheets.map((s) => ({ value: s.id, label: s.title }))]} onChange={setChosen} />
            {sheet && from && (
              <>
                <Pair>
                  <Select label={t.tab} disabled={readOnly} value={from.tab} options={sheet.tabs.map((s) => ({ value: s, label: s }))} onChange={setTab} />
                  <Words label={t.range} placeholder={t.rangeHint} disabled={readOnly} value={range} onCommit={setRange} />
                </Pair>
                <Toggle label={t.follow} disabled={readOnly} on={follow} onChange={setFollow} />
                <Action label={t.place} disabled={readOnly} onClick={() => void linkTable(editor, from, true)} />
                <Action label={t.link} disabled={readOnly || !table} onClick={() => void linkTable(editor, from, false)} />
              </>
            )}
          </>
        ) : (
          <Note>{t.noSheets}</Note>
        )}
        <Action label={t.csv} disabled={readOnly} onClick={() => file.current?.click()} />
        <Note>{t.pasteHint}</Note>
        <input
          ref={file}
          type="file"
          accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"
          className="hidden"
          aria-hidden
          tabIndex={-1}
          onChange={(e) => {
            const [f] = e.currentTarget.files ?? []
            e.currentTarget.value = ''
            if (f) void f.text().then((s) => {
              const grid = parseValues(s)
              if (!grid.some((r) => r.some(Boolean))) return editor.say('emptySheet')
              insertTable(editor, 0, 0, 0, (width) => tableFrom(grid, width, { headerRows: grid.length > 1 ? 1 : 0 }))
            })
          }}
        />
      </Section>
    </>
  )
}

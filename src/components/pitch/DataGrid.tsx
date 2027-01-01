import { useEffect, useRef, useState } from 'react'
import { editCopy } from '@/lib/i18n/pitchEditMessages'
import { useLocale } from '@/lib/i18n'

/**
 * A table's cells, or a chart's data, as a grid (after 43): one field per
 * cell instead of tab-separated text nobody can type a tab into. Rows and
 * columns are added and removed at the edges; a block pasted from a
 * spreadsheet fills the grid from the cell it lands in, growing it as
 * needed. Edits commit when focus leaves the grid, so a whole change is one
 * undo step.
 */
export function DataGrid({
  label,
  cells,
  onCommit,
  headerRow,
  headerColumn,
  numeric,
}: {
  label: string
  cells: string[][]
  onCommit: (cells: string[][]) => void
  /** the first row reads as headings */
  headerRow?: boolean
  /** the first column reads as names (a chart's series) */
  headerColumn?: boolean
  /** cells past the header row and column hold numbers */
  numeric?: boolean
}) {
  const etx = editCopy[useLocale()]
  const [draft, setDraft] = useState(() => square(cells))
  const dirty = useRef(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!dirty.current) setDraft(square(cells))
  }, [cells])
  const cols = draft[0]?.length ?? 0
  const change = (next: string[][]) => {
    dirty.current = true
    setDraft(next)
  }
  const commit = (next = draft) => {
    if (!dirty.current) return
    dirty.current = false
    onCommit(next)
  }
  const edit = (r: number, c: number, v: string) => change(draft.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)))
  const paste = (r: number, c: number, text: string) => {
    const block = text.replace(/\r/g, '').replace(/\n$/, '').split('\n').map((l) => l.split('\t'))
    if (block.length === 1 && block[0].length === 1) return false
    const rows = Math.max(draft.length, r + block.length)
    const width = Math.max(cols, c + Math.max(...block.map((b) => b.length)))
    const next = Array.from({ length: rows }, (_, i) => Array.from({ length: width }, (_, j) => draft[i]?.[j] ?? ''))
    block.forEach((line, i) => line.forEach((v, j) => (next[r + i][c + j] = v.trim())))
    change(next)
    commit(next)
    return true
  }
  const addRow = () => {
    const next = [...draft, Array.from({ length: cols }, () => '')]
    change(next)
    commit(next)
  }
  const addColumn = () => {
    const next = draft.map((row) => [...row, ''])
    change(next)
    commit(next)
  }
  const removeRow = (r: number) => {
    if (draft.length <= 1) return
    const next = draft.filter((_, i) => i !== r)
    change(next)
    commit(next)
  }
  const removeColumn = (c: number) => {
    if (cols <= 1) return
    const next = draft.map((row) => row.filter((_, j) => j !== c))
    change(next)
    commit(next)
  }
  return (
    <div className="space-y-1.5">
      <p className="text-[11px] text-muted">{label}</p>
      <div
        ref={box}
        className="max-h-72 overflow-auto rounded-lg border border-bord"
        onBlur={(e) => {
          if (!box.current?.contains(e.relatedTarget as Node | null)) commit()
        }}
      >
        <table className="w-full border-collapse text-[11.5px]" aria-label={label}>
          <thead>
            <tr>
              {Array.from({ length: cols }, (_, c) => (
                <th key={c} className="h-5 border-b border-bord bg-panel2 p-0">
                  {cols > 1 && (
                    <button className="w-full text-[10px] text-muted hover:text-ink" aria-label={etx.removeColumn(c + 1)} title={etx.removeColumn(c + 1)} onClick={() => removeColumn(c)}>
                      ×
                    </button>
                  )}
                </th>
              ))}
              <th className="w-5 border-b border-bord bg-panel2" />
            </tr>
          </thead>
          <tbody>
            {draft.map((row, r) => (
              <tr key={r}>
                {row.map((v, c) => {
                  const head = (headerRow && r === 0) || (headerColumn && c === 0)
                  return (
                    <td key={c} className="border-r border-b border-bord p-0">
                      <input
                        className={`w-full min-w-[56px] bg-transparent px-1.5 py-1 outline-none focus:bg-panel2 ${head ? 'font-semibold' : ''} ${numeric && !head ? 'text-right tabular-nums' : ''}`}
                        aria-label={etx.cell(r + 1, c + 1)}
                        inputMode={numeric && !head ? 'decimal' : undefined}
                        value={v}
                        onChange={(e) => edit(r, c, e.target.value)}
                        onPaste={(e) => {
                          if (paste(r, c, e.clipboardData.getData('text/plain'))) e.preventDefault()
                        }}
                        onKeyDown={(e) => {
                          if (e.key !== 'Enter') return
                          e.preventDefault()
                          const below = box.current?.querySelector<HTMLInputElement>(`tbody tr:nth-child(${r + 2}) td:nth-child(${c + 1}) input`)
                          if (below) below.focus()
                          else commit()
                        }}
                      />
                    </td>
                  )
                })}
                <td className="w-5 border-b border-bord bg-panel2 p-0 text-center">
                  {draft.length > 1 && (
                    <button className="text-[10px] text-muted hover:text-ink" aria-label={etx.removeRow(r + 1)} title={etx.removeRow(r + 1)} onClick={() => removeRow(r)}>
                      ×
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex gap-2">
        <button className="btn !py-0.5 text-[11px]" onClick={addRow}>
          {etx.addRow}
        </button>
        <button className="btn !py-0.5 text-[11px]" onClick={addColumn}>
          {etx.addColumn}
        </button>
      </div>
      <p className="text-[11px] text-muted">{etx.pasteHint}</p>
    </div>
  )
}

/** Every row as long as the longest, so the grid is a rectangle. */
function square(cells: string[][]): string[][] {
  const width = Math.max(1, ...cells.map((r) => r.length))
  const rows = cells.length ? cells : [['']]
  return rows.map((r) => Array.from({ length: width }, (_, j) => r[j] ?? ''))
}

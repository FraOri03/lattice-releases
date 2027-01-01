import type { Point } from '../../../object/transform'
import { homeOf } from '../model/tables'
import { batch } from '../model/patch'
import { applyFolioPatch } from '../model/patch'
import type { FolioPayload } from '../model/types'
import type { FolioEditor } from './editor'
import { hitFrame } from './frames'
import { activeTable, cellAt, columnWidths, edgeMoved, editTable, rowHeights, selectCells, tableEdgeAt, tablePatch } from './tables'
import { editText, offsetAtPoint, setCaret } from './story'

/** The pointer in a table (29.10): cells chosen by dragging over them, and columns and rows sized by the lines between them. */

const EDGE_PX = 3

/** The table worked in, when the pointer is over a frame of it. */
export function tableUnder(editor: FolioEditor, tool: string, at: Point): { frameId: string; tableId: string } | null {
  if (editor.threading || editor.loaded.length || (tool !== 'select' && tool !== 'text')) return null
  const p = editor.payload
  const hit = p && hitFrame(editor, at)
  const text = hit && editor.locate(hit.id)?.frame.domain.text
  if (!p || !hit || !text || !p.stories[text.storyId]?.table) return null
  // with the selection tool a table is a frame until one of its cells is chosen
  const working = editor.cells?.tableId ?? (editor.textEdit && homeOf(p.stories, editor.textEdit.storyId)?.table.id)
  return tool === 'text' || working === text.storyId ? { frameId: hit.id, tableId: text.storyId } : null
}

export function tableDrag(editor: FolioEditor, tool: string, p: { shift: boolean }, at: Point, canEdit: boolean, show: (change: (p: FolioPayload) => FolioPayload | null) => void): { move(p: { shift: boolean }, at: Point): void; up(p: { shift: boolean }, at: Point, moved: boolean): void } | null {
  const on = tableUnder(editor, tool, at)
  const first = on && cellAt(editor, on.frameId, at)
  if (!on || !first?.over) return null
  const edge = canEdit && !p.shift ? tableEdgeAt(editor, on.frameId, at, EDGE_PX / editor.viewport.scale) : null
  if (edge) {
    const table = editor.payload!.stories[on.tableId].table!
    const now = { story: editor.payload!.stories[on.tableId], table, frameId: on.frameId, range: null }
    const sizes = { widths: columnWidths(editor, now), heights: rowHeights(editor, now) }
    const start = cellAt(editor, on.frameId, at)!
    const by = (q: Point) => {
      const to = cellAt(editor, on.frameId, q, start.part)
      return to ? (edge.axis === 'x' ? to.x - start.x : to.y - start.y) : 0
    }
    const changed = (q: Point, keep: boolean) => edgeMoved(table, edge, by(q), sizes, keep)
    if (!activeTable(editor)) selectCells(editor, on.frameId, on.tableId, first.cell)
    return {
      move: (m, q) =>
        show((d) => {
          const patch = tablePatch(d, on.tableId, { table: changed(q, m.shift), stories: {} })
          return patch && applyFolioPatch(d, batch([patch])!)
        }),
      up: (m, q, moved) => {
        const next = moved ? changed(q, m.shift) : null
        editor.setPreview(null)
        if (next) editTable(editor, () => next, edge.axis === 'x' ? editor.text.tableColumns : editor.text.tableRows)
      },
    }
  }
  const from = p.shift ? (editor.cells?.anchor ?? activeTable(editor)?.range) : null
  const anchor = from ? ('row' in from ? from : { row: from.r0, column: from.c0 }) : { row: first.cell.row, column: first.cell.column }
  const choose = (q: Point) => {
    const c = cellAt(editor, on.frameId, q)
    if (c) selectCells(editor, on.frameId, on.tableId, anchor, { row: c.cell.row, column: c.cell.column })
  }
  if (from || !canEdit || (tool === 'select' && !editor.textEdit)) {
    choose(at)
    return { move: (_, q) => choose(q), up: () => {} }
  }
  // in the text of a cell until the pointer leaves it
  editText(editor, on.frameId, at)
  const caret = editor.textEdit?.caret.focus ?? 0
  const own = editor.textEdit?.storyId
  return {
    move: (_, q) => {
      const c = cellAt(editor, on.frameId, q)
      if (c?.cell.storyId !== own) return choose(q)
      if (!editor.textEdit) void editText(editor, on.frameId, at)
      setCaret(editor, caret, offsetAtPoint(editor, on.frameId, q))
    },
    up: () => {},
  }
}

export function tableCursor(editor: FolioEditor, tool: string, at: Point, canEdit: boolean): string | null {
  const on = tableUnder(editor, tool, at)
  const hit = on && cellAt(editor, on.frameId, at)
  if (!on || !hit?.over) return null
  const edge = canEdit ? tableEdgeAt(editor, on.frameId, at, EDGE_PX / editor.viewport.scale) : null
  return edge ? (edge.axis === 'x' ? 'col-resize' : 'row-resize') : tool === 'text' || editor.textEdit ? 'text' : 'cell'
}

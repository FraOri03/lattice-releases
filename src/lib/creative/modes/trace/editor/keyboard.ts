import { nudgeStop, removeSelectedStop } from './paintTools'
import { childrenOf } from '../../../object/tree'
import { nudgeDistance } from '../../../shell/precision'
import { pan, toDocument } from '../../../shell/viewport'
import { isEmptySelection } from '../model/selection'
import { runTraceCommand } from './commands'
import type { DrawGestures } from './draw'
import { isShapeTool } from './shapeTools'
import type { TraceEditor } from './editor'

/**
 * The canvas's own keys (26.2) — the ones that act on what has focus rather
 * than through the shared shortcut map.
 *
 * Arrows are here and not in the map because they mean two things by
 * context: with something selected they nudge it by the shared step (shift
 * for the large step), with nothing selected they pan the view. A shortcut
 * bound on the window would also fire in every list and panel. Enter, Escape
 * and Delete are here for the same reason: they belong to the canvas, not to
 * whichever button happens to have focus.
 *
 * Pure over the editor, so keyboard-only operation is tested without a GPU.
 */

export interface CanvasKey {
  key: string
  shift?: boolean
  alt?: boolean
  mod?: boolean
}

const PAN_STEP = 48

const ARROWS: Readonly<Record<string, readonly [-1 | 0 | 1, -1 | 0 | 1]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}

/**
 * Handle one key on the focused canvas. Returns true when the key was the
 * canvas's, so the caller prevents the browser's default for it.
 */
export function handleCanvasKey(
  editor: TraceEditor,
  e: CanvasKey,
  options: { readOnly: boolean; cancelGesture?: () => boolean; tool?: string; draw?: DrawGestures | null },
): boolean {
  const selected = !isEmptySelection(editor.selection)
  const dir = ARROWS[e.key]
  const penTool = options.tool === 'trace.pen' || options.tool === 'trace.curvature' ? options.tool : null
  const shapeTool = options.tool && isShapeTool(options.tool) ? options.tool : null
  if (options.tool === 'trace.gradient' && editor.gradientStop !== null && !options.readOnly && !e.alt && !e.mod) {
    // the selected gradient stop from the keyboard (26.5): left and right move
    // it along the axis, a hundredth at a time or a tenth with shift
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      nudgeStop(editor, (e.key === 'ArrowLeft' ? -1 : 1) * (e.shift ? 0.1 : 0.01))
      return true
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      removeSelectedStop(editor)
      return true
    }
  }
  if (shapeTool && !options.readOnly && !e.alt && !e.mod) {
    // shapes from the keyboard (26.4): the arrows move the point, Enter makes a
    // shape of the default size there; its numbers are then in the panel
    if (dir) {
      const d = nudgeDistance(!!e.shift)
      const from = editor.keyboardCursor ?? toDocument(editor.viewport, { x: editor.viewport.width / 2, y: editor.viewport.height / 2 })
      editor.setKeyboardCursor({ x: from.x + dir[0] * d, y: from.y + dir[1] * d })
      return true
    }
    if (e.key === 'Enter' && options.draw) {
      if (!editor.keyboardCursor) editor.setKeyboardCursor(toDocument(editor.viewport, { x: editor.viewport.width / 2, y: editor.viewport.height / 2 }))
      options.draw.shapeAtKeyboard(shapeTool)
      return true
    }
  }
  if (penTool && !options.readOnly && !e.alt && !e.mod) {
    // the Pen from the keyboard (26.3): the arrows move the pen point, Enter
    // places an anchor there, shift+Enter closes, Escape stops drawing
    if (dir) {
      const d = nudgeDistance(!!e.shift)
      const from =
        editor.keyboardCursor ??
        toDocument(editor.viewport, { x: editor.viewport.width / 2, y: editor.viewport.height / 2 })
      editor.setKeyboardCursor({ x: from.x + dir[0] * d, y: from.y + dir[1] * d })
      return true
    }
    if (e.key === 'Enter' && options.draw) {
      if (!editor.keyboardCursor) {
        editor.setKeyboardCursor(toDocument(editor.viewport, { x: editor.viewport.width / 2, y: editor.viewport.height / 2 }))
        return true
      }
      options.draw.placeAtKeyboard(penTool, !!e.shift, false)
      return true
    }
    if (e.key === 'Escape' && (editor.pen || editor.keyboardCursor)) {
      if (options.cancelGesture?.()) return true
      editor.setPen(null)
      editor.setKeyboardCursor(null)
      return true
    }
  }
  if (e.key === ',' || e.key === '.') {
    // walk the anchors of the path being edited
    if (!selected) return false
    runTraceCommand(editor, e.key === '.' ? 'trace.anchor.next' : 'trace.anchor.previous')
    return true
  }
  if (dir) {
    // alt and the modifier belong to the shortcut map (select above/below)
    if (e.alt || e.mod) return false
    if (selected && !options.readOnly) editor.nudge(dir[0], dir[1], !!e.shift)
    else {
      const step = e.shift ? PAN_STEP * 4 : PAN_STEP
      editor.setViewport(pan(editor.viewport, -dir[0] * step, -dir[1] * step))
    }
    return true
  }
  // + and − are Illustrator's Add and Delete Anchor Point tools (the shortcut
  // map's), not a zoom: the drawing zooms with Ctrl/⌘ and them, as there
  switch (e.key) {
    case 'Enter': {
      // the keyboard's double-click: enter the selected group, at its topmost child
      const payload = editor.payload
      const only = editor.selection.objects.length === 1 ? payload?.tree.objects[editor.selection.objects[0]] : null
      // a text: edit it, the caret at its end (26.8)
      if (only?.domain.type === 'trace.text' && !options.readOnly) return editor.beginTextEdit(only.id)
      // a Type tool with nothing to edit: a new text at the centre of the view
      if (payload && !only && (options.tool === 'text' || options.tool === 'trace.typeOnPath') && !options.readOnly) {
        return editor.createPointText(editor.toDocument(editor.viewport.width / 2, editor.viewport.height / 2)) !== null
      }
      if (!payload || !only || only.domain.type !== 'trace.group') return false
      const children = childrenOf(payload.tree, only.id)
      editor.setSelection({
        objects: children.length ? [children[children.length - 1].id] : [],
        parts: {},
        scope: only.id,
      })
      return true
    }
    case 'Escape': {
      if (options.cancelGesture?.()) return true
      const sel = editor.selection
      // one step back at a time: anchors, then the selection, then the group
      if (Object.keys(sel.parts).length) editor.setSelection({ ...sel, parts: {} })
      else if (sel.objects.length) editor.setSelection({ objects: [], parts: {}, scope: sel.scope })
      else if (sel.scope) runTraceCommand(editor, 'trace.select.exitGroup')
      else return false
      return true
    }
    case 'Delete':
    case 'Backspace':
      if (options.readOnly || !selected) return false
      editor.deleteSelection()
      return true
    default:
      return false
  }
}

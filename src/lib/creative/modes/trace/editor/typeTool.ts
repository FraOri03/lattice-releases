import { effectiveFlags } from '../../../object/tree'
import { applyToPoint, invert, type Point } from '../../../object/transform'
import { offsetAt } from '../../../services/richLayout'
import { plainText, wordAt } from '../../../services/richText'
import { nearestOnGeometry } from '../geometry/path'
import { textShapeIn } from '../model/text'
import { alongAt } from '../geometry/textOnPath'
import { isInstanceContent } from '../model/symbols'
import { hitTestAll, hitOutline } from '../render/hitTest'
import type { TraceEditor } from './editor'
import type { PointerInput } from './gestures'

/**
 * The Type tools on the canvas (26.8): the shared Type tool, and Trace's Type
 * on a Path.
 *
 * | gesture | Type | Type on a Path |
 * |---|---|---|
 * | click a text | the caret there; editing starts | the same |
 * | drag in the text being edited | select | select |
 * | double-click, triple-click | a word, a paragraph | the same |
 * | click empty canvas | a point text there | — |
 * | drag on empty canvas | a text area of that size | — |
 * | click a path | a point text (the path is not type) | text on that path |
 *
 * Shift-click extends the selection. Every one of them is also reachable from
 * the keyboard: Enter on a selected text edits it, and with a Type tool
 * active Enter on the canvas places a text at the centre of the view.
 */

export const TYPE_TOOLS = ['text', 'trace.typeOnPath'] as const
export type TypeToolId = (typeof TYPE_TOOLS)[number]

export function isTypeTool(id: string): id is TypeToolId {
  return (TYPE_TOOLS as readonly string[]).includes(id)
}

const DRAG_PX = 4

/** The offset in a text object nearest a document point. */
export function textOffsetAt(editor: TraceEditor, id: string, doc: Point): number {
  const payload = editor.shown
  const entry = editor.shownScene?.get(id)
  const o = payload?.tree.objects[id]
  if (!payload || !entry || !o || o.domain.type !== 'trace.text') return 0
  const inverse = invert(entry.world)
  if (!inverse) return 0
  const local = applyToPoint(inverse, doc)
  const shape = textShapeIn(payload.tree, o.domain)
  if (o.domain.kind === 'path' && shape.along && shape.layout.lines[0]) {
    return offsetAt(shape.layout, alongAt(shape.along, local), shape.layout.lines[0].baseline)
  }
  return offsetAt(shape.layout, local.x, local.y)
}

interface TypeGesture {
  kind: 'create' | 'select'
  start: Point
  startScreen: Point
  id?: string
  anchor?: number
  moved: boolean
}

export class TypeGestures {
  readOnly = false
  /** The area being drawn, in document space, for the overlay. */
  rect: { x: number; y: number; width: number; height: number } | null = null
  private gesture: TypeGesture | null = null

  constructor(readonly editor: TraceEditor) {}

  get active(): boolean {
    return this.gesture !== null
  }

  cancel(): void {
    this.gesture = null
    this.rect = null
  }

  /** The text object under a document point: the one being edited first. */
  private textAt(doc: Point): string | null {
    const payload = this.editor.payload
    const scene = this.editor.scene
    if (!payload || !scene) return null
    const hits = hitTestAll(payload, scene, doc, { scale: this.editor.viewport.scale })
    const editing = this.editor.textEdit?.id
    if (editing && hits.some((h) => h.id === editing)) return editing
    for (const h of hits) {
      const o = payload.tree.objects[h.id]
      if (o?.domain.type !== 'trace.text') continue
      const entry = scene.get(h.id)
      if (!entry || entry.locked || entry.hidden) continue
      return h.id
    }
    return null
  }

  /** A path under the point, for Type on a Path: by its outline, as the Pen finds paths. */
  private pathAt(doc: Point): string | null {
    const payload = this.editor.payload
    const scene = this.editor.scene
    if (!payload || !scene) return null
    const tolerance = 6 / Math.max(1e-9, this.editor.viewport.scale)
    for (const entry of [...scene.queryRendered({ x: doc.x - tolerance, y: doc.y - tolerance, width: tolerance * 2, height: tolerance * 2 })].reverse()) {
      const o = entry.object
      if (o.domain.type !== 'trace.path' || entry.hidden || entry.locked || isInstanceContent(o.id) || effectiveFlags(payload.tree, o.id).locked) continue
      if (!hitOutline(scene, entry, doc, { scale: this.editor.viewport.scale, edgeOnly: true })) continue
      const inverse = invert(entry.world)
      if (!inverse) continue
      const near = nearestOnGeometry(o.domain.geometry, applyToPoint(inverse, doc))
      if (near) return o.id
    }
    return null
  }

  pointer(tool: TypeToolId, input: PointerInput): boolean {
    const editor = this.editor
    if (!editor.payload || this.readOnly) return false
    const doc = editor.toDocument(input.x, input.y)
    if (input.phase === 'cancel') {
      this.cancel()
      return true
    }
    if (input.phase === 'down') {
      const hit = this.textAt(doc)
      if (hit) {
        const offset = textOffsetAt(editor, hit, doc)
        const te = editor.textEdit
        if ((input.detail ?? 1) >= 2 && te?.id === hit) {
          // a word, or with a third click the paragraph
          const o = editor.payload.tree.objects[hit]
          if (o?.domain.type === 'trace.text') {
            const text = plainText(o.domain.content)
            if ((input.detail ?? 1) >= 3) {
              const a = text.lastIndexOf('\n', offset - 1) + 1
              const b = text.indexOf('\n', offset)
              editor.setTextCaret(a, b < 0 ? text.length - 1 : b)
            } else {
              const [a, b] = wordAt(text, offset)
              editor.setTextCaret(a, b)
            }
          }
          return true
        }
        if (te?.id === hit && input.shift) editor.setTextCaret(te.anchor, offset)
        else if (te?.id === hit) editor.setTextCaret(offset)
        else editor.beginTextEdit(hit, offset)
        this.gesture = { kind: 'select', start: doc, startScreen: { x: input.x, y: input.y }, id: hit, anchor: editor.textEdit?.anchor ?? offset, moved: false }
        return true
      }
      if (tool === 'trace.typeOnPath') {
        const path = this.pathAt(doc)
        if (path) {
          editor.createPathText(path, doc)
          return true
        }
        return false
      }
      if (editor.textEdit) editor.endTextEdit()
      this.gesture = { kind: 'create', start: doc, startScreen: { x: input.x, y: input.y }, moved: false }
      return true
    }
    const g = this.gesture
    if (!g) return false
    if (input.phase === 'move') {
      if (Math.hypot(input.x - g.startScreen.x, input.y - g.startScreen.y) > DRAG_PX) g.moved = true
      if (!g.moved) return false
      if (g.kind === 'select' && g.id) {
        editor.setTextCaret(g.anchor ?? 0, textOffsetAt(editor, g.id, doc))
        return true
      }
      this.rect = {
        x: Math.min(g.start.x, doc.x),
        y: Math.min(g.start.y, doc.y),
        width: Math.abs(doc.x - g.start.x),
        height: Math.abs(doc.y - g.start.y),
      }
      return true
    }
    // up
    this.gesture = null
    this.rect = null
    if (g.kind === 'create') {
      if (g.moved) {
        editor.createAreaText({
          x: Math.min(g.start.x, doc.x),
          y: Math.min(g.start.y, doc.y),
          width: Math.abs(doc.x - g.start.x),
          height: Math.abs(doc.y - g.start.y),
        })
      } else editor.createPointText(g.start)
    }
    return true
  }
}

import { applyToPoint, invert, type Point } from '../../../object/transform'
import { effectiveFlags } from '../../../object/tree'
import { caretAt, offsetAt, type LayoutLine } from '../../../services/richLayout'
import { commonAttributes, formatParagraphs, formatRich, plainText, richLength, wordAt, type RichText, type SpanAttributes } from '../../../services/richText'
import { clampCaret, collapsed, deleteText, formatSelection, formatSelectionParagraphs, maxOffset, moveCaret, textSnippet, typeText, type Motion, type TextCaret, type TextEditResult } from '../../../services/textEdit'
import { cleanTypeStyles, EMPTY_TYPE_STYLES, type CharacterAttributes, type ParagraphAttributes, type TypeStyles } from '../../../services/typeStyles'
import { alongAt, pointAlong } from '../../trace/geometry/textOnPath'
import { transformGeometry } from '../../trace/geometry/path'
import { laidText, textMatrix, textRings } from '../computed/textEngine'
import { ringsBounds } from '../computed/vectorTiles'
import { checkText, stackTopDown } from '../model/document'
import { isShapeLayer, isTextLayer, type ForgeLayer, type ForgePayload, type TextSpec } from '../model/types'
import { addTextLayer, ENGLISH_VECTOR_WORDS, setText, type NewText, type VectorWords } from './vectorLayers'
import type { ForgeEditor } from './editor'

/**
 * Text edited on Forge's canvas (28.11): the caret in a text layer, what a key
 * does there, and what the Character and Paragraph panels change.
 *
 * Every edit of the content is the suite's (`services/textEdit.ts`,
 * `services/richText.ts`), and where a caret falls is asked of the shared
 * layout: this file only knows which layer is being edited and that each edit
 * is an undoable step of the image's history (a run of typing, one step).
 */

/** A text layer being edited: which, and where its caret is. View state: never the document's. */
export interface TextEditState extends TextCaret {
  id: string
  /** What is typed next is set in, when a panel changed it with nothing selected. */
  typing: SpanAttributes | null
}

type CharacterPatch = { [K in keyof CharacterAttributes]?: CharacterAttributes[K] | null } & { cs?: string | null }
type ParagraphPatch = { p?: Partial<ParagraphAttributes>; ps?: string | null; clearP?: boolean }

/** The text layer being edited, or null — its layer may have gone with an undo. */
export function editedText(editor: ForgeEditor): { id: string; layer: ForgeLayer; spec: TextSpec; caret: TextEditState } | null {
  const te = editor.textEdit
  const layer = te ? editor.payload?.tree.objects[te.id] : undefined
  if (!te || !layer || !isTextLayer(layer)) return null
  const spec = layer.domain.text
  return { id: te.id, layer, spec, caret: { ...te, ...clampCaret(spec.content, te) } }
}

function editable(payload: ForgePayload, layer: ForgeLayer): boolean {
  const flags = effectiveFlags(payload.tree, layer.id)
  return !flags.locked && !flags.hidden && !layer.domain.locks.pixels
}

export function beginTextEdit(editor: ForgeEditor, id: string, anchor?: number, focus?: number): boolean {
  const p = editor.payload
  const layer = p?.tree.objects[id]
  if (!p || !editor.canEdit || !isTextLayer(layer) || !editable(p, layer)) return false
  const end = maxOffset(layer.domain.text.content)
  if (editor.textEdit && editor.textEdit.id !== id) endTextEdit(editor)
  editor.textEdit = { id, ...clampCaret(layer.domain.text.content, { anchor: anchor ?? end, focus: focus ?? anchor ?? end }), typing: null }
  editor.selectLayers([id])
  return true
}

/** Stop editing. A text left empty is removed, as every editor removes an empty text. */
export function endTextEdit(editor: ForgeEditor): void {
  const edited = editedText(editor)
  if (!editor.textEdit) return
  editor.textEdit = null
  editor.breakMerge()
  if (edited && plainText(edited.spec.content) === '\n') editor.deleteLayers([edited.id])
  editor.touch()
}

export function setTextCaret(editor: ForgeEditor, anchor: number, focus: number = anchor): void {
  const edited = editedText(editor)
  if (!edited) return
  const next = clampCaret(edited.spec.content, { anchor, focus })
  if (next.anchor === edited.caret.anchor && next.focus === edited.caret.focus) return
  editor.textEdit = { id: edited.id, ...next, typing: null }
  // moving the caret ends a run of typing: the next key is a new step
  editor.breakMerge()
  editor.touch()
}

export function moveTextCaret(editor: ForgeEditor, motion: Motion, extend: boolean): void {
  const edited = editedText(editor)
  if (!edited) return
  const next = moveCaret(edited.spec.content, laidText(edited.spec), edited.caret, motion, extend)
  setTextCaret(editor, next.anchor, next.focus)
}

function edit(editor: ForgeEditor, change: (content: RichText, caret: TextCaret) => TextEditResult, words: VectorWords, merge: boolean): boolean {
  const edited = editedText(editor)
  if (!edited) return false
  const { layer, spec, caret } = edited
  const result = change(spec.content, caret)
  // a name nobody gave follows the words
  const auto = layer.name === words.textName || layer.name === snippet(spec.content)
  const ok = setText(editor, edited.id, { content: result.content }, words, merge, auto ? snippet(result.content) || words.textName : undefined)
  if (!ok) return false
  editor.textEdit = { id: edited.id, ...clampCaret(result.content, result.caret), typing: caret.typing }
  editor.touch()
  return true
}

const snippet = (content: RichText): string => textSnippet(content, 32)

export function typeInText(editor: ForgeEditor, text: string, words: VectorWords = ENGLISH_VECTOR_WORDS): boolean {
  if (!text) return false
  const typing = editor.textEdit?.typing ?? undefined
  return edit(editor, (content, caret) => typeText(content, caret, text, typing), words, true)
}

export function deleteInText(editor: ForgeEditor, dir: -1 | 1, unit: 'char' | 'word' = 'char', words: VectorWords = ENGLISH_VECTOR_WORDS): boolean {
  return edit(editor, (content, caret) => deleteText(content, caret, dir, unit), words, true)
}

/* ------------------------------------------------------------------ */
/* Formatting                                                          */
/* ------------------------------------------------------------------ */

/** The text layers a change of type applies to when none is being edited: those selected in the panel. */
export function selectedTexts(editor: ForgeEditor): { id: string; spec: TextSpec }[] {
  const p = editor.payload
  if (!p) return []
  const ids = editor.selectedLayers.size ? [...editor.selectedLayers] : p.activeLayerId ? [p.activeLayerId] : []
  return ids.flatMap((id) => {
    const l = p.tree.objects[id]
    return isTextLayer(l) && editable(p, l) ? [{ id, spec: l.domain.text }] : []
  })
}

function patched(base: SpanAttributes, change: CharacterPatch): SpanAttributes {
  const out = { ...base } as Record<string, unknown>
  for (const [k, v] of Object.entries(change)) {
    if (v === null) delete out[k]
    else if (v !== undefined) out[k] = v
  }
  return out as SpanAttributes
}

/** Change several texts as one step. */
function setTexts(editor: ForgeEditor, next: ReadonlyMap<string, Partial<TextSpec>>, words: VectorWords): boolean {
  const p = editor.payload
  if (!p || !editor.canEdit) return false
  const before: ForgeLayer[] = []
  const after: ForgeLayer[] = []
  for (const [id, change] of next) {
    const l = p.tree.objects[id]
    if (!isTextLayer(l)) continue
    before.push(l)
    after.push({ ...l, domain: { ...l.domain, text: checkText({ ...l.domain.text, ...change }) } })
  }
  return before.length > 0 && editor.apply({ op: 'update', before, after }, words.editText)
}

/**
 * Set character attributes: on the characters selected in the text being
 * edited; with a caret, on what is typed next; on the whole of the text layers
 * selected; and with none, on the next text made.
 */
export function formatText(editor: ForgeEditor, change: CharacterPatch, words: VectorWords = ENGLISH_VECTOR_WORDS): boolean {
  const edited = editedText(editor)
  if (edited && !collapsed(edited.caret)) return edit(editor, (content, caret) => ({ content: formatSelection(content, caret, change), caret }), words, false)
  if (edited && plainText(edited.spec.content) !== '\n') {
    const { content } = edited.spec
    editor.textEdit = { ...edited.caret, typing: patched(edited.caret.typing ?? commonAttributes(content, edited.caret.anchor, edited.caret.anchor).attributes, change) }
    editor.touch()
    return true
  }
  const targets = edited ? [{ id: edited.id, spec: edited.spec }] : selectedTexts(editor)
  if (edited) editor.textEdit = { ...edited.caret, typing: patched(edited.caret.typing ?? commonAttributes(edited.spec.content, 0, 1).attributes, change) }
  if (!targets.length) {
    editor.textDefaults = patched(editor.textDefaults, change)
    editor.touch()
    return true
  }
  return setTexts(editor, new Map(targets.map(({ id, spec }) => [id, { content: formatRich(spec.content, 0, richLength(spec.content), change) }])), words)
}

/** Set paragraph attributes: on the paragraphs the caret or the selection touches, on the text layers selected, or on the next text made. */
export function formatTextParagraphs(editor: ForgeEditor, change: ParagraphPatch, words: VectorWords = ENGLISH_VECTOR_WORDS): boolean {
  if (editedText(editor)) return edit(editor, (content, caret) => ({ content: formatSelectionParagraphs(content, caret, change), caret }), words, false)
  const targets = selectedTexts(editor)
  if (!targets.length) {
    const d = editor.textDefaults
    editor.textDefaults = { ...d, ...(change.p ? { p: { ...d.p, ...change.p } } : {}), ...(change.ps !== undefined ? { ps: change.ps ?? undefined } : {}) }
    editor.touch()
    return true
  }
  return setTexts(editor, new Map(targets.map(({ id, spec }) => [id, { content: formatParagraphs(spec.content, 0, richLength(spec.content), change) }])), words)
}

/* ------------------------------------------------------------------ */
/* Type styles                                                         */
/* ------------------------------------------------------------------ */

const STYLES = new WeakMap<ForgePayload['tree'], TypeStyles>()

/**
 * The image's character and paragraph styles. Each text layer carries the
 * styles it is drawn with (its drawing is a function of itself), so the image's
 * are what its texts carry, together.
 */
export function imageTypeStyles(payload: ForgePayload): TypeStyles {
  const known = STYLES.get(payload.tree)
  if (known) return known
  const character = new Map<string, TypeStyles['character'][number]>()
  const paragraph = new Map<string, TypeStyles['paragraph'][number]>()
  for (const l of Object.values(payload.tree.objects)) {
    if (!isTextLayer(l) || !l.domain.text.styles) continue
    for (const s of l.domain.text.styles.character) if (!character.has(s.id)) character.set(s.id, s)
    for (const s of l.domain.text.styles.paragraph) if (!paragraph.has(s.id)) paragraph.set(s.id, s)
  }
  const out = character.size || paragraph.size ? { character: [...character.values()], paragraph: [...paragraph.values()] } : EMPTY_TYPE_STYLES
  STYLES.set(payload.tree, out)
  return out
}

/** Change the image's type styles: every text layer is drawn with them, one step. */
export function setImageTypeStyles(editor: ForgeEditor, styles: TypeStyles, words: VectorWords = ENGLISH_VECTOR_WORDS): boolean {
  const p = editor.payload
  if (!p) return false
  const clean = cleanTypeStyles(styles)
  return setTexts(editor, new Map(Object.values(p.tree.objects).filter((l) => isTextLayer(l)).map((l) => [l.id, { styles: clean }])), words)
}

/** Set every text that names one family in another, one step: a font that is missing, replaced. */
export function replaceFont(editor: ForgeEditor, from: string, to: string, words: VectorWords = ENGLISH_VECTOR_WORDS): boolean {
  const next = new Map<string, Partial<TextSpec>>()
  for (const l of Object.values(editor.payload?.tree.objects ?? {})) {
    if (!isTextLayer(l) || !l.domain.text.content.some((s) => s.attributes?.family === from)) continue
    next.set(l.id, { content: l.domain.text.content.map((s) => (s.attributes?.family === from ? { ...s, attributes: { ...s.attributes, family: to } } : s)) })
  }
  return setTexts(editor, next, words)
}

/* ------------------------------------------------------------------ */
/* Making one                                                          */
/* ------------------------------------------------------------------ */

function create(editor: ForgeEditor, input: Partial<NewText>, words: VectorWords): string | null {
  const { p, ps, cs, ...character } = editor.textDefaults
  const styles = editor.payload ? imageTypeStyles(editor.payload) : EMPTY_TYPE_STYLES
  const id = addTextLayer(editor, { text: '', ...input, attributes: { ...character, ...(cs ? { cs } : {}) }, paragraph: { ...(p ? { p } : {}), ...(ps ? { ps } : {}) }, styles }, words)
  if (!id) return null
  beginTextEdit(editor, id, 0)
  return id
}

/** A point text at a document point, being edited. */
export function createPointText(editor: ForgeEditor, at: Point, words: VectorWords = ENGLISH_VECTOR_WORDS): string | null {
  return create(editor, { x: at.x, y: at.y }, words)
}

/** An area text in a box, being edited. */
export function createAreaText(editor: ForgeEditor, box: { x: number; y: number; width: number; height: number }, words: VectorWords = ENGLISH_VECTOR_WORDS): string | null {
  return create(editor, { ...box, mode: 'area' }, words)
}

/** Run a text along a shape layer's path: the text takes a copy of the path, and the shape stays a layer. */
export function setTextOnPath(editor: ForgeEditor, textId: string, shapeId: string, words: VectorWords = ENGLISH_VECTOR_WORDS): boolean {
  const p = editor.payload
  const shape = p?.tree.objects[shapeId]
  if (!isShapeLayer(shape) || !shape.domain.shape.geometry.subpaths.length) return false
  const geometry = transformGeometry(shape.domain.shape.geometry, shape.domain.shape.matrix)
  return setText(editor, textId, { mode: 'path', path: { geometry, start: 0, end: 1, align: 'baseline', flip: false, spacing: 0, offset: 0 }, x: 0, y: 0, rotation: 0 }, words, false)
}

/* ------------------------------------------------------------------ */
/* Where things are                                                    */
/* ------------------------------------------------------------------ */

/** The topmost text layer that can be edited at a document point: in its lines' boxes, or an area's box. */
export function textAt(editor: ForgeEditor, at: Point, reach = 0): string | null {
  const p = editor.payload
  if (!p) return null
  const holds = (spec: TextSpec): boolean => {
    if (spec.mode === 'path') {
      const b = ringsBounds(textRings(spec) ?? [])
      return !!b && at.x >= b[0] - reach && at.x <= b[2] + reach && at.y >= b[1] - reach && at.y <= b[3] + reach
    }
    const inverse = invert(textMatrix(spec))
    if (!inverse) return false
    const q = applyToPoint(inverse, at)
    if (spec.mode === 'area' && q.x >= -reach && q.y >= -reach && q.x <= spec.width + reach && q.y <= spec.height + reach) return true
    return laidText(spec).layout.lines.some((l) => q.x >= l.left - reach && q.x <= l.left + l.width + reach && q.y >= l.baseline - l.ascent - reach && q.y <= l.baseline + l.descent + reach)
  }
  const editing = editor.textEdit?.id
  const held = editing ? p.tree.objects[editing] : undefined
  if (isTextLayer(held) && holds(held.domain.text)) return held.id
  for (const { layer } of stackTopDown(p.tree)) if (isTextLayer(layer) && editable(p, layer) && holds(layer.domain.text)) return layer.id
  return null
}

/** The offset in a text nearest a document point. */
export function textOffsetAt(spec: TextSpec, at: Point): number {
  const inverse = invert(textMatrix(spec))
  if (!inverse) return 0
  const q = applyToPoint(inverse, at)
  const { layout, onPath } = laidText(spec)
  if (onPath?.along && layout.lines[0]) return offsetAt(layout, alongAt(onPath.along, q), layout.lines[0].baseline)
  return offsetAt(layout, q.x, q.y)
}

/** The word, or with `paragraph` the paragraph, at an offset. */
export function rangeAt(spec: TextSpec, offset: number, paragraph: boolean): TextCaret {
  const text = plainText(spec.content)
  if (!paragraph) {
    const [anchor, focus] = wordAt(text, offset)
    return { anchor, focus }
  }
  const end = text.indexOf('\n', offset)
  return { anchor: text.lastIndexOf('\n', offset - 1) + 1, focus: end < 0 ? text.length - 1 : end }
}

/** A point of a line's layout space, in the document. */
function place(spec: TextSpec, line: LayoutLine, x: number, y: number): Point {
  const along = laidText(spec).onPath?.along
  if (!along) return applyToPoint(textMatrix(spec), { x, y })
  const p = pointAlong(along, x)
  const d = y - line.baseline + along.lift
  return applyToPoint(textMatrix(spec), { x: p.x - Math.sin(p.angle) * d, y: p.y + Math.cos(p.angle) * d })
}

/** The caret at an offset: the two ends of its line, document pixels. */
export function caretLine(spec: TextSpec, offset: number): [Point, Point] {
  const { layout } = laidText(spec)
  const c = caretAt(layout, offset)
  const line = layout.lines[c.line]
  if (!line) {
    const at = applyToPoint(textMatrix(spec), { x: 0, y: 0 })
    return [at, at]
  }
  return [place(spec, line, c.x, line.baseline - line.ascent), place(spec, line, c.x, line.baseline + line.descent)]
}

const caretX = (line: LayoutLine, offset: number): number => {
  const k = line.caretOffsets.indexOf(offset)
  return k >= 0 ? line.caretX[k] : offset <= line.start ? line.left : line.left + line.width
}

/** What a selection covers, as quads in document pixels: one a line, or a strip of small ones along a path. */
export function selectionQuads(spec: TextSpec, from: number, to: number): Point[][] {
  const { layout, onPath } = laidText(spec)
  const out: Point[][] = []
  for (const line of layout.lines) {
    const a = Math.max(from, line.start)
    const b = Math.min(to, line.end)
    if (b < a || (b === a && !(from <= line.start && to > line.end))) continue
    const xa = caretX(line, a)
    const xb = b === line.end && to > line.end ? line.left + line.width : caretX(line, b)
    const x0 = Math.min(xa, xb)
    const x1 = Math.max(xa, xb)
    const steps = onPath ? Math.max(1, Math.ceil((x1 - x0) / 3)) : 1
    for (let s = 0; s < steps; s++) {
      const u0 = x0 + ((x1 - x0) * s) / steps
      const u1 = x0 + ((x1 - x0) * (s + 1)) / steps
      const top = line.baseline - line.ascent
      const bottom = line.baseline + line.descent
      out.push([place(spec, line, u0, top), place(spec, line, u1, top), place(spec, line, u1, bottom), place(spec, line, u0, bottom)])
    }
  }
  return out
}

/** An area text's box, document pixels; null for another kind. */
export function areaBox(spec: TextSpec): Point[] | null {
  if (spec.mode !== 'area') return null
  const m = textMatrix(spec)
  return [
    { x: 0, y: 0 },
    { x: spec.width, y: 0 },
    { x: spec.width, y: spec.height },
    { x: 0, y: spec.height },
  ].map((q) => applyToPoint(m, q))
}

/** Does the text hold more than its box or its path shows. */
export function textOverflows(spec: TextSpec): boolean {
  const { layout, onPath } = laidText(spec)
  return onPath ? onPath.overflow : spec.mode === 'area' && layout.overflowAt >= 0
}

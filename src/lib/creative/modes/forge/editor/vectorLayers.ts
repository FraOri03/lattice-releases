import { toHex } from '../../../services/color'
import { BUNDLED_FACES } from '../../../services/fonts'
import { formatRich, plainText, richFromPlain, richLength, type SpanAttributes } from '../../../services/richText'
import { typeText } from '../../../services/textEdit'
import type { CharacterAttributes, TypeStyles } from '../../../services/typeStyles'
import { IDENTITY } from '../../../object/transform'
import { shapeGeometry, type ShapeParams } from '../../trace/geometry/shapes'
import { SOLID_STROKE } from '../../trace/geometry/stroke'
import { shapeRings } from '../computed/vectorLayers'
import { textRings } from '../computed/textEngine'
import { newLayer, shapeDomain, textDomain, checkShape, checkText } from '../model/document'
import { solidFill, type FillSpec } from '../model/fill'
import { isShapeLayer, isTextLayer, type ShapeSpec, type ShapeStroke, type TextSpec } from '../model/types'
import { fillRings } from '../raster/vectorMask'
import type { MaskRegion } from '../raster/mask'
import { setSelection } from './selection'
import type { ForgeEditor } from './editor'

/**
 * Shape layers and text layers on an editor (28.11): each a step, each
 * re-editable, neither writing a pixel until the person rasterises it
 * (`layerKinds.ts`'s `rasterizeLayer`, which is one function for every computed
 * layer).
 *
 * A shape holds **the shared geometry** the Core defines for paths
 * (`trace/geometry`): the shape builders are Trace's (`shapes.ts`), so a
 * rectangle, a polygon or a star drawn here is the very path Trace's tool
 * draws; a text holds **the shared content model** and is laid out by the shared
 * engine. Nothing in this file is a Bezier, a stroker or a shaper.
 */

export interface VectorWords {
  newShape: string
  editShape: string
  newText: string
  editText: string
  selectFromPath: string
  pastePath: string
  /** The default name of a new shape of a kind. */
  shapeName: (kind: ShapeParams['kind']) => string
  textName: string
}

export const ENGLISH_VECTOR_WORDS: VectorWords = {
  newShape: 'New shape layer',
  editShape: 'Change shape',
  newText: 'New text layer',
  editText: 'Change text',
  selectFromPath: 'Select from path',
  pastePath: 'Paste path as shape layer',
  shapeName: (kind) => (kind === 'rect' ? 'Rectangle' : kind === 'ellipse' ? 'Ellipse' : kind === 'polygon' ? 'Polygon' : kind === 'star' ? 'Star' : kind === 'line' ? 'Line' : 'Spiral'),
  textName: 'Text',
}

/* ------------------------------------------------------------------ */
/* Shapes                                                              */
/* ------------------------------------------------------------------ */

/** The foreground as a solid fill: what a new shape or text is painted with. */
function foreground(editor: ForgeEditor): FillSpec {
  try {
    return solidFill(toHex(editor.colors.fg))
  } catch {
    return solidFill('#000000')
  }
}

/** A shape of a kind, centred and sized to the canvas: a second of a person's attention is better spent on its colour than its first size. */
export function defaultShape(kind: ShapeParams['kind'], canvas: { width: number; height: number }): ShapeParams {
  const cx = canvas.width / 2
  const cy = canvas.height / 2
  const side = Math.min(canvas.width, canvas.height) * 0.4
  switch (kind) {
    case 'rect':
      return { kind: 'rect', x: cx - side * 0.75, y: cy - side / 2, width: side * 1.5, height: side, radii: [0, 0, 0, 0] }
    case 'ellipse':
      return { kind: 'ellipse', cx, cy, rx: side * 0.75, ry: side / 2, start: 0, sweep: 360, closure: 'pie' }
    case 'polygon':
      return { kind: 'polygon', cx, cy, radius: side / 2, sides: 6 }
    case 'star':
      return { kind: 'star', cx, cy, outer: side / 2, inner: side / 4, points: 5 }
    case 'line':
      return { kind: 'line', x1: cx - side, y1: cy, x2: cx + side, y2: cy }
    case 'spiral':
      return { kind: 'spiral', cx, cy, radius: side / 2, decay: 0.8, segments: 12, clockwise: true }
  }
}

/** A shape layer's definition from a shared shape builder's parameters. */
export function shapeSpecOf(params: ShapeParams, fill: FillSpec | null, stroke: ShapeStroke | null = null): ShapeSpec {
  // a line has no inside, and a stroke is what it is: it takes one when it is given none
  const line = params.kind === 'line'
  return { geometry: shapeGeometry(params), rule: 'nonzero', fill: line ? null : fill, stroke: line && !stroke && fill ? { paint: fill, style: { ...SOLID_STROKE, width: 4 } } : stroke, matrix: IDENTITY }
}

/** A new shape layer above the active one, filled with the foreground. */
export function addShapeLayer(editor: ForgeEditor, params: ShapeParams, words: VectorWords = ENGLISH_VECTOR_WORDS, name?: string): string | null {
  if (!editor.payload || !editor.canEdit) return null
  const { parentId, order } = editor.placeAboveActive()
  const layer = newLayer(name ?? words.shapeName(params.kind), shapeDomain(shapeSpecOf(params, foreground(editor))), order, parentId)
  return editor.insertLayer(layer, words.newShape) ? layer.id : null
}

/** A shape layer from geometry that already is one — a path pasted from Trace, say — kept exactly as it came. */
export function addShapeFromGeometry(editor: ForgeEditor, shape: ShapeSpec, name: string, words: VectorWords = ENGLISH_VECTOR_WORDS): string | null {
  if (!editor.payload || !editor.canEdit) return null
  const { parentId, order } = editor.placeAboveActive()
  const layer = newLayer(name, shapeDomain(checkShape(shape)), order, parentId)
  return editor.insertLayer(layer, words.newShape) ? layer.id : null
}

/** Change a shape layer: its fill, stroke, rule, geometry or placement. A drag through a value is one step. */
export function setShape(editor: ForgeEditor, id: string, change: Partial<ShapeSpec>, words: VectorWords = ENGLISH_VECTOR_WORDS, merge = true): boolean {
  const layer = editor.payload?.tree.objects[id]
  if (!layer || !isShapeLayer(layer) || layer.flags.locked || layer.domain.locks.pixels) return false
  let shape: ShapeSpec
  try {
    shape = checkShape({ ...layer.domain.shape, ...change })
  } catch {
    return false
  }
  const patch = { op: 'update' as const, before: [layer], after: [{ ...layer, domain: { ...layer.domain, shape } }] }
  return merge ? editor.applyMerging(patch, words.editShape, `shape:${id}`) : editor.apply(patch, words.editShape)
}

/* ------------------------------------------------------------------ */
/* Text                                                                */
/* ------------------------------------------------------------------ */

/**
 * The text as plain characters, without the line end every rich text carries.
 *
 * **Where a text is.** A point's `x, y` is where its first baseline starts — the
 * shared layout's origin, which is also where Trace puts it, so a text moved
 * between them does not jump — and an area's is the top left of its box.
 */
export function textPlain(spec: TextSpec): string {
  return plainText(spec.content).replace(/\n$/, '')
}

/** A size a person can see on this canvas: a twelfth of its shorter side. */
export function defaultTextSize(canvas: { width: number; height: number }): number {
  return Math.max(12, Math.round(Math.min(canvas.width, canvas.height) / 12))
}

export interface NewText {
  text: string
  family?: string
  size?: number
  weight?: number
  x?: number
  y?: number
  mode?: 'point' | 'area'
  width?: number
  height?: number
  /** Everything else its characters are set in, its paragraphs, and the styles either may name. */
  attributes?: SpanAttributes
  paragraph?: Pick<SpanAttributes, 'p' | 'ps'>
  styles?: TypeStyles
}

/** A text layer's definition, in the shared content model: one span, with the attributes it was asked for set outright, so it scales with the image. */
export function textSpecOf(editor: ForgeEditor, input: NewText): TextSpec | null {
  const p = editor.payload
  if (!p) return null
  const attributes: SpanAttributes = { ...input.attributes, family: input.family ?? input.attributes?.family ?? BUNDLED_FACES[0].family, size: input.size ?? input.attributes?.size ?? defaultTextSize(p.canvas), ...(input.weight ? { weight: input.weight } : {}) }
  const area = input.mode === 'area'
  const size = attributes.size ?? defaultTextSize(p.canvas)
  return {
    content: richFromPlain(input.text, attributes, input.paragraph && Object.keys(input.paragraph).length ? input.paragraph : undefined),
    mode: area ? 'area' : 'point',
    width: area ? (input.width ?? p.canvas.width * 0.5) : 0,
    height: area ? (input.height ?? p.canvas.height * 0.3) : 0,
    x: input.x ?? Math.round(p.canvas.width * 0.1),
    // point text is placed by its baseline, as the shared layout and Trace place it: a tenth down, and the size to bring the letters under it
    y: input.y ?? Math.round(p.canvas.height * 0.1 + (area ? 0 : size)),
    rotation: 0,
    paint: foreground(editor),
    ...(input.styles && (input.styles.character.length || input.styles.paragraph.length) ? { styles: input.styles } : {}),
  }
}

/** A new text layer above the active one, painted with the foreground. */
export function addTextLayer(editor: ForgeEditor, input: NewText, words: VectorWords = ENGLISH_VECTOR_WORDS, name?: string): string | null {
  if (!editor.canEdit) return null
  const spec = textSpecOf(editor, input)
  if (!spec) return null
  const { parentId, order } = editor.placeAboveActive()
  const layer = newLayer(name ?? (input.text.trim().slice(0, 32) || words.textName), textDomain(checkText(spec)), order, parentId)
  return editor.insertLayer(layer, words.newText) ? layer.id : null
}

/** Change a text layer: where it is, its paint, its box, or the content itself. */
export function setText(editor: ForgeEditor, id: string, change: Partial<TextSpec>, words: VectorWords = ENGLISH_VECTOR_WORDS, merge = true, name?: string): boolean {
  const layer = editor.payload?.tree.objects[id]
  if (!layer || !isTextLayer(layer) || layer.flags.locked || layer.domain.locks.pixels) return false
  let text: TextSpec
  try {
    text = checkText({ ...layer.domain.text, ...change })
  } catch {
    return false
  }
  const patch = { op: 'update' as const, before: [layer], after: [{ ...layer, ...(name ? { name } : {}), domain: { ...layer.domain, text } }] }
  return merge ? editor.applyMerging(patch, words.editText, `text:${id}`) : editor.apply(patch, words.editText)
}

/**
 * Replace a text layer's characters from a plain field: what did not change
 * keeps its look, and what was typed takes the look beside it.
 */
export function setTextContent(editor: ForgeEditor, id: string, plain: string, words: VectorWords = ENGLISH_VECTOR_WORDS): boolean {
  const layer = editor.payload?.tree.objects[id]
  if (!layer || !isTextLayer(layer)) return false
  const content = layer.domain.text.content
  const before = textPlain(layer.domain.text)
  let from = 0
  while (from < before.length && from < plain.length && before[from] === plain[from]) from++
  let tail = 0
  while (tail < before.length - from && tail < plain.length - from && before[before.length - 1 - tail] === plain[plain.length - 1 - tail]) tail++
  // replaced from its start, it keeps the look of its first character
  const { p: _p, ps: _ps, ...first } = content[0]?.attributes ?? {}
  const { content: next } = typeText(content, { anchor: from, focus: before.length - tail }, plain.slice(from, plain.length - tail), from === 0 ? first : undefined)
  return setText(editor, id, { content: next }, words)
}

/** Set character attributes — family, size, weight, tracking, case, colour — on the whole of a text, through the shared content model. */
export function setTextAttributes(editor: ForgeEditor, id: string, attributes: Partial<CharacterAttributes>, words: VectorWords = ENGLISH_VECTOR_WORDS): boolean {
  const layer = editor.payload?.tree.objects[id]
  if (!layer || !isTextLayer(layer)) return false
  const length = richLength(layer.domain.text.content)
  return setText(editor, id, { content: formatRich(layer.domain.text.content, 0, length, attributes) }, words)
}

/* ------------------------------------------------------------------ */
/* Paths as selections                                                 */
/* ------------------------------------------------------------------ */

/** The coverage of a shape or a text layer as a selection mask: the area its fill covers (its stroke's, for a shape with no fill), antialiased. */
export function layerPathMask(editor: ForgeEditor, id: string): MaskRegion | null {
  const layer = editor.payload?.tree.objects[id]
  if (!layer) return null
  if (isShapeLayer(layer)) {
    const rings = shapeRings(layer.domain.shape)
    const use = layer.domain.shape.fill ? rings.fill : rings.stroke
    return use.length ? fillRings(use, layer.domain.shape.fill ? layer.domain.shape.rule : 'nonzero') : null
  }
  if (isTextLayer(layer)) {
    const rings = textRings(layer.domain.text)
    return rings && rings.length ? fillRings(rings, 'nonzero') : null
  }
  return null
}

/** Select what a shape or text layer covers (#169: "vector paths as selections"): one step. */
export function selectFromLayerPath(editor: ForgeEditor, id: string, words: VectorWords = ENGLISH_VECTOR_WORDS): boolean {
  const mask = layerPathMask(editor, id)
  return mask ? setSelection(editor, mask, words.selectFromPath) : false
}

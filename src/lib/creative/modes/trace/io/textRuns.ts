import type { Matrix } from '../../../object/transform'
import { fontBytes, type FontFaceRecord } from '../../../services/fonts'
import { readFontTables } from '../../../services/pdf/pdfFonts'
import { plainText } from '../../../services/richText'
import { textShapeIn, type PlacedTextGlyph } from '../model/text'
import type { TracePayload } from '../model/types'
import type { DrawOp } from '../render/displayList'
import type { PreparedTarget } from './exportPrep'

/**
 * Which glyphs of a text object an export sets as text (26.12) — shared by
 * PDF and SVG so both answer alike.
 *
 * A text object compiles to its glyphs' outlines, painted by each item of its
 * appearance (`render/displayList.ts`): the glyphs without a colour of their
 * own, then each coloured run. An export sets the **first fill**'s glyphs as
 * text — so the words are in the file once, selectable and searchable — and
 * draws every other fill, and every stroke, over them as outlines.
 */

export interface LiveGlyphs {
  glyphs: PlacedTextGlyph[]
  /** The object's world transform. */
  world: Matrix
  /** What a glyph's cluster stands for: its characters, given to the cluster's first glyph. */
  textOf(glyph: PlacedTextGlyph, index: number): string
}

/** May a face be embedded? Its own licence bits say; a face whose bytes are not here cannot be. */
export function faceEmbeddable(face: FontFaceRecord): boolean {
  const bytes = fontBytes.get(face)
  if (!bytes) return false
  try {
    return readFontTables(new Uint8Array(bytes)).embedding.embeddable
  } catch {
    return false
  }
}

/** For the census: may every face of a text object be embedded? */
export function textObjectEmbeddable(payload: TracePayload, objectId: string): boolean {
  const object = payload.tree.objects[objectId]
  if (!object || object.domain.type !== 'trace.text') return true
  return textShapeIn(payload.tree, object.domain).glyphs.every((g) => faceEmbeddable(g.face))
}

/**
 * The glyphs `op` paints, when it is a text object's first fill in a solid
 * colour and (with `embedding`) every face may be embedded; null when the op
 * is to be drawn as outlines.
 */
export function liveGlyphs(prep: PreparedTarget, op: DrawOp, embedding: boolean): LiveGlyphs | null {
  if (op.coverage !== 'fill' || op.paint.kind !== 'solid') return null
  const object = prep.scene.tree.objects[op.objectId]
  if (!object || object.domain.type !== 'trace.text') return null
  const d = object.domain
  const first = d.appearance.items.find((i) => i.kind === 'fill' && i.visible)
  if (!first || first.id !== op.itemId) return null
  const entry = prep.scene.get(op.objectId)
  if (!entry) return null
  const shape = textShapeIn(prep.scene.tree, d)
  if (shape.layout.pending) return null
  if (embedding && !shape.glyphs.every((g) => faceEmbeddable(g.face))) return null
  let glyphs: PlacedTextGlyph[]
  if (op.geometry === shape.geometry) glyphs = shape.glyphs.filter((g) => !g.color)
  else {
    const run = shape.colored.find((r) => r.geometry === op.geometry)
    if (!run) return null
    const key = JSON.stringify(run.color)
    glyphs = shape.glyphs.filter((g) => g.color && JSON.stringify(g.color) === key)
  }
  const plain = plainText(d.content)
  const starts = [...new Set(shape.glyphs.map((g) => g.cluster))].sort((a, b) => a - b)
  // a cluster's first glyph in the whole shape — later glyphs of the cluster stand for nothing more
  const firstOf = new Map<number, PlacedTextGlyph>()
  for (const g of shape.glyphs) if (!firstOf.has(g.cluster)) firstOf.set(g.cluster, g)
  return {
    glyphs,
    world: entry.world,
    textOf(glyph) {
      if (firstOf.get(glyph.cluster) !== glyph) return ''
      const i = starts.indexOf(glyph.cluster)
      const end = i >= 0 && i + 1 < starts.length ? starts[i + 1] : plain.length
      return plain.slice(glyph.cluster, Math.max(glyph.cluster, end)).replace(/\n/g, '')
    },
  }
}

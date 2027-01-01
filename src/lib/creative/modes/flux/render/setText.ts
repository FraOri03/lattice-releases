import { faceKey, fontBytes, registerBundledFaces, type FontFaceRecord } from '../../../services/fonts'
import { glyphOutline, loadHarfBuzz } from '../../../services/harfbuzz'
import { layoutRich, type LayoutLine, type PlacedGlyph } from '../../../services/richLayout'
import { richFromPlain } from '../../../services/richText'
import { EMPTY_TYPE_STYLES, type CharacterAttributes } from '../../../services/typeStyles'
import type { TextGraphic, TextUnit } from '../model/look'

/**
 * A title set by the suite's text engine (30.10): the same shaping, line breaking and
 * outlines that Trace, Forge and Folio set theirs with, so that a style is the same
 * word in all four. What a title adds is that its letters move, each by itself.
 *
 * The engine needs the bytes of a face, and a browser gives none of the ones a machine
 * has: a title in one of those, or with a sign no face here can draw, is written by the
 * browser instead (`graphic.ts`). So is any other for the moment the engine takes to come.
 */

/** A piece of a line that is drawn by itself, about where it begins on the baseline. */
export interface SetPiece {
  path: Path2D
  x: number
  width: number
}
export interface SetLine {
  text: string
  /** As it lies, from nought. */
  width: number
  pieces(unit: TextUnit): readonly SetPiece[]
}

let ready: Promise<void> | null = null
let here = false
/** Have it come; `changed` is told whenever something may now be set another way. */
export function openEngine(changed: () => void): Promise<void> {
  ready ??= (async () => {
    registerBundledFaces()
    await loadHarfBuzz()
    here = true
    fontBytes.subscribe(changed)
    changed()
  })().catch((why: unknown) => {
    ready = null
    throw why
  })
  return ready
}

/** What a title asks of the engine, in the suite's own words. */
export function attributesOf(g: TextGraphic, family: string): Partial<CharacterAttributes> {
  const { set } = g
  return { family, weight: g.weight, italic: g.italic, size: g.size, leading: g.size * g.leading, tracking: g.tracking, ...(set?.case ? { case: set.case } : {}), ...(set?.features ? { features: set.features } : {}), ...(set?.scaleX ? { scaleX: set.scaleX } : {}), ...(set?.language ? { language: set.language } : {}) }
}

const outlines = new Map<string, Path2D>()
const MOST_OUTLINES = 4000
/** A glyph's outline in the units of its face, made once. */
function outline(face: FontFaceRecord, weight: number, glyphId: number): Path2D {
  const key = `${faceKey(face)}|${weight}|${glyphId}`
  let path = outlines.get(key)
  if (path) return path
  path = new Path2D()
  for (const c of glyphOutline(face, weight, glyphId)) {
    path.moveTo(c[0], c[1])
    for (let i = 2; i + 5 < c.length; i += 6) path.bezierCurveTo(c[i], c[i + 1], c[i + 2], c[i + 3], c[i + 4], c[i + 5])
    path.closePath()
  }
  if (outlines.size >= MOST_OUTLINES) outlines.clear()
  outlines.set(key, path)
  return path
}

function pieceOf(glyphs: readonly PlacedGlyph[], baseline: number): SetPiece {
  const x = Math.min(...glyphs.map((g) => g.x))
  const path = new Path2D()
  for (const g of glyphs) path.addPath(outline(g.face, g.weight, g.glyphId), { a: g.sx, b: 0, c: 0, d: -g.sy, e: g.x - x, f: g.y - baseline })
  return { path, x, width: Math.max(...glyphs.map((g) => g.x + g.advance)) - x }
}

function lineOf(l: LayoutLine, text: string): SetLine {
  const made = new Map<TextUnit, readonly SetPiece[]>()
  const said = text.slice(l.start, l.end)
  // which word each letter is of
  const words: number[] = []
  let [word, gap] = [0, false]
  for (const letter of said) {
    const space = /\s/.test(letter)
    if (gap && !space) word++
    gap = space
    for (let i = 0; i < letter.length; i++) words.push(word)
  }
  const make = (unit: TextUnit): readonly SetPiece[] => {
    const groups = new Map<number, PlacedGlyph[]>()
    for (const g of l.glyphs) {
      const at = g.cluster - l.start
      if (/\s/.test(said[at] ?? ' ') && !l.hyphenated) continue
      const of = unit === 'letter' ? at : unit === 'word' ? (words[at] ?? 0) : 0
      const group = groups.get(of)
      if (group) group.push(g)
      else groups.set(of, [g])
    }
    // in the order they are read, whichever way they are written
    return [...groups].sort(([a], [b]) => a - b).map(([, glyphs]) => pieceOf(glyphs, l.baseline))
  }
  return {
    text: said,
    width: l.width,
    pieces: (unit) => {
      let pieces = made.get(unit)
      if (!pieces) made.set(unit, (pieces = make(unit).map((p) => ({ ...p, x: p.x - l.left }))))
      return pieces
    },
  }
}

/** The lines of a title, or nothing where the browser has to write them. */
export function setLines(g: TextGraphic, family: string): SetLine[] | null {
  if (!here || typeof Path2D === 'undefined' || !g.text) return null
  const layout = layoutRich({ content: richFromPlain(g.text, attributesOf(g, family)), styles: EMPTY_TYPE_STYLES, mode: g.wrap ? 'area' : 'point', width: g.wrap || Infinity, height: Infinity })
  if (layout.pending || layout.missing.length) return null
  // a sign none of the faces here has: the machine's own may
  if (layout.lines.some((l) => l.glyphs.some((x) => !x.glyphId && !/\s/.test(g.text[x.cluster] ?? ' ')))) return null
  return layout.lines.map((l) => lineOf(l, g.text))
}

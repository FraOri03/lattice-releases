import { compose, type Matrix } from '../../../object/transform'
import { fontBytes, type FontFaceRecord } from '../../../services/fonts'
import { glyphOutline, subsetFont } from '../../../services/harfbuzz'
import { readFontTables, writeType0Font } from '../../../services/pdf/pdfFonts'
import { name, num, PdfContent, ref, type PdfValue, type PdfWriter } from '../../../services/pdf/pdfWriter'
import { plainText } from '../../../services/richText'
import type { CreativeColor } from '../../../services/color'
import { toHex } from '../../../services/color'
import type { PlacedGlyph } from '../../../services/richLayout'
import { pathCommands, type PathCmd } from '../../trace/io/pathOut'
import { laidText, textMatrix } from '../computed/textEngine'
import { isShapeLayer, isTextLayer, type ForgeLayer, type ShapeSpec, type TextSpec } from '../model/types'

/**
 * Text and shapes drawn into a PDF as what they are (28.13): a shape as its path
 * filled and stroked, a text as text — its glyphs from the face itself, cut to the
 * ones used, with the characters they stand for, so it is selected and searched —
 * or as outlines where a face's licence does not let a file carry it.
 *
 * Everything is in document pixels, y down; the page's content has been turned and
 * scaled to that before this draws. Colours are the document's values through
 * `color`, in the colour space resource named `CS0`.
 */

export const COLOR_SPACE = 'CS0'

export interface VectorPage {
  writer: PdfWriter
  /** The colour space resource's value: the file's profile. */
  space: PdfValue
  /** A colour of the document (`#rrggbb`) as the file's numbers, 0..1. */
  color(hex: string): readonly number[]
  /** HarfBuzz's subsetter; without it text is drawn as outlines. */
  subsetWasm?: () => Promise<ArrayBuffer>
  /** The box a layer's group reaches: the canvas, in document pixels. */
  box: readonly [number, number, number, number]
}

interface FontUse {
  face: FontFaceRecord
  weight: number
  id: number
  upem: number
  key: string
  glyphs: Map<number, string>
}

const embeddable = (face: FontFaceRecord): boolean => {
  const bytes = fontBytes.get(face)
  if (!bytes) return false
  try {
    const { embedding } = readFontTables(new Uint8Array(bytes))
    return embedding.embeddable && embedding.subsettable
  } catch {
    return false
  }
}

interface SetGlyph {
  g: PlacedGlyph
  /** Font units, y up, to document pixels. */
  m: Matrix
}

function glyphsOf(spec: TextSpec): SetGlyph[] {
  const { layout, onPath } = laidText(spec)
  const toDoc = textMatrix(spec)
  if (onPath) return onPath.glyphs.map(({ g, m }) => ({ g, m: compose(toDoc, m) }))
  return layout.lines.flatMap((line) => line.glyphs.map((g) => ({ g, m: compose(toDoc, [g.sx, 0, 0, -g.sy, g.x, g.y]) })))
}

/** Whether a text's every face may be carried by a file. */
export function textEmbeds(spec: TextSpec): boolean {
  return glyphsOf(spec).every(({ g }) => embeddable(g.face))
}

/** The vectors of a page: draws layers into a content stream and, at the end, writes the faces they used. */
export class PdfVectors {
  private readonly fonts = new Map<string, FontUse>()
  private readonly states = new Map<string, number>()
  private readonly forms: number[] = []

  constructor(private readonly page: VectorPage) {}

  /** The resources the content drawn names. Read once every layer is drawn. */
  resources(): Record<string, PdfValue> {
    const entries = <T>(list: Iterable<T>, of: (t: T) => [string, number]) => Object.fromEntries([...list].map((t) => of(t)).map(([k, id]) => [k, ref(id)]))
    return {
      ColorSpace: { [COLOR_SPACE]: this.page.space },
      ...(this.states.size ? { ExtGState: entries(this.states, ([k, id]) => [k, id]) } : {}),
      ...(this.fonts.size ? { Font: entries(this.fonts.values(), (f) => [f.key, f.id]) } : {}),
    }
  }

  formResources(): Record<string, number> {
    return Object.fromEntries(this.forms.map((id, i) => [`Fm${i}`, id]))
  }

  layer(content: PdfContent, layer: ForgeLayer): void {
    const alpha = layer.domain.opacity * layer.domain.fill
    if (alpha <= 0) return
    if (alpha >= 1) {
      this.draw(content, layer)
      return
    }
    // a see-through layer is see-through as one thing, not once for its fill and again for its stroke
    const inner = new PdfContent()
    this.draw(inner, layer)
    const { x, y, w, h } = { x: this.page.box[0], y: this.page.box[1], w: this.page.box[2], h: this.page.box[3] }
    this.forms.push(
      this.page.writer.stream(
        { Type: name('XObject'), Subtype: name('Form'), BBox: [x, y, x + w, y + h], Group: { S: name('Transparency'), CS: this.page.space, I: true }, Resources: this.resources() },
        inner.toString(),
      ),
    )
    content.save().graphicsState(this.state(alpha)).xobject(`Fm${this.forms.length - 1}`).restore()
  }

  private state(alpha: number): string {
    const key = `A${num(alpha).replace('.', '_')}`
    if (!this.states.has(key)) this.states.set(key, this.page.writer.add({ Type: name('ExtGState'), ca: alpha, CA: alpha }))
    return key
  }

  private draw(content: PdfContent, layer: ForgeLayer): void {
    if (isShapeLayer(layer)) this.shape(content, layer.domain.shape)
    else if (isTextLayer(layer)) this.text(content, layer.domain.text)
  }

  private path(content: PdfContent, cmds: readonly PathCmd[]): void {
    for (const c of cmds) {
      if (c.k === 'M') content.moveTo(c.x, c.y)
      else if (c.k === 'L') content.lineTo(c.x, c.y)
      else if (c.k === 'C') content.curveTo(c.x1, c.y1, c.x2, c.y2, c.x, c.y)
      else content.close()
    }
  }

  private shape(content: PdfContent, spec: ShapeSpec): void {
    const cmds = pathCommands(spec.geometry, spec.matrix)
    if (!cmds.length) return
    if (spec.fill?.kind === 'solid' && spec.fill.alpha > 0) {
      content.save()
      if (spec.fill.alpha < 1) content.graphicsState(this.state(spec.fill.alpha))
      content.fillSpace(COLOR_SPACE, this.page.color(spec.fill.color))
      this.path(content, cmds)
      content.fill(spec.rule).restore()
    }
    const st = spec.stroke
    if (st?.paint.kind === 'solid' && st.style.width > 0 && st.paint.alpha > 0) {
      content.save()
      if (st.align === 'inside') {
        this.path(content, cmds)
        content.clip(spec.rule)
      }
      if (st.paint.alpha < 1) content.graphicsState(this.state(st.paint.alpha))
      content
        .strokeSpace(COLOR_SPACE, this.page.color(st.paint.color))
        .lineWidth(st.style.width * (st.align === 'inside' ? 2 : 1))
        .lineCap(st.style.cap === 'round' ? 1 : st.style.cap === 'butt' ? 0 : 2)
        .lineJoin(st.style.join === 'round' ? 1 : st.style.join === 'bevel' ? 2 : 0)
        .miterLimit(Math.max(1, st.style.miterLimit))
      if (st.style.dash.length) content.dash(st.style.dash, st.style.dashOffset)
      this.path(content, cmds)
      content.strokePath().restore()
    }
  }

  private font(face: FontFaceRecord, weight: number): FontUse {
    const id = `${face.family}|${face.weight}|${face.italic}|${face.assetId ?? ''}|${weight}`
    let use = this.fonts.get(id)
    if (!use) this.fonts.set(id, (use = { face, weight, id: this.page.writer.reserve(), upem: readFontTables(new Uint8Array(fontBytes.get(face)!)).unitsPerEm, key: `F${this.fonts.size}`, glyphs: new Map() }))
    return use
  }

  private text(content: PdfContent, spec: TextSpec): void {
    const glyphs = glyphsOf(spec)
    const live = !!this.page.subsetWasm && glyphs.every(({ g }) => embeddable(g.face))
    const plain = plainText(spec.content)
    const starts = [...new Set(glyphs.map(({ g }) => g.cluster))].sort((a, b) => a - b)
    const said = new Set<number>()
    const paint = (color: CreativeColor | undefined) => {
      const p = color ? { color: toHex(color), alpha: color.alpha } : spec.paint.kind === 'solid' ? spec.paint : { color: '#000000', alpha: 1 }
      if (p.alpha < 1) content.graphicsState(this.state(p.alpha))
      content.fillSpace(COLOR_SPACE, this.page.color(p.color))
    }
    for (let i = 0; i < glyphs.length; ) {
      // a run of one colour
      const key = JSON.stringify(glyphs[i].g.color ?? null)
      let end = i
      while (end < glyphs.length && JSON.stringify(glyphs[end].g.color ?? null) === key) end++
      content.save()
      paint(glyphs[i].g.color)
      if (live) content.beginText()
      let font = ''
      for (; i < end; i++) {
        const { g, m } = glyphs[i]
        if (!live) {
          this.outline(content, g, m)
          continue
        }
        const use = this.font(g.face, g.weight)
        // a cluster's characters belong to its first glyph
        const at = starts.indexOf(g.cluster)
        const chars = said.has(g.cluster) ? '' : plain.slice(g.cluster, starts[at + 1] ?? plain.length).replace(/\n/g, '')
        said.add(g.cluster)
        if (chars || !use.glyphs.has(g.glyphId)) use.glyphs.set(g.glyphId, chars || use.glyphs.get(g.glyphId) || '')
        if (font !== use.key) content.font((font = use.key), 1)
        content.textMatrix(compose(m, [use.upem, 0, 0, use.upem, 0, 0])).showGlyphs([g.glyphId])
      }
      if (live) content.endText()
      content.restore()
    }
  }

  private outline(content: PdfContent, g: PlacedGlyph, k: Matrix): void {
    const at = (c: ArrayLike<number>, i: number): [number, number] => [k[0] * c[i] + k[2] * c[i + 1] + k[4], k[1] * c[i] + k[3] * c[i + 1] + k[5]]
    let any = false
    for (const c of glyphOutline(g.face, g.weight, g.glyphId)) {
      if (c.length < 8) continue
      content.moveTo(...at(c, 0))
      for (let o = 2; o + 5 < c.length; o += 6) content.curveTo(...at(c, o), ...at(c, o + 2), ...at(c, o + 4))
      content.close()
      any = true
    }
    if (any) content.fill('nonzero')
  }

  /** Write every face used, cut to the glyphs drawn, at the weight drawn. */
  async finish(): Promise<void> {
    for (const use of this.fonts.values()) {
      const bytes = fontBytes.get(use.face)!
      const program = await subsetFont(bytes, [], this.page.subsetWasm!, { glyphs: [0, ...use.glyphs.keys()], retainGids: true, pin: [['wght', use.weight]] })
      writeType0Font(this.page.writer, program ?? new Uint8Array(bytes), use.glyphs, { subset: !!program, seed: `${use.face.family}-${use.weight}-${[...use.glyphs.keys()].join(',')}`, id: use.id })
    }
  }
}

import { breathe } from '../../../services/breathe'
import { isEmpty, type Rect } from '../../../object/bounds'
import { compose, invert, type Matrix } from '../../../object/transform'
import { srgb, type CreativeColor } from '../../../services/color'
import type { ColorEngine } from '../../../services/colorManagement'
import { fontBytes, type FontFaceRecord } from '../../../services/fonts'
import type { ImagePixels } from '../../../services/images'
import { sampleGradient } from '../../../services/gradients'
import { subsetFont } from '../../../services/harfbuzz'
import { bakeGrid, gridAt, profileTransform, SRGB_PROFILE, type Grid } from '../../../services/icc'
import { readFontTables, writeType0Font } from '../../../services/pdf/pdfFonts'
import { name, PdfContent, PdfWriter, ref, serialize, text as pdfText, type PdfValue } from '../../../services/pdf/pdfWriter'
import { encodeRaster } from '../../../services/rasterEncode'
import type { Ink } from '../../../services/separations'
import { strokeOutline } from '../editor/effects'
import { tileOffset, type DisplayNode, type DrawOp, type LayerOp, type ResolvedPaint, type RGBA } from '../render/displayList'
import { LUMA_B, LUMA_G, LUMA_R } from '../render/mask'
import { softRender, type SoftSurface } from '../render/softRaster'
import type { SourceColor } from './exportPrep'
import { drawFlattened, layerFlattened, rampHasAlpha, strokeFeature, type TraceExportKind } from './fidelity'
import { pathCommands, type PathCmd } from './pathOut'

/**
 * A display list as PDF (26.12, shared with layouts from 29.13): the operators,
 * resources and objects that say it. An environment says what is drawn, where a
 * colour came from, which glyphs a shape is and what an image was; this says it
 * in PDF — vector where PDF can, pixels at a stated resolution where it cannot.
 */

export type TextExport = 'outline' | 'live' | 'subset'

/** The PDF blend mode names, by Trace's. */
const BLENDS: Record<string, string> = {
  normal: 'Normal',
  multiply: 'Multiply',
  screen: 'Screen',
  overlay: 'Overlay',
  darken: 'Darken',
  lighten: 'Lighten',
  'color-dodge': 'ColorDodge',
  'color-burn': 'ColorBurn',
  'hard-light': 'HardLight',
  'soft-light': 'SoftLight',
  difference: 'Difference',
  exclusion: 'Exclusion',
  hue: 'Hue',
  saturation: 'Saturation',
  color: 'Color',
  luminosity: 'Luminosity',
}

/** Images are drawn at most this many pixels a side; beyond it the resolution drops, and the note says the one used. */
const MAX_IMAGE_SIDE = 10000

type Space = 'cmyk' | 'rgb' | 'gray'

export interface Ctx {
  /**
   * What a pattern's matrix is relative to: a page's default space is not the
   * document's (the page matrix maps one to the other); a form's or a
   * pattern cell's is the space its content is drawn in.
   */
  base: Matrix
  /** The colours this stream speaks: the output's, or grey inside a soft mask. */
  space: Space
  /** Where this node sits in the target's display list — for a plate's version of it. Null where none exists. */
  path: number[] | null
}

/** A page's resources, collected as its content is written. */
export class Resources {
  readonly gs = new Map<string, number>()
  readonly cs = new Map<string, number>()
  readonly shading = new Map<string, number>()
  readonly pattern = new Map<string, number>()
  readonly xobject = new Map<string, number>()
  readonly font = new Map<string, number>()
  private counter = 0

  /** The resource name for object `id` in `section`, adding it the first time. */
  use(section: Map<string, number>, prefix: string, id: number): string {
    for (const [k, v] of section) if (v === id) return k
    const key = `${prefix}${++this.counter}`
    section.set(key, id)
    return key
  }

  dict(): Record<string, PdfValue> {
    const out: Record<string, PdfValue> = {}
    const add = (key: string, m: Map<string, number>) => {
      if (m.size) out[key] = Object.fromEntries([...m].map(([k, v]) => [k, ref(v)]))
    }
    add('ExtGState', this.gs)
    add('ColorSpace', this.cs)
    add('Shading', this.shading)
    add('Pattern', this.pattern)
    add('XObject', this.xobject)
    add('Font', this.font)
    return out
  }
}

/** A face used across the document, embedded once at the end. */
interface FontUse {
  face: FontFaceRecord
  weight: number
  /** Glyph id → the text it stands for. */
  glyphs: Map<number, string>
  /** The object the pages' resources name; the font fills it when embedded. */
  id: number
  upem: number
}

interface GraphicsState {
  ca?: number
  CA?: number
  blend?: string
  overprintFill?: boolean
  overprintStroke?: boolean
  smask?: number
}

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]
const clamp01 = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v)
const byte = (v: number) => Math.round(clamp01(v) * 255)
const luma = (c: RGBA) => clamp01(LUMA_R * c.r + LUMA_G * c.g + LUMA_B * c.b)

/** The node at `path` in a display list — the same place in a list compiled through another resolver. */
function nodeAt(list: readonly DisplayNode[], path: readonly number[]): DisplayNode | undefined {
  let node: DisplayNode | undefined = list[path[0]]
  for (let i = 1; i < path.length && node; i++) node = node.kind === 'layer' ? node.children[path[i]] : undefined
  return node
}

/** A node drawn without its own opacity and blend — those are applied when the pixels are placed. */
function bare<T extends DisplayNode>(n: T): T {
  return { ...n, opacity: 1, blend: 'normal' }
}

/**
 * The PostScript calculator function a DeviceN image's alternate needs:
 * process inks plus each spot's share of its CMYK alternate, capped at full.
 */
export function deviceNTint(spots: readonly number[][]): string {
  const n = 4 + spots.length
  const parts: string[] = []
  for (let j = 0; j < 4; j++) {
    parts.push(`${n - 1} index`)
    spots.forEach((alt, i) => parts.push(`${n - 4 - i + j} index ${alt[j].toFixed(4)} mul add`))
    parts.push('dup 1 gt { pop 1 } if')
  }
  parts.push(`${n + 4} 4 roll`)
  for (let i = 0; i < n; i++) parts.push('pop')
  return `{ ${parts.join(' ')} }`
}

/** A glyph set as text: `matrix` takes its font's units, y up, to the document. */
export interface PdfGlyph {
  face: FontFaceRecord
  weight: number
  glyphId: number
  matrix: Matrix
  /** The characters it stands for; the later glyphs of a cluster stand for none. */
  text: string
  /** What is read in place of it, when that is not what it looks like: a hyphen a line was broken with. */
  actual?: string
}

/** What the painter asks of the drawing it is writing. */
export interface PdfSource {
  /** The colour a drawn colour was resolved from: its inks, and whether it overprints. */
  sourceOf(drawn: RGBA): SourceColor | undefined
  /** The same list, node for node, compiled once per ink. */
  plates(): { inks: readonly Ink[]; lists: DisplayNode[][] }
  /** The glyphs a shape is, when it is to be set as text; null to draw it as outlines. */
  glyphs(op: DrawOp): readonly PdfGlyph[] | null
  /** The file an image was placed as, so that a JPEG stays the JPEG it was. */
  original(op: DrawOp): Promise<{ bytes: Uint8Array; mimeType: string } | null>
  /** An image kept as artwork: a form XObject whose box is the image's own square, y up. */
  artwork?(op: DrawOp): number | null
  /** How an image of this drawing is brought down, when not as the options say. */
  images?(op: DrawOp): ImagePolicy | undefined
}

export interface PaintOptions {
  /** Inks through the document's profile, or the screen's colours. */
  print: boolean
  text: TextExport
  /** Pixels per inch for what is drawn as pixels. */
  rasterPpi: number
  /** Fewer pixels where an image has more than the page can show, and how they are kept. */
  images?: ImagePolicy
  subsetWasm?: () => Promise<ArrayBuffer>
  /** Fonts for files older than PDF 1.6: PostScript outlines as the bare table. */
  bareFonts?: boolean
  /** Every line as the shape it covers. */
  outlineStrokes?: boolean
  signal?: AbortSignal
}

export interface ImagePolicy {
  /** What an image is brought down to, when it has more than `over`; both in pixels an inch as placed. */
  ppi: number
  over: number
  /** JPEG at this quality, 0–1, where the output can hold one; null keeps every pixel as it is. */
  jpeg: number | null
}

export class PdfPainter {
  readonly writer = new PdfWriter()
  private readonly separations = new Map<string, number>()
  private readonly gsCache = new Map<string, number>()
  private readonly fonts = new Map<string, FontUse>()
  private rgbToCmyk: Grid | null | undefined
  private invertFn: number | null = null
  /** The page being written, and its plates once a node needs them. */
  source!: PdfSource
  private plates: ReturnType<PdfSource['plates']> | null = null
  /** Lowest resolution any flattened content was actually drawn at. */
  lowestPpi = Infinity

  constructor(
    readonly options: PaintOptions,
    readonly engine: ColorEngine,
  ) {}

  get kind(): TraceExportKind {
    return this.options.print ? 'pdfPrint' : 'pdfScreen'
  }

  get outputSpace(): 'cmyk' | 'rgb' {
    return this.options.print ? 'cmyk' : 'rgb'
  }

  begin(source: PdfSource): void {
    this.source = source
    this.plates = null
  }

  /* -------------------------------------------------------------- */
  /* Colour                                                         */
  /* -------------------------------------------------------------- */

  /** A colour's operators for fill or stroke: CMYK, a spot's tint, RGB — or grey in a mask. */
  colorOps(content: PdfContent, res: Resources, drawn: RGBA, ctx: Ctx, stroke: boolean): void {
    if (ctx.space === 'gray') {
      const l = luma(drawn)
      if (stroke) content.strokeGray(l)
      else content.fillGray(l)
      return
    }
    if (ctx.space === 'rgb') {
      if (stroke) content.strokeRgb(drawn.r, drawn.g, drawn.b)
      else content.fillRgb(drawn.r, drawn.g, drawn.b)
      return
    }
    const source = this.source.sourceOf(drawn)
    if (source?.spot) {
      const cs = res.use(res.cs, 'CS', this.separation(source.spot.name, source.spot.alternate))
      if (stroke) content.strokeSpace(cs, [source.spot.tint])
      else content.fillSpace(cs, [source.spot.tint])
      return
    }
    const [c, m, y, k] = this.cmykOf(source?.color ?? srgb(drawn.r, drawn.g, drawn.b))
    if (stroke) content.strokeCmyk(c, m, y, k)
    else content.fillCmyk(c, m, y, k)
  }

  cmykOf(color: CreativeColor): number[] {
    return this.engine.inks(color) ?? [0, 0, 0, 1]
  }

  /** A spot ink's Separation colour space, its alternate in CMYK; one per ink in the file. */
  separation(ink: string, alternate: CreativeColor): number {
    let id = this.separations.get(ink)
    if (!id) {
      const fn = this.writer.add({ FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0, 0], C1: this.cmykOf(alternate), N: 1 })
      id = this.writer.add([name('Separation'), name(ink), name('DeviceCMYK'), ref(fn)])
      this.separations.set(ink, id)
    }
    return id
  }

  /** An ExtGState for opacity, blending, overprint and a soft mask; one per distinct state in the file. */
  graphicsState(res: Resources, state: GraphicsState): string {
    const key = JSON.stringify(state)
    let id = this.gsCache.get(key)
    if (!id) {
      const dict: Record<string, PdfValue> = { Type: name('ExtGState') }
      if (state.ca !== undefined) dict.ca = state.ca
      if (state.CA !== undefined) dict.CA = state.CA
      if (state.blend && state.blend !== 'normal') dict.BM = name(BLENDS[state.blend] ?? 'Normal')
      if (state.overprintFill || state.overprintStroke) {
        dict.op = !!state.overprintFill
        dict.OP = !!state.overprintStroke
        // nonzero overprint mode: a zero component leaves the plate beneath it (26.11)
        dict.OPM = 1
      }
      if (state.smask) dict.SMask = ref(state.smask)
      id = this.writer.add(dict)
      this.gsCache.set(key, id)
    }
    return res.use(res.gs, 'GS', id)
  }

  /* -------------------------------------------------------------- */
  /* Paths                                                          */
  /* -------------------------------------------------------------- */

  path(content: PdfContent, cmds: readonly PathCmd[]): void {
    for (const c of cmds) {
      if (c.k === 'M') content.moveTo(c.x, c.y)
      else if (c.k === 'L') content.lineTo(c.x, c.y)
      else if (c.k === 'C') content.curveTo(c.x1, c.y1, c.x2, c.y2, c.x, c.y)
      else content.close()
    }
  }

  /* -------------------------------------------------------------- */
  /* Nodes                                                          */
  /* -------------------------------------------------------------- */

  /** A list's nodes; `ctx.path` is where the list's parent is, so node `i` is at `[...path, i]`. */
  async nodes(list: readonly DisplayNode[], content: PdfContent, res: Resources, ctx: Ctx): Promise<void> {
    for (let i = 0; i < list.length; i++) {
      if (this.options.signal?.aborted) throw new DOMException('cancelled', 'AbortError')
      const n = list[i]
      await this.node(n, content, res, { ...ctx, path: ctx.path ? [...ctx.path, i] : null })
    }
  }

  /** One node, `ctx.path` its own place. */
  node(n: DisplayNode, content: PdfContent, res: Resources, ctx: Ctx): Promise<void> {
    return n.kind === 'draw' ? this.draw(n, content, res, ctx) : this.layer(n, content, res, ctx)
  }

  async layer(l: LayerOp, content: PdfContent, res: Resources, ctx: Ctx): Promise<void> {
    if (layerFlattened(this.kind, l)) {
      await this.flatten(l, l.bounds, content, res, ctx)
      return
    }
    const group = l.opacity < 1 || l.blend !== 'normal' || !!l.mask || !!l.knockout || !!l.backdrop
    if (!group) {
      content.save()
      if (l.clip) {
        this.path(content, pathCommands(l.clip.geometry, l.clip.world))
        content.clip(l.clip.rule === 'evenodd' ? 'evenodd' : 'nonzero')
      }
      await this.nodes(l.children, content, res, ctx)
      content.restore()
      return
    }
    // a transparency group: the children composed — knocking each other out
    // when asked, against what is beneath when not isolated — then faded,
    // masked and blended as one
    const form = await this.form(l.children, l.bounds, { ...ctx, base: IDENTITY }, { clip: l.clip, knockout: !!l.knockout, isolated: !l.backdrop })
    const smask = l.mask ? await this.softMask(l.mask, l.bounds) : undefined
    content.save()
    const state: GraphicsState = { blend: l.blend, ...(l.opacity < 1 ? { ca: l.opacity, CA: l.opacity } : {}), ...(smask ? { smask } : {}) }
    if (l.opacity < 1 || l.blend !== 'normal' || smask) content.graphicsState(this.graphicsState(res, state))
    content.xobject(res.use(res.xobject, 'Fm', form))
    content.restore()
  }

  /** A transparency group XObject holding `nodes`, in document space. */
  async form(nodes: readonly DisplayNode[], bounds: Rect, ctx: Ctx, options: { clip?: LayerOp['clip']; knockout?: boolean; isolated?: boolean } = {}): Promise<number> {
    const inner = new PdfContent()
    const innerRes = new Resources()
    if (options.clip) {
      this.path(inner, pathCommands(options.clip.geometry, options.clip.world))
      inner.clip(options.clip.rule === 'evenodd' ? 'evenodd' : 'nonzero')
    }
    await this.nodes(nodes, inner, innerRes, ctx)
    const space = ctx.space === 'gray' ? 'DeviceGray' : ctx.space === 'cmyk' ? 'DeviceCMYK' : 'DeviceRGB'
    return this.writer.stream(
      {
        Type: name('XObject'),
        Subtype: name('Form'),
        BBox: [bounds.x, bounds.y, bounds.x + bounds.width, bounds.y + bounds.height],
        Group: { S: name('Transparency'), CS: name(space), I: options.isolated !== false, K: !!options.knockout },
        Resources: innerRes.dict(),
      },
      inner.toString(),
    )
  }

  /**
   * An opacity mask as a luminosity soft mask: its artwork drawn in grey (the
   * luminance of the screen's colours, as `render/mask.ts` reads it) over
   * black when it clips and white when not, inverted on request.
   */
  async softMask(mask: NonNullable<LayerOp['mask']>, bounds: Rect): Promise<number> {
    const g = await this.form(mask.nodes, bounds, { base: IDENTITY, space: 'gray', path: null })
    const dict: Record<string, PdfValue> = { Type: name('Mask'), S: name('Luminosity'), G: ref(g), BC: [mask.clip ? 0 : 1] }
    if (mask.invert) {
      this.invertFn ??= this.writer.stream({ FunctionType: 4, Domain: [0, 1], Range: [0, 1] }, '{ 1 exch sub }')
      dict.TR = ref(this.invertFn)
    }
    return this.writer.add(dict)
  }

  async draw(op: DrawOp, content: PdfContent, res: Resources, ctx: Ctx): Promise<void> {
    if (op.paint.kind === 'image') {
      await this.image(op, op.paint.image, content, res, ctx)
      return
    }
    // a text object's first fill, set as text with its fonts embedded
    if (op.coverage === 'fill' && this.options.text !== 'outline' && ctx.space !== 'gray' && (await this.text(op, content, res, ctx))) return
    if (drawFlattened(this.kind, op)) {
      await this.flatten(op, op.bounds, content, res, ctx)
      return
    }
    const paint = op.paint
    const stroke = op.coverage === 'stroke'
    // PDF's own stroke draws a centred, uniform stroke in one colour; anything else is its outline, filled
    // PDF's own stroke draws a centred, uniform stroke in any paint — a gradient or a pattern
    // through a pattern colour space; anything else is the stroke's outline, filled
    const nativeStroke = stroke && !this.options.outlineStrokes && strokeFeature(op) === 'strokes'
    let cmds: PathCmd[]
    let rule: 'nonzero' | 'evenodd' = 'nonzero'
    if (nativeStroke) cmds = pathCommands(op.geometry, op.world)
    else if (stroke) cmds = pathCommands(strokeOutline(op.geometry, op.world, op.clipRule ?? 'nonzero', op.stroke!))
    else {
      cmds = pathCommands(op.geometry, op.world)
      rule = op.rule === 'evenodd' ? 'evenodd' : 'nonzero'
    }
    if (!cmds.length) return
    const source = paint.kind === 'solid' && ctx.space === 'cmyk' ? this.source.sourceOf(paint.color) : undefined
    const overprint = !!source?.overprint
    const alpha = op.opacity * (paint.kind === 'solid' ? paint.color.a : 1)
    content.save()
    if (alpha < 1 || op.blend !== 'normal' || overprint) {
      content.graphicsState(
        this.graphicsState(res, {
          ...(alpha < 1 ? { ca: alpha, CA: alpha } : {}),
          blend: op.blend,
          ...(overprint ? (nativeStroke ? { overprintStroke: true } : { overprintFill: true }) : {}),
        }),
      )
    }
    if (nativeStroke) {
      if (paint.kind === 'solid') this.colorOps(content, res, paint.color, ctx, true)
      else if (paint.kind === 'gradient') {
        const frame = invert(paint.toFrame)
        if (!frame) {
          content.restore()
          return
        }
        if (rampHasAlpha(paint.ramp)) {
          // the ramp's transparency as a soft mask: the same stroke, in its alpha
          content.graphicsState(this.graphicsState(res, { smask: this.gradientAlphaMask(paint, cmds, rule, frame, op.bounds, op.stroke) }))
        }
        content.strokePattern(res.use(res.pattern, 'P', this.shadingPattern(paint, ctx, frame, false)))
      } else if (paint.kind === 'pattern') content.strokePattern(res.use(res.pattern, 'P', await this.pattern(paint, ctx)))
      this.path(content, cmds)
      // widths and dashes are document units, measured in document space — as the path now is
      this.strokeStyle(content, op.stroke!)
      content.strokePath()
    } else if (paint.kind === 'solid') {
      this.colorOps(content, res, paint.color, ctx, false)
      this.path(content, cmds)
      content.fill(rule)
    } else if (paint.kind === 'gradient') {
      const frame = invert(paint.toFrame)
      if (frame) {
        if (rampHasAlpha(paint.ramp)) {
          // the ramp's transparency as a soft mask: its alpha, shaded the same way
          content.graphicsState(this.graphicsState(res, { smask: this.gradientAlphaMask(paint, cmds, rule, frame, op.bounds) }))
        }
        this.path(content, cmds)
        content.clip(rule)
        content.transform(frame)
        content.shading(res.use(res.shading, 'Sh', this.shading(paint, ctx.space, false)))
      }
    } else if (paint.kind === 'pattern') {
      const pattern = await this.pattern(paint, ctx)
      content.fillPattern(res.use(res.pattern, 'P', pattern))
      this.path(content, cmds)
      content.fill(rule)
    }
    content.restore()
  }

  strokeStyle(content: PdfContent, s: NonNullable<DrawOp['stroke']>): void {
    content.lineWidth(s.width)
    content.lineCap(s.cap === 'round' ? 1 : s.cap === 'square' ? 2 : 0)
    content.lineJoin(s.join === 'round' ? 1 : s.join === 'bevel' ? 2 : 0)
    content.miterLimit(Math.max(1, s.miterLimit))
    if (s.dash.length && s.dash.some((d) => d > 0)) content.dash(s.dash, s.dashOffset)
  }

  /** A gradient as a shading pattern — what a stroke paints with: the shading, placed by the pattern's matrix. */
  shadingPattern(paint: Extract<ResolvedPaint, { kind: 'gradient' }>, ctx: Ctx, frame: Matrix, alpha: boolean): number {
    return this.writer.add({ PatternType: 2, Shading: ref(this.shading(paint, alpha ? 'gray' : ctx.space, alpha)), Matrix: [...compose(ctx.base, frame)] })
  }

  /**
   * A gradient as an axial or radial shading in the gradient's frame (x along
   * its axis, distance from its origin): its colours sampled along it, in the
   * stream's colour space — or, with `alpha`, its opacity as grey.
   */
  shading(paint: Extract<ResolvedPaint, { kind: 'gradient' }>, space: Space, alpha: boolean): number {
    const N = 256
    const comps = alpha || space === 'gray' ? 1 : space === 'cmyk' ? 4 : 3
    const samples = new Uint8Array(N * comps)
    const ramp = paint.ramp
    const size = ramp.length / 4
    const rampAt = (t: number): RGBA => {
      const f = t * (size - 1)
      const i = Math.min(size - 2, Math.floor(f))
      const u = f - i
      const at = (k: number) => ramp[i * 4 + k] + (ramp[i * 4 + 4 + k] - ramp[i * 4 + k]) * u
      return { r: at(0), g: at(1), b: at(2), a: at(3) }
    }
    const via = (c: CreativeColor, to: Parameters<ColorEngine['convert']>[1]) => {
      try {
        return this.engine.convert(c, to)
      } catch {
        return c
      }
    }
    for (let i = 0; i < N; i++) {
      const t = i / (N - 1)
      if (alpha) samples[i] = byte(rampAt(t).a)
      else if (space === 'gray') samples[i] = byte(luma(rampAt(t)))
      else if (space === 'rgb') {
        const c = rampAt(t)
        samples.set([byte(c.r), byte(c.g), byte(c.b)], i * 3)
      } else {
        // print: the gradient's own colours through the profile — CMYK stops mix as inks
        let c: CreativeColor
        try {
          c = sampleGradient(paint.source, t, via)
        } catch {
          c = srgb(0, 0, 0)
        }
        samples.set(this.cmykOf(c).map(byte), i * 4)
      }
    }
    const fn = this.writer.stream({ FunctionType: 0, Domain: [0, 1], Range: Array.from({ length: comps }, () => [0, 1]).flat(), Size: [N], BitsPerSample: 8 }, samples)
    return this.writer.add({
      ShadingType: paint.shape === 'radial' ? 3 : 2,
      ColorSpace: name(comps === 1 ? 'DeviceGray' : comps === 4 ? 'DeviceCMYK' : 'DeviceRGB'),
      Coords: paint.shape === 'radial' ? [0, 0, 0, 0, 0, 1] : [0, 0, 1, 0],
      Function: ref(fn),
      Extend: [true, true],
    })
  }

  gradientAlphaMask(paint: Extract<ResolvedPaint, { kind: 'gradient' }>, cmds: readonly PathCmd[], rule: 'nonzero' | 'evenodd', frame: Matrix, bounds: Rect, stroke?: DrawOp['stroke']): number {
    const inner = new PdfContent()
    const innerRes = new Resources()
    if (stroke) {
      // a stroke's alpha: the same stroke, painted with the alpha's shading as a pattern
      inner.strokePattern(innerRes.use(innerRes.pattern, 'P', this.writer.add({ PatternType: 2, Shading: ref(this.shading(paint, 'gray', true)), Matrix: [...frame] })))
      this.path(inner, cmds)
      this.strokeStyle(inner, stroke)
      inner.strokePath()
    } else {
      this.path(inner, cmds)
      inner.clip(rule)
      inner.transform(frame)
      inner.shading(innerRes.use(innerRes.shading, 'Sh', this.shading(paint, 'gray', true)))
    }
    const g = this.writer.stream(
      {
        Type: name('XObject'),
        Subtype: name('Form'),
        BBox: [bounds.x, bounds.y, bounds.x + bounds.width, bounds.y + bounds.height],
        Group: { S: name('Transparency'), CS: name('DeviceGray'), I: true },
        Resources: innerRes.dict(),
      },
      inner.toString(),
    )
    return this.writer.add({ Type: name('Mask'), S: name('Luminosity'), G: ref(g), BC: [0] })
  }

  /** A pattern as a tiling pattern: its art in a cell its tiling repeats exactly. */
  async pattern(paint: Extract<ResolvedPaint, { kind: 'pattern' }>, ctx: Ctx): Promise<number> {
    const p = paint.pattern
    const cw = p.tiling === 'brick-columns' ? p.width * 2 : p.width
    const ch = p.tiling === 'brick-rows' ? p.height * 2 : p.height
    const cell = new PdfContent()
    const cellRes = new Resources()
    const cellCtx: Ctx = { base: IDENTITY, space: ctx.space, path: null }
    // a cell holds every tile that reaches into it — neighbours' overhang, a brick's half tiles
    for (let r = -1; r <= 2; r++) {
      for (let c = -1; c <= 2; c++) {
        const o = tileOffset(p, c, r)
        if (o.x > cw || o.y > ch || o.x + 2 * p.width < 0 || o.y + 2 * p.height < 0) continue
        cell.save()
        cell.transform([1, 0, 0, 1, o.x, o.y])
        await this.nodes(paint.art, cell, cellRes, cellCtx)
        cell.restore()
      }
    }
    return this.writer.stream(
      {
        Type: name('Pattern'),
        PatternType: 1,
        PaintType: 1,
        TilingType: 1,
        BBox: [0, 0, cw, ch],
        XStep: cw,
        YStep: ch,
        Matrix: [...compose(ctx.base, paint.toDocument)],
        Resources: cellRes.dict(),
      },
      cell.toString(),
    )
  }

  /* -------------------------------------------------------------- */
  /* Placed images                                                  */
  /* -------------------------------------------------------------- */

  private readonly imageObjects = new Map<ImagePixels, Map<string, number>>()

  /**
   * A placed image (26.12): an image XObject in its rectangle. For the screen
   * a JPEG travels as the JPEG it was; otherwise the pixels are written —
   * for print, converted to process inks through the document's profile, as
   * every other RGB colour is; in a soft mask, as their luminance.
   */
  async image(op: DrawOp, px: ImagePixels, content: PdfContent, res: Resources, ctx: Ctx): Promise<void> {
    const place = op.paint.kind === 'image' && invert(op.paint.toUnit)
    if (!place) return
    const form = ctx.space === 'gray' ? null : (this.source.artwork?.(op) ?? null)
    let id = form
    if (!id) {
      const size = this.sizeFor(px, place, this.source.images?.(op) ?? this.options.images)
      const key = `${ctx.space}|${size.width}x${size.height}`
      id = this.imageObjects.get(px)?.get(key) ?? null
      if (!id) {
        const whole = size.width === px.width && size.height === px.height
        id = (ctx.space === 'rgb' && whole ? await this.jpegPassThrough(op, px) : null) ?? (await this.imageXObject(whole ? px : reduced(px, size.width, size.height), ctx.space))
        let bySize = this.imageObjects.get(px)
        if (!bySize) this.imageObjects.set(px, (bySize = new Map()))
        bySize.set(key, id)
      }
    }
    content.save()
    if (op.opacity < 1 || op.blend !== 'normal') content.graphicsState(this.graphicsState(res, { ...(op.opacity < 1 ? { ca: op.opacity, CA: op.opacity } : {}), blend: op.blend }))
    // an image fills the unit square bottom-up; the document is y-down
    content.transform(compose(place, [1, 0, 0, -1, 0, 1]))
    content.xobject(res.use(res.xobject, form ? 'Fm' : 'Im', id))
    content.restore()
  }

  /** How many of an image's pixels are written: all of them, unless it has more than it may as placed. */
  private sizeFor(px: ImagePixels, place: Matrix, policy?: ImagePolicy): { width: number; height: number } {
    const across = Math.hypot(place[0], place[1]) / 72
    const down = Math.hypot(place[2], place[3]) / 72
    const ppi = Math.min(px.width / across, px.height / down)
    if (!policy || !(ppi > policy.over)) return px
    const k = policy.ppi / ppi
    return { width: Math.max(1, Math.round(px.width * k)), height: Math.max(1, Math.round(px.height * k)) }
  }

  /** A JPEG with no transparency, written as it was placed: DCT data PDF reads natively. */
  private async jpegPassThrough(op: DrawOp, px: ImagePixels): Promise<number | null> {
    for (let i = 3; i < px.data.length; i += 4) if (px.data[i] < 255) return null
    const original = await this.source.original(op)
    if (!original || original.mimeType !== 'image/jpeg') return null
    const b = original.bytes
    // the frame header says how many components: grey or RGB pass through; CMYK JPEGs are written as pixels
    let at = 2
    let components = 0
    while (at + 9 < b.length && b[at] === 0xff) {
      const marker = b[at + 1]
      const length = (b[at + 2] << 8) | b[at + 3]
      if (marker >= 0xc0 && marker <= 0xc2) {
        components = b[at + 9]
        break
      }
      at += 2 + length
    }
    if (components !== 1 && components !== 3) return null
    return this.writer.stream(
      { Type: name('XObject'), Subtype: name('Image'), Width: px.width, Height: px.height, ColorSpace: name(components === 1 ? 'DeviceGray' : 'DeviceRGB'), BitsPerComponent: 8, Filter: name('DCTDecode'), Interpolate: true },
      b,
      { compress: false },
    )
  }

  private async imageXObject(px: ImagePixels, space: Space): Promise<number> {
    const n = px.width * px.height
    const src = px.data
    const alpha = new Uint8Array(n)
    let translucent = false
    for (let i = 0; i < n; i++) {
      alpha[i] = src[i * 4 + 3]
      if (alpha[i] < 255) translucent = true
    }
    const smask = translucent ? this.writer.stream({ Type: name('XObject'), Subtype: name('Image'), Width: px.width, Height: px.height, ColorSpace: name('DeviceGray'), BitsPerComponent: 8 }, alpha) : null
    const quality = this.options.images?.jpeg ?? null
    // a browser writes JPEGs in RGB alone: inks are kept as they are
    const jpeg = space === 'rgb' && quality !== null ? await encodeRaster(src, px.width, px.height, { format: 'jpeg', ppi: 72, colorSpace: 'srgb', quality }).catch(() => null) : null
    if (jpeg) return this.writer.stream({ Type: name('XObject'), Subtype: name('Image'), Width: px.width, Height: px.height, ColorSpace: name('DeviceRGB'), BitsPerComponent: 8, Filter: name('DCTDecode'), Interpolate: true, ...(smask ? { SMask: ref(smask) } : {}) }, jpeg, { compress: false })
    const comps = space === 'cmyk' ? 4 : space === 'rgb' ? 3 : 1
    const data = new Uint8Array(n * comps)
    const grid = space === 'cmyk' ? this.engine.srgbInkGrid() : null
    for (let i = 0; i < n; i++) {
      const r = src[i * 4]
      const g = src[i * 4 + 1]
      const b = src[i * 4 + 2]
      if (comps === 3) data.set([r, g, b], i * 3)
      else if (comps === 1) data[i] = byte(luma({ r: r / 255, g: g / 255, b: b / 255, a: 1 }))
      else data.set((grid ? gridAt(grid, [r / 255, g / 255, b / 255]) : [0, 0, 0, 1 - luma({ r: r / 255, g: g / 255, b: b / 255, a: 1 })]).map(byte), i * 4)
    }
    return this.writer.stream(
      {
        Type: name('XObject'),
        Subtype: name('Image'),
        Width: px.width,
        Height: px.height,
        ColorSpace: name(comps === 4 ? 'DeviceCMYK' : comps === 3 ? 'DeviceRGB' : 'DeviceGray'),
        BitsPerComponent: 8,
        // PDF/X forbids asking the viewer to smooth an image; the screen profile asks
        ...(space === 'rgb' ? { Interpolate: true } : {}),
        ...(smask ? { SMask: ref(smask) } : {}),
      },
      data,
    )
  }

  /* -------------------------------------------------------------- */
  /* Drawn as pixels                                                */
  /* -------------------------------------------------------------- */

  private platesFor(): ReturnType<PdfSource['plates']> {
    return (this.plates ??= this.source.plates())
  }

  /**
   * Draw a node as an image at the stated resolution, its coverage as a soft
   * mask, its own opacity and blend mode applied as it is placed. For print
   * the image's channels are inks: the node drawn on each plate.
   */
  async flatten(node: DisplayNode, bounds: Rect, content: PdfContent, res: Resources, ctx: Ctx): Promise<void> {
    if (isEmpty(bounds) || bounds.width <= 0 || bounds.height <= 0) return
    const scale = this.options.rasterPpi / 72
    const w = Math.max(1, Math.min(MAX_IMAGE_SIDE, Math.ceil(bounds.width * scale)))
    const h = Math.max(1, Math.min(MAX_IMAGE_SIDE, Math.ceil(bounds.height * scale)))
    const sx = w / bounds.width
    const sy = h / bounds.height
    this.lowestPpi = Math.min(this.lowestPpi, Math.min(sx, sy) * 72)
    const view: Matrix = [sx, 0, 0, sy, -bounds.x * sx, -bounds.y * sy]
    const render = (n: DisplayNode): SoftSurface => softRender([bare(n)], view, w, h, undefined, { rasterScale: Math.min(sx, sy) })
    await breathe()
    const screen = render(node)
    const count = w * h
    const alpha = new Uint8Array(count)
    let translucent = false
    for (let i = 0; i < count; i++) {
      alpha[i] = byte(screen.data[i * 4 + 3])
      if (alpha[i] < 255) translucent = true
    }
    let colorSpace: PdfValue
    let data: Uint8Array
    const plates = ctx.space === 'cmyk' && ctx.path ? this.platesFor() : null
    const plateNodes = plates && ctx.path ? plates.lists.map((l) => nodeAt(l, ctx.path!)) : null
    if (plates && plateNodes && plateNodes.every((n) => n)) {
      // each ink's share, read from that plate: 1 − its lightness where it paints
      const planes = plateNodes.map((n) => {
        const s = render(n!)
        const plane = new Uint8Array(count)
        for (let i = 0; i < count; i++) {
          const a = s.data[i * 4 + 3]
          plane[i] = a > 1e-6 ? byte(1 - s.data[i * 4] / a) : 0
        }
        return plane
      })
      ;({ data, colorSpace } = this.inkPixels(plates.inks, planes, count))
    } else {
      const comps = ctx.space === 'cmyk' ? 4 : ctx.space === 'rgb' ? 3 : 1
      data = new Uint8Array(count * comps)
      if (ctx.space === 'cmyk' && this.rgbToCmyk === undefined) {
        const t = this.engine.cmykProfile ? profileTransform(SRGB_PROFILE, this.engine.cmykProfile, { intent: this.engine.settings.intent, bpc: this.engine.settings.bpc }) : null
        this.rgbToCmyk = t ? bakeGrid(t, 3, 4, 17) : null
      }
      for (let i = 0; i < count; i++) {
        const a = screen.data[i * 4 + 3]
        const px: RGBA = a > 1e-6 ? { r: screen.data[i * 4] / a, g: screen.data[i * 4 + 1] / a, b: screen.data[i * 4 + 2] / a, a } : { r: 1, g: 1, b: 1, a: 0 }
        if (comps === 1) data[i] = byte(luma(px))
        else if (comps === 3) data.set([byte(px.r), byte(px.g), byte(px.b)], i * 3)
        else data.set((this.rgbToCmyk ? gridAt(this.rgbToCmyk, [px.r, px.g, px.b]) : [0, 0, 0, 1 - luma(px)]).map(byte), i * 4)
      }
      colorSpace = name(comps === 1 ? 'DeviceGray' : comps === 3 ? 'DeviceRGB' : 'DeviceCMYK')
    }
    const smask = translucent ? this.writer.stream({ Type: name('XObject'), Subtype: name('Image'), Width: w, Height: h, ColorSpace: name('DeviceGray'), BitsPerComponent: 8 }, alpha) : null
    const image = this.writer.stream(
      { Type: name('XObject'), Subtype: name('Image'), Width: w, Height: h, ColorSpace: colorSpace, BitsPerComponent: 8, ...(smask ? { SMask: ref(smask) } : {}) },
      data,
    )
    content.save()
    if (node.opacity < 1 || node.blend !== 'normal') content.graphicsState(this.graphicsState(res, { ...(node.opacity < 1 ? { ca: node.opacity, CA: node.opacity } : {}), blend: node.blend }))
    // an image fills the unit square bottom-up; the document is y-down
    content.transform([bounds.width, 0, 0, -bounds.height, bounds.x, bounds.y + bounds.height])
    content.xobject(res.use(res.xobject, 'Im', image))
    content.restore()
  }

  /** Pixels in inks: the process four, and each spot that is in them, as its own channel. */
  private inkPixels(inks: readonly Ink[], planes: readonly Uint8Array[], count: number): { data: Uint8Array; colorSpace: PdfValue } {
    const spots = inks.map((ink, k) => (ink.kind === 'spot' && planes[k].some((v) => v > 0) ? k : -1)).filter((k) => k >= 0)
    const channels = [0, 1, 2, 3, ...spots]
    const data = new Uint8Array(count * channels.length)
    for (let i = 0; i < count; i++) for (let c = 0; c < channels.length; c++) data[i * channels.length + c] = planes[channels[c]][i]
    if (!spots.length) return { data, colorSpace: name('DeviceCMYK') }
    const fn = this.writer.stream({ FunctionType: 4, Domain: Array.from({ length: channels.length }, () => [0, 1]).flat(), Range: [0, 1, 0, 1, 0, 1, 0, 1] }, deviceNTint(spots.map((k) => this.cmykOf(inks[k].appearance))))
    return { data, colorSpace: ref(this.writer.add([name('DeviceN'), channels.map((k) => name(inks[k].name)), name('DeviceCMYK'), ref(fn)])) }
  }

  /** Plates as an opaque picture in `area`: what transparency resolved here is written as. */
  inkImage(inks: readonly Ink[], planes: readonly Float32Array[], width: number, height: number, area: Rect, content: PdfContent, res: Resources): void {
    const { data, colorSpace } = this.inkPixels(inks, planes.map((p) => Uint8Array.from(p, byte)), width * height)
    const image = this.writer.stream({ Type: name('XObject'), Subtype: name('Image'), Width: width, Height: height, ColorSpace: colorSpace, BitsPerComponent: 8 }, data)
    this.lowestPpi = Math.min(this.lowestPpi, (width / area.width) * 72)
    content.save()
    content.transform([area.width, 0, 0, -area.height, area.x, area.y + area.height])
    content.xobject(res.use(res.xobject, 'Im', image))
    content.restore()
  }

  /* -------------------------------------------------------------- */
  /* Text                                                           */
  /* -------------------------------------------------------------- */

  /** Set a shape's glyphs as text, or answer false to have it drawn as outlines. */
  async text(op: DrawOp, content: PdfContent, res: Resources, ctx: Ctx): Promise<boolean> {
    if (op.paint.kind !== 'solid') return false
    const glyphs = this.source.glyphs(op)
    if (!glyphs) return false
    if (!glyphs.length) return true
    const source = ctx.space === 'cmyk' ? this.source.sourceOf(op.paint.color) : undefined
    const alpha = op.opacity * op.paint.color.a
    content.save()
    if (alpha < 1 || op.blend !== 'normal' || source?.overprint) {
      content.graphicsState(this.graphicsState(res, { ...(alpha < 1 ? { ca: alpha } : {}), blend: op.blend, ...(source?.overprint ? { overprintFill: true } : {}) }))
    }
    this.colorOps(content, res, op.paint.color, ctx, false)
    content.beginText()
    let lastFont = ''
    for (const g of glyphs) {
      const use = this.fontUse(g.face, g.weight)
      const fontKey = res.use(res.font, 'F', use.id)
      if (g.text || !use.glyphs.has(g.glyphId)) use.glyphs.set(g.glyphId, g.text || use.glyphs.get(g.glyphId) || '')
      if (fontKey !== lastFont) {
        content.font(fontKey, 1)
        lastFont = fontKey
      }
      if (g.actual !== undefined) content.op(['/Span', serialize({ ActualText: pdfText(g.actual) })], 'BDC')
      // text space is one em: font units through the glyph's placement
      content.textMatrix(compose(g.matrix, [use.upem, 0, 0, use.upem, 0, 0]))
      content.showGlyphs([g.glyphId])
      if (g.actual !== undefined) content.op([], 'EMC')
    }
    content.endText()
    content.restore()
    return true
  }

  private fontUse(face: FontFaceRecord, weight: number): FontUse {
    const key = `${face.family}|${face.weight}|${face.italic}|${face.assetId ?? ''}|${weight}`
    let use = this.fonts.get(key)
    if (!use) {
      const bytes = new Uint8Array(fontBytes.get(face)!)
      use = { face, weight, glyphs: new Map(), id: this.writer.reserve(), upem: readFontTables(bytes).unitsPerEm }
      this.fonts.set(key, use)
    }
    return use
  }

  /** Embed every face used — cut to the glyphs drawn, or whole — as a static instance at the weight drawn. */
  async embedFonts(): Promise<void> {
    for (const use of this.fonts.values()) {
      const bytes = fontBytes.get(use.face)!
      const tables = readFontTables(new Uint8Array(bytes))
      const subset = this.options.text === 'subset' && tables.embedding.subsettable
      let program: Uint8Array | null = null
      if (this.options.subsetWasm) {
        const glyphs = subset ? [0, ...use.glyphs.keys()] : [...tables.advances.keys()]
        program = await subsetFont(bytes, [], this.options.subsetWasm, { glyphs, retainGids: true, pin: [['wght', use.weight]] })
      }
      program ??= new Uint8Array(bytes)
      writeType0Font(this.writer, program, use.glyphs, { subset, seed: `${use.face.family}-${use.weight}-${[...use.glyphs.keys()].join(',')}`, id: use.id, bare: this.options.bareFonts })
    }
  }
}

/** An image brought down to a size: each pixel the mean of those it stands for, weighed by how opaque they are. */
export function reduced(px: ImagePixels, width: number, height: number): ImagePixels {
  const out = new Uint8ClampedArray(width * height * 4)
  const [fx, fy] = [px.width / width, px.height / height]
  for (let y = 0; y < height; y++) {
    const [y0, y1] = [Math.floor(y * fy), Math.max(Math.floor(y * fy) + 1, Math.min(px.height, Math.round((y + 1) * fy)))]
    for (let x = 0; x < width; x++) {
      const [x0, x1] = [Math.floor(x * fx), Math.max(Math.floor(x * fx) + 1, Math.min(px.width, Math.round((x + 1) * fx)))]
      let [r, g, b, a] = [0, 0, 0, 0]
      for (let v = y0; v < y1; v++) {
        for (let u = x0; u < x1; u++) {
          const i = (v * px.width + u) * 4
          const w = px.data[i + 3]
          r += px.data[i] * w
          g += px.data[i + 1] * w
          b += px.data[i + 2] * w
          a += w
        }
      }
      const at = (y * width + x) * 4
      if (a) {
        out[at] = r / a
        out[at + 1] = g / a
        out[at + 2] = b / a
      }
      out[at + 3] = a / ((y1 - y0) * (x1 - x0))
    }
  }
  return { width, height, data: out }
}

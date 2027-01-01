import { isEmpty, type Rect } from '../../../object/bounds'
import { invert, type Matrix } from '../../../object/transform'
import type { FidelityNote } from '../../../services/exportPipeline'
import { fontBytes, type FontFaceRecord } from '../../../services/fonts'
import { creativeImages, type ImagePixels } from '../../../services/images'
import { subsetFont } from '../../../services/harfbuzz'
import { readFontTables } from '../../../services/pdf/pdfFonts'
import { encodePng } from '../../../services/png'
import type { Palette } from '../../../services/swatches'
import { strokeOutline } from '../editor/effects'
import type { TracePayload } from '../model/types'
import { tileOffset, type DisplayNode, type DrawOp, type LayerOp, type ResolvedPaint, type RGBA } from '../render/displayList'
import { softRender } from '../render/softRaster'
import { ensureImages, type PreparedTarget } from './exportPrep'
import { svgTarget } from './notes'
import { drawFlattened, layerFlattened, notesForTargets, strokeFeature } from './fidelity'
import { fmt, pathCommands, svgPathData } from './pathOut'
import type { TextExport } from './pdfExport'
import { liveGlyphs, textObjectEmbeddable } from './textRuns'

/**
 * SVG from a Trace drawing (26.12) — one artboard a file, in the artboard's
 * own coordinates (the view box is the artboard, so a point at (10, 20) in
 * the drawing is at (10, 20) in the file).
 *
 * The stance #156 asks for, on what SVG cannot express, is the fidelity
 * table's (`fidelity.ts`), and nothing here approximates without saying so:
 *
 * - **native**: paths and fill rules, strokes SVG's own stroke draws (any
 *   paint), solid colour, linear and radial gradients (their own stops when
 *   they mix in sRGB, the ramp sampled closely enough to be the same
 *   gradient when they mix in another space), patterns, clipping groups,
 *   opacity masks (luminance masks), opacity and blend modes (`mix-blend-mode`),
 *   layers as top-level groups, text;
 * - **converted**: CMYK and spot colours to the sRGB the canvas shows them as;
 * - **outlined**: aligned strokes, width profiles, corner-aligned dashes;
 * - **flattened** into an embedded PNG at the stated resolution: raster
 *   effects (SVG filters render differently in every viewer; a stated
 *   rasterisation renders the same everywhere), conic and freeform
 *   gradients, knockout groups and non-isolated groups (SVG groups that clip,
 *   mask or fade are always isolated);
 * - **lost**: overprint.
 *
 * Text, by the export's option: `outline` draws the glyphs; `live` writes
 * text naming its font, which the viewer must have; `subset` embeds the
 * glyphs used as a web font (a static instance at the weight drawn), where
 * the font's licence allows embedding.
 */

export interface SvgExportInput {
  payload: TracePayload
  /** One artboard's id; absent or null, the first artboard (each artboard is its own file). */
  target?: string | null
  text: TextExport
  rasterPpi: number
  title: string
  palette?: Palette
  documentId?: string | null
  subsetWasm?: () => Promise<ArrayBuffer>
  signal?: AbortSignal
}

export interface SvgExportResult {
  svg: string
  notes: FidelityNote[]
}

const BLENDS = new Set(['multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'])
const MAX_IMAGE_SIDE = 10000
const clamp01 = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v)

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function hex(c: RGBA): string {
  const h = (v: number) => Math.round(clamp01(v) * 255).toString(16).padStart(2, '0')
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`
}

const matrix = (m: Matrix) => `matrix(${m.map(fmt).join(' ')})`

function base64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

/** A node drawn without its own opacity and blend — applied to the image that stands for it. */
function bare<T extends DisplayNode>(n: T): T {
  return { ...n, opacity: 1, blend: 'normal' }
}

interface WebFont {
  face: FontFaceRecord
  weight: number
  chars: Set<number>
}

class SvgWriter {
  readonly defs: string[] = []
  private counter = 0
  private readonly fonts = new Map<string, WebFont>()
  prep!: PreparedTarget
  lowestPpi = Infinity

  constructor(readonly input: SvgExportInput) {}

  id(prefix: string): string {
    return `${prefix}${++this.counter}`
  }

  /** `opacity` and `mix-blend-mode`, as attributes. */
  composite(opacity: number, blend: string, isolate = false): string {
    let out = ''
    if (opacity < 1) out += ` opacity="${fmt(opacity)}"`
    const style: string[] = []
    if (blend !== 'normal' && BLENDS.has(blend)) style.push(`mix-blend-mode:${blend}`)
    if (isolate) style.push('isolation:isolate')
    if (style.length) out += ` style="${style.join(';')}"`
    return out
  }

  async nodes(list: readonly DisplayNode[]): Promise<string> {
    let out = ''
    for (const n of list) {
      if (this.input.signal?.aborted) throw new DOMException('cancelled', 'AbortError')
      out += n.kind === 'draw' ? await this.draw(n) : await this.layer(n)
    }
    return out
  }

  async layer(l: LayerOp): Promise<string> {
    if (layerFlattened('svg', l)) return this.flatten(l, l.bounds)
    let attrs = ''
    if (l.clip) {
      const id = this.id('clip')
      this.defs.push(`<clipPath id="${id}" clipPathUnits="userSpaceOnUse"><path d="${svgPathData(pathCommands(l.clip.geometry, l.clip.world))}" clip-rule="${l.clip.rule === 'evenodd' ? 'evenodd' : 'nonzero'}"/></clipPath>`)
      attrs += ` clip-path="url(#${id})"`
    }
    if (l.mask) attrs += ` mask="url(#${await this.mask(l.mask, l.bounds)})"`
    attrs += this.composite(l.opacity, l.blend)
    const inner = await this.nodes(l.children)
    return attrs ? `<g${attrs}>${inner}</g>` : inner
  }

  /**
   * An opacity mask: its artwork's luminance — over black when it clips (what
   * the mask leaves empty hides), over white when not — inverted on request.
   */
  async mask(mask: NonNullable<LayerOp['mask']>, bounds: Rect): Promise<string> {
    const id = this.id('mask')
    const box = `x="${fmt(bounds.x)}" y="${fmt(bounds.y)}" width="${fmt(bounds.width)}" height="${fmt(bounds.height)}"`
    let content = await this.nodes(mask.nodes)
    if (!mask.clip || mask.invert) content = `<rect ${box} fill="${mask.clip ? '#000000' : '#ffffff'}"/>${content}`
    if (mask.invert) {
      const f = this.id('invert')
      this.defs.push(`<filter id="${f}" filterUnits="userSpaceOnUse" ${box} color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="-1 0 0 0 1 0 -1 0 0 1 0 0 -1 0 1 0 0 0 1 0"/></filter>`)
      content = `<g filter="url(#${f})">${content}</g>`
    }
    this.defs.push(`<mask id="${id}" maskUnits="userSpaceOnUse" ${box} style="mask-type:luminance" color-interpolation="sRGB">${content}</mask>`)
    return id
  }

  /** A paint as an SVG paint: a colour, or a gradient or pattern defined once. */
  async paint(paint: ResolvedPaint): Promise<{ value: string; opacity: number }> {
    if (paint.kind === 'solid') return { value: hex(paint.color), opacity: clamp01(paint.color.a) }
    if (paint.kind === 'gradient') return { value: `url(#${this.gradient(paint)})`, opacity: 1 }
    if (paint.kind === 'pattern') return { value: `url(#${await this.pattern(paint)})`, opacity: 1 }
    return { value: 'none', opacity: 1 }
  }

  gradient(paint: Extract<ResolvedPaint, { kind: 'gradient' }>): string {
    const id = this.id('grad')
    const frame = invert(paint.toFrame) ?? [1, 0, 0, 1, 0, 0]
    const g = paint.source
    // a gradient mixing in sRGB is SVG's own, stop for stop; any other space is sampled along its ramp
    const own = g.interpolation === 'srgb' && g.stops.every((s) => (s.midpoint ?? 0.5) === 0.5 && s.color.space === 'srgb')
    const stops: string[] = []
    const stop = (offset: number, c: RGBA) => stops.push(`<stop offset="${fmt(offset)}" stop-color="${hex(c)}"${c.a < 1 ? ` stop-opacity="${fmt(clamp01(c.a))}"` : ''}/>`)
    if (own) {
      for (const s of [...g.stops].sort((a, b) => a.offset - b.offset)) {
        const [r, gg, b] = s.color.components
        stop(clamp01(s.offset), { r, g: gg, b, a: s.color.alpha })
      }
    } else {
      const ramp = paint.ramp
      const size = ramp.length / 4
      const N = 33
      for (let i = 0; i < N; i++) {
        const k = Math.round((i / (N - 1)) * (size - 1)) * 4
        stop(i / (N - 1), { r: ramp[k], g: ramp[k + 1], b: ramp[k + 2], a: ramp[k + 3] })
      }
    }
    const geometry = paint.shape === 'radial' ? 'cx="0" cy="0" r="1" fx="0" fy="0"' : 'x1="0" y1="0" x2="1" y2="0"'
    const tag = paint.shape === 'radial' ? 'radialGradient' : 'linearGradient'
    this.defs.push(`<${tag} id="${id}" gradientUnits="userSpaceOnUse" ${geometry} gradientTransform="${matrix(frame)}">${stops.join('')}</${tag}>`)
    return id
  }

  async pattern(paint: Extract<ResolvedPaint, { kind: 'pattern' }>): Promise<string> {
    const id = this.id('pattern')
    const p = paint.pattern
    const cw = p.tiling === 'brick-columns' ? p.width * 2 : p.width
    const ch = p.tiling === 'brick-rows' ? p.height * 2 : p.height
    let cell = ''
    const art = await this.nodes(paint.art)
    // a cell holds every tile that reaches into it — neighbours' overhang, a brick's half tiles
    for (let r = -1; r <= 2; r++) {
      for (let c = -1; c <= 2; c++) {
        const o = tileOffset(p, c, r)
        if (o.x > cw || o.y > ch || o.x + 2 * p.width < 0 || o.y + 2 * p.height < 0) continue
        cell += `<g transform="translate(${fmt(o.x)} ${fmt(o.y)})">${art}</g>`
      }
    }
    this.defs.push(`<pattern id="${id}" patternUnits="userSpaceOnUse" x="0" y="0" width="${fmt(cw)}" height="${fmt(ch)}" patternTransform="${matrix(paint.toDocument)}">${cell}</pattern>`)
    return id
  }

  async draw(op: DrawOp): Promise<string> {
    if (op.paint.kind === 'image') return this.image(op, op.paint.image)
    if (this.input.text !== 'outline') {
      const text = await this.text(op)
      if (text !== null) return text
    }
    if (drawFlattened('svg', op)) return this.flatten(op, op.bounds)
    const stroke = op.coverage === 'stroke'
    const native = stroke && strokeFeature(op) === 'strokes'
    const { value, opacity } = await this.paint(op.paint)
    const composite = this.composite(op.opacity, op.blend)
    if (native) {
      const s = op.stroke!
      const d = svgPathData(pathCommands(op.geometry, op.world))
      if (!d) return ''
      let attrs = ` fill="none" stroke="${value}" stroke-width="${fmt(s.width)}"`
      if (opacity < 1) attrs += ` stroke-opacity="${fmt(opacity)}"`
      if (s.cap !== 'butt') attrs += ` stroke-linecap="${s.cap}"`
      if (s.join !== 'miter') attrs += ` stroke-linejoin="${s.join}"`
      else if (s.miterLimit !== 4) attrs += ` stroke-miterlimit="${fmt(Math.max(1, s.miterLimit))}"`
      if (s.dash.length && s.dash.some((v) => v > 0)) attrs += ` stroke-dasharray="${s.dash.map(fmt).join(' ')}"${s.dashOffset ? ` stroke-dashoffset="${fmt(s.dashOffset)}"` : ''}`
      return `<path d="${d}"${attrs}${composite}/>`
    }
    const geometry = stroke ? strokeOutline(op.geometry, op.world, op.clipRule ?? 'nonzero', op.stroke!) : op.geometry
    const d = svgPathData(pathCommands(geometry, stroke ? undefined : op.world))
    if (!d) return ''
    const rule = !stroke && op.rule === 'evenodd' ? ' fill-rule="evenodd"' : ''
    return `<path d="${d}" fill="${value}"${opacity < 1 ? ` fill-opacity="${fmt(opacity)}"` : ''}${rule}${composite}/>`
  }

  /** A placed image (26.12): the file as it was placed, embedded — a JPEG stays a JPEG — in its rectangle. */
  async image(op: DrawOp, px: ImagePixels): Promise<string> {
    const object = this.prep.scene.tree.objects[op.objectId]
    if (!object || object.domain.type !== 'trace.image') return ''
    const d = object.domain
    const original = await creativeImages.original(d.source.blobId)
    const href =
      original && ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(original.mimeType)
        ? `data:${original.mimeType};base64,${base64(original.bytes)}`
        : `data:image/png;base64,${base64(await encodePng(new Uint8Array(px.data.buffer, px.data.byteOffset, px.data.byteLength), px.width, px.height, { srgb: true }))}`
    return `<image width="${fmt(d.width)}" height="${fmt(d.height)}" preserveAspectRatio="none" transform="${matrix(op.world)}" href="${href}"${this.composite(op.opacity, op.blend)}/>`
  }

  /** Draw nodes as an embedded PNG at the stated resolution; their opacity and blend on the image. */
  async flatten(node: DisplayNode, bounds: Rect): Promise<string> {
    if (isEmpty(bounds) || bounds.width <= 0 || bounds.height <= 0) return ''
    const scale = this.input.rasterPpi / 72
    const w = Math.max(1, Math.min(MAX_IMAGE_SIDE, Math.ceil(bounds.width * scale)))
    const h = Math.max(1, Math.min(MAX_IMAGE_SIDE, Math.ceil(bounds.height * scale)))
    const sx = w / bounds.width
    const sy = h / bounds.height
    this.lowestPpi = Math.min(this.lowestPpi, Math.min(sx, sy) * 72)
    await new Promise<void>((r) => setTimeout(r, 0))
    const surface = softRender([bare(node)], [sx, 0, 0, sy, -bounds.x * sx, -bounds.y * sy], w, h, undefined, { rasterScale: Math.min(sx, sy) })
    const rgba = new Uint8Array(w * h * 4)
    for (let i = 0; i < w * h; i++) {
      const a = surface.data[i * 4 + 3]
      rgba[i * 4 + 3] = Math.round(clamp01(a) * 255)
      if (a > 0) for (let k = 0; k < 3; k++) rgba[i * 4 + k] = Math.round(clamp01(surface.data[i * 4 + k] / a) * 255)
    }
    const png = await encodePng(rgba, w, h, { srgb: true })
    return `<image x="${fmt(bounds.x)}" y="${fmt(bounds.y)}" width="${fmt(bounds.width)}" height="${fmt(bounds.height)}" preserveAspectRatio="none" href="data:image/png;base64,${base64(png)}"${this.composite(node.opacity, node.blend)}/>`
  }

  /**
   * A text object's first fill as SVG text: each cluster placed where the
   * canvas placed it, so kerning, tracking and shaping survive a viewer that
   * shapes differently. Null when the op is to be drawn as outlines.
   */
  async text(op: DrawOp): Promise<string | null> {
    if (op.paint.kind !== 'solid') return null
    const subset = this.input.text === 'subset'
    const live = liveGlyphs(this.prep, op, subset)
    if (!live) return null
    if (!live.glyphs.length) return ''
    const fill = `fill="${hex(op.paint.color)}"${op.paint.color.a < 1 ? ` fill-opacity="${fmt(clamp01(op.paint.color.a))}"` : ''}`
    const runs: string[] = []
    let run: { font: string; size: number; spans: string[] } | null = null
    const close = () => {
      if (run && run.spans.length) runs.push(`<text ${run.font} font-size="${fmt(run.size)}" ${fill}>${run.spans.join('')}</text>`)
      run = null
    }
    live.glyphs.forEach((g, i) => {
      const t = live.textOf(g, i)
      if (!t) return
      const upem = this.upem(g.face)
      for (const ch of t) this.webFont(g.face, g.weight).chars.add(ch.codePointAt(0)!)
      const font = `font-family="${esc(g.face.family)}" font-weight="${g.weight}"${g.face.italic ? ' font-style="italic"' : ''}`
      const m = g.m
      const upright = Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9 && m[0] > 0 && Math.abs(m[0] + m[3]) < 1e-9
      if (upright) {
        const size = m[0] * upem
        const current = run as { font: string; size: number; spans: string[] } | null
        if (!current || current.font !== font || Math.abs(current.size - size) > 1e-6) {
          close()
          run = { font, size, spans: [] }
        }
        run!.spans.push(`<tspan x="${fmt(m[4])}" y="${fmt(m[5])}">${esc(t)}</tspan>`)
      } else {
        // on a path or slanted: the glyph's own placement, font units as user units
        close()
        runs.push(`<text ${font} font-size="${fmt(upem)}" ${fill} transform="${matrix([m[0], m[1], -m[2], -m[3], m[4], m[5]])}">${esc(t)}</text>`)
      }
    })
    close()
    return `<g transform="${matrix(live.world)}"${this.composite(op.opacity, op.blend)} xml:space="preserve">${runs.join('')}</g>`
  }

  private upem(face: FontFaceRecord): number {
    const bytes = fontBytes.get(face)
    return bytes ? readFontTables(new Uint8Array(bytes)).unitsPerEm : 1000
  }

  private webFont(face: FontFaceRecord, weight: number): WebFont {
    const key = `${face.family}|${face.weight}|${face.italic}|${face.assetId ?? ''}|${weight}`
    let f = this.fonts.get(key)
    if (!f) this.fonts.set(key, (f = { face, weight, chars: new Set() }))
    return f
  }

  /** The faces used, each cut to the characters drawn — a static instance at the weight drawn — as web fonts. */
  async embedFonts(): Promise<void> {
    if (this.input.text !== 'subset' || !this.input.subsetWasm) return
    const rules: string[] = []
    for (const f of this.fonts.values()) {
      const bytes = fontBytes.get(f.face)
      if (!bytes) continue
      const subset = await subsetFont(bytes, f.chars, this.input.subsetWasm, { pin: [['wght', f.weight]] })
      if (!subset) continue
      rules.push(`@font-face{font-family:"${f.face.family.replace(/"/g, '')}";src:url(data:font/ttf;base64,${base64(subset)}) format("truetype");font-weight:${f.weight};font-style:${f.face.italic ? 'italic' : 'normal'}}`)
    }
    if (rules.length) this.defs.unshift(`<style>${rules.join('')}</style>`)
  }
}

/** The layers the top of a display list belongs to, in order: each run of nodes under one layer. */
function layerRuns(prep: PreparedTarget, nodes: readonly DisplayNode[]): { layerId: string | null; nodes: DisplayNode[] }[] {
  const tree = prep.scene.tree
  const rootOf = (id: string): string | null => {
    let o = tree.objects[id]
    while (o?.parentId) o = tree.objects[o.parentId]
    return o && o.domain.type === 'trace.layer' ? o.id : null
  }
  const runs: { layerId: string | null; nodes: DisplayNode[] }[] = []
  for (const n of nodes) {
    const layer = rootOf(n.objectId)
    const last = runs[runs.length - 1]
    if (last && last.layerId === layer) last.nodes.push(n)
    else runs.push({ layerId: layer, nodes: [n] })
  }
  return runs
}

export { svgNotes } from './notes'

export async function exportSvg(input: SvgExportInput): Promise<SvgExportResult> {
  await ensureImages(input.payload)
  const prep = svgTarget(input)
  const w = new SvgWriter(input)
  w.prep = prep
  const tree = prep.scene.tree
  const used = new Set<string>()
  let body = ''
  for (const run of layerRuns(prep, prep.nodes)) {
    const inner = await w.nodes(run.nodes)
    const layer = run.layerId ? tree.objects[run.layerId] : null
    if (!layer) {
      body += inner
      continue
    }
    // a layer is a top-level group, named as it is in the Layers panel
    let id = `layer-${layer.name.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'layer'}`
    while (used.has(id)) id += '-'
    used.add(id)
    body += `<g id="${id}" inkscape:groupmode="layer" inkscape:label="${esc(layer.name)}">${inner}</g>`
  }
  await w.embedFonts()
  const b = prep.trim
  const svg =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" version="1.1" width="${fmt(b.width)}" height="${fmt(b.height)}" viewBox="${fmt(b.x)} ${fmt(b.y)} ${fmt(b.width)} ${fmt(b.height)}">\n` +
    `<title>${esc(input.title)}</title>\n` +
    (w.defs.length ? `<defs>${w.defs.join('')}</defs>\n` : '') +
    `${body}\n</svg>\n`
  const ppi = Number.isFinite(w.lowestPpi) ? Math.floor(w.lowestPpi) : input.rasterPpi
  return { svg, notes: notesForTargets(input.payload, [prep], { kind: 'svg', ppi, text: input.text, profile: 'sRGB' }, (id) => textObjectEmbeddable(input.payload, id)) }
}


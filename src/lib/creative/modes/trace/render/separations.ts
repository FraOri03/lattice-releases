import type { Rect } from '../../../object/bounds'
import type { Matrix } from '../../../object/transform'
import type { CreativeColor } from '../../../services/color'
import { convert } from '../../../services/color'
import { engineFor, type ColorEngine } from '../../../services/colorManagement'
import { gridAt } from '../../../services/icc'
import type { ImagePixels } from '../../../services/images'
import { PROCESS_INKS, REGISTRATION, type Ink, type Separations } from '../../../services/separations'
import { resolveSwatch, type Palette } from '../../../services/swatches'
import { SceneIndex } from '../model/scene'
import { DEFAULT_RASTER_PPI, type Appearance, type Paint, type TracePayload } from '../model/types'
import { compileScene, type DisplayNode } from './displayList'
import { displayResolver, type ColorResolver, type PaintUse, type RGBA } from './paint'
import { softRender } from './softRaster'

/**
 * A Trace document's separations (26.11): its plates, rendered from its own
 * display list — compiled once per plate through a resolver that answers, for
 * every colour, that plate's share of the ink — by the reference rasteriser.
 *
 * A plate is drawn as the paper's lightness, 1 − ink, so the rasteriser's
 * ordinary compositing is the ink arithmetic: a translucent colour is a
 * translucent amount of ink, a knockout paints the paper back, and a blend
 * mode on lightness is the blend mode a subtractive space defines (PDF
 * applies separable blend modes to the complements of process colours —
 * which is what this does). An overprinting colour is simply not drawn on
 * the plates it does not use.
 *
 * Masks resolve through the screen's colours: a mask's luminance is how the
 * artwork looks, whatever plate is being drawn.
 */

const WHITE: RGBA = { r: 1, g: 1, b: 1, a: 1 }
const NOTHING: RGBA = { r: 1, g: 1, b: 1, a: 0 }

/**
 * Naive process inks for a colour with no CMYK profile to convert it —
 * `1 − RGB` with all the grey in black. Only reached when the document has no
 * CMYK profile, and then the separations say they are approximate.
 */
function naiveInks(color: CreativeColor): number[] {
  const [r, g, b] = convert(color, 'srgb').components.map((v) => Math.min(1, Math.max(0, v)))
  const k = 1 - Math.max(r, g, b)
  if (k >= 1) return [0, 0, 0, 1]
  return [(1 - r - k) / (1 - k), (1 - g - k) / (1 - k), (1 - b - k) / (1 - k), k]
}

/** What one colour puts on one plate, 0..1, and whether that was guessed. */
function plateShare(engine: ColorEngine, color: CreativeColor, use: PaintUse | undefined, ink: Ink, index: number): { v: number; guessed: boolean } {
  if (use?.spot?.name === REGISTRATION) return { v: use.spot.tint, guessed: false }
  if (use?.spot) return { v: ink.kind === 'spot' && ink.name === use.spot.name ? use.spot.tint : 0, guessed: false }
  if (ink.kind === 'spot') return { v: 0, guessed: false }
  const managed = engine.inks(color)
  if (managed) return { v: managed[index] ?? 0, guessed: false }
  return { v: naiveInks(color)[index] ?? 0, guessed: true }
}

const PROCESS_PLANES = new WeakMap<ImagePixels, Map<string, { planes: ImagePixels[]; guessed: boolean }>>()

/**
 * A placed image's four process plates (26.12): each pixel's inks through the
 * document's profile, drawn as the paper's lightness — computed once for all
 * four, since every pixel's conversion gives all four at once.
 */
function processPlanes(engine: ColorEngine, image: ImagePixels): { planes: ImagePixels[]; guessed: boolean } {
  let byEngine = PROCESS_PLANES.get(image)
  if (!byEngine) PROCESS_PLANES.set(image, (byEngine = new Map()))
  const hit = byEngine.get(engine.key)
  if (hit) return hit
  const grid = engine.srgbInkGrid()
  const n = image.width * image.height
  const data = [0, 1, 2, 3].map(() => new Uint8ClampedArray(n * 4))
  const src = image.data
  for (let i = 0; i < n; i++) {
    const r = src[i * 4] / 255
    const g = src[i * 4 + 1] / 255
    const b = src[i * 4 + 2] / 255
    const inks = grid ? gridAt(grid, [r, g, b]) : naiveInks({ space: 'srgb', components: [r, g, b], alpha: 1 })
    for (let k = 0; k < 4; k++) {
      const v = Math.round((1 - Math.min(1, Math.max(0, inks[k]))) * 255)
      const o = data[k]
      o[i * 4] = o[i * 4 + 1] = o[i * 4 + 2] = v
      o[i * 4 + 3] = src[i * 4 + 3]
    }
  }
  const out = { planes: data.map((d) => ({ width: image.width, height: image.height, data: d })), guessed: !grid }
  if (byEngine.size > 4) byEngine.clear()
  byEngine.set(engine.key, out)
  return out
}

/** An image on a spot plate: no ink of it, anywhere — paper where the image is. */
const BLANK_PLANES = new WeakMap<ImagePixels, ImagePixels>()
function blankPlane(image: ImagePixels): ImagePixels {
  let p = BLANK_PLANES.get(image)
  if (!p) {
    const d = new Uint8ClampedArray(image.data.length)
    for (let i = 0; i < d.length; i += 4) {
      d[i] = d[i + 1] = d[i + 2] = 255
      d[i + 3] = image.data[i + 3]
    }
    BLANK_PLANES.set(image, (p = { width: image.width, height: image.height, data: d }))
  }
  return p
}

/** The resolver that draws plate `index`: each colour as the paper's lightness after its ink. */
export function plateResolver(engine: ColorEngine, inks: readonly Ink[], index: number, report: { guessed: boolean }): ColorResolver {
  const ink = inks[index]
  return {
    key: `plate:${index}:${ink.name}:${engine.key}`,
    engine,
    resolveImage(image) {
      if (ink.kind === 'spot') return blankPlane(image)
      const p = processPlanes(engine, image)
      if (p.guessed) report.guessed = true
      return p.planes[index]
    },
    resolve(color, use) {
      const { v, guessed } = plateShare(engine, color, use, ink, index)
      if (guessed) report.guessed = true
      // overprint: a plate this colour does not use keeps what is beneath it
      if (use?.overprint && v <= 1e-6) return NOTHING
      const g = 1 - Math.min(1, Math.max(0, v))
      return { r: g, g, b: g, a: Math.min(1, Math.max(0, color.alpha)) }
    },
  }
}

function spotsIn(appearance: Appearance | null | undefined, out: Map<string, CreativeColor>, palette: Palette | undefined, documentId: string | null | undefined): void {
  if (!appearance) return
  for (const item of appearance.items) collectPaint(item.paint, out, palette, documentId)
}

function collectPaint(paint: Paint | undefined, out: Map<string, CreativeColor>, palette: Palette | undefined, documentId: string | null | undefined): void {
  if (!paint || paint.type !== 'solid') return
  if (paint.swatchId && palette) {
    const swatch = resolveSwatch(palette, { swatchId: paint.swatchId }, documentId ?? undefined)
    if (swatch?.spot) {
      if (!out.has(swatch.name)) out.set(swatch.name, swatch.color)
      return
    }
  }
  if (paint.spot && !out.has(paint.spot.name)) out.set(paint.spot.name, paint.spot.alternate)
}

/**
 * The inks a document prints with: the four process inks, then every spot ink
 * its paints name — on objects, inside symbols, in patterns and overrides — in
 * the order they are first met.
 */
export function documentInks(payload: TracePayload, options: { palette?: Palette; documentId?: string | null } = {}): Ink[] {
  const spots = new Map<string, CreativeColor>()
  const scene = SceneIndex.forPayload(payload)
  for (const o of Object.values(scene.tree.objects)) {
    const d = o.domain
    if (d.type === 'trace.path' || d.type === 'trace.text') spotsIn(d.appearance, spots, options.palette, options.documentId)
    else if (d.type === 'trace.group') spotsIn(d.appearance, spots, options.palette, options.documentId)
    else if (d.type === 'trace.instance' && d.overrides) {
      for (const ov of Object.values(d.overrides)) {
        collectPaint(ov.fill, spots, options.palette, options.documentId)
        collectPaint(ov.stroke, spots, options.palette, options.documentId)
        // 37.11: any fill's or stroke's paint
        for (const io of Object.values(ov.items ?? {})) collectPaint(io.paint, spots, options.palette, options.documentId)
      }
    }
  }
  for (const p of payload.patterns ?? []) for (const art of p.art) spotsIn(art.appearance, spots, options.palette, options.documentId)
  return [...PROCESS_INKS, ...[...spots].map(([name, appearance]) => ({ name, kind: 'spot' as const, appearance }))]
}

/** How many distinct colours a document holds in each kind of space, and its spot inks — what a placement's statement counts. */
export function colorCensus(payload: TracePayload, options: { palette?: Palette; documentId?: string | null } = {}): { rgb: number; cmyk: number; gray: number; spots: string[] } {
  const seen = { rgb: new Set<string>(), cmyk: new Set<string>(), gray: new Set<string>() }
  const note = (c: CreativeColor) => {
    const k = `${c.space}:${c.components.join(',')}`
    if (c.space === 'cmyk') seen.cmyk.add(k)
    else if (c.space === 'gray') seen.gray.add(k)
    else seen.rgb.add(k)
  }
  const visitPaint = (p: Paint | undefined) => {
    if (!p) return
    if (p.type === 'solid' && !p.spot) note(p.color)
    if (p.type === 'gradient') {
      for (const s of p.gradient.stops) note(s.color)
      for (const pt of p.gradient.points ?? []) note(pt.color)
    }
  }
  const visit = (a: Appearance | null | undefined) => {
    for (const item of a?.items ?? []) visitPaint(item.paint)
  }
  const scene = SceneIndex.forPayload(payload)
  for (const o of Object.values(scene.tree.objects)) {
    const d = o.domain
    if (d.type === 'trace.path' || d.type === 'trace.text' || d.type === 'trace.group') visit(d.appearance)
  }
  for (const p of payload.patterns ?? []) for (const art of p.art) visit(art.appearance)
  const spots = documentInks(payload, options).filter((i) => i.kind === 'spot').map((i) => i.name)
  return { rgb: seen.rgb.size, cmyk: seen.cmyk.size, gray: seen.gray.size, spots }
}

export interface SeparationOptions {
  palette?: Palette
  documentId?: string | null
  engine?: ColorEngine
  /** The inks to separate into; the document's own when absent. */
  inks?: readonly Ink[]
}

export interface SeparationResult extends Separations {
  /** True when a colour had to be split without a CMYK profile: the plates are a guess, and say so. */
  approximate: boolean
}

/**
 * Render `region` of a document, at `pixelsPerUnit`, into one plate per ink:
 * the artwork that prints — hidden, non-printing and template content left out.
 */
export function renderSeparations(payload: TracePayload, region: Rect, pixelsPerUnit: number, options: SeparationOptions = {}): SeparationResult {
  const scene = SceneIndex.forPayload(payload)
  const engine = options.engine ?? engineFor(payload.settings.color)
  return separate(
    (color, maskColor) => compileScene(payload, scene, { cull: region, forExport: true, forPrint: true, palette: options.palette, documentId: options.documentId, color, maskColor }),
    { engine, inks: options.inks ?? documentInks(payload, options), region, pixelsPerUnit, rasterScale: (payload.settings.rasterPpi ?? DEFAULT_RASTER_PPI) / 72 },
  )
}

/**
 * The plates of any display list (29.12): `compile` gives it with every colour
 * answered by the resolver it is handed, once for each ink. What a page of a
 * layout is separated with, and what a drawing is, are this one function.
 */
export function separate(compile: PlateCompiler, options: PlateOptions): SeparationResult {
  const steps = separateSteps(compile, options)
  let step = steps.next()
  while (!step.done) step = steps.next()
  return step.value
}

export type PlateCompiler = (color: ColorResolver, maskColor: ColorResolver) => readonly DisplayNode[]
export interface PlateOptions {
  engine: ColorEngine
  inks: readonly Ink[]
  region: Rect
  pixelsPerUnit: number
  rasterScale: number
}

/** The same, a plate at a time, for whoever has a window to keep alive between them. */
export function* separateSteps(compile: PlateCompiler, { engine, inks, region, pixelsPerUnit, rasterScale }: PlateOptions): Generator<void, SeparationResult> {
  const width = Math.max(1, Math.ceil(region.width * pixelsPerUnit))
  const height = Math.max(1, Math.ceil(region.height * pixelsPerUnit))
  const view: Matrix = [pixelsPerUnit, 0, 0, pixelsPerUnit, -region.x * pixelsPerUnit, -region.y * pixelsPerUnit]
  const display = displayResolver(engine)
  const report = { guessed: false }
  const planes: Float32Array[] = []
  for (let k = 0; k < inks.length; k++) {
    const surface = softRender(compile(plateResolver(engine, inks, k, report), display), view, width, height, WHITE, { rasterScale })
    const plane = new Float32Array(width * height)
    for (let i = 0; i < plane.length; i++) plane[i] = Math.min(1, Math.max(0, 1 - surface.data[i * 4]))
    planes.push(plane)
    yield
  }
  return { width, height, inks, planes, approximate: report.guessed }
}

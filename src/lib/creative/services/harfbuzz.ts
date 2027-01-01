import type * as HB from 'harfbuzzjs'
import { faceKey, fontBytes, type FontFaceRecord } from './fonts'
import type { FontMetrics, ShapedGlyph } from './text'

/**
 * HarfBuzz, the shaper 25.5 chose (26.8).
 *
 * 25.5 settled the text engine as "a shared engine … layered over a pluggable
 * shaper whose production implementation is HarfBuzz compiled to
 * WebAssembly", and shipped the layout half against a metrics shaper. This is
 * the other half: the official `harfbuzzjs` build, loaded on first use — its
 * WASM is an asset fetched when somebody sets type, never part of the first
 * load — and wrapped in the few calls the engine needs:
 *
 *  - **shape a run** in a resolved face, at a weight (variable faces are set to
 *    it on their `wght` axis), with OpenType features, direction, script and
 *    language — with the whole paragraph as context, so an Arabic letter at
 *    a run's edge still joins;
 *  - **coverage**: which code points a face has, for font fallback;
 *  - **metrics** and **outlines** in font units, so what is drawn and what
 *    "Create Outlines" makes are the same curves;
 *  - **subsetting** a face to the glyphs a document uses, for export.
 *
 * Everything after loading is synchronous: layout runs on every keystroke and
 * must not wait. Faces are opened once per set of bytes and fonts once per
 * weight.
 */

type HarfBuzz = typeof import('harfbuzzjs')

let module: HarfBuzz | null = null
let loading: Promise<HarfBuzz> | null = null
let epoch = 0
// a face's bytes arriving can change any shaping done without them
fontBytes.subscribe(() => {
  epoch++
})

/** Moves whenever shaping could now give a different answer: HarfBuzz or a face arrived. */
export function shapingEpoch(): number {
  return epoch
}

/** Load HarfBuzz (once). */
export function loadHarfBuzz(): Promise<HarfBuzz> {
  loading ??= import('./harfbuzzModule').then((m) => {
    module = m
    epoch++
    return m
  })
  return loading
}

/** HarfBuzz, if it has loaded. */
export function harfBuzz(): HarfBuzz | null {
  return module
}

/* ------------------------------------------------------------------ */
/* Faces and fonts                                                     */
/* ------------------------------------------------------------------ */

interface OpenFace {
  face: HB.Face
  upem: number
  wght: { min: number; max: number; default: number } | null
  fonts: Map<number, HB.Font>
  unicodes: Set<number> | null
  features: string[] | null
  outlines: Map<string, GlyphOutline>
}

const FACES = new Map<string, OpenFace>()
/** The bytes a face was opened from: new bytes for the same face open it again. */
const OPENED_FROM = new Map<string, ArrayBuffer>()

function open(face: FontFaceRecord): OpenFace | null {
  const hb = module
  if (!hb) return null
  const bytes = fontBytes.get(face)
  if (!bytes) return null
  const key = faceKey(face)
  const have = FACES.get(key)
  if (have && OPENED_FROM.get(key) === bytes) return have
  const hbFace = new hb.Face(new hb.Blob(bytes))
  const axes = hbFace.getAxisInfos()
  const w = axes.wght
  const entry: OpenFace = {
    face: hbFace,
    upem: hbFace.upem,
    wght: w ? { min: w.min, max: w.max, default: w.default } : null,
    fonts: new Map(),
    unicodes: null,
    features: null,
    outlines: new Map(),
  }
  FACES.set(key, entry)
  OPENED_FROM.set(key, bytes)
  return entry
}

/** The weight a face is actually drawn at: its axis clamps it; a static face has one. */
export function effectiveWeight(face: FontFaceRecord, weight: number): number {
  const entry = FACES.get(faceKey(face))
  if (entry?.wght) return Math.min(entry.wght.max, Math.max(entry.wght.min, Math.round(weight)))
  return face.weight
}

function fontAt(entry: OpenFace, weight: number): HB.Font {
  const hb = module!
  const w = entry.wght ? Math.min(entry.wght.max, Math.max(entry.wght.min, Math.round(weight))) : 0
  let font = entry.fonts.get(w)
  if (!font) {
    font = new hb.Font(entry.face)
    if (entry.wght) font.setVariations([new hb.Variation('wght', w)])
    entry.fonts.set(w, font)
  }
  return font
}

/** Is a face ready to shape with — HarfBuzz loaded and its bytes here? */
export function canShape(face: FontFaceRecord): boolean {
  return open(face) !== null
}

/** Does the face have a glyph for this code point? */
export function covers(face: FontFaceRecord, codePoint: number): boolean {
  const entry = open(face)
  if (!entry) return false
  if (!entry.unicodes) entry.unicodes = new Set(entry.face.collectUnicodes())
  return entry.unicodes.has(codePoint)
}

/** Every code point the face covers, in order — the Glyphs panel's grid. */
export function faceUnicodes(face: FontFaceRecord): number[] {
  const entry = open(face)
  if (!entry) return []
  if (!entry.unicodes) entry.unicodes = new Set(entry.face.collectUnicodes())
  return [...entry.unicodes].sort((a, b) => a - b)
}

/** The OpenType features a face implements (GSUB and GPOS), for the panel to offer only real ones. */
export function faceFeatures(face: FontFaceRecord): string[] {
  const entry = open(face)
  if (!entry) return []
  entry.features ??= [...new Set([...entry.face.getTableFeatureTags('GSUB'), ...entry.face.getTableFeatureTags('GPOS')])].sort()
  return entry.features
}

export interface FaceMetrics extends FontMetrics {
  /** Cap height and x-height, when the face says. */
  capHeight: number
  xHeight: number
}

/** The face's vertical metrics at a weight, in font units. */
export function faceMetrics(face: FontFaceRecord, weight: number): FaceMetrics | null {
  const entry = open(face)
  if (!entry) return null
  const font = fontAt(entry, weight)
  const e = font.hExtents()
  const hb = module!
  const cap = font.getMetricPosition(hb.MetricsTag.CAP_HEIGHT)
  const x = font.getMetricPosition(hb.MetricsTag.X_HEIGHT)
  return {
    unitsPerEm: entry.upem,
    ascender: e.ascender,
    descender: e.descender,
    lineGap: e.lineGap,
    capHeight: typeof cap === 'number' ? cap : e.ascender * 0.7,
    xHeight: typeof x === 'number' ? x : e.ascender * 0.5,
  }
}

/* ------------------------------------------------------------------ */
/* Shaping                                                             */
/* ------------------------------------------------------------------ */

export interface RunShapeRequest {
  /** The whole paragraph: context for shaping at the run's edges. */
  text: string
  /** The run, as UTF-16 offsets into `text`. */
  start: number
  end: number
  face: FontFaceRecord
  weight: number
  /**
   * OpenType feature settings in HarfBuzz's syntax: `liga`, `-liga`, `salt=2`,
   * `ss01`. Applied to the run.
   */
  features: readonly string[]
  direction: 'ltr' | 'rtl'
  language: string
  /** An ISO 15924 script tag; guessed from the text when absent. */
  script?: string
}

export interface ShapedRun {
  /** In visual order; clusters are offsets into the paragraph; advances in font units. */
  glyphs: ShapedGlyph[]
  upem: number
}

/** Shape one run. Null when the face cannot be shaped yet (HarfBuzz or its bytes still loading). */
export function shapeRun(request: RunShapeRequest): ShapedRun | null {
  const hb = module
  const entry = open(request.face)
  if (!hb || !entry) return null
  const font = fontAt(entry, request.weight)
  const buffer = new hb.Buffer()
  buffer.addText(request.text, request.start, request.end - request.start)
  buffer.setDirection(request.direction === 'rtl' ? hb.Direction.RTL : hb.Direction.LTR)
  if (request.script) buffer.setScript(request.script)
  buffer.setLanguage(request.language)
  buffer.guessSegmentProperties()
  const features = request.features.map((f) => hb.Feature.fromString(f)).filter((f): f is HB.Feature => !!f)
  hb.shape(font, buffer, features)
  const infos = buffer.getGlyphInfos()
  const positions = buffer.getGlyphPositions()
  const glyphs: ShapedGlyph[] = infos.map((info, i) => ({
    glyphId: info.codepoint,
    cluster: info.cluster,
    advance: positions[i].xAdvance,
    offsetX: positions[i].xOffset,
    offsetY: positions[i].yOffset,
  }))
  return { glyphs, upem: entry.upem }
}

/* ------------------------------------------------------------------ */
/* Outlines                                                            */
/* ------------------------------------------------------------------ */

/**
 * A glyph's outline in font units, y up: contours of on-curve points and
 * cubic segments (quadratic TrueType curves are raised to cubics exactly).
 * Each contour: `[x0, y0, c1x, c1y, c2x, c2y, x1, y1, c1x, …]` — a start
 * point, then three points per segment; a line has its controls on it.
 */
export type GlyphOutline = readonly Float64Array[]

let drawFuncs: HB.DrawFuncs | null = null
let drawing: { contours: number[][]; current: number[] | null; x: number; y: number } | null = null

function funcs(hb: HarfBuzz): HB.DrawFuncs {
  if (drawFuncs) return drawFuncs
  const f = new hb.DrawFuncs()
  f.setMoveToFunc((x, y) => {
    const d = drawing!
    d.current = [x, y]
    d.contours.push(d.current)
    d.x = x
    d.y = y
  })
  f.setLineToFunc((x, y) => {
    const d = drawing!
    d.current!.push(d.x, d.y, x, y, x, y)
    d.x = x
    d.y = y
  })
  f.setQuadraticToFunc((cx, cy, x, y) => {
    const d = drawing!
    // a quadratic is the cubic with controls two thirds of the way to its control point
    d.current!.push(d.x + ((cx - d.x) * 2) / 3, d.y + ((cy - d.y) * 2) / 3, x + ((cx - x) * 2) / 3, y + ((cy - y) * 2) / 3, x, y)
    d.x = x
    d.y = y
  })
  f.setCubicToFunc((c1x, c1y, c2x, c2y, x, y) => {
    const d = drawing!
    d.current!.push(c1x, c1y, c2x, c2y, x, y)
    d.x = x
    d.y = y
  })
  f.setClosePathFunc(() => {
    const d = drawing!
    const c = d.current!
    // close back to the start with a line when the contour did not end there
    if (c.length >= 2 && (d.x !== c[0] || d.y !== c[1])) c.push(d.x, d.y, c[0], c[1], c[0], c[1])
    d.x = c[0]
    d.y = c[1]
  })
  drawFuncs = f
  return f
}

/** A glyph's outline at a weight; cached. Empty for a glyph with no contours (a space). */
export function glyphOutline(face: FontFaceRecord, weight: number, glyphId: number): GlyphOutline {
  const hb = module
  const entry = open(face)
  if (!hb || !entry) return []
  const w = entry.wght ? Math.min(entry.wght.max, Math.max(entry.wght.min, Math.round(weight))) : 0
  const key = `${w}|${glyphId}`
  const cached = entry.outlines.get(key)
  if (cached) return cached
  drawing = { contours: [], current: null, x: 0, y: 0 }
  fontAt(entry, weight).drawGlyph(glyphId, funcs(hb))
  const outline = drawing.contours.filter((c) => c.length > 2).map((c) => Float64Array.from(c))
  drawing = null
  entry.outlines.set(key, outline)
  return outline
}

/** A glyph's ink box in font units (y up), for optical kerning; null for an empty glyph. */
export function glyphExtents(face: FontFaceRecord, weight: number, glyphId: number): { xBearing: number; width: number } | null {
  const entry = open(face)
  if (!module || !entry) return null
  const e = fontAt(entry, weight).glyphExtents(glyphId)
  return e && e.width !== 0 ? { xBearing: e.xBearing, width: e.width } : null
}

/* ------------------------------------------------------------------ */
/* Subsetting, for export                                              */
/* ------------------------------------------------------------------ */

interface SubsetExports {
  memory: WebAssembly.Memory
  malloc(n: number): number
  free(p: number): void
  hb_blob_create(data: number, length: number, mode: number, user: number, destroy: number): number
  hb_blob_destroy(b: number): void
  hb_blob_get_length(b: number): number
  hb_blob_get_data(b: number, lengthPtr: number): number
  hb_face_create(blob: number, index: number): number
  hb_face_destroy(f: number): void
  hb_face_reference_blob(f: number): number
  hb_subset_input_create_or_fail(): number
  hb_subset_input_destroy(i: number): void
  hb_subset_input_unicode_set(i: number): number
  hb_subset_input_glyph_set(i: number): number
  hb_subset_input_get_flags(i: number): number
  hb_subset_input_set_flags(i: number, flags: number): void
  hb_subset_input_pin_axis_location?(i: number, face: number, tag: number, value: number): number
  hb_subset_input_pin_all_axes_to_default?(i: number, face: number): number
  hb_subset_or_fail(face: number, input: number): number
  hb_set_add(set: number, codePoint: number): void
  _initialize?(): void
}

let subsetModule: Promise<SubsetExports> | null = null

/**
 * Load the subsetter. `wasm` is its bytes; the browser build fetches the
 * asset, a test reads the file.
 */
export function loadSubsetter(wasm: () => Promise<ArrayBuffer>): Promise<SubsetExports> {
  subsetModule ??= wasm()
    .then((bytes) => WebAssembly.instantiate(bytes, {}))
    .then((r) => {
      const ex = r.instance.exports as unknown as SubsetExports
      // a reactor module: its constructors run once, here
      ex._initialize?.()
      return ex
    })
  return subsetModule
}

/** HarfBuzz's subset flag that keeps every glyph at its original id. */
const RETAIN_GIDS = 0x2

export interface SubsetOptions {
  /** Glyphs to keep by id, besides the code points' — what was actually shaped. */
  glyphs?: Iterable<number>
  /**
   * Keep glyph ids as they are (26.12): a PDF that addresses glyphs by id —
   * the shaped run's ids — can then use the subset with an identity map.
   */
  retainGids?: boolean
  /**
   * Make a static instance of a variable face: every axis pinned to its
   * default, then each `[tag, value]` here — the weight drawn. Absent, a
   * variable face stays variable.
   */
  pin?: readonly (readonly [string, number])[]
}

const tagOf = (t: string) => ((t.charCodeAt(0) << 24) | (t.charCodeAt(1) << 16) | (t.charCodeAt(2) << 8) | t.charCodeAt(3)) >>> 0

/**
 * A face cut down to the code points a document uses — what an exported file
 * embeds, instead of the whole face. The subset keeps the layout tables, so
 * the glyphs shape the same way they did on the canvas. With `options`, the
 * glyphs shaped, their ids kept, and a variable face pinned to an instance
 * (26.12).
 */
export async function subsetFont(bytes: ArrayBuffer, codePoints: Iterable<number>, wasm: () => Promise<ArrayBuffer>, options: SubsetOptions = {}): Promise<Uint8Array | null> {
  const ex = await loadSubsetter(wasm)
  const heap = () => new Uint8Array(ex.memory.buffer)
  const src = new Uint8Array(bytes)
  const ptr = ex.malloc(src.byteLength)
  heap().set(src, ptr)
  // mode 2: HB_MEMORY_MODE_WRITABLE — the subsetter may use it in place; we free it
  const blob = ex.hb_blob_create(ptr, src.byteLength, 2, 0, 0)
  const face = ex.hb_face_create(blob, 0)
  ex.hb_blob_destroy(blob)
  const input = ex.hb_subset_input_create_or_fail()
  const set = ex.hb_subset_input_unicode_set(input)
  for (const cp of codePoints) ex.hb_set_add(set, cp)
  if (options.glyphs) {
    const glyphs = ex.hb_subset_input_glyph_set(input)
    for (const g of options.glyphs) ex.hb_set_add(glyphs, g)
  }
  if (options.retainGids) ex.hb_subset_input_set_flags(input, ex.hb_subset_input_get_flags(input) | RETAIN_GIDS)
  if (options.pin) {
    // a static instance: every axis at its default, then the ones named where they were drawn
    ex.hb_subset_input_pin_all_axes_to_default?.(input, face)
    for (const [tag, value] of options.pin) ex.hb_subset_input_pin_axis_location?.(input, face, tagOf(tag), value)
  }
  const result = ex.hb_subset_or_fail(face, input)
  ex.hb_subset_input_destroy(input)
  let out: Uint8Array | null = null
  if (result) {
    const resultBlob = ex.hb_face_reference_blob(result)
    const offset = ex.hb_blob_get_data(resultBlob, 0)
    const length = ex.hb_blob_get_length(resultBlob)
    out = heap().slice(offset, offset + length)
    ex.hb_blob_destroy(resultBlob)
    ex.hb_face_destroy(result)
  }
  ex.hb_face_destroy(face)
  ex.free(ptr)
  return out && out.byteLength ? out : null
}

/** Forget every opened face — tests, and a font replaced by new bytes. */
export function resetHarfBuzzFaces(): void {
  FACES.clear()
  OPENED_FROM.clear()
}

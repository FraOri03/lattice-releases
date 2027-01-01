import { EMPTY_RECT, type Rect } from '../../../object/bounds'
import { IDENTITY, type Matrix } from '../../../object/transform'
import type { CreativeColor } from '../../../services/color'
import { creativeFonts, faceKey, fontBytes, registerBundledFaces, BUNDLED_FACES, type FontFaceRecord } from '../../../services/fonts'
import { glyphOutline, harfBuzz, loadHarfBuzz } from '../../../services/harfbuzz'
import { layoutRich, type LayoutLine, type RichLayout } from '../../../services/richLayout'
import { EMPTY_TYPE_STYLES, type TypeStyles } from '../../../services/typeStyles'
import { geometryBounds, type PathGeometry, type Subpath } from '../geometry/path'
import { oneLine, pathSampler, pointAlong, setOnPath, type AlongPath } from '../geometry/textOnPath'
import type { TextDomain, TracePayload, TraceTree } from './types'

/**
 * Text in a Trace document (26.8): laying a text object out with the shared
 * engine and turning the result into the outlines Trace draws.
 *
 * ## What a text object paints is its glyphs' outlines
 *
 * `textShape` is the geometry of every glyph, placed where the layout put it,
 * in the object's space — a compound path, nonzero. The renderer draws it with
 * the object's appearance, hit testing tests it, bounds measure it, and
 * **Create Outlines** hands the very same geometry to new paths. That the
 * outlined drawing is the rendered one is therefore not a property to be
 * tested into existence but an identity (it is tested anyway).
 *
 * ## Styles live in the document, geometry is asked of the tree
 *
 * Everything that asks what an object paints is given the tree, and a text's
 * layout also depends on the document's character and paragraph styles. The
 * patch layer binds each document's styles to its tree (`bindTypeStyles`), and
 * changing the styles gives the document a new tree, so undo never shares one
 * with its redo.
 *
 * ## Layout waits for nothing
 *
 * HarfBuzz and a face's bytes load on first use. Until they are here a text
 * is laid out with estimated advances (so its caret and box are sensible) and
 * paints nothing; when they arrive the **fonts epoch** moves, every text is
 * laid out again, and the editor redraws.
 */

/* ------------------------------------------------------------------ */
/* The document's styles, by tree                                      */
/* ------------------------------------------------------------------ */

const STYLES = new WeakMap<TraceTree, TypeStyles>()

/** Record a document's type styles against its tree. Returns the document. */
export function bindTypeStyles<P extends Pick<TracePayload, 'tree' | 'typeStyles'>>(payload: P): P {
  if (payload.typeStyles) STYLES.set(payload.tree, payload.typeStyles)
  return payload
}

export function typeStylesOf(tree: TraceTree): TypeStyles {
  return STYLES.get(tree) ?? EMPTY_TYPE_STYLES
}

/* ------------------------------------------------------------------ */
/* The fonts epoch                                                     */
/* ------------------------------------------------------------------ */

let epoch = 0
const epochListeners = new Set<() => void>()
let watching = false

function bump(): void {
  epoch++
  for (const fn of epochListeners) fn()
}

/** Moves when HarfBuzz or a face's bytes arrive — every text lays out again. */
export function fontsEpoch(): number {
  return epoch
}

export function onFontsChanged(fn: () => void): () => void {
  epochListeners.add(fn)
  return () => epochListeners.delete(fn)
}

function watch(): void {
  if (watching) return
  watching = true
  registerBundledFaces()
  fontBytes.subscribe(bump)
}

const requested = new Set<string>()

/**
 * Start loading what a pending layout needs: HarfBuzz, and the faces its text
 * names. The Typography panel asks too (37.5), for the face it shows, so a
 * drawing with no text yet still lists that face's features and glyphs.
 */
export function requestFaces(families: Iterable<string>): void {
  watch()
  if (!harfBuzz()) void loadHarfBuzz().then(bump, () => {})
  const wanted = new Set(families)
  wanted.add(BUNDLED_FACES[0].family)
  for (const face of creativeFonts.available()) {
    if (!wanted.has(face.family) && !BUNDLED_FACES.some((b) => b.family === face.family)) continue
    const key = faceKey(face)
    if (requested.has(key) || fontBytes.get(face)) continue
    requested.add(key)
    void fontBytes.load(face)
  }
}

/**
 * Load the engine and every bundled face, and wait — for a test, an export,
 * or an environment that must not draw a provisional frame.
 */
export async function loadTextEngine(): Promise<void> {
  watch()
  await loadHarfBuzz()
  await Promise.all(BUNDLED_FACES.map((f) => fontBytes.load(f)))
  bump()
}

/* ------------------------------------------------------------------ */
/* Layout                                                              */
/* ------------------------------------------------------------------ */

export interface PlacedTextGlyph {
  face: FontFaceRecord
  weight: number
  glyphId: number
  /** Font units (y up) to the object's space. */
  m: Matrix
  cluster: number
  color?: CreativeColor
}

export interface TextShape {
  layout: RichLayout
  glyphs: PlacedTextGlyph[]
  /** Every glyph without a colour of its own: what the object's appearance paints. */
  geometry: PathGeometry
  /** Glyphs with their own colour, a geometry per colour. */
  colored: { color: CreativeColor; geometry: PathGeometry }[]
  /**
   * The box of all the ink, in the object's space: each glyph's own box
   * carried by its placement — cheap where exact curve bounds of thousands of
   * outlines are not, and never smaller than the ink.
   */
  ink: Rect
  /** The text's frame: an area's frame, point text's line boxes, path text's path box. */
  box: Rect
  /** Where each line's caret and boxes are, in the object's space (path text: along the path). */
  lineFrames: LineFrame[]
  /** Text that does not fit: an area's overflow, or glyphs past a path's end. */
  overflow: boolean
  /** Path text: how the line maps onto the path, for carets. */
  along?: AlongPath
}

/** A line in the object's space: a point on the baseline where the line starts, and its direction. */
export interface LineFrame {
  line: LayoutLine
  /** Layout space to the object's space for this line (identity except on a path). */
  m: Matrix
}

const CACHE = new WeakMap<TextDomain, { styles: TypeStyles; epoch: number; shape: TextShape }>()

export function textShape(domain: TextDomain, styles: TypeStyles): TextShape {
  watch()
  const cached = CACHE.get(domain)
  if (cached && cached.styles === styles && cached.epoch === epoch) return cached.shape
  const shape = computeShape(domain, styles)
  if (shape.layout.pending) requestFaces(families(domain))
  CACHE.set(domain, { styles, epoch, shape })
  return shape
}

/** The shape of a text object in a document's tree. */
export function textShapeIn(tree: TraceTree, domain: TextDomain): TextShape {
  return textShape(domain, typeStylesOf(tree))
}

function families(domain: TextDomain): Set<string> {
  const out = new Set<string>()
  for (const span of domain.content) if (span.attributes?.family) out.add(span.attributes.family)
  return out
}

function computeShape(domain: TextDomain, styles: TypeStyles): TextShape {
  if (domain.kind === 'path' && domain.path) return pathShape(domain, styles)
  const area = domain.kind === 'area' && domain.frame
  const layout = layoutRich({
    content: domain.content,
    styles,
    mode: area ? 'area' : 'point',
    width: area ? domain.frame!.width : Infinity,
    height: area ? domain.frame!.height : Infinity,
  })
  const glyphs: PlacedTextGlyph[] = []
  for (const line of layout.lines) {
    for (const g of line.glyphs) {
      glyphs.push({
        face: g.face,
        weight: g.weight,
        glyphId: g.glyphId,
        m: [g.sx, 0, 0, -g.sy, g.x, g.y],
        cluster: g.cluster,
        ...(g.color ? { color: g.color } : {}),
      })
    }
  }
  const { geometry, colored, ink } = outlines(glyphs, layout.pending)
  const box = area ? { x: 0, y: 0, width: domain.frame!.width, height: domain.frame!.height } : layout.lines.length ? layout.box : EMPTY_RECT
  return {
    layout,
    glyphs,
    geometry,
    colored,
    ink,
    box,
    lineFrames: layout.lines.map((line) => ({ line, m: IDENTITY })),
    overflow: layout.overflowAt >= 0,
  }
}

/* ------------------------------------------------------------------ */
/* Outlines                                                            */
/* ------------------------------------------------------------------ */

const GLYPHS = new Map<string, PathGeometry>()
const GLYPH_BOXES = new WeakMap<PathGeometry, Rect>()

function glyphBox(geometry: PathGeometry): Rect {
  let box = GLYPH_BOXES.get(geometry)
  if (!box) GLYPH_BOXES.set(geometry, (box = geometryBounds(geometry)))
  return box
}

/** A glyph's outline as Trace geometry, in font units (y up). */
export function glyphGeometry(face: FontFaceRecord, weight: number, glyphId: number): PathGeometry {
  const key = `${faceKey(face)}|${weight}|${glyphId}`
  const have = GLYPHS.get(key)
  if (have) return have
  const contours = glyphOutline(face, weight, glyphId)
  const subpaths: Subpath[] = []
  for (const c of contours) {
    const pts: number[] = []
    let kinds = ''
    // anchors with relative handles: each segment's controls become the out
    // handle of its start and the in handle of its end
    const n = (c.length - 2) / 6
    let x = c[0]
    let y = c[1]
    pts.push(x, y, 0, 0, 0, 0)
    kinds += 'c'
    for (let s = 0; s < n; s++) {
      const o = 2 + s * 6
      const [c1x, c1y, c2x, c2y, x1, y1] = [c[o], c[o + 1], c[o + 2], c[o + 3], c[o + 4], c[o + 5]]
      const last = pts.length - 6
      pts[last + 4] = c1x - x
      pts[last + 5] = c1y - y
      const closing = s === n - 1 && x1 === c[0] && y1 === c[1]
      if (closing) {
        // the contour came back to its start: that anchor takes the in handle
        pts[2] = c2x - x1
        pts[3] = c2y - y1
      } else {
        pts.push(x1, y1, c2x - x1, c2y - y1, 0, 0)
        kinds += 'c'
      }
      x = x1
      y = y1
    }
    if (kinds.length >= 2) subpaths.push({ closed: true, pts, kinds })
  }
  const geometry = { subpaths }
  GLYPHS.set(key, geometry)
  return geometry
}

function place(geometry: PathGeometry, m: Matrix, into: Subpath[]): void {
  for (const sp of geometry.subpaths) {
    const pts = new Array<number>(sp.pts.length)
    for (let i = 0; i < sp.pts.length; i += 6) {
      const x = sp.pts[i]
      const y = sp.pts[i + 1]
      pts[i] = m[0] * x + m[2] * y + m[4]
      pts[i + 1] = m[1] * x + m[3] * y + m[5]
      // handles are vectors: no translation
      for (const k of [2, 4]) {
        const hx = sp.pts[i + k]
        const hy = sp.pts[i + k + 1]
        pts[i + k] = m[0] * hx + m[2] * hy
        pts[i + k + 1] = m[1] * hx + m[3] * hy
      }
    }
    into.push({ closed: sp.closed, pts, kinds: sp.kinds })
  }
}

function outlines(glyphs: readonly PlacedTextGlyph[], pending: boolean): { geometry: PathGeometry; colored: { color: CreativeColor; geometry: PathGeometry }[]; ink: Rect } {
  if (pending) return { geometry: { subpaths: [] }, colored: [], ink: EMPTY_RECT }
  const plain: Subpath[] = []
  const byColor = new Map<string, { color: CreativeColor; subpaths: Subpath[] }>()
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const g of glyphs) {
    const geometry = glyphGeometry(g.face, g.weight, g.glyphId)
    if (!geometry.subpaths.length) continue
    const b = glyphBox(geometry)
    for (const [x, y] of [
      [b.x, b.y],
      [b.x + b.width, b.y],
      [b.x, b.y + b.height],
      [b.x + b.width, b.y + b.height],
    ]) {
      const px = g.m[0] * x + g.m[2] * y + g.m[4]
      const py = g.m[1] * x + g.m[3] * y + g.m[5]
      if (px < x0) x0 = px
      if (px > x1) x1 = px
      if (py < y0) y0 = py
      if (py > y1) y1 = py
    }
    if (g.color) {
      const key = JSON.stringify(g.color)
      let group = byColor.get(key)
      if (!group) byColor.set(key, (group = { color: g.color, subpaths: [] }))
      place(geometry, g.m, group.subpaths)
    } else place(geometry, g.m, plain)
  }
  const ink = Number.isFinite(x0) ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : EMPTY_RECT
  return { geometry: { subpaths: plain }, colored: [...byColor.values()].map((c) => ({ color: c.color, geometry: { subpaths: c.subpaths } })), ink }
}

/* ------------------------------------------------------------------ */
/* Text on a path                                                      */
/* ------------------------------------------------------------------ */

function pathShape(domain: TextDomain, styles: TypeStyles): TextShape {
  const opts = domain.path!
  const content = oneLine(domain.content)
  const layout = layoutRich({ content, styles, mode: 'path', width: Infinity, height: Infinity })
  const set = setOnPath(layout, opts)
  const glyphs: PlacedTextGlyph[] = set.glyphs.map(({ g, m }) => ({ face: g.face, weight: g.weight, glyphId: g.glyphId, m, cluster: g.cluster, ...(g.color ? { color: g.color } : {}) }))
  const { along, overflow } = set
  const lineFrames: LineFrame[] = set.frame ? [set.frame] : []
  const { geometry, colored, ink } = outlines(glyphs, layout.pending)
  return { layout, glyphs, geometry, colored, ink, box: geometryBounds(opts.geometry), lineFrames, overflow, ...(along ? { along } : {}) }
}

/** Where a caret x of a path text's line falls on the path, and which way it faces. */
export function pointOnTextPath(shape: TextShape, x: number): { x: number; y: number; angle: number } | null {
  if (!shape.along) return null
  return pointAlong(shape.along, x)
}

export { pathSampler }

import { compose, type Matrix, type Point } from '../../../object/transform'
import type { CreativeColor } from '../../../services/color'
import { layoutRich, type PlacedGlyph, type RichLayout } from '../../../services/richLayout'
import { EMPTY_TYPE_STYLES } from '../../../services/typeStyles'
import { BUNDLED_FACES, creativeFonts, faceKey, fontBytes, registerBundledFaces } from '../../../services/fonts'
import { glyphOutline, harfBuzz, loadHarfBuzz } from '../../../services/harfbuzz'
import { cubic, flattenInto } from '../../trace/geometry/cubic'
import { oneLine, setOnPath, type SetOnPath } from '../../trace/geometry/textOnPath'
import { hashString } from '../raster/hash'
import type { TextSpec } from '../model/types'
import type { Ring } from './vectorTiles'

/**
 * Text, drawn by the suite's text engine (28.11).
 *
 * A text layer holds the **shared content model** (`services/richText.ts`:
 * spans with character attributes and paragraph attributes on the line ends) and
 * is laid out by the **shared layout** (`services/richLayout.ts`: HarfBuzz
 * shaping, line breaking, hyphenation, bidirectional runs) — the same functions
 * Trace's text objects are laid out by, not a copy. What Forge adds is only what
 * a raster document needs of text: the glyphs' outlines (`glyphOutline`, the
 * shared service) placed by the layout and the layer's position and rotation,
 * flattened by the shared Bezier code into rings, and handed to the coverage
 * that every vector layer is drawn with (`vectorTiles.ts`).
 *
 * Text is therefore **drawn at the resolution it is asked at**: a tile at mip
 * level 3 is coverage of the outlines at an eighth of the size, never a bitmap
 * of the text made once and scaled; and the text stays live until the person
 * rasterises it, which writes the pixels the layer shows, once, undoably.
 *
 * Loading: the shaper (HarfBuzz) and the faces' bytes arrive after the page
 * does. Until they have, a layout is provisional and a text layer draws
 * nothing — never a fallback it would then change — and the epoch below moves
 * when they arrive, so every text layer is drawn again.
 */

let epoch = 0
const listeners = new Set<() => void>()
let watching = false

function bump(): void {
  epoch++
  for (const fn of [...listeners]) fn()
}

/** Moves when HarfBuzz or a face's bytes arrive. */
export function fontsEpoch(): number {
  return epoch
}

/** Hear that fonts arrived: the editor draws again. Returns the way to stop. */
export function onFontsChanged(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function watch(): void {
  if (watching) return
  watching = true
  registerBundledFaces()
  fontBytes.subscribe(bump)
}

const requested = new Set<string>()

function familiesOf(spec: TextSpec): Set<string> {
  const out = new Set<string>()
  for (const span of spec.content) if (span.attributes?.family) out.add(span.attributes.family)
  return out
}

/** Start loading what a pending layout needs: HarfBuzz, and the faces the text names (and the bundled one it falls back to). */
function requestFaces(spec: TextSpec): void {
  requestFamilies(familiesOf(spec))
}

/** Start loading HarfBuzz and these families' faces: the Typography panel asks, so an image with no text yet still shows its face. */
export function requestFamilies(families: Iterable<string>): void {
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

/** Load the engine and every bundled face, and wait: for a test, an export, or anything that must not draw a provisional frame. */
export async function loadTextEngine(): Promise<void> {
  watch()
  await loadHarfBuzz()
  await Promise.all(BUNDLED_FACES.map((f) => fontBytes.load(f)))
  bump()
}

let ready = false

/**
 * Have the text engine ready before reading the **whole** picture: an export, a
 * flatten, a rasterise, a separations preview. The canvas may draw a frame with
 * text still on its way, because the next frame has it; a file must not — it would
 * be written without its text, or refused for tiles that were only waiting on a
 * face. Loads the engine and the faces the document's texts name, once, and does
 * nothing for a document with no text.
 */
export async function prepareText(payload: { tree: { objects: Record<string, { domain: { type: string } }> } }): Promise<void> {
  const texts = Object.values(payload.tree.objects).filter((l) => l.domain.type === 'forge.text') as unknown as { domain: { text: TextSpec } }[]
  if (!texts.length) return
  if (!ready) {
    await loadTextEngine()
    ready = true
  }
  const missing = new Set<ReturnType<typeof creativeFonts.available>[number]>()
  for (const l of texts) for (const family of familiesOf(l.domain.text)) for (const face of creativeFonts.available()) if (face.family === family && !fontBytes.get(face)) missing.add(face)
  if (missing.size) {
    await Promise.all([...missing].map((f) => fontBytes.load(f)))
    bump()
  }
}

/** What names a text's drawing, apart from where it is: its content, the way it is set, and the engine it was set by. */
export function textLayoutKey(spec: TextSpec): string {
  return `${hashString(JSON.stringify([spec.content, spec.styles ?? null, spec.mode, spec.mode === 'area' ? [spec.width, spec.height] : spec.mode === 'path' ? spec.path : 0]))}|${epoch}`
}

const TOLERANCE = 0.25

/** A text laid out, in its own space: straight lines, or one line and how it runs along its path. */
export interface LaidText {
  layout: RichLayout
  onPath: SetOnPath | null
}

const LAID = new Map<string, LaidText>()

/**
 * A text laid out, for drawing it and for editing it on the canvas (its caret,
 * its selection, what a click in it means). Provisional while
 * `layout.pending`: estimated advances, good enough for a caret.
 */
export function laidText(spec: TextSpec): LaidText {
  watch()
  const key = textLayoutKey(spec)
  const known = LAID.get(key)
  if (known) return known
  const area = spec.mode === 'area'
  const path = spec.mode === 'path' ? spec.path : undefined
  const layout = layoutRich({
    content: path ? oneLine(spec.content) : spec.content,
    styles: spec.styles ?? EMPTY_TYPE_STYLES,
    mode: spec.mode,
    width: area ? spec.width : Infinity,
    height: area ? spec.height : Infinity,
  })
  const laid: LaidText = { layout, onPath: path ? setOnPath(layout, path) : null }
  if (layout.pending) {
    requestFaces(spec)
    return laid
  }
  if (LAID.size >= KEPT) LAID.delete(LAID.keys().next().value as string)
  LAID.set(key, laid)
  return laid
}

/** The text's own space to document pixels: its turn, then where it is. */
export function textMatrix(spec: TextSpec): Matrix {
  const theta = (spec.rotation * Math.PI) / 180
  const cos = Math.cos(theta)
  const sin = Math.sin(theta)
  return [cos, sin, -sin, cos, spec.x, spec.y]
}

/** The text's rings that share a paint: the layer's own (`color` null), or a colour some of its characters set. */
export interface TextGroup {
  color: CreativeColor | null
  rings: Ring[]
}

interface Drawn {
  all: Ring[]
  groups: TextGroup[]
}

/** How many texts' outlines are kept: an image with more of them than this lays some out again as it is drawn. */
const KEPT = 128
const RINGS = new Map<string, Drawn>()

function drawn(spec: TextSpec): Drawn | undefined {
  watch()
  const key = `${textLayoutKey(spec)}|${spec.x},${spec.y},${spec.rotation}`
  const known = RINGS.get(key)
  if (known) return known
  const { layout, onPath } = laidText(spec)
  if (layout.pending) return undefined
  const toDoc = textMatrix(spec)
  const all: Ring[] = []
  const groups = new Map<string, TextGroup>()
  // font units, y up, to the document
  const glyph = (g: PlacedGlyph, m: Matrix) => {
    const key = g.color ? JSON.stringify(g.color) : ''
    let group = groups.get(key)
    if (!group) groups.set(key, (group = { color: g.color ?? null, rings: [] }))
    const k = compose(toDoc, m)
    for (const c of glyphOutline(g.face, g.weight, g.glyphId)) {
      // a contour is a start point and then three points a segment
      const at = (i: number): Point => ({ x: k[0] * c[i] + k[2] * c[i + 1] + k[4], y: k[1] * c[i] + k[3] * c[i + 1] + k[5] })
      const start = at(0)
      const ring: number[] = [start.x, start.y]
      let from = start
      for (let o = 2; o + 5 < c.length; o += 6) {
        const to = at(o + 4)
        flattenInto(cubic(from, at(o), at(o + 2), to), TOLERANCE, ring)
        from = to
      }
      // a closed contour ends where it began: the ring does not repeat its first point
      if (ring.length > 4 && Math.abs(ring[ring.length - 2] - start.x) < 1e-9 && Math.abs(ring[ring.length - 1] - start.y) < 1e-9) ring.length -= 2
      if (ring.length >= 6) {
        all.push(ring)
        group.rings.push(ring)
      }
    }
  }
  if (onPath) for (const { g, m } of onPath.glyphs) glyph(g, m)
  else for (const line of layout.lines) for (const g of line.glyphs) glyph(g, [g.sx, 0, 0, -g.sy, g.x, g.y])
  const out: Drawn = { all, groups: [...groups.values()] }
  if (RINGS.size >= KEPT) RINGS.delete(RINGS.keys().next().value as string)
  RINGS.set(key, out)
  return out
}

/**
 * The text's rings in document pixels — each contour of each glyph, flattened —
 * or undefined while the engine is still arriving.
 */
export function textRings(spec: TextSpec): Ring[] | undefined {
  return drawn(spec)?.all
}

/** The text's rings by the paint they take; undefined while the engine is still arriving. */
export function textGroups(spec: TextSpec): TextGroup[] | undefined {
  return drawn(spec)?.groups
}

/** Forget every laid-out text: a test of what the engine draws starts from nothing. */
export function clearTextCache(): void {
  RINGS.clear()
  LAID.clear()
  ready = false
}

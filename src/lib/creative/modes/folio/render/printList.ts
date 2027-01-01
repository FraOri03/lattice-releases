import { transformRect, union, type Rect } from '../../../object/bounds'
import { compose, invert, type Matrix } from '../../../object/transform'
import { BLACK, convert, type CreativeColor } from '../../../services/color'
import { spotTint } from '../../../services/colorManagement'
import { glyphOutline } from '../../../services/harfbuzz'
import { faceKey } from '../../../services/fonts'
import type { ImagePixels } from '../../../services/images'
import type { LayoutLine, PlacedGlyph } from '../../../services/richLayout'
import { rectGeometry, type PathGeometry, type Subpath } from '../../trace/geometry/path'
import { W3C_BLEND_MODES } from '../../../services/blendModes'
import type { DisplayNode, DrawOp, LayerOp } from '../../trace/render/displayList'
import { rampHasAlpha } from '../../trace/io/fidelity'
import { rampOf, type ColorResolver, type GradientShape } from '../../trace/render/paint'
import { runsOf, textBox, type FolioLayout, type FrameTextLayout, type RunText } from '../layout/layout'
import { gradientMatrix } from '../model/gradient'
import type { PageItem } from '../model/masters'
import type { InkPlan } from '../model/print'
import { frameGeometry } from '../model/shape'
import type { PlacedPage } from '../model/spreads'
import type { FrameDomain, FrameImage } from '../model/types'

/**
 * A page as it is printed (29.12): the display list the suite's rasteriser, its
 * separations and its PDF writer read, made of the same layout the canvas draws.
 *
 * `render/page.ts` draws a page for the screen, with the screen's canvas; this
 * says the same page as data, so that a plate, a preview of overprinting and an
 * exported file are one description read three ways. What the two must agree on
 * is held by a test that draws both.
 *
 * Text is one shape for each line and colour — a page of a book is forty shapes
 * and not three thousand — and remembers its glyphs, for a writer that sets text
 * as text.
 */

/** The glyphs a shape is made of, where each is in the frame, and the colour they share. */
export interface GlyphRun {
  glyphs: readonly PlacedGlyph[]
  line: LayoutLine
  /** The text the line is of. */
  of: RunText
  /** The run's corner in the frame. */
  x: number
  y: number
}

const RUNS = new WeakMap<DrawOp, GlyphRun>()
/** The text a shape is, when it is text. */
export const glyphsOf = (op: DrawOp): GlyphRun | undefined => RUNS.get(op)

const PICTURES = new WeakMap<DrawOp, FrameImage>()
/** The picture a shape shows, when it is one. */
export const pictureOf = (op: DrawOp): FrameImage | undefined => PICTURES.get(op)

export interface PrintContext {
  color: ColorResolver
  /** A picture's pixels, as good as this printing needs them; null while there are none. */
  pixels(image: FrameImage): ImagePixels | null
  /** Set text on its own rather than as shapes: the outlines are not made. */
  textOnly?: boolean
}

const PURE: CreativeColor = { space: 'cmyk', components: [0, 0, 0, 1], alpha: 1 }

/** Plain black, however it is written: three channels at nothing, or no light at all. */
export function isPlainBlack(c: CreativeColor): boolean {
  if (c === BLACK) return true
  if (c.space === 'cmyk') return c.components[3] >= 0.999 && c.components[0] < 1e-3 && c.components[1] < 1e-3 && c.components[2] < 1e-3
  if (c.spot || c.space === 'lab') return false
  if (c.space === 'gray') return c.components[0] <= 1e-4
  return convert(c, 'srgb').components.every((v) => v <= 1e-4)
}

/** A resolver that has read the ink manager: which plate a named ink is on, and that plain black is black ink, laid over what is there. */
export function printResolver(base: ColorResolver, plan: InkPlan, pureBlack: boolean): ColorResolver {
  const made: ColorResolver = {
    ...base,
    key: `${base.key}|${plan.key}`,
    resolve(color, use) {
      const { spot } = color
      if (!spot) {
        if (pureBlack && isPlainBlack(color)) return base.resolve({ ...PURE, alpha: color.alpha }, { ...use, overprint: true })
        return base.resolve(color, use)
      }
      const plate = plan.plate(spot.name)
      if (plate === null) return base.resolve({ ...spotTint(spot.alternate as CreativeColor, spot.tint), alpha: color.alpha }, use)
      // two names for one ink look like the one that is printed
      const alternate = plan.inks.find((i) => i.name === plate)?.appearance ?? (spot.alternate as CreativeColor)
      return base.resolve(color, { ...use, spot: { name: plate, tint: spot.tint, alternate } })
    },
    resolveImage: base.resolveImage?.bind(base),
  }
  return mixing(made, base)
}

const MIXERS = new WeakMap<ColorResolver, ColorResolver>()
/** Say what a resolver's mixed colours go through: a black a gradient passes through is one of its steps, and no ink of its own. */
export function mixing(of: ColorResolver, base: ColorResolver): ColorResolver {
  MIXERS.set(of, base)
  return of
}

/* ------------------------------ letters ------------------------------ */

const OUTLINES = new Map<string, readonly Subpath[]>()

/** A glyph's outline as the path model writes it, in font units, y up. */
function outlineOf(g: PlacedGlyph): readonly Subpath[] {
  const key = `${faceKey(g.face)}|${g.weight}|${g.glyphId}`
  const have = OUTLINES.get(key)
  if (have) return have
  const out: Subpath[] = []
  for (const c of glyphOutline(g.face, g.weight, g.glyphId)) {
    // x, y, then six numbers a curve; the last point is the first again when the contour closes on itself
    const n = (c.length - 2) / 6
    const xy: [number, number][] = [[c[0], c[1]]]
    for (let i = 0; i < n; i++) xy.push([c[2 + i * 6 + 4], c[2 + i * 6 + 5]])
    const closes = n > 1 && Math.abs(xy[n][0] - xy[0][0]) < 1e-6 && Math.abs(xy[n][1] - xy[0][1]) < 1e-6
    const count = closes ? n : n + 1
    const pts: number[] = []
    for (let i = 0; i < count; i++) {
      const [x, y] = xy[i]
      const into = i > 0 ? i - 1 : closes ? n - 1 : -1
      pts.push(x, y, into < 0 ? 0 : c[2 + into * 6 + 2] - x, into < 0 ? 0 : c[2 + into * 6 + 3] - y, i < n ? c[2 + i * 6] - x : 0, i < n ? c[2 + i * 6 + 1] - y : 0)
    }
    out.push({ closed: true, pts, kinds: 'c'.repeat(count) })
  }
  if (OUTLINES.size > 20_000) OUTLINES.clear()
  OUTLINES.set(key, out)
  return out
}

export function lettersGeometry(glyphs: readonly PlacedGlyph[], x: number, y: number): PathGeometry {
  const subpaths: Subpath[] = []
  for (const g of glyphs) {
    for (const sp of outlineOf(g)) {
      const pts = new Array<number>(sp.pts.length)
      for (let i = 0; i < sp.pts.length; i += 6) {
        pts[i] = x + g.x + sp.pts[i] * g.sx
        pts[i + 1] = y + g.y - sp.pts[i + 1] * g.sy
        for (let k = 2; k < 6; k += 2) {
          pts[i + k] = sp.pts[i + k] * g.sx
          pts[i + k + 1] = -sp.pts[i + k + 1] * g.sy
        }
      }
      subpaths.push({ closed: true, pts, kinds: sp.kinds })
    }
  }
  return { subpaths }
}

/* ------------------------------ a page ------------------------------ */

const UNIT = rectGeometry(0, 0, 1, 1)
const CUTS = new WeakMap<object, PathGeometry>()

function cutOut(image: FrameImage): PathGeometry | null {
  const rings = image.outline?.rings
  if (!rings?.length || !image.clipped) return null
  let made = CUTS.get(rings)
  if (!made) CUTS.set(rings, (made = { subpaths: rings.map((r) => ({ closed: true, pts: Array.from({ length: r.length / 2 }, (_, i) => [r[i * 2], r[i * 2 + 1], 0, 0, 0, 0]).flat(), kinds: 'c'.repeat(r.length / 2) })) }))
  return made
}

const paintsItself = (d: FrameDomain) => !!d.fill || !!d.stroke || (d.content === 'image' && !!d.image)

/** What is on a page to be printed, back to front, in the page's coordinates. */
export const pageNodes = (layout: FolioLayout, placed: PlacedPage, ctx: PrintContext): DisplayNode[] => printed(layout, placed).flatMap((item) => itemNodes(item, layout.textOf(placed, item), ctx))

/** The things of a page that are printed, back to front. */
export const printed = (layout: FolioLayout, placed: PlacedPage): PageItem[] => layout.items(placed).filter((i) => !i.frame.flags.hidden && !i.frame.domain.nonprinting)

export function itemNodes(item: PageItem, text: FrameTextLayout | null, ctx: PrintContext): DisplayNode[] {
  const { frame } = item
  const d = frame.domain
  const m = frame.transform
  if (d.opacity <= 0) return []
  const box = (r: Rect) => transformRect(m, r)
  const whole: Rect = { x: 0, y: 0, width: d.width, height: d.height }
  const op = (geometry: PathGeometry, color: CreativeColor, local: Rect, over: boolean, extra: Partial<DrawOp> = {}): DrawOp => ({
    kind: 'draw',
    objectId: frame.id,
    itemId: 'fill',
    coverage: 'fill',
    rule: 'evenodd',
    geometry,
    world: m,
    paint: { kind: 'solid', color: ctx.color.resolve(color, { overprint: over }) },
    opacity: 1,
    blend: 'normal',
    bounds: box(local),
    ...extra,
  })
  const line = (geometry: PathGeometry, color: CreativeColor, width: number, local: Rect, over: boolean, cap: 'butt' | 'square'): DrawOp =>
    op(geometry, color, { x: local.x - width, y: local.y - width, width: local.width + width * 2, height: local.height + width * 2 }, over, {
      itemId: 'stroke',
      coverage: 'stroke',
      rule: 'union',
      stroke: { width, cap, join: 'miter', miterLimit: 10, dash: [], dashOffset: 0, align: 'center' } as DrawOp['stroke'],
    })

  const own: DisplayNode[] = []
  const letters: DisplayNode[] = []
  if (d.fill) {
    const { gradient: g } = d
    const toFrame = g && invert(compose(m, gradientMatrix(d, g)))
    // always clear of the inks beneath: no writer of PDF overprints a shading, and the plates say what the file does
    own.push(op(frameGeometry(d), d.fill, whole, d.overprint.fill, g && toFrame ? { paint: { kind: 'gradient', shape: g.kind as GradientShape, ramp: rampOf(g, MIXERS.get(ctx.color) ?? ctx.color), toFrame, source: g } } : {}))
  }
  if (d.content === 'image' && d.image) {
    const { image } = d
    const pixels = ctx.pixels(image)
    const place: Matrix = [image.width * image.scaleX, 0, 0, image.height * image.scaleY, image.x, image.y]
    const world = compose(m, place)
    const toUnit = invert(world)
    if (toUnit) {
      const picture: DrawOp = pixels
        ? { ...op(UNIT, BLACK, whole, false), world, bounds: transformRect(world, { x: 0, y: 0, width: 1, height: 1 }), paint: { kind: 'image', image: ctx.color.resolveImage?.(pixels) ?? pixels, toUnit } }
        : op(rectGeometry(0, 0, d.width, d.height), { space: 'gray', components: [0.8], alpha: 1 }, whole, false)
      PICTURES.set(picture, image)
      const cut = pixels && cutOut(image)
      const inner: DisplayNode = cut ? { kind: 'layer', objectId: frame.id, opacity: 1, blend: 'normal', children: [picture], bounds: picture.bounds, clip: { geometry: cut, world, rule: 'evenodd' } } : picture
      own.push({ kind: 'layer', objectId: frame.id, opacity: 1, blend: 'normal', children: [inner], bounds: box(whole), clip: { geometry: frameGeometry(d), world: m, rule: 'evenodd' } })
    }
  }
  if (text) {
    const at = textBox(d, d.text!)
    for (const c of text.table?.cells ?? []) if (c.look.fill) letters.push(op(rectGeometry(at.x + c.x, at.y + c.y, c.width, c.height), c.look.fill, { x: at.x + c.x, y: at.y + c.y, width: c.width, height: c.height }, d.overprint.fill))
    for (const run of runsOf(frame, text)) {
      for (const l of run.lines) {
        // one shape for each stretch of the line in one colour
        for (let i = 0; i < l.glyphs.length; ) {
          const color = l.glyphs[i].color
          let end = i + 1
          while (end < l.glyphs.length && l.glyphs[end].color === color) end++
          const glyphs = l.glyphs.slice(i, end)
          i = end
          const geometry = ctx.textOnly ? NO_GEOMETRY : lettersGeometry(glyphs, run.x, run.y)
          if (!ctx.textOnly && !geometry.subpaths.length) continue
          const tall = l.ascent + l.descent
          const made = op(geometry, color ?? BLACK, { x: run.x + l.left - tall, y: run.y + l.baseline - l.ascent - tall, width: l.width + tall * 2, height: tall * 3 }, d.overprint.fill, { itemId: 'text', rule: 'nonzero' })
          RUNS.set(made, { glyphs, line: l, of: run.of, x: run.x, y: run.y })
          letters.push(made)
        }
      }
    }
    for (const r of text.table?.rules ?? []) {
      const [x1, y1, x2, y2] = [at.x + r.x1, at.y + r.y1, at.x + r.x2, at.y + r.y2]
      letters.push(line({ subpaths: [{ closed: false, pts: [x1, y1, 0, 0, 0, 0, x2, y2, 0, 0, 0, 0], kinds: 'cc' }] }, r.stroke.color, r.stroke.width, { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) }, d.overprint.stroke, 'square'))
    }
    for (const r of text.rules) letters.push(op(rectGeometry(r.x, r.y - r.weight / 2, r.length, r.weight), BLACK, { x: r.x, y: r.y - r.weight / 2, width: r.length, height: r.weight }, d.overprint.fill))
  }
  const edge = d.stroke && d.strokeWidth > 0 ? [line(frameGeometry(d), d.stroke, d.strokeWidth, whole, d.overprint.stroke, 'butt')] : []

  const s = d.shadow
  let painted: DisplayNode[]
  if (s) {
    const casts = paintsItself(d)
    // what throws it: the frame's shape — a picture's frame too, whatever the picture's own edge — or its letters
    const caster = !casts ? letters : d.fill ? own.slice(0, 1) : d.content === 'image' ? [op(frameGeometry(d), WHITE, whole, false)] : edge
    const reach = s.blur * 3 + Math.max(Math.abs(s.x), Math.abs(s.y))
    const shadowed: LayerOp = {
      kind: 'layer',
      objectId: frame.id,
      opacity: 1,
      blend: 'normal',
      children: caster,
      bounds: grown(boundsOf(caster), reach * Math.hypot(m[0], m[1])),
      filters: [{ kind: 'dropShadow', dx: s.x * m[0] + s.y * m[2], dy: s.x * m[1] + s.y * m[3], sigma: s.blur * Math.hypot(m[0], m[1]), color: ctx.color.resolve({ ...s.color, alpha: s.color.alpha }), opacity: s.opacity, blend: 'normal' }],
    }
    painted = caster.length ? [shadowed, ...(casts ? [...(d.fill ? own.slice(1) : own), ...letters, ...edge] : edge)] : []
  } else painted = [...own, ...letters, ...edge]
  if (!painted.length) return []
  if (d.opacity >= 1 && d.blend === 'normal') return painted
  // faded and blended as one thing, not each of its parts
  const blend = ((W3C_BLEND_MODES as readonly string[]).includes(d.blend) ? d.blend : 'normal') as LayerOp['blend']
  return [{ kind: 'layer', objectId: frame.id, opacity: d.opacity, blend, children: painted, bounds: boundsOf(painted) }]
}

const NO_GEOMETRY: PathGeometry = { subpaths: [] }
const WHITE: CreativeColor = { space: 'srgb', components: [1, 1, 1], alpha: 1 }
const boundsOf = (nodes: readonly DisplayNode[]): Rect => nodes.reduce<Rect | null>((b, n) => (b ? union(b, n.bounds) : n.bounds), null) ?? { x: 0, y: 0, width: 0, height: 0 }
const grown = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, width: r.width + by * 2, height: r.height + by * 2 })

/* ------------------------------ transparency ------------------------------ */

/** A part of a page that is drawn into one opaque picture when transparency is resolved here: everything up to `upto`, inside `area`. */
export interface FlatArea {
  /** The node whose transparency makes it, by its place in the page's list. */
  upto: number
  frameId: string
  area: Rect
  /** Text or lines are in it, so it is drawn at the finer of the two resolutions. */
  lines: boolean
}

/** Whether a picture lets what is under it be seen, when that is known better than its pixels say. */
type SeeThrough = (op: DrawOp) => boolean | undefined

const translucent = (n: DisplayNode, sees?: SeeThrough): boolean => {
  if (n.kind === 'draw') return n.opacity < 1 || n.blend !== 'normal' || (n.paint.kind === 'solid' && n.paint.color.a < 1 && n.paint.color.a > 0) || (n.paint.kind === 'gradient' && rampHasAlpha(n.paint.ramp)) || (n.paint.kind === 'image' && (sees?.(n) ?? hasAlpha(n.paint.image)))
  return n.opacity < 1 || n.blend !== 'normal' || !!n.mask || !!n.filters?.length || n.children.some((c) => translucent(c, sees))
}

const ALPHA = new WeakMap<ImagePixels, boolean>()
function hasAlpha(px: ImagePixels): boolean {
  let made = ALPHA.get(px)
  if (made === undefined) {
    made = false
    for (let i = 3; i < px.data.length && !made; i += 4) made = px.data[i] < 255
    ALPHA.set(px, made)
  }
  return made
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
const clipTo = (a: Rect, b: Rect): Rect => {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  return { x, y, width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x), height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y) }
}
const drawsLines = (n: DisplayNode): boolean => (n.kind === 'draw' ? n.paint.kind !== 'image' : n.children.some(drawsLines))

/**
 * What of a page is drawn into pictures when a file may hold no transparency: the
 * box of everything see-through, one after another as they are painted. What lies
 * under it is drawn into the picture with it, and what lies over it stays as it is.
 * The export draws these areas and no others, and the preview shows these.
 */
export function flatAreas(nodes: readonly DisplayNode[], page: Rect, sees?: SeeThrough): FlatArea[] {
  const out: FlatArea[] = []
  nodes.forEach((n, i) => {
    if (!translucent(n, sees)) return
    const area = clipTo(n.bounds, page)
    if (!(area.width > 0) || !(area.height > 0)) return
    out.push({ upto: i, frameId: n.objectId, area, lines: nodes.slice(0, i + 1).some((o) => overlaps(o.bounds, area) && drawsLines(o)) })
  })
  return out
}

import { transformRect, union, type Rect } from '../../../object/bounds'
import { BLACK, toCss, type CreativeColor } from '../../../services/color'
import { engineFor, type ColorEngine } from '../../../services/colorManagement'
import { W3C_BLEND_MODES } from '../../../services/blendModes'
import { faceKey } from '../../../services/fonts'
import { glyphOutline } from '../../../services/harfbuzz'
import { creativeLive } from '../../../interop/liveRenders'
import { creativePreviews, type Preview } from '../../../services/imagePreviews'
import type { LayoutLine, PlacedGlyph } from '../../../services/richLayout'
import { KEPT_PIXELS } from '../editor/live'
import { runsOf, textBox, type FolioLayout, type FrameTextLayout } from '../layout/layout'
import type { TablePart } from '../layout/tableLayout'
import { displayResolver, rampOf, sampleRamp } from '../../trace/render/paint'
import { gradientMatrix } from '../model/gradient'
import type { PageItem } from '../model/masters'
import { frameGeometry, isPlainRect, tracePath, type Shaped } from '../model/shape'
import type { PlacedPage } from '../model/spreads'
import type { FrameDomain, FrameImage } from '../model/types'

/**
 * What is printed on a page (29.1): its frames, back to front, with the 2D
 * canvas. Nothing of the editing is here — no guide, no frame edge — so the
 * same drawing serves the canvas, the thumbnails and the preview.
 */

export interface PageContent {
  placed: PlacedPage
  items: { item: PageItem; text: FrameTextLayout | null; picture: Preview | null }[]
  /** Everything it draws, in page coordinates: a frame may hang off the page. */
  box: Rect
  /** What it was drawn from: the same list, the same drawing. */
  from: readonly unknown[]
  /** How its colours look: through the publication's own profiles, as in every environment (29.12). */
  css: (color: CreativeColor) => string
  engine: ColorEngine
  /** How many pixels wide each picture is, as it is here now: a page drawn with better ones is not drawn again with worse. */
  pictures: readonly number[]
}

/** A picture as good as `scale` pixels to a point can show it, or as good as it is here yet. */
export function pictureAt(item: PageItem, scale: number): Preview | null {
  const { domain: d, transform: m } = item.frame
  const image = d.content === 'image' ? d.image : null
  if (!image) return null
  const across = image.width * Math.abs(image.scaleX) * Math.hypot(m[0], m[1])
  const down = image.height * Math.abs(image.scaleY) * Math.hypot(m[2], m[3])
  const pixels = Math.max(across, down) * scale
  const { source } = image
  // artwork made of lines is drawn again as closely as it is looked at
  return (source.kind === 'document' && source.vector && creativeLive.get(source, Math.max(image.width, image.height), pixels, KEPT_PIXELS)) || creativePreviews.get(source.blobId, pixels)
}

const CSS = new WeakMap<ColorEngine, (color: CreativeColor) => string>()
/** How an engine's colours are written for the canvas: once for each colour. */
export function cssOf(engine: ColorEngine): (color: CreativeColor) => string {
  let css = CSS.get(engine)
  if (!css) {
    const known = new WeakMap<CreativeColor, string>()
    css = (color) => {
      let made = known.get(color)
      if (!made) {
        const c = engine.display(color)
        const byte = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255)
        known.set(color, (made = `rgba(${byte(c.r)}, ${byte(c.g)}, ${byte(c.b)}, ${color.alpha})`))
      }
      return made
    }
    CSS.set(engine, css)
  }
  return css
}

/** What is on a page, to be drawn at `scale` pixels to a point. */
export function pageContent(layout: FolioLayout, placed: PlacedPage, scale: number): PageContent {
  const engine = engineFor(layout.color)
  const css = cssOf(engine)
  const from: unknown[] = [placed.width, placed.height, css]
  const pictures: number[] = []
  let box: Rect = { x: 0, y: 0, width: placed.width, height: placed.height }
  const items = layout
    .items(placed)
    .filter((i) => !i.frame.flags.hidden)
    .map((item) => {
      const { frame } = item
      const text = layout.textOf(placed, item)
      from.push(frame.domain.fill, frame.domain, frame.transform)
      if (text) for (const c of text.columns) from.push(text.flow.columns[c.index]?.lines, text.flow.columns[c.index]?.shift)
      if (text?.table) from.push(text.table)
      const picture = pictureAt(item, scale)
      if (frame.domain.image) pictures.push(picture?.width ?? 0)
      const s = frame.domain.shadow
      const edge = (frame.domain.stroke ? frame.domain.strokeWidth / 2 : 0) + (s ? Math.max(Math.abs(s.x), Math.abs(s.y)) + s.blur * 3 : 0)
      box = union(box, transformRect(frame.transform, { x: -edge, y: -edge, width: frame.domain.width + edge * 2, height: frame.domain.height + edge * 2 }))
      return { item, text, picture }
    })
  return { placed, items, box, from, css, engine, pictures }
}

/* ------------------------------ glyphs ------------------------------ */

const GLYPHS = new Map<string, Path2D | null>()

function glyphPath(g: PlacedGlyph): Path2D | null {
  const key = `${faceKey(g.face)}|${g.weight}|${g.glyphId}`
  const have = GLYPHS.get(key)
  if (have !== undefined) return have
  const outline = glyphOutline(g.face, g.weight, g.glyphId)
  let path: Path2D | null = null
  if (outline.length) {
    path = new Path2D()
    for (const c of outline) {
      path.moveTo(c[0], c[1])
      for (let i = 2; i + 5 < c.length; i += 6) path.bezierCurveTo(c[i], c[i + 1], c[i + 2], c[i + 3], c[i + 4], c[i + 5])
      path.closePath()
    }
  }
  if (GLYPHS.size > 20_000) GLYPHS.clear()
  GLYPHS.set(key, path)
  return path
}

/** A column's lines, drawn with the column's corner at the origin. */
export function drawLines(ctx: CanvasRenderingContext2D, lines: readonly LayoutLine[], own: CreativeColor = BLACK, css: (color: CreativeColor) => string = toCss): void {
  let color: CreativeColor | null = null
  for (const line of lines) {
    for (const g of line.glyphs) {
      const path = glyphPath(g)
      if (!path) continue
      const ink = g.color ?? own
      if (ink !== color) {
        ctx.fillStyle = css(ink)
        color = ink
      }
      ctx.save()
      // an outline is drawn y up
      ctx.transform(g.sx, 0, 0, -g.sy, g.x, g.y)
      ctx.fill(path)
      ctx.restore()
    }
  }
}

/* ------------------------------ pictures ------------------------------ */

const OUTLINES = new WeakMap<object, Path2D>()

/** What a picture is cut out by, in fractions of it. */
function outlinePath(image: FrameImage): Path2D | null {
  const rings = image.outline?.rings
  if (!rings?.length) return null
  let made = OUTLINES.get(rings)
  if (!made) {
    made = new Path2D()
    for (const r of rings) {
      made.moveTo(r[0], r[1])
      for (let i = 2; i < r.length; i += 2) made.lineTo(r[i], r[i + 1])
      made.closePath()
    }
    OUTLINES.set(rings, made)
  }
  return made
}

/* ------------------------------ frames ------------------------------ */

export function shapePath(ctx: CanvasRenderingContext2D, d: Shaped): void {
  ctx.beginPath()
  if (isPlainRect(d)) ctx.rect(0, 0, d.width, d.height)
  else tracePath(ctx, frameGeometry(d))
}

const isEmpty = (d: FrameDomain) => !d.fill && !d.stroke && !(d.content === 'image' && d.image)

/** The shadow of what a frame paints: of its shape, or, when it paints nothing itself, of its letters. */
function castShadow(ctx: CanvasRenderingContext2D, d: FrameDomain, css: PageContent['css']): void {
  const s = d.shadow!
  // a canvas measures a shadow in its own pixels, whatever is drawn in it
  const k = ctx.getTransform()
  const scale = Math.hypot(k.a, k.b)
  ctx.shadowColor = css({ ...s.color, alpha: s.color.alpha * s.opacity })
  ctx.shadowOffsetX = s.x * k.a + s.y * k.c
  ctx.shadowOffsetY = s.x * k.b + s.y * k.d
  ctx.shadowBlur = s.blur * scale * 2
}

/** How finely a gradient is told to the canvas, which mixes what is between in its own way. */
const STEPS = 128

/** What a frame is filled with. */
function fillOf(ctx: CanvasRenderingContext2D, d: FrameDomain, css: PageContent['css'], engine: ColorEngine): string | CanvasGradient {
  const g = d.gradient
  if (!g) return css(d.fill!)
  const [a, b, , , x, y] = gradientMatrix(d, g)
  const made = g.kind === 'linear' ? ctx.createLinearGradient(x, y, x + a, y + b) : g.kind === 'radial' ? ctx.createRadialGradient(x, y, 0, x, y, Math.hypot(a, b)) : ctx.createConicGradient(g.angle, x, y)
  const ramp = rampOf(g, displayResolver(engine))
  for (let i = 0; i <= STEPS; i++) {
    const c = sampleRamp(ramp, i / STEPS)
    const byte = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255)
    made.addColorStop(i / STEPS, `rgba(${byte(c.r)}, ${byte(c.g)}, ${byte(c.b)}, ${c.a})`)
  }
  return made
}

const noShadow = (ctx: CanvasRenderingContext2D) => {
  ctx.shadowColor = 'transparent'
  ctx.shadowBlur = 0
  ctx.shadowOffsetX = 0
  ctx.shadowOffsetY = 0
}

/** What a table's cells are filled with. */
function drawCells(ctx: CanvasRenderingContext2D, table: TablePart, { x, y }: Rect, css: PageContent['css']): void {
  for (const c of table.cells) {
    if (!c.look.fill) continue
    ctx.fillStyle = css(c.look.fill)
    ctx.fillRect(x + c.x, y + c.y, c.width, c.height)
  }
}

/** The lines of a table, over what is in it. */
function drawRules(ctx: CanvasRenderingContext2D, table: TablePart, { x, y }: Rect, css: PageContent['css']): void {
  if (!table.rules.length) return
  ctx.save()
  // lines that meet at a corner close it
  ctx.lineCap = 'square'
  for (const r of table.rules) {
    ctx.strokeStyle = css(r.stroke.color)
    ctx.lineWidth = r.stroke.width
    ctx.beginPath()
    ctx.moveTo(x + r.x1, y + r.y1)
    ctx.lineTo(x + r.x2, y + r.y2)
    ctx.stroke()
  }
  ctx.restore()
}

/** A page's frames, with the page's corner at the origin. */
export function drawPage(ctx: CanvasRenderingContext2D, content: PageContent): void {
  for (const one of content.items) {
    const d = one.item.frame.domain
    if (d.opacity <= 0) continue
    const plain = d.opacity >= 1 && d.blend === 'normal'
    const layer = plain ? null : layerLike(ctx)
    ctx.save()
    if (layer) {
      // drawn whole, then faded and blended as one thing: what is under its text is not seen through it
      drawItem(layer, one, content)
      ctx.setTransform(1, 0, 0, 1, 0, 0)
    }
    ctx.globalAlpha = d.opacity
    if (d.blend !== 'normal') ctx.globalCompositeOperation = (W3C_BLEND_MODES.includes(d.blend) ? d.blend : 'source-over') as GlobalCompositeOperation
    if (layer) ctx.drawImage(layer.canvas, 0, 0)
    else drawItem(ctx, one, content)
    ctx.restore()
  }
}

let spare: HTMLCanvasElement | null = null
/** A clean canvas as large as another and seen the same way; the same one every time. Null where there is none to be had. */
function layerLike(ctx: CanvasRenderingContext2D): CanvasRenderingContext2D | null {
  const { width, height } = ctx.canvas ?? {}
  if (!width || !height || typeof document === 'undefined') return null
  spare ??= document.createElement('canvas')
  const layer = spare.getContext('2d')
  if (!layer) return null
  if (spare.width !== width || spare.height !== height) {
    spare.width = width
    spare.height = height
  } else {
    layer.setTransform(1, 0, 0, 1, 0, 0)
    layer.clearRect(0, 0, width, height)
  }
  layer.setTransform(ctx.getTransform())
  return layer
}

function drawItem(ctx: CanvasRenderingContext2D, { item, text, picture }: PageContent['items'][number], { css, engine }: PageContent): void {
  const { frame } = item
  const d = frame.domain
  ctx.save()
  ctx.transform(...frame.transform)
  if (d.shadow && !isEmpty(d)) {
    castShadow(ctx, d, css)
    shapePath(ctx, d)
    if (d.fill || d.content === 'image') {
      // a picture's shadow is its frame's: it is what is cut out of the page
      ctx.fillStyle = d.fill ? fillOf(ctx, d, css, engine) : '#ffffff'
      ctx.fill('evenodd')
    } else {
      ctx.strokeStyle = css(d.stroke!)
      ctx.lineWidth = d.strokeWidth
      ctx.stroke()
    }
    noShadow(ctx)
  } else if (d.fill) {
    shapePath(ctx, d)
    ctx.fillStyle = fillOf(ctx, d, css, engine)
    ctx.fill('evenodd')
  }
  if (d.content === 'image' && d.image) {
    const { image } = d
    ctx.save()
    shapePath(ctx, d)
    ctx.clip('evenodd')
    if (picture) {
      ctx.imageSmoothingQuality = 'high'
      // the picture's own square, one by one, so that its outline is measured as it is
      ctx.transform(image.width * image.scaleX, 0, 0, image.height * image.scaleY, image.x, image.y)
      const cut = image.clipped && outlinePath(image)
      if (cut) ctx.clip(cut, 'evenodd')
      ctx.drawImage(picture.image, 0, 0, 1, 1)
    } else {
      ctx.fillStyle = '#c9ccd1'
      ctx.fillRect(0, 0, d.width, d.height)
    }
    ctx.restore()
  }
  if (text) {
    if (d.shadow && isEmpty(d)) castShadow(ctx, d, css)
    if (text.table) drawCells(ctx, text.table, textBox(d, d.text!), css)
    for (const run of runsOf(frame, text)) {
      ctx.save()
      ctx.translate(run.x, run.y)
      drawLines(ctx, run.lines, BLACK, css)
      ctx.restore()
    }
    if (text.table) drawRules(ctx, text.table, textBox(d, d.text!), css)
    for (const r of text.rules) {
      ctx.fillStyle = css(BLACK)
      ctx.fillRect(r.x, r.y - r.weight / 2, r.length, r.weight)
    }
    noShadow(ctx)
  }
  if (d.stroke && d.strokeWidth > 0) {
    shapePath(ctx, d)
    ctx.strokeStyle = css(d.stroke)
    ctx.lineWidth = d.strokeWidth
    ctx.stroke()
  }
  ctx.restore()
}

/* ------------------------------ kept pages ------------------------------ */

interface KeptPage {
  canvas: HTMLCanvasElement
  /** Pixels to a point it was drawn at. */
  scale: number
  box: Rect
  from: readonly unknown[]
  pictures: readonly number[]
}

/** The most pixels one page is kept in: past it, a page is drawn where it is seen instead. */
const MOST = 14_000_000
/** The most pixels kept in all: 240 MB, inside the suite's texture budget (25.7). */
const TOTAL = 60_000_000

const sameFrom = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((x, i) => x === b[i])

/**
 * Pages drawn once and shown until they change (29.1's scrolling budget):
 * panning copies pictures, and only a page that changed, or whose size on screen
 * did, is drawn again. The canvas spends so long a frame on that and shows the
 * others as they were until their turn.
 */
export class PageCache {
  private readonly pages = new Map<string, KeptPage>()
  /** Pages drawn since the cache was made. */
  drawn = 0

  /** Draw a page as it is now into `ctx`, whose transform puts the page's corner at the origin; `scale` is pixels to a point. */
  paint(ctx: CanvasRenderingContext2D, content: PageContent, scale: number): void {
    if (this.keep(content, scale) === null) drawPage(ctx, content)
    else this.show(ctx, content.placed.page.id)
  }

  /** It has been drawn, at some size and some time. */
  has(id: string): boolean {
    return this.pages.has(id)
  }

  /** It is kept as it is now, at that size. */
  current(content: PageContent, scale: number): boolean {
    const have = this.pages.get(content.placed.page.id)
    return !!have && have.scale === scale && sameFrom(have.from, content.from) && content.pictures.every((w, i) => w <= have.pictures[i])
  }

  /** Have a page drawn as it is now, to be shown when it is seen. True when it had to be drawn; null when it is too large to be kept. */
  keep(content: PageContent, scale: number): boolean | null {
    const id = content.placed.page.id
    const { box } = content
    if (this.current(content, scale)) return false
    const have = this.pages.get(id)
    this.drawn++
    const width = Math.ceil(box.width * scale) + 2
    const height = Math.ceil(box.height * scale) + 2
    const canvas = have?.canvas ?? document.createElement('canvas')
    const c = width * height > MOST ? null : canvas.getContext('2d')
    if (!c) {
      this.pages.delete(id)
      return null
    }
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.clearRect(0, 0, width, height)
    c.setTransform(scale, 0, 0, scale, 1 - box.x * scale, 1 - box.y * scale)
    drawPage(c, content)
    this.pages.set(id, { canvas, scale, box, from: content.from, pictures: content.pictures })
    return true
  }

  /** Show a page as it was last drawn, whatever has changed since. False when it never was. */
  show(ctx: CanvasRenderingContext2D, id: string): boolean {
    const have = this.pages.get(id)
    if (!have) return false
    // the newest last: the ones let go are the ones not seen for longest
    this.pages.delete(id)
    this.pages.set(id, have)
    const k = 1 / have.scale
    ctx.drawImage(have.canvas, have.box.x - k, have.box.y - k, have.canvas.width * k, have.canvas.height * k)
    return true
  }

  /** The bytes of the pages kept. */
  get bytes(): number {
    let total = 0
    for (const p of this.pages.values()) total += p.canvas.width * p.canvas.height * 4
    return total
  }

  /** Let go of pages out of sight past what may be kept. */
  trim(seen: ReadonlySet<string>, most = TOTAL): void {
    let total = 0
    for (const p of this.pages.values()) total += p.canvas.width * p.canvas.height
    for (const [id, p] of this.pages) {
      if (total <= most) return
      if (seen.has(id)) continue
      total -= p.canvas.width * p.canvas.height
      this.pages.delete(id)
    }
  }

  clear(): void {
    this.pages.clear()
  }
}

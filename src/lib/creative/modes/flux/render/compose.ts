import type { Matrix } from '../../../object/transform'
import type { FrameGraph, GraphicLayer, Layer, ReadLayer, Reveal } from '../model/evaluate'
import type { Mask } from '../model/look'
import { reachOf, withEffects } from './effects'
import { drawGraphic } from './graphic'

/**
 * The compositor (30.2): a frame of a sequence, drawn. The monitor, a frame saved
 * to a file and a film exported all come through here, at one size or another.
 *
 * It draws what it is handed and asks for nothing: which pictures a frame takes,
 * and when they are decoded, is the reader's business (`playback/readers.ts`).
 *
 * A layer with nothing done to it is drawn straight on the frame. One with a mask
 * or effects is drawn first on a surface of its own, as large as it is seen and
 * no larger, and then put in its place — so an effect turns and moves with its
 * clip, and costs what is seen of it.
 */

type Canvas = HTMLCanvasElement | OffscreenCanvas
export type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
type Surface = (width: number, height: number) => Canvas

/** A picture decoded, at whatever size it was: it covers its source's own. */
export type Picture = CanvasImageSource
export type Pictures = ReadonlyMap<ReadLayer, Picture>

/** Every picture a frame takes, the ones in the sequences placed in it as well. */
export function picturesOf(frame: Pick<FrameGraph, 'layers'>, into: ReadLayer[] = []): ReadLayer[] {
  for (const l of frame.layers) {
    if (l.kind === 'picture' || l.kind === 'twin') into.push(l)
    else if (l.kind === 'group') picturesOf(l.frame, into)
    if (l.matte) picturesOf(l.matte, into)
  }
  return into
}

const operation = (l: Layer): GlobalCompositeOperation => (l.blend === 'normal' ? 'source-over' : (l.blend as GlobalCompositeOperation))

function sized(width: number, height: number): Canvas {
  return typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height })
}
/** The longest side of a surface a layer is drawn on. */
const LONGEST = 4096

/** How large a layer is in its own pixels. */
function ownSize(l: Layer): { width: number; height: number } | null {
  if (l.kind === 'picture') return l.media.domain.file.video
  if (l.kind === 'twin') return l.twin.domain
  if (l.kind === 'group') return l.frame
  return l.kind === 'graphic' ? l : null
}

/** How many pixels of the frame one of the layer's own is, along its longer side. */
const scaleOf = ([a, b, c, d]: Matrix): number => Math.max(Math.hypot(a, b), Math.hypot(c, d))

function clipTo(ctx: Context, r: Reveal, part: number): void {
  ctx.setTransform(part, 0, 0, part, 0, 0)
  ctx.beginPath()
  if (r.shape === 'rect') ctx.rect(r.x, r.y, r.width, r.height)
  else ctx.arc(r.x, r.y, Math.max(0, r.r), 0, Math.PI * 2)
  ctx.clip()
}

function put(ctx: Context, m: Matrix, part: number): void {
  const [a, b, c, d, e, f] = m
  ctx.setTransform(a * part, b * part, c * part, d * part, e * part, f * part)
}

/** Draw what a layer is of, its corner at the context's, one of its pixels to one of the context's. */
function content(ctx: Context, l: Layer, pictures: Pictures, scale: number, surface: Surface): void {
  if (l.kind === 'picture' || l.kind === 'twin') {
    const picture = pictures.get(l)
    const size = ownSize(l)
    if (picture && size) ctx.drawImage(picture, 0, 0, size.width, size.height)
  } else if (l.kind === 'graphic') drawGraphic(ctx, l.graphic, l.width, l.height, l.frame, (l as GraphicLayer).length)
  else if (l.kind === 'group') {
    // a sequence placed in another is one picture: its layers blend with each other, and not with what is under it
    const k = Math.min(1, scale, LONGEST / Math.max(l.frame.width, l.frame.height))
    const within = surface(Math.max(1, Math.round(l.frame.width * k)), Math.max(1, Math.round(l.frame.height * k)))
    const inner = within.getContext('2d') as Context | null
    if (!inner) return
    drawFrame(inner, l.frame, pictures, k, surface)
    ctx.drawImage(within, 0, 0, l.frame.width, l.frame.height)
  }
}

/** A mask drawn point by point, round (x, y): the curve through its points, back to the first. */
export function outline(ctx: Pick<Context, 'moveTo' | 'bezierCurveTo' | 'closePath'>, m: Pick<Mask, 'points'>, x: number, y: number): void {
  const points = m.points ?? []
  if (!points.length) return
  ctx.moveTo(x + points[0].x, y + points[0].y)
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length]
    ctx.bezierCurveTo(x + a.x + a.outX, y + a.y + a.outY, x + b.x + b.inX, y + b.y + b.inY, x + b.x, y + b.y)
  })
  ctx.closePath()
}

/** Leave of a surface what a mask shows. */
function masked(ctx: Context, m: Mask, size: { width: number; height: number }, surface: Surface): void {
  const { width, height } = ctx.canvas
  const stencil = surface(width, height)
  const s = stencil.getContext('2d') as Context | null
  if (!s) return
  s.setTransform(ctx.getTransform())
  s.fillStyle = '#fff'
  if (m.feather > 0 && 'filter' in s) s.filter = `blur(${(m.feather * Math.abs(ctx.getTransform().a)) / 2}px)`
  const [x, y] = [size.width / 2 + m.x, size.height / 2 + m.y]
  s.beginPath()
  if (m.shape === 'path') outline(s, m, x, y)
  else if (m.shape === 'ellipse') s.ellipse(x, y, m.width / 2, m.height / 2, 0, 0, Math.PI * 2)
  else s.roundRect(x - m.width / 2, y - m.height / 2, m.width, m.height, Math.min(m.radius, m.width / 2, m.height / 2))
  s.fill()
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalCompositeOperation = m.inverted ? 'destination-out' : 'destination-in'
  ctx.drawImage(stencil, 0, 0)
  ctx.restore()
}

/** A layer with its mask and effects done, as a picture and where that goes in the layer's own pixels. */
function finished(l: Layer, pictures: Pictures, part: number, surface: Surface): { picture: CanvasImageSource; x: number; y: number; width: number; height: number } | null {
  const size = ownSize(l)
  const scale = scaleOf(l.matrix)
  if (!size || !scale) return null
  // the size it is seen at; a picture has no more than its own pixels, what is drawn has as many as one likes
  let k = scale * part
  if (l.kind === 'picture' || l.kind === 'group') k = Math.min(1, k)
  const reach = reachOf(l.effects ?? [])
  k = Math.min(k, LONGEST / Math.max(size.width + (reach * 2) / scale, size.height + (reach * 2) / scale))
  // `unit`: pixels of the surface to one of the sequence
  const unit = k / scale
  const pad = Math.ceil(reach * unit)
  const [width, height] = [Math.max(1, Math.ceil(size.width * k)) + pad * 2, Math.max(1, Math.ceil(size.height * k)) + pad * 2]
  const canvas = surface(width, height)
  const ctx = canvas.getContext('2d') as Context | null
  if (!ctx) return null
  ctx.imageSmoothingQuality = 'high'
  ctx.setTransform(k, 0, 0, k, pad, pad)
  content(ctx, l, pictures, k, surface)
  if (l.mask) masked(ctx, l.mask, size, surface)
  const done = l.effects?.length ? withEffects(canvas, width, height, l.effects, { unit, pad, time: l.time ?? 0 }) : null
  return { picture: done ?? canvas, x: -pad / k, y: -pad / k, width: width / k, height: height / k }
}

/** Draw one layer where it goes; its blending and opacity are the caller's. */
function drawLayer(ctx: Context, l: Layer, pictures: Pictures, part: number, surface: Surface): void {
  if (l.kind === 'fill') {
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = l.color
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
    return
  }
  const made = l.effects?.length || l.mask ? finished(l, pictures, part, surface) : null
  const one = () => (made ? ctx.drawImage(made.picture, made.x, made.y, made.width, made.height) : content(ctx, l, pictures, scaleOf(l.matrix) * part, surface))
  if (!l.trail) {
    put(ctx, l.matrix, part)
    one()
    return
  }
  // the shutter open: as many faint pictures as it saw, added up apart from what is behind
  const open = surface(ctx.canvas.width, ctx.canvas.height)
  const seen = open.getContext('2d') as Context | null
  if (!seen) return
  const kept = made && l.trail.length > 1 ? copyOf(made, surface) : made
  seen.globalCompositeOperation = 'lighter'
  seen.globalAlpha = 1 / l.trail.length
  for (const m of l.trail) {
    put(seen, m, part)
    if (kept) seen.drawImage(kept.picture, kept.x, kept.y, kept.width, kept.height)
    else content(seen, l, pictures, scaleOf(m) * part, surface)
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.drawImage(open, 0, 0)
}

/** The card's own canvas is good for one drawing. */
function copyOf(made: NonNullable<ReturnType<typeof finished>>, surface: Surface): typeof made {
  const from = made.picture as Canvas
  const canvas = surface(from.width, from.height)
  ;(canvas.getContext('2d') as Context | null)?.drawImage(from, 0, 0)
  return { ...made, picture: canvas }
}

/** Do an adjustment's effects to what is drawn so far, as much as it is there and where its mask is. */
function adjust(ctx: Context, l: Layer, part: number, surface: Surface): void {
  const { width, height } = ctx.canvas
  const done = withEffects(ctx.canvas as CanvasImageSource, width, height, l.effects ?? [], { unit: part, pad: 0, time: l.time ?? 0 })
  if (!done) return
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  if (l.blend !== 'normal' && !l.mask) return void ctx.drawImage(done, 0, 0)
  // it takes the place of what was there, and is not laid over it: what is blurred would show itself sharp through its own edges
  const made = surface(width, height)
  const where = surface(width, height)
  const [m, w] = [made.getContext('2d') as Context | null, where.getContext('2d') as Context | null]
  if (!m || !w) return
  m.drawImage(done, 0, 0)
  w.fillStyle = '#fff'
  w.fillRect(0, 0, width, height)
  if (l.mask) {
    const size = { width: width / part, height: height / part }
    for (const c of [m, w]) put(c, l.matrix, part), masked(c, l.mask, size, surface)
  }
  if (l.blend === 'normal') {
    ctx.globalCompositeOperation = 'destination-out'
    ctx.drawImage(where, 0, 0)
    ctx.globalCompositeOperation = 'lighter'
  }
  ctx.drawImage(made, 0, 0)
}

/** Draw a frame at a part of its size, its corner at the context's. What it leaves uncovered stays as it was. */
export function drawFrame(ctx: Context, frame: Pick<FrameGraph, 'layers'>, pictures: Pictures, part: number, surface: Surface = sized): void {
  for (const l of frame.layers) {
    ctx.save()
    if (l.reveal) clipTo(ctx, l.reveal, part)
    ctx.globalAlpha = l.opacity
    ctx.globalCompositeOperation = operation(l)
    ctx.imageSmoothingQuality = 'high'
    if (l.kind === 'adjust') adjust(ctx, l, part, surface)
    else if (l.matte) {
      const { width, height } = ctx.canvas
      const [shown, where] = [surface(width, height), surface(width, height)]
      const [s, w] = [shown.getContext('2d') as Context | null, where.getContext('2d') as Context | null]
      if (s && w) {
        drawLayer(s, l, pictures, part, surface)
        drawFrame(w, l.matte, pictures, part, surface)
        s.setTransform(1, 0, 0, 1, 0, 0)
        s.globalCompositeOperation = l.matte.inverted ? 'destination-out' : 'destination-in'
        s.drawImage(where, 0, 0)
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.drawImage(shown, 0, 0)
      }
    } else drawLayer(ctx, l, pictures, part, surface)
    ctx.restore()
  }
}

/** Draw a frame over black, as it is seen when nothing is under it. */
export function paintFrame(ctx: Context, frame: FrameGraph, pictures: Pictures, part: number, ground: string | null = '#000'): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  if (ground) {
    ctx.fillStyle = ground
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
  } else ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
  painting++
  try {
    drawFrame(ctx, frame, pictures, part, taken)
  } finally {
    tidy()
  }
}

/* --------------------------------- surfaces --------------------------------- */

interface Kept {
  canvas: Canvas
  /** The painting it was last taken for. */
  used: number
}
/** Surfaces are kept from a frame to the next: made anew at every one, they are most of what a frame costs. */
let kept: Kept[] = []
let painting = 0
/** Paintings a surface nobody takes is kept for, and all that may be. */
const IDLE = 50
const MOST = 256 * 1024 * 1024

function taken(width: number, height: number): Canvas {
  const there = kept.find((k) => k.used < painting && k.canvas.width === width && k.canvas.height === height)
  if (!there) {
    const canvas = sized(width, height)
    kept.push({ canvas, used: painting })
    return canvas
  }
  there.used = painting
  const ctx = there.canvas.getContext('2d') as (Context & { reset?: () => void }) | null
  // as new: nothing on it, and nothing left of how it was drawn on
  if (ctx?.reset) ctx.reset()
  else there.canvas.width = width
  return there.canvas
}

function tidy(): void {
  let bytes = 0
  kept = kept
    .sort((a, b) => b.used - a.used)
    .filter(({ canvas, used }) => painting - used < IDLE && (bytes += canvas.width * canvas.height * 4) <= MOST)
}

/** Let go of what is kept, when nothing is to be drawn for a while. */
export function dropSurfaces(): void {
  kept = []
}


import { creativePreviews } from '../../../services/imagePreviews'
import { creativeImages, type ImagePixels } from '../../../services/images'
import type { CreativeColor } from '../../../services/color'
import { ensureProvider } from '../../../interop/liveRenders'
import { renderContract, type RenderColor, type RenderOutput } from '../../../interop/renderContract'
import { isFrame, type FolioPayload, type DocumentSource, type FrameImage } from '../model/types'
import { carryInks, inksOf } from '../render/plates'
import { describeDocument, viewBox } from './live'

/**
 * The pixels a page is separated from (29.12): pictures as fine as they are
 * looked at, and placed artwork with the plates its own environment made of it —
 * which is how a spot ink in a drawing is still that ink on the page.
 */

const context = (w: number, h: number): OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null => {
  if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c.getContext('2d', { willReadFrequently: true })
}

function read(image: CanvasImageSource, width: number, height: number): ImagePixels | null {
  const c = context(width, height)
  if (!c) return null
  c.drawImage(image, 0, 0, width, height)
  return { width, height, data: c.getImageData(0, 0, width, height).data }
}

async function rasterPixels(o: Extract<RenderOutput, { kind: 'raster' }>): Promise<ImagePixels | null> {
  if (!(o.bitmap instanceof Blob)) {
    const px = read(o.bitmap, o.width, o.height)
    o.bitmap.close()
    return px
  }
  if (o.bitmap.type === 'application/octet-stream') return { width: o.width, height: o.height, data: new Uint8ClampedArray(await o.bitmap.arrayBuffer()) }
  if (typeof createImageBitmap !== 'function') return null
  const b = await createImageBitmap(o.bitmap)
  const px = read(b, b.width, b.height)
  b.close()
  return px
}

/** The colour a publication asks placed artwork for. */
export const printColour = (p: Pick<FolioPayload, 'color'>): RenderColor => ({ mode: 'cmyk', profile: p.color.cmyk, intent: p.color.intent })

/** Placed artwork at `scale` pixels to one of its units, with its plates on it. Null when its environment cannot draw it. */
export async function placedArtwork(source: DocumentSource, scale: number, color: RenderColor, signal?: AbortSignal): Promise<ImagePixels | null> {
  if (!(await ensureProvider(source.documentKind))) return null
  const d = await describeDocument(source.documentKind, source.documentId)
  const region = d && viewBox(d, source.view)
  if (!region || !(region.width > 0 && region.height > 0)) return null
  const request = { documentId: source.documentId, resolution: scale, view: source.view, layers: source.layers, region, signal }
  const [picture, plates] = await Promise.all([renderContract.render(source.documentKind, request), renderContract.render(source.documentKind, { ...request, color })])
  const pixels = picture?.output.kind === 'raster' ? await rasterPixels(picture.output) : null
  if (!pixels) return null
  return plates?.output.kind === 'separations' ? carryInks(pixels, plates.output) : pixels
}

/** What the spot inks of placed artwork look like, as whoever made each says: asked for with a drawing of it as small as will do. */
export async function placedInks(p: FolioPayload, signal?: AbortSignal): Promise<Map<string, CreativeColor>> {
  const known = new Map<string, CreativeColor>()
  const asked = new Set<string>()
  for (const o of Object.values(p.tree.objects)) {
    const image = isFrame(o) ? o.domain.image : null
    if (image?.source.kind !== 'document' || image.source.spots.every((s) => known.has(s))) continue
    const key = `${image.source.documentId}|${image.source.view}`
    if (asked.has(key)) continue
    asked.add(key)
    const px = await placedArtwork(image.source, 32 / Math.max(image.width, image.height), printColour(p), signal).catch(() => null)
    for (const i of (px && inksOf(px)?.inks) ?? []) if (i.kind === 'spot') known.set(i.name, i.appearance)
  }
  return known
}

/** Sides artwork is asked for at, so that zooming a little does not draw it all again. */
const SIDES = [256, 512, 1024, 2048]
/** The most kept, in pixels: each is four bytes, and four more a plate. */
const KEPT = 8_000_000

/** What a preview of the plates reads its pictures from: what is here now, and better when it comes. */
export class PlatePictures {
  private readonly placed = new Map<string, ImagePixels | null>()
  private readonly asked = new Set<string>()
  private readonly read = new WeakMap<object, ImagePixels>()
  /** What the inks of placed artwork look like, as its environment said. */
  readonly known = new Map<string, CreativeColor>()
  /** Moves when better pixels arrive. */
  version = 0

  private readonly coming = new Set<Promise<void>>()
  private off: (() => void) | null = null

  constructor(private readonly arrived: () => void) {}

  /** What was asked for has come, or will not. */
  async settled(): Promise<void> {
    while (this.coming.size) await Promise.all(this.coming)
  }

  dispose(): void {
    this.off?.()
    this.off = null
  }

  /** A file is on its way, or a finer look at it: the plates are made again when it is here. */
  private watch(): void {
    this.off ??= creativePreviews.subscribe(() => {
      this.dispose()
      this.version++
      this.arrived()
    })
  }

  /** A picture's pixels for `scale` pixels to a point on the page. */
  get(image: FrameImage, scale: number, color: RenderColor): ImagePixels | null {
    const across = Math.max(image.width * Math.abs(image.scaleX), image.height * Math.abs(image.scaleY)) * scale
    const { source } = image
    if (source.kind === 'document') {
      const side = SIDES.find((s) => s >= across) ?? SIDES[SIDES.length - 1]
      const name = `${source.documentKind}|${source.documentId}|${source.view}|${source.layers?.join(',')}|${source.seenAt}|${JSON.stringify(color)}`
      const key = `${name}@${side}`
      if (!this.asked.has(key)) {
        this.asked.add(key)
        const coming: Promise<void> = placedArtwork(source, side / Math.max(image.width, image.height), color)
          .catch(() => null)
          .then((px) => {
            this.coming.delete(coming)
            this.take(key, px)
          })
        this.coming.add(coming)
      }
      for (const s of [side, ...SIDES.filter((x) => x !== side).reverse()]) {
        const have = this.placed.get(`${name}@${s}`)
        if (have) return have
      }
      // drawn once and no better: the picture it keeps of itself stands for it
      if (this.placed.get(key) !== null) return null
    }
    const preview = creativePreviews.get(source.blobId, Math.min(across, SIDES[SIDES.length - 1]))
    // a whole file is decoded only where there is nothing to make it small with
    if (typeof createImageBitmap === 'function' && (preview?.width ?? 0) < Math.min(across, image.width) * 0.75) this.watch()
    if (!preview) return typeof createImageBitmap === 'function' ? null : creativeImages.get(source.blobId)
    let px = this.read.get(preview)
    if (!px) {
      const made = read(preview.image, preview.width, preview.height)
      if (!made) return null
      this.read.set(preview, (px = made))
    }
    return px
  }

  private take(key: string, px: ImagePixels | null): void {
    this.placed.set(key, px)
    for (const i of (px && inksOf(px)?.inks) ?? []) if (i.kind === 'spot') this.known.set(i.name, i.appearance)
    let total = 0
    for (const p of this.placed.values()) if (p) total += p.width * p.height
    for (const [k, p] of this.placed) {
      if (total <= KEPT || k === key) break
      if (p) total -= p.width * p.height
      this.placed.delete(k)
      this.asked.delete(k)
    }
    this.version++
    this.arrived()
  }
}

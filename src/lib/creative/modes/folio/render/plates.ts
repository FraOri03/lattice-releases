import type { Rect } from '../../../object/bounds'
import type { ColorEngine } from '../../../services/colorManagement'
import type { ImagePixels } from '../../../services/images'
import type { Ink } from '../../../services/separations'
import type { ColorResolver } from '../../trace/render/paint'
import { displayResolver } from '../../trace/render/paint'
import { separateSteps, type SeparationResult } from '../../trace/render/separations'
import { softRender, toRgba8 } from '../../trace/render/softRaster'
import type { FolioLayout } from '../layout/layout'
import type { FolioPrint, InkPlan } from '../model/print'
import type { PlacedPage } from '../model/spreads'
import type { FrameImage } from '../model/types'
import { flatAreas, mixing, pageNodes, printResolver, type FlatArea } from './printList'

/**
 * A page's plates (29.12), through the separation the suite shares
 * (`trace/render/separations.ts`): Folio says what is on the page, and nothing
 * here decides how a colour becomes ink.
 *
 * ## A placed drawing keeps its inks
 *
 * Artwork placed from another environment is asked for as plates as well as as a
 * picture. Its plates are laid on these by name, so a spot ink in the drawing is
 * the same ink on the page; the picture says only where it covers the page.
 */

export interface PlacedInks {
  inks: readonly Ink[]
  width: number
  height: number
  planes: readonly Float32Array[]
}

const INKED = new WeakMap<ImagePixels, PlacedInks>()
/** Say which plates a picture's artwork makes; the two are of the same size. */
export function carryInks(pixels: ImagePixels, inks: PlacedInks): ImagePixels {
  if (pixels.width === inks.width && pixels.height === inks.height) INKED.set(pixels, inks)
  return pixels
}
export const inksOf = (pixels: ImagePixels): PlacedInks | undefined => INKED.get(pixels)

/** What a picture of placed artwork puts on one plate, as the paper's lightness. Its plates were made on paper; its own coverage is taken back out of them. */
function placedPlane(pixels: ImagePixels, from: PlacedInks, ink: Ink, plan: InkPlan): ImagePixels {
  const n = pixels.width * pixels.height
  const amount = new Float32Array(n)
  from.inks.forEach((i, k) => {
    const plane = from.planes[k]
    if (i.kind === 'process') {
      if (i.name === ink.name) for (let p = 0; p < n; p++) amount[p] += plane[p]
      return
    }
    const plate = plan.plate(i.name)
    if (plate === ink.name) for (let p = 0; p < n; p++) amount[p] += plane[p]
    else if (plate === null && ink.kind === 'process' && i.appearance.space === 'cmyk') {
      // an ink built of the process ones: its share of this one
      const share = i.appearance.components[PROCESS.indexOf(ink.name)] ?? 0
      if (share > 0) for (let p = 0; p < n; p++) amount[p] += plane[p] * share
    }
  })
  const data = new Uint8ClampedArray(n * 4)
  for (let p = 0; p < n; p++) {
    const a = pixels.data[p * 4 + 3]
    const v = a ? 255 * (1 - Math.min(1, (amount[p] * 255) / a)) : 255
    data[p * 4] = data[p * 4 + 1] = data[p * 4 + 2] = v
    data[p * 4 + 3] = a
  }
  return { width: pixels.width, height: pixels.height, data }
}
const PROCESS = ['Cyan', 'Magenta', 'Yellow', 'Black']

/** A plate's resolver that reads the ink manager and lets placed artwork keep its own plates. */
export function pagePlate(base: ColorResolver, ink: Ink, plan: InkPlan, pureBlack: boolean): ColorResolver {
  const read = printResolver(base, plan, pureBlack)
  const made: ColorResolver = {
    ...read,
    resolveImage(image) {
      const from = INKED.get(image)
      return from ? placedPlane(image, from, ink, plan) : (base.resolveImage?.(image) ?? image)
    },
  }
  return mixing(made, base)
}

export interface PlateRequest {
  engine: ColorEngine
  print: FolioPrint
  plan: InkPlan
  /** Pixels to a point. */
  scale: number
  pixels(image: FrameImage): ImagePixels | null
  /** What of the page's plane is wanted; the page, when absent. */
  region?: Rect
}

const pageRect = (p: PlacedPage): Rect => ({ x: 0, y: 0, width: p.width, height: p.height })

/** The plates of a page, one at a time: each is the page drawn once more. */
export function separatePage(layout: FolioLayout, placed: PlacedPage, r: PlateRequest): Generator<void, SeparationResult> {
  let k = 0
  return separateSteps(
    (color) => pageNodes(layout, placed, { color: pagePlate(color, r.plan.inks[k++], r.plan, r.print.pureBlack), pixels: r.pixels }),
    { engine: r.engine, inks: r.plan.inks, region: r.region ?? pageRect(placed), pixelsPerUnit: r.scale, rasterScale: Math.min(r.scale, r.print.flattener.tonePpi / 72) },
  )
}

/** A page as its colours look, drawn by the same rasteriser: what a picture of it, or a comparison, is made with. */
export function renderPage(layout: FolioLayout, placed: PlacedPage, r: PlateRequest): { width: number; height: number; data: Uint8ClampedArray } {
  const region = r.region ?? pageRect(placed)
  const nodes = pageNodes(layout, placed, { color: printResolver(displayResolver(r.engine), r.plan, false), pixels: r.pixels })
  const width = Math.max(1, Math.ceil(region.width * r.scale))
  const height = Math.max(1, Math.ceil(region.height * r.scale))
  return { width, height, data: toRgba8(softRender(nodes, [r.scale, 0, 0, r.scale, -region.x * r.scale, -region.y * r.scale], width, height, { r: 1, g: 1, b: 1, a: 1 }, { rasterScale: r.scale })) }
}

/** What of a page becomes pictures when its transparency is resolved here. */
export function pageFlatAreas(layout: FolioLayout, placed: PlacedPage, r: PlateRequest, bleed: { top: number; right: number; bottom: number; left: number }): FlatArea[] {
  const nodes = pageNodes(layout, placed, { color: displayResolver(r.engine), pixels: r.pixels, textOnly: true })
  const page = pageRect(placed)
  return flatAreas(nodes, { x: page.x - bleed.left, y: page.y - bleed.top, width: page.width + bleed.left + bleed.right, height: page.height + bleed.top + bleed.bottom })
}


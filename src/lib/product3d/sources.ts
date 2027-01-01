import { creativeDocuments, type CreativeDocumentStore } from '@/lib/creative/core/persistence'
import { ensureProvider } from '@/lib/creative/interop/liveRenders'
import { renderContract, type RenderOutput, type SourceDescription } from '@/lib/creative/interop/renderContract'
import { creativeImages } from '@/lib/creative/services/images'
import { encodePng } from '@/lib/creative/services/png'
import { finishesOn, linkTo, partOf, sourcesOf, withLink, type PlacedLink, type ProductDoc, type FinishingPlate, type SourceAnswer, type SourceDocument, type SourcePart, type SurfaceLink } from './model'

/**
 * Where a product's artwork comes from (28.18): asked of whoever owns the
 * document, through the render contract, and kept as pictures of the project.
 * This is the one place that asks; the model and the stage only know what came.
 */

/** Longest side of a surface's picture. */
const SURFACE = 1800
const MM_PER_POINT = 25.4 / 72

export function sourceFrom(documentId: string, documentKind: string, d: SourceDescription): SourceDocument {
  const mm = d.points * MM_PER_POINT
  type Said = { id: string; name: string; bounds: { x: number; y: number; width: number; height: number }; stamp?: string; finishing?: string }
  const part = (v: Said, page: string): SourcePart => {
    const sheet = d.views.find((p) => p.id === page)?.bounds
    const on = sheet ? { x: (v.bounds.x - sheet.x) * mm, y: (v.bounds.y - sheet.y) * mm, pageWidth: sheet.width * mm, pageHeight: sheet.height * mm } : null
    return { view: v.id, label: v.name, page, stamp: v.stamp ?? '', width: v.bounds.width * mm, height: v.bounds.height * mm, on, ...(v.finishing ? { finishing: v.finishing } : {}) }
  }
  return { documentId, documentKind, title: d.title, modifiedAt: d.modifiedAt, mm, pages: d.views.map((v) => part(v, v.id)), elements: (d.elements ?? []).map((e) => part(e, e.on)) }
}

/** What there is to know of a document now, as the project sees it. */
export async function askSource(projectId: string, documentId: string, documentKind: string, store: CreativeDocumentStore = creativeDocuments): Promise<SourceAnswer> {
  const meta = await store.meta(documentId)
  if (!meta || meta.trash?.in) return { state: 'missing' }
  // of another project: it is there, and it is not for here
  if (meta.projectId !== projectId) return { state: 'forbidden' }
  if (!(await ensureProvider(documentKind))) return { state: 'missing' }
  const d = await renderContract.describe(documentKind, documentId)
  return d ? { state: 'here', source: sourceFrom(documentId, documentKind, d) } : { state: 'missing' }
}

export async function askSources(projectId: string, doc: ProductDoc, store?: CreativeDocumentStore): Promise<Map<string, SourceAnswer>> {
  const asked = await Promise.all(sourcesOf(doc).map(async (s) => [s.documentId, await askSource(projectId, s.documentId, s.documentKind, store).catch((): SourceAnswer => ({ state: 'missing' }))] as const))
  return new Map(asked)
}

/** The browser's own encoder works apart from the page, which ours would hold for a sixth of a second. */
async function pngOfPixels(pixels: Uint8ClampedArray<ArrayBuffer>, width: number, height: number): Promise<Uint8Array> {
  const canvas = typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(width, height)
  const ctx = canvas?.getContext('2d')
  if (!canvas || !ctx) return encodePng(pixels, width, height, { srgb: true })
  ctx.putImageData(new ImageData(pixels, width, height), 0, 0)
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
}

async function pngOf({ bitmap, width, height }: Extract<RenderOutput, { kind: 'raster' }>): Promise<Uint8Array> {
  if (bitmap instanceof Blob) {
    const bytes = new Uint8Array(await bitmap.arrayBuffer())
    if (bitmap.type === 'application/octet-stream') return pngOfPixels(new Uint8ClampedArray(bytes.buffer), width, height)
    return bytes
  }
  const canvas = new OffscreenCanvas(width, height)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
  bitmap.close()
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
}

/** Pages taken a moment ago, by what they were: a wizard shows the same cover on one product after another. */
const taken = new Map<string, { blobId: string; finishing: readonly FinishingPlate[] }>()

export interface Drawn {
  image: Extract<RenderOutput, { kind: 'raster' }>
  /** The finishes on it, by name, each as large as it is. */
  finishing: { name: string; image: Extract<RenderOutput, { kind: 'raster' }> }[]
}

/** A page or an element drawn now, without what is not ink on it, and what is not ink apart. `clear`: a page without its paper, so that white ink is told from none. */
export async function drawPart(source: SourceDocument, view: string, longest: number, signal?: AbortSignal, clear = false): Promise<Drawn | null> {
  const part = partOf(source, view)
  if (!part || !(await ensureProvider(source.documentKind))) return null
  const { documentId, documentKind, mm } = source
  const resolution = (longest * mm) / Math.max(part.width, part.height)
  // something put on a face by itself is artwork, whatever it is called
  const finishes = part.finishing ? new Map<string, string[]>() : finishesOn(source, part.page)
  const result = await renderContract.render(documentKind, { documentId, view, resolution, signal, clear, without: [...finishes.values()].flat() })
  if (result?.output.kind !== 'raster') return null
  const drawn: Drawn = { image: result.output, finishing: [] }
  const region = part.on && { x: part.on.x / mm, y: part.on.y / mm, width: part.width / mm, height: part.height / mm }
  for (const [name, only] of finishes) {
    const plate = await renderContract.render(documentKind, { documentId, view: part.page, resolution, signal, only, ...(region ? { region } : {}) })
    if (plate?.output.kind === 'raster') drawn.finishing.push({ name, image: plate.output })
  }
  return drawn
}

/** A page or an element as a link with its picture, drawn now. Null when it cannot be. */
export async function takeSurface(source: SourceDocument, view: string, signal?: AbortSignal): Promise<SurfaceLink | null> {
  const part = partOf(source, view)
  if (!part) return null
  const key = `${source.documentId}|${view}|${part.stamp || source.modifiedAt}|${finishesOn(source, part.page).size ? pageStamp(source, part) : ''}`
  const had = taken.get(key)
  if (had) return linkTo(source, part, had.blobId, had.finishing)
  const drawn = await drawPart(source, view, SURFACE, signal, true)
  if (!drawn) return null
  const keep = async (image: Drawn['image']) => (await creativeImages.put(await pngOf(image), 'image/png', { keepPixels: false })).blobId
  const blobId = await keep(drawn.image)
  const finishing: FinishingPlate[] = []
  for (const f of drawn.finishing) finishing.push({ name: f.name, blobId: await keep(f.image) })
  taken.set(key, { blobId, finishing })
  while (taken.size > 64) taken.delete(taken.keys().next().value as string)
  return linkTo(source, part, blobId, finishing)
}

const pageStamp = (source: SourceDocument, part: SourcePart): string => partOf(source, part.page)?.stamp ?? ''

/**
 * The product with these surfaces taken again. One that cannot be taken keeps
 * the picture it has: `failed` says which.
 */
export async function takeAgain(which: readonly PlacedLink[], answers: ReadonlyMap<string, SourceAnswer>, signal?: AbortSignal): Promise<{ apply(to: ProductDoc): ProductDoc; failed: number }> {
  const got: { placed: PlacedLink; link: SurfaceLink }[] = []
  let failed = 0
  for (const placed of which) {
    const answer = answers.get(placed.link.documentId)
    const link = answer?.state === 'here' ? await takeSurface(answer.source, placed.link.view, signal).catch(() => null) : null
    if (link) got.push({ placed, link })
    else failed++
  }
  return {
    failed,
    // onto the product as it is by then: it may have been worked on meanwhile
    apply: (to) =>
      got.reduce((d, { placed, link }) => {
        const now = placed.role === 'inside' ? d.insideShown[placed.at ?? 0] : d.surfaces[placed.role]
        return now?.view === link.view && now.documentId === link.documentId ? withLink(d, placed, link) : d
      }, to),
  }
}

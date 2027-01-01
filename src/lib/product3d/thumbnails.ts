import { ensureProvider } from '@/lib/creative/interop/liveRenders'
import { renderContract } from '@/lib/creative/interop/renderContract'
import { finishesOn, partOf, type SourceDocument } from './model'

/** Small pictures of a document's pages and elements, to choose them by (28.18). Kept in memory, never in the project. */
const LONGEST = 220
const MOST = 200
const made = new Map<string, ImageBitmap | null>()
let queue: Promise<unknown> = Promise.resolve()

const keyOf = (source: SourceDocument, view: string) => `${source.documentId}|${view}|${partOf(source, view)?.stamp || source.modifiedAt}`
export const knownThumb = (source: SourceDocument, view: string): ImageBitmap | null => made.get(keyOf(source, view)) ?? null

/** One at a time: laying a page out is the page's own work, and the pointer is kept free between two. */
export function thumbOf(source: SourceDocument, view: string, signal: AbortSignal): Promise<ImageBitmap | null> {
  const key = keyOf(source, view)
  const run = async () => {
    if (signal.aborted) return null
    if (made.has(key)) return made.get(key)!
    const part = partOf(source, view)
    if (!part || !(await ensureProvider(source.documentKind))) return null
    const points = (Math.max(part.width, part.height) * 72) / 25.4
    const result = await renderContract.render(source.documentKind, { documentId: source.documentId, view, resolution: LONGEST / points, signal, without: part.finishing ? null : [...finishesOn(source, part.page).values()].flat() }).catch(() => null)
    if (result?.output.kind !== 'raster') return null
    const { bitmap, width, height } = result.output
    const image =
      bitmap instanceof Blob
        ? bitmap.type === 'application/octet-stream'
          ? await createImageBitmap(new ImageData(new Uint8ClampedArray(await bitmap.arrayBuffer()), width, height))
          : await createImageBitmap(bitmap)
        : bitmap
    made.set(key, image)
    while (made.size > MOST) made.delete(made.keys().next().value as string)
    await new Promise((r) => setTimeout(r, 0))
    return image
  }
  const next = queue.then(run, run).catch(() => null)
  queue = next
  return next
}

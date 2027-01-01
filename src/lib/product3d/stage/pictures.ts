import { creativeImages } from '@/lib/creative/services/images'
import type { RenderOutput } from '@/lib/creative/interop/renderContract'
import { picturesOf, type ProductDoc } from '../model'

/** The artwork, decoded for the stage: a few products' worth, by the picture's own id. */
const MOST = 32
const ready = new Map<string, ImageBitmap | null>()
const loading = new Map<string, Promise<void>>()
const listeners = new Set<() => void>()
let epoch = 0

export const pictureEpoch = (): number => epoch
export const pictureOf = (blobId: string): ImageBitmap | null => ready.get(blobId) ?? held.get(blobId) ?? null

/** Pages a book is leafed through: never of the project, let go of when others come. */
const HELD = 40
const held = new Map<string, ImageBitmap>()
export async function holdPicture(id: string, { bitmap, width, height }: Extract<RenderOutput, { kind: 'raster' }>): Promise<void> {
  const image =
    bitmap instanceof Blob
      ? bitmap.type === 'application/octet-stream'
        ? await createImageBitmap(new ImageData(new Uint8ClampedArray(await bitmap.arrayBuffer()), width, height))
        : await createImageBitmap(bitmap)
      : bitmap
  held.set(id, image)
  while (held.size > HELD) {
    const [oldest, gone] = held.entries().next().value!
    held.delete(oldest)
    // six megabytes that nothing counts until they are collected; the stage has its own copy
    gone.close()
  }
  arrived()
}

function arrived(): void {
  epoch++
  for (const fn of [...listeners]) fn()
}
export function onPictures(fn: () => void): () => void {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}

function load(blobId: string): Promise<void> {
  if (ready.has(blobId)) return Promise.resolve()
  let pending = loading.get(blobId)
  if (!pending) {
    pending = (async () => {
      const file = await creativeImages.original(blobId)
      const image = file && (await createImageBitmap(new Blob([file.bytes as BlobPart], { type: file.mimeType })).catch(() => null))
      // bytes that are not here may still arrive from someone else's device: asked for again next time
      if (!image) return
      ready.set(blobId, image)
      while (ready.size > MOST) ready.delete(ready.keys().next().value as string)
      arrived()
    })().finally(() => loading.delete(blobId))
    loading.set(blobId, pending)
  }
  return pending
}

/** Every picture a product shows, asked for. */
export const loadPictures = (doc: ProductDoc): Promise<unknown> => Promise.all(picturesOf(doc).map(load))

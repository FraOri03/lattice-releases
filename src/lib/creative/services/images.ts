import { storage as defaultStorage, type StorageProvider } from '@/lib/storage/StorageProvider'
import { decodePng } from './png'
import { readImageInfo, type ImageFileInfo } from './imageInfo'
import { digest } from './projectFonts'

/**
 * Raster images placed in creative documents (26.12) — every environment's.
 *
 * A placed image is an object that points at bytes; it never holds them
 * (25.5: "an object refers to an asset by id and never contains its bytes").
 * The bytes — the file as it came, JPEG still JPEG — live in the project's
 * blob storage under their content hash, so placing a file twice stores it
 * once, and an export can embed the original rather than a re-encoding.
 *
 * Two ways to point (#156 asks for both):
 *
 * - **embedded**: the document's own copy. Nothing outside the document
 *   changes it.
 * - **linked**: a version of an asset in the project's library
 *   (`assets.ts`). The asset may gain versions; the placement keeps the one it
 *   shows until it is updated — status, staleness, relink and update are the
 *   shared 25.6 presentation, which 26.13 brings to Trace.
 *
 * Decoded pixels are cached here, by blob: straight RGBA, 8 bits a channel, in
 * sRGB — the browser's decoder converts an image with its own profile, as it
 * would to show it. A renderer asks synchronously and gets null while the
 * pixels load; the store says when they arrive, and the canvas draws again.
 */

export interface ImagePixels {
  readonly width: number
  readonly height: number
  /** Straight-alpha RGBA, 8 bits a channel, sRGB. */
  readonly data: Uint8ClampedArray
}

export type ImageSource = { kind: 'embedded'; blobId: string } | { kind: 'linked'; assetId: string; version: number; blobId: string }

export interface StoredImage {
  blobId: string
  hash: string
  mimeType: string
  width: number
  height: number
  bytes: number
}

export type ImageStatus = 'ready' | 'loading' | 'missing'

export class ImageError extends Error {
  constructor(readonly reason: 'not-an-image' | 'too-large') {
    super(reason)
    this.name = 'ImageError'
  }
}

/** Images larger than this many pixels are refused when placed: decoded, each pixel is four bytes held in memory. */
export const MAX_IMAGE_PIXELS = 50_000_000

/** The kinds of file placed images are read from. */
export const IMAGE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'image/bmp']

/** What a file's first bytes say it is — a file's name and the type a browser guesses are often wrong. */
export function sniffImageType(bytes: Uint8Array): string | null {
  const at = (i: number, ...b: number[]) => b.every((v, k) => bytes[i + k] === v)
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return 'image/png'
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp'
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif'
  if (at(4, 0x66, 0x74, 0x79, 0x70) && (at(8, 0x61, 0x76, 0x69, 0x66) || at(8, 0x61, 0x76, 0x69, 0x73))) return 'image/avif'
  if (at(0, 0x42, 0x4d)) return 'image/bmp'
  return null
}

/** How much of a file is read for what its header says. */
const HEADER_BYTES = 512 * 1024

type Decoder = (bytes: Uint8Array, mimeType: string) => Promise<ImagePixels>

/** The browser's decoder, colour-converted to sRGB as it would be shown; PNG by the Core's reader where there is no browser. */
export async function decodeImage(bytes: Uint8Array, mimeType: string): Promise<ImagePixels> {
  if (typeof createImageBitmap === 'function' && (typeof OffscreenCanvas !== 'undefined' || typeof document !== 'undefined')) {
    const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: mimeType }), { colorSpaceConversion: 'default', premultiplyAlpha: 'none' })
    const { width, height } = bitmap
    const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height })
    const ctx = (canvas as HTMLCanvasElement).getContext('2d') as CanvasRenderingContext2D | null
    if (!ctx) throw new ImageError('not-an-image')
    ctx.drawImage(bitmap, 0, 0)
    bitmap.close()
    return { width, height, data: ctx.getImageData(0, 0, width, height).data }
  }
  if (mimeType !== 'image/png') throw new ImageError('not-an-image')
  const png = await decodePng(bytes)
  return { width: png.width, height: png.height, data: new Uint8ClampedArray(png.rgba.buffer, png.rgba.byteOffset, png.rgba.byteLength) }
}

export class ImageStore {
  private readonly pixels = new Map<string, ImagePixels>()
  private readonly loading = new Map<string, Promise<ImagePixels | null>>()
  private readonly missing = new Set<string>()
  /** What each file's header says (36.25): null when its bytes are not here. */
  private readonly infos = new Map<string, ImageFileInfo | null>()
  private readonly reading = new Set<string>()
  private readonly listeners = new Set<() => void>()
  private version = 0

  constructor(
    private storage: StorageProvider = defaultStorage,
    private readonly decode: Decoder = decodeImage,
  ) {}

  /** Where bytes are kept — the project's storage; a test hands in its own. */
  useStorage(storage: StorageProvider): void {
    this.storage = storage
    this.reset()
  }

  /** Moves whenever pixels arrive: what a cache of things drawn from images keys on. */
  get epoch(): number {
    return this.version
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private changed(): void {
    this.version++
    for (const fn of [...this.listeners]) fn()
  }

  /** The pixels, if they are here — and if not, they are sent for. */
  get(blobId: string): ImagePixels | null {
    const hit = this.pixels.get(blobId)
    if (hit) return hit
    if (!this.missing.has(blobId)) void this.load(blobId)
    return null
  }

  status(blobId: string): ImageStatus {
    if (this.pixels.has(blobId)) return 'ready'
    return this.missing.has(blobId) ? 'missing' : 'loading'
  }

  /** Load and decode a stored image, once; null when its bytes are not in the project. */
  load(blobId: string): Promise<ImagePixels | null> {
    const hit = this.pixels.get(blobId)
    if (hit) return Promise.resolve(hit)
    let pending = this.loading.get(blobId)
    if (!pending) {
      pending = (async () => {
        try {
          const blob = await this.storage.getBlob(blobId)
          if (!blob) throw new ImageError('not-an-image')
          const bytes = new Uint8Array(await blob.arrayBuffer())
          const px = await this.decode(bytes, blob.type || sniffImageType(bytes) || 'application/octet-stream')
          this.pixels.set(blobId, px)
          this.changed()
          return px
        } catch {
          this.missing.add(blobId)
          this.changed()
          return null
        } finally {
          this.loading.delete(blobId)
        }
      })()
      this.loading.set(blobId, pending)
    }
    return pending
  }

  /** The file as it was placed: its bytes and their type — what an export embeds. */
  async original(blobId: string): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
    try {
      const blob = await this.storage.getBlob(blobId)
      if (!blob) return null
      const bytes = new Uint8Array(await blob.arrayBuffer())
      return { bytes, mimeType: sniffImageType(bytes) ?? (blob.type || 'application/octet-stream') }
    } catch {
      // storage unreachable: the pixels may still be here, the file is not
      return null
    }
  }

  /**
   * Keep a file's bytes in the project and decode them — refusing, with the
   * reason, what is not an image this browser reads or is too large to hold.
   * With `keepPixels` off the pixels are let go once they have been checked:
   * for a document that shows its pictures small (`imagePreviews.ts`).
   */
  async put(bytes: Uint8Array, declaredType?: string, { keepPixels = true }: { keepPixels?: boolean } = {}): Promise<StoredImage> {
    const mimeType = sniffImageType(bytes) ?? (declaredType && IMAGE_TYPES.includes(declaredType) ? declaredType : null)
    if (!mimeType) throw new ImageError('not-an-image')
    const info = readImageInfo(bytes)
    // said by the header, before the memory for it is asked for
    if ((info.width ?? 0) * (info.height ?? 0) > MAX_IMAGE_PIXELS) throw new ImageError('too-large')
    let px: ImagePixels
    try {
      px = await this.decode(bytes, mimeType)
    } catch (e) {
      throw e instanceof ImageError ? e : new ImageError('not-an-image')
    }
    if (px.width * px.height > MAX_IMAGE_PIXELS) throw new ImageError('too-large')
    const hash = await digest(bytes.slice().buffer as ArrayBuffer)
    const blobId = `image-${hash}`
    await this.storage.putBlob(blobId, new Blob([bytes as BlobPart], { type: mimeType }))
    if (keepPixels) this.pixels.set(blobId, px)
    this.missing.delete(blobId)
    this.infos.set(blobId, info)
    this.changed()
    return { blobId, hash, mimeType, width: px.width, height: px.height, bytes: bytes.length }
  }

  /** A file somebody else placed, come from the room (45.2). Not kept when it is not the one its name says. */
  async receive(blobId: string, blob: Blob): Promise<boolean> {
    if (blobId !== `image-${await digest(await blob.arrayBuffer())}`) return false
    await this.storage.putBlob(blobId, blob)
    this.missing.delete(blobId)
    this.infos.delete(blobId)
    this.changed()
    return true
  }

  /**
   * What the file's own header says (36.25) — its color mode, pixels and
   * profile — if it has been read; if not, it is sent for (its bytes, from
   * the project's storage) and the store changes when it arrives. `undefined`
   * while it is being read, `null` when the file is not here.
   */
  info(blobId: string): ImageFileInfo | null | undefined {
    if (this.infos.has(blobId)) return this.infos.get(blobId)
    if (!this.reading.has(blobId)) {
      this.reading.add(blobId)
      this.headers.push(blobId)
      this.readHeaders()
    }
    return undefined
  }

  /** Whether storage would not hand a file over, as opposed to not having it. */
  refused(blobId: string): boolean {
    return this.denied.has(blobId)
  }

  private readonly denied = new Set<string>()
  private readonly headers: string[] = []
  private readingNow = 0

  /** Headers are read a few at a time: a book asks for hundreds of files at once. */
  private readHeaders(): void {
    while (this.readingNow < 4 && this.headers.length) {
      const blobId = this.headers.shift()!
      this.readingNow++
      void this.header(blobId).then((info) => {
        this.readingNow--
        this.readHeaders()
        // put, a test or an import may have said it first
        if (!this.infos.has(blobId)) this.infos.set(blobId, info)
        this.reading.delete(blobId)
        this.changed()
      })
    }
  }

  private async header(blobId: string): Promise<ImageFileInfo | null> {
    try {
      const blob = await this.storage.getBlob(blobId)
      this.denied.delete(blobId)
      if (!blob) return null
      const read = async (b: Blob) => readImageInfo(new Uint8Array(await b.arrayBuffer()))
      // what is asked is at the front of the file; a header longer than this is read with the whole of it
      const info = await read(blob.size > HEADER_BYTES ? blob.slice(0, HEADER_BYTES) : blob)
      return info.width === null && blob.size > HEADER_BYTES ? await read(blob) : info
    } catch {
      this.denied.add(blobId)
      return null
    }
  }

  /** Say what a file's header says — a test, or an import that read it already. */
  provideInfo(blobId: string, info: ImageFileInfo | null): void {
    this.infos.set(blobId, info)
    this.changed()
  }

  /** Hand pixels over directly — a test, or an import that decoded them already. */
  provide(blobId: string, px: ImagePixels): void {
    this.pixels.set(blobId, px)
    this.missing.delete(blobId)
    this.changed()
  }

  reset(): void {
    this.pixels.clear()
    this.loading.clear()
    this.missing.clear()
    this.infos.clear()
    this.reading.clear()
    this.changed()
  }
}

export const creativeImages = new ImageStore()

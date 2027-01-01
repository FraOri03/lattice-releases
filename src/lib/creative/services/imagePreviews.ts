import { BudgetedCache, creativeMemory } from '../perf/memory'
import { creativeImages, decodeImage, type ImagePixels, type ImageStore } from './images'
import { readImageInfo } from './imageInfo'

/**
 * Pictures at the size they are looked at (29.8, a 25.7 cache).
 *
 * A page of a magazine holds pictures of twenty megapixels, eighty megabytes
 * each once decoded, and shows them a few hundred pixels wide. This keeps them
 * at one of a few sizes — the smallest that is at least as large as what is
 * asked for — under one budget for all of them, and never at more than that.
 * The file itself is read again, whole, only by what prints it.
 *
 * ## Nothing in view chases anything else in view
 *
 * With more in sight than the budget holds, letting go of one picture to load
 * another would go round for ever. So a larger size is made only while what was
 * asked for in the last moments leaves room for it: past that, a picture stays
 * at the size it has.
 */

export interface Preview {
  image: CanvasImageSource
  width: number
  height: number
  close?: () => void
}

/** Longest sides pictures are kept at. The last is the file's own. */
const LEVELS = [512, 2048, Infinity]
const BUDGET = 192 * 1024 * 1024
/** How long after it was last asked for a picture counts as in sight. */
const IN_SIGHT_MS = 1500
/** Files decoded at once: each is whole in memory for as long as that takes. */
const AT_ONCE = 2

export type PreviewDecoder = (bytes: Uint8Array, mimeType: string, size: { width: number; height: number } | null) => Promise<Preview>

/** The browser's decoder, asked for the size wanted; colours as `decodeImage` gives them. */
async function decodePreview(bytes: Uint8Array, mimeType: string, size: { width: number; height: number } | null): Promise<Preview> {
  if (typeof createImageBitmap !== 'function') throw new Error('no decoder')
  const image = await createImageBitmap(new Blob([bytes as BlobPart], { type: mimeType }), { colorSpaceConversion: 'default', ...(size ? { resizeWidth: size.width, resizeHeight: size.height, resizeQuality: 'high' } : {}) })
  return { image, width: image.width, height: image.height, close: () => image.close() }
}

/** A picture's size with its longest side no more than `most`. */
export function sizeWithin(width: number, height: number, most: number): { width: number; height: number } {
  const k = Math.min(1, most / Math.max(width, height, 1))
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) }
}

export class ImagePreviews {
  private readonly cache: BudgetedCache<Preview>
  private readonly natural = new Map<string, { width: number; height: number }>()
  private readonly asked = new Map<string, number>()
  private readonly loading = new Set<string>()
  /** Pictures with nothing to show: not here, or not one this browser reads. */
  private readonly missing = new Map<string, 'gone' | 'unreadable'>()
  private readonly waiting: (() => Promise<void>)[] = []
  private readonly listeners = new Set<() => void>()
  private running = 0
  private version = 0

  constructor(
    private readonly images: Pick<ImageStore, 'original' | 'info'> = creativeImages,
    private readonly decode: PreviewDecoder = decodePreview,
    private readonly budget = BUDGET,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.cache = new BudgetedCache<Preview>(budget, (p) => p.close?.())
  }

  /** Moves whenever a picture arrives, or is found not to be here. */
  get epoch(): number {
    return this.version
  }

  get usedBytes(): number {
    return this.cache.usedBytes
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  private changed(): void {
    this.version++
    for (const fn of [...this.listeners]) fn()
  }

  /** The best there is now of a picture to show `pixels` across its longest side; what is better is sent for. */
  get(blobId: string, pixels: number): Preview | null {
    const why = this.missing.get(blobId)
    if (why) {
      // a file that was not here may have been put back since; one that could not be read is not tried again
      if (why === 'unreadable' || !this.images.info(blobId)) return null
      this.missing.delete(blobId)
    }
    const natural = this.natural.get(blobId)
    const longest = natural ? Math.max(natural.width, natural.height) : Infinity
    let wanted = LEVELS.findIndex((side) => side >= Math.min(pixels, longest))
    if (!natural) wanted = 0
    let have = -1
    for (let i = 0; i < LEVELS.length; i++) {
      if (!this.cache.has(`${i}|${blobId}`)) continue
      have = i
      if (i >= wanted) break
    }
    const key = `${have}|${blobId}`
    if (have >= 0) this.asked.set(key, this.now())
    if (have < wanted) this.send(blobId, wanted, have)
    return have >= 0 ? (this.cache.get(key) ?? null) : null
  }

  private bytesAt(blobId: string, level: number): number {
    const natural = this.natural.get(blobId)
    if (!natural) return LEVELS[0] * LEVELS[0] * 4
    const s = sizeWithin(natural.width, natural.height, LEVELS[level])
    return s.width * s.height * 4
  }

  /** Send for a size of a picture, or for the largest under it that there is room for. */
  private send(blobId: string, wanted: number, have: number): void {
    if (LEVELS.some((_, i) => this.loading.has(`${i}|${blobId}`))) return
    let level = wanted
    if (level > 0) {
      const since = this.now() - IN_SIGHT_MS
      let used = 0
      for (const [key, at] of this.asked) {
        if (at < since || !this.cache.has(key)) this.asked.delete(key)
        // the size this one has now is let go for the larger
        else if (key !== `${have}|${blobId}`) used += this.bytesAt(key.slice(key.indexOf('|') + 1), Number(key[0]))
      }
      for (const key of this.loading) used += this.bytesAt(key.slice(key.indexOf('|') + 1), Number(key[0]))
      while (level > Math.max(0, have) && used + this.bytesAt(blobId, level) > this.budget) level--
    }
    if (level <= have) return
    const key = `${level}|${blobId}`
    this.loading.add(key)
    this.waiting.push(async () => {
      let why: 'gone' | 'unreadable' = 'gone'
      try {
        const file = await this.images.original(blobId)
        if (!file) throw new Error('not here')
        why = 'unreadable'
        const known = this.natural.get(blobId) ?? sizeOf(file.bytes)
        const size = known && Math.max(known.width, known.height) > LEVELS[level] ? sizeWithin(known.width, known.height, LEVELS[level]) : null
        const made = await this.decode(file.bytes, file.mimeType, size)
        this.natural.set(blobId, known ?? { width: made.width, height: made.height })
        if (have >= 0) this.cache.delete(`${have}|${blobId}`)
        this.cache.set(key, made, made.width * made.height * 4)
        this.asked.set(key, this.now())
      } catch {
        if (have < 0) this.missing.set(blobId, why)
        // a larger size that could not be made is not asked for again and again
        else this.natural.set(blobId, { width: 1, height: 1 })
      } finally {
        this.loading.delete(key)
        this.changed()
      }
    })
    this.pump()
  }

  private pump(): void {
    while (this.running < AT_ONCE && this.waiting.length) {
      // the last asked for first: it is what is in sight now
      const next = this.waiting.pop()!
      this.running++
      void next().finally(() => {
        this.running--
        this.pump()
      })
    }
  }

  /** The colour a picture shows at a place in it, as fractions of its sides: 0–1 each, straight alpha. */
  colorAt(blobId: string, u: number, v: number): readonly [number, number, number, number] | null {
    const p = this.get(blobId, LEVELS[0])
    if (!p || typeof document === 'undefined') return null
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(p.image, Math.min(p.width - 1, Math.floor(u * p.width)), Math.min(p.height - 1, Math.floor(v * p.height)), 1, 1, 0, 0, 1, 1)
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
    return [r / 255, g / 255, b / 255, a / 255]
  }

  /** Let every size go; each is made again when it is next asked for. */
  drop(): void {
    this.cache.clear()
    this.asked.clear()
    this.changed()
  }

  reset(): void {
    this.natural.clear()
    this.missing.clear()
    this.drop()
  }
}

function sizeOf(bytes: Uint8Array): { width: number; height: number } | null {
  const { width, height } = readImageInfo(bytes)
  return width && height ? { width, height } : null
}

/** A picture's pixels, small: what an outline is traced from. */
export async function smallPixels(bytes: Uint8Array, mimeType: string, most: number): Promise<ImagePixels> {
  const natural = sizeOf(bytes)
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined' || !natural || Math.max(natural.width, natural.height) <= most) return decodeImage(bytes, mimeType)
  const { width, height } = sizeWithin(natural.width, natural.height, most)
  const { image, close } = await decodePreview(bytes, mimeType, { width, height })
  const ctx = Object.assign(document.createElement('canvas'), { width, height }).getContext('2d')
  if (!ctx) throw new Error('no canvas')
  ctx.drawImage(image, 0, 0)
  close?.()
  return { width, height, data: ctx.getImageData(0, 0, width, height).data }
}

export const creativePreviews = new ImagePreviews()

creativeMemory.onRelief((step) => {
  if (step.actions.includes('drop-every-cache')) creativePreviews.drop()
})

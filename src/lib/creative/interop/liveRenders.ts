import { creativeModes } from '../core/modeRegistry'
import { BudgetedCache, creativeMemory } from '../perf/memory'
import type { Preview } from '../services/imagePreviews'
import { renderContract, type RenderOutput } from './renderContract'

/**
 * Placed artwork drawn again as closely as it is looked at (29.9, a 25.7 cache).
 *
 * A placement keeps a small picture of its source, which is what shows when it
 * is far away, or when the source is gone. Artwork made of lines has more to
 * show the nearer it is seen, and this asks its environment for it — through the
 * render contract, never by import — a size at a time, one at a time, when
 * nothing else is being done.
 *
 * What comes back is shown only if it is of the source as it was when it was
 * placed: a source changed since keeps the picture it has, and says it is out of
 * date, until it is updated. The page and the panel never disagree.
 */

export interface LiveSource {
  documentId: string
  documentKind: string
  view: string | null
  layers: readonly string[] | null
  seenAt: number
}

/** Longest sides kept, in pixels, over the picture a placement has of itself. */
const LEVELS = [2048, 4096]
const BUDGET = 96 * 1024 * 1024

/** Have whoever owns a document kind ready to draw it (25.6): its provider is registered when its environment loads. */
export async function ensureProvider(kind: string): Promise<boolean> {
  if (renderContract.has(kind)) return true
  const owner = creativeModes.ownerOf(kind)
  // through the registry, never by import: the environments stay separate chunks (25.7)
  if (owner?.kind === 'implemented') await owner.loadWorkbench?.()
  return renderContract.has(kind)
}

/** A render's raster as something a canvas draws. */
export async function rasterImage(output: Extract<RenderOutput, { kind: 'raster' }>): Promise<ImageBitmap | null> {
  const { bitmap, width, height } = output
  if (!(bitmap instanceof Blob)) return bitmap
  if (typeof createImageBitmap !== 'function') return null
  if (bitmap.type !== 'application/octet-stream') return createImageBitmap(bitmap)
  return createImageBitmap(new ImageData(new Uint8ClampedArray(await bitmap.arrayBuffer()), width, height))
}

const idle = (): Promise<void> => new Promise((done) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(() => done(), { timeout: 400 }) : setTimeout(done, 0)))

export class LiveRenders {
  private readonly cache: BudgetedCache<Preview>
  private readonly waiting = new Map<string, () => Promise<void>>()
  /** What could not be drawn, or was not of the source as it was placed. */
  private readonly refused = new Set<string>()
  private readonly listeners = new Set<() => void>()
  private busy = false

  constructor(
    private readonly decode: (output: Extract<RenderOutput, { kind: 'raster' }>) => Promise<CanvasImageSource | null> = rasterImage,
    budget = BUDGET,
  ) {
    this.cache = new BudgetedCache<Preview>(budget, (p) => p.close?.())
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  get usedBytes(): number {
    return this.cache.usedBytes
  }

  /** The best there is now for `pixels` across its longest side — `units` in the source — or null: the placement's own picture is as good. Better is sent for. */
  get(source: LiveSource, units: number, pixels: number, own: number): Preview | null {
    if (pixels <= own * 1.1) return null
    const key = `${source.documentId}/${source.view ?? ''}/${source.layers?.join(',') ?? '*'}@${source.seenAt}`
    const at = LEVELS.findIndex((side) => side >= pixels)
    const wanted = at < 0 ? LEVELS.length - 1 : at
    let have: Preview | null = null
    for (let i = LEVELS.length - 1; i >= 0 && !have; i--) have = this.cache.get(`${i}|${key}`) ?? null
    if (!this.cache.has(`${wanted}|${key}`) && (have?.width ?? 0) < LEVELS[wanted] && !this.refused.has(key)) this.send(source, key, wanted, units)
    return have
  }

  private send(source: LiveSource, key: string, level: number, units: number): void {
    // only the last size asked for: a slow zoom does not queue every one on the way
    this.waiting.delete(key)
    this.waiting.set(key, async () => {
      await idle()
      if (!(await ensureProvider(source.documentKind))) throw new Error('no provider')
      const result = await renderContract.render(source.documentKind, { documentId: source.documentId, resolution: LEVELS[level] / Math.max(units, 1e-6), view: source.view, layers: source.layers })
      if (result?.output.kind !== 'raster' || result.renderedFrom > source.seenAt) throw new Error('not what was placed')
      const image = await this.decode(result.output)
      if (!image) throw new Error('no decoder')
      const { width, height } = result.output
      const close = (image as Partial<ImageBitmap>).close
      this.cache.set(`${level}|${key}`, { image, width, height, close: () => close?.call(image) }, width * height * 4)
    })
    void this.pump()
  }

  private async pump(): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      for (;;) {
        const next = [...this.waiting].pop()
        if (!next) break
        this.waiting.delete(next[0])
        try {
          await next[1]()
        } catch {
          this.refused.add(next[0])
        }
        for (const fn of [...this.listeners]) fn()
      }
    } finally {
      this.busy = false
    }
  }

  drop(): void {
    this.cache.clear()
    this.refused.clear()
    this.waiting.clear()
  }
}

export const creativeLive = new LiveRenders()

creativeMemory.onRelief((step) => {
  if (step.actions.includes('drop-every-cache')) creativeLive.drop()
})

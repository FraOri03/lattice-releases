import { ensureProvider, rasterImage } from '../../../interop/liveRenders'
import { renderContract } from '../../../interop/renderContract'
import { BudgetedCache } from '../../../perf/memory'
import type { TwinLayer } from '../model/evaluate'
import type { TwinDomain } from '../model/types'
import type { Picture } from '../render/compose'

/**
 * Twins, drawn (30.11, 30.12): by the environment their mother was made in,
 * through the render contract, at the size they are seen at.
 *
 * A size is one of the powers of two: a clip that grows is drawn again each time it
 * doubles, and between two of them the larger is shrunk. While a size is being
 * drawn, the nearest there is stands in for it.
 */

type Draw = (twin: TwinDomain, layers: readonly string[] | null, resolution: number) => Promise<CanvasImageSource | null>

/** The longest side one is ever drawn at. */
const LONGEST = 8192
const BUDGET = 256 * 1024 * 1024
/** How long before one that could not be drawn is tried again. */
const AGAIN_MS = 2000

export const drawTwin: Draw = async (twin, layers, resolution) => {
  if (!(await ensureProvider(twin.documentKind))) return null
  const { view, x, y, width, height } = twin
  const request = { resolution, view, layers, region: { x, y, width, height } }
  const result = await renderContract.render(twin.documentKind, { ...request, documentId: twin.copyId }).catch(() => null)
  // a copy made on another person's device is not on this one: the mother is, being shared
  const drawn = result ?? (await renderContract.render(twin.documentKind, { ...request, documentId: twin.documentId }).catch(() => null))
  return drawn?.output.kind === 'raster' ? rasterImage(drawn.output) : null
}

const nameOf = (l: TwinLayer): string => `${l.twin.domain.copyId}/${l.twin.domain.view ?? ''}/${l.layers?.join(',') ?? '*'}`

/** Pixels to a unit of the mother, for a layer drawn at a part of its frame. */
export function resolutionOf(l: TwinLayer, part: number): number {
  const [a, b, c, d] = l.matrix
  const { width, height, vector } = l.twin.domain
  const seen = Math.max(Math.hypot(a, b), Math.hypot(c, d)) * part
  const step = 2 ** Math.ceil(Math.log2(Math.max(seen, 1 / 64)) - 1e-6)
  // a bitmap has nothing beyond its own pixels
  return Math.min(vector ? step : Math.min(1, step), LONGEST / Math.max(width, height))
}

export class TwinPictures {
  private readonly cache: BudgetedCache<Picture>
  private readonly drawing = new Map<string, Promise<Picture | null>>()
  /** The sizes there are of each. */
  private readonly sizes = new Map<string, number[]>()
  /** What could not be drawn, and when: a film that plays does not ask for it again at every frame. */
  private readonly failed = new Map<string, number>()

  constructor(
    private readonly draw: Draw = drawTwin,
    budget = BUDGET,
  ) {
    this.cache = new BudgetedCache<Picture>(budget, (p) => (p as { close?: () => void }).close?.())
  }

  peek(l: TwinLayer, part: number): Picture | null {
    return this.cache.get(`${nameOf(l)}@${resolutionOf(l, part)}`) ?? null
  }

  near(l: TwinLayer): Picture | null {
    const name = nameOf(l)
    for (const size of this.sizes.get(name) ?? []) {
      const picture = this.cache.get(`${name}@${size}`)
      if (picture) return picture
    }
    return null
  }

  /** Whether it was asked for and could not be drawn. */
  isMissing(l: TwinLayer): boolean {
    return this.failed.has(nameOf(l))
  }

  /** Bytes it holds. */
  get bytes(): number {
    return this.cache.usedBytes
  }
  clear(): void {
    this.cache.clear()
    this.sizes.clear()
  }

  read(l: TwinLayer, part: number): Promise<Picture | null> {
    const name = nameOf(l)
    const resolution = resolutionOf(l, part)
    const key = `${name}@${resolution}`
    const have = this.cache.get(key)
    if (have) return Promise.resolve(have)
    if (performance.now() - (this.failed.get(name) ?? -Infinity) < AGAIN_MS) return Promise.resolve(null)
    let job = this.drawing.get(key)
    if (!job) {
      const { width, height } = l.twin.domain
      job = this.draw(l.twin.domain, l.layers, resolution)
        .catch(() => null)
        .then((picture) => {
          if (!picture) return this.failed.set(name, performance.now()), null
          this.failed.delete(name)
          this.cache.set(key, picture, Math.ceil(width * resolution) * Math.ceil(height * resolution) * 4)
          // the largest first: shrunk it is better than another enlarged
          this.sizes.set(name, [...new Set([...(this.sizes.get(name) ?? []), resolution])].sort((a, b) => b - a))
          return picture
        })
        .finally(() => this.drawing.delete(key))
      this.drawing.set(key, job)
    }
    return job
  }
}

/** The page's: both monitors and an export draw a twin once. */
export const fluxTwins = new TwinPictures()

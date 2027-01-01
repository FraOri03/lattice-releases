import { BudgetedCache } from '../../../perf/memory'
import type { Picture } from '../render/compose'

/**
 * Pictures already decoded, kept while there is room (30.14): going back over a
 * cut, looping and scrubbing cost a drawing and not a decoding. Every monitor and
 * every clip of a film shares them, since a frame of a file is the same picture
 * wherever it is shown.
 *
 * Kept at the size they were decoded at, so a picture of the playback quality is
 * never taken for one at full size.
 */

const MB = 1024 * 1024
/** A tenth of the machine's memory as the browser tells it, between two sensible ends. */
export function framesBudget(gigabytes = (globalThis.navigator as { deviceMemory?: number } | undefined)?.deviceMemory ?? 8): number {
  return Math.round(Math.min(768, Math.max(128, gigabytes * 96))) * MB
}

/** How many frames away one is still worth showing while the right one is read. */
const NEAR = 24

export class FrameStore {
  private readonly cache: BudgetedCache<Picture>

  constructor(bytes = framesBudget()) {
    // nothing is closed when it leaves: a monitor may be drawing it this moment, and a canvas goes with its last reader
    this.cache = new BudgetedCache<Picture>(bytes)
  }

  private key(film: string, part: number, index: number): string {
    return `${film}@${part}:${index}`
  }

  get(film: string, part: number, index: number): Picture | null {
    return this.cache.get(this.key(film, part, index)) ?? null
  }

  has(film: string, part: number, index: number): boolean {
    return this.cache.has(this.key(film, part, index))
  }

  put(film: string, part: number, index: number, picture: Picture, bytes: number): void {
    this.cache.set(this.key(film, part, index), picture, bytes)
  }

  /** The closest one there is, or null when none is close. */
  near(film: string, part: number, index: number): Picture | null {
    for (let d = 0; d <= NEAR; d++) {
      const found = this.get(film, part, index - d) ?? this.get(film, part, index + d)
      if (found) return found
    }
    return null
  }

  get bytes(): number {
    return this.cache.usedBytes
  }

  clear(): void {
    this.cache.clear()
  }
}

export const fluxFrames = new FrameStore()

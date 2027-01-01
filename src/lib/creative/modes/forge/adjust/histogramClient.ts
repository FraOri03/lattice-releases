import { histogram, type HistogramStats } from './histogram'
import type { HistogramRequest, HistogramResponse } from './histogram.worker'

/**
 * The histogram worker's client (28.8): one worker, reused; the newest
 * request wins (an older one still counting is answered and dropped). Where
 * there are no workers it counts in place — the same function.
 */

let worker: Worker | null = null
let failed = false
let serial = 0
const pending = new Map<number, (stats: HistogramStats) => void>()

function ensure(): Worker | null {
  if (worker || failed || typeof Worker === 'undefined') return worker
  try {
    worker = new Worker(new URL('./histogram.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<HistogramResponse>) => {
      const done = pending.get(e.data.id)
      pending.delete(e.data.id)
      done?.(e.data.stats)
    }
    worker.onerror = () => {
      failed = true
      worker?.terminate()
      worker = null
    }
  } catch {
    failed = true
    worker = null
  }
  return worker
}

export function countHistogram(rgba: Uint8ClampedArray, mask: Uint8Array | null): Promise<HistogramStats> {
  const w = ensure()
  if (!w) return Promise.resolve(histogram(rgba, mask))
  const id = ++serial
  return new Promise((resolve) => {
    pending.set(id, resolve)
    const request: HistogramRequest = { id, rgba, mask }
    w.postMessage(request, mask ? [rgba.buffer, mask.buffer] : [rgba.buffer])
  })
}

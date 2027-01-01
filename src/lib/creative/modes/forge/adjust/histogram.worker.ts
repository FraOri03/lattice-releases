/// <reference lib="webworker" />
import { histogram, type HistogramStats } from './histogram'

/** Counting the histogram off the main thread (28.8, #166). */

export type HistogramRequest = { id: number; rgba: Uint8ClampedArray; mask: Uint8Array | null }
export type HistogramResponse = { id: number; stats: HistogramStats }

const scope = self as unknown as DedicatedWorkerGlobalScope

scope.onmessage = (e: MessageEvent<HistogramRequest>) => {
  const { id, rgba, mask } = e.data
  const stats = histogram(rgba, mask)
  scope.postMessage({ id, stats } satisfies HistogramResponse, [stats.red.buffer, stats.green.buffer, stats.blue.buffer, stats.luminosity.buffer])
}

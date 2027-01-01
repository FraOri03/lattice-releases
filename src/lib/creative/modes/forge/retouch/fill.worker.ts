/// <reference lib="webworker" />
import { contentAwareFill, type FillInput } from './patchmatch'

/**
 * Content-aware fill off the main thread (28.7): the synthesis is seconds of
 * arithmetic on a large hole, and the canvas must keep drawing meanwhile.
 * One request per worker; cancelling terminates the worker, which is the only
 * way to stop arithmetic already running.
 */

export type FillRequest = { type: 'fill'; input: FillInput; patch?: number }
export type FillResponse = { type: 'progress'; fraction: number } | { type: 'done'; pixels: Float32Array } | { type: 'error'; message: string }

const scope = self as unknown as DedicatedWorkerGlobalScope

scope.onmessage = (e: MessageEvent<FillRequest>) => {
  const msg = e.data
  if (msg?.type !== 'fill') return
  try {
    let last = -1
    const pixels = contentAwareFill(msg.input, {
      patch: msg.patch,
      onProgress: (fraction) => {
        // a few dozen messages, not one per pass of a small level
        if (fraction - last < 0.02 && fraction < 1) return
        last = fraction
        scope.postMessage({ type: 'progress', fraction } satisfies FillResponse)
      },
    })
    scope.postMessage({ type: 'done', pixels } satisfies FillResponse, [pixels.buffer])
  } catch (err) {
    scope.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) } satisfies FillResponse)
  }
}

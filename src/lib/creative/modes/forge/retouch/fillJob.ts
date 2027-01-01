import { contentAwareFill, FillCancelled, type FillInput } from './patchmatch'
import type { FillRequest, FillResponse } from './fill.worker'

/**
 * Running a content-aware fill (28.7): in a worker where the browser has
 * them, on the main thread where it does not (a test, an old runtime) — the
 * same function either way, as `GraphWorkerClient` does for the graph.
 * Progress is reported as it comes; aborting the signal rejects with an
 * `AbortError` and, in a worker, stops the arithmetic at once.
 */

export function runFill(input: FillInput, onProgress: (fraction: number) => void, signal: AbortSignal, patch?: number): Promise<Float32Array> {
  if (signal.aborted) return Promise.reject(new FillCancelled())
  let worker: Worker | null = null
  if (typeof Worker !== 'undefined') {
    try {
      worker = new Worker(new URL('./fill.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      worker = null
    }
  }
  if (!worker) {
    return new Promise((resolve, reject) => {
      try {
        resolve(contentAwareFill(input, { patch, onProgress, shouldStop: () => signal.aborted }))
      } catch (err) {
        reject(err)
      }
    })
  }
  const w = worker
  return new Promise((resolve, reject) => {
    const abort = () => {
      w.terminate()
      reject(new FillCancelled())
    }
    signal.addEventListener('abort', abort, { once: true })
    w.onmessage = (e: MessageEvent<FillResponse>) => {
      const msg = e.data
      if (msg.type === 'progress') onProgress(msg.fraction)
      else {
        signal.removeEventListener('abort', abort)
        w.terminate()
        if (msg.type === 'done') resolve(msg.pixels)
        else reject(new Error(msg.message))
      }
    }
    w.onerror = (e) => {
      signal.removeEventListener('abort', abort)
      w.terminate()
      reject(new Error(e.message || 'content-aware fill failed'))
    }
    const request: FillRequest = { type: 'fill', input, patch }
    w.postMessage(request, [input.pixels.buffer])
  })
}

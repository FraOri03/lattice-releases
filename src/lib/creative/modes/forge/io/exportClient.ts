import type { TilePixels } from '../raster/tiles'
import type { ExportRequest, ExportResponse } from './export.worker'
import { opPixels, runExportOp, type ExportOp } from './exportOps'

/**
 * Runs the heavy parts of one export off the page (28.13). The worker starts with
 * the first request and ends with the export; a cancel ends it at once.
 */
export class ExportEngine {
  private worker: Worker | null = null
  private next = 1
  private readonly pending = new Map<number, { resolve: (r: never) => void; reject: (e: unknown) => void }>()
  private disposed = false

  constructor(private readonly signal?: AbortSignal) {
    signal?.addEventListener('abort', this.dispose)
  }

  private start(): Worker | null {
    if (this.worker || typeof Worker === 'undefined') return this.worker
    try {
      const w = new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' })
      w.onmessage = (e: MessageEvent<ExportResponse>) => {
        const p = this.pending.get(e.data.id)
        if (!p) return
        this.pending.delete(e.data.id)
        if (e.data.ok) p.resolve(e.data.result as never)
        else p.reject(new Error(e.data.message))
      }
      w.onerror = (e) => this.fail(new Error(e.message || 'the export worker failed'))
      this.worker = w
    } catch {
      this.worker = null
    }
    return this.worker
  }

  private fail(error: unknown): void {
    for (const p of this.pending.values()) p.reject(error)
    this.pending.clear()
  }

  /** Run one request. Its pixels are handed over: do not use them afterwards. */
  run<T extends ExportOp>(request: T): Promise<T['op'] extends 'resample' ? TilePixels : Uint8Array> {
    type R = T['op'] extends 'resample' ? TilePixels : Uint8Array
    if (this.disposed) return Promise.reject(new DOMException('aborted', 'AbortError'))
    const worker = this.start()
    if (!worker) return runExportOp(request) as Promise<R>
    const id = this.next++
    return new Promise<R>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (r: never) => void, reject })
      worker.postMessage({ id, request } satisfies ExportRequest, [opPixels(request).buffer as ArrayBuffer])
    })
  }

  dispose = (): void => {
    if (this.disposed) return
    this.disposed = true
    this.signal?.removeEventListener('abort', this.dispose)
    this.worker?.terminate()
    this.worker = null
    this.fail(new DOMException('aborted', 'AbortError'))
  }
}

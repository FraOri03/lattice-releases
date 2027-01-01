import { browserDecode, type BrowserDecode } from './browserDecode'
import { decodeImage, type DecodedImage } from './decode'
import { ImportError } from './formats'
import type { ImportRequest, ImportResponse } from './import.worker'

/**
 * Decoding files for an import (28.12): in a worker where the browser has
 * one, on the calling thread where it does not — the same `decodeImage`
 * either way, as `runFill` does for content-aware fill. One decoder serves a
 * batch; disposing of it (a cancel) stops the work at once.
 */

export class ImportCancelled extends Error {
  constructor() {
    super('import cancelled')
    this.name = 'AbortError'
  }
}

export class ImageDecoder {
  private worker: Worker | null = null
  private next = 1
  private readonly pending = new Map<number, { resolve: (image: DecodedImage) => void; reject: (e: unknown) => void }>()
  private disposed = false

  constructor(private readonly options: { worker?: boolean; browserDecode?: BrowserDecode } = {}) {
    if (options.worker === false || typeof Worker === 'undefined') return
    try {
      this.worker = new Worker(new URL('./import.worker.ts', import.meta.url), { type: 'module' })
      this.worker.onmessage = (e: MessageEvent<ImportResponse>) => this.answer(e.data)
      this.worker.onerror = (e) => {
        const error = new Error(e.message || 'the import worker failed')
        for (const p of this.pending.values()) p.reject(error)
        this.pending.clear()
      }
    } catch {
      this.worker = null
    }
  }

  private answer(msg: ImportResponse): void {
    const p = this.pending.get(msg.id)
    if (!p) return
    this.pending.delete(msg.id)
    if (msg.ok) p.resolve(msg.image)
    else if (msg.failure.kind === 'refused') p.reject(new ImportError(msg.failure.format, msg.failure.reason, msg.failure.values))
    else p.reject(new Error(msg.failure.message))
  }

  /** Decode one file. The bytes are handed to the worker, not copied: do not use them afterwards. */
  decode(bytes: ArrayBuffer, name: string): Promise<DecodedImage> {
    if (this.disposed) return Promise.reject(new ImportCancelled())
    if (!this.worker) return decodeImage(new Uint8Array(bytes), name, { browserDecode: this.options.browserDecode ?? browserDecode })
    const id = this.next++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      const request: ImportRequest = { id, bytes, name }
      this.worker!.postMessage(request, [bytes])
    })
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.worker?.terminate()
    this.worker = null
    for (const p of this.pending.values()) p.reject(new ImportCancelled())
    this.pending.clear()
  }
}

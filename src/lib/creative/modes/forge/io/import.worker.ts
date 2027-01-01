/// <reference lib="webworker" />
import { browserDecode } from './browserDecode'
import { decodeImage, type DecodedImage } from './decode'
import { ImportError, type FormatRef, type RefusalReason } from './formats'

/**
 * The import worker (28.12): files decoded off the main thread — Forge's own
 * readers and the browser's, through `OffscreenCanvas` — and the pixels
 * handed back without a copy.
 */

export interface ImportRequest {
  id: number
  bytes: ArrayBuffer
  name: string
}

export type ImportFailure = { kind: 'refused'; format: FormatRef; reason: RefusalReason; values: Record<string, string | number> } | { kind: 'error'; message: string }

export type ImportResponse = { id: number; ok: true; image: DecodedImage } | { id: number; ok: false; failure: ImportFailure }

const ctx = self as unknown as DedicatedWorkerGlobalScope

ctx.onmessage = async (e: MessageEvent<ImportRequest>) => {
  const { id, bytes, name } = e.data
  try {
    const image = await decodeImage(new Uint8Array(bytes), name, { browserDecode })
    const response: ImportResponse = { id, ok: true, image }
    ctx.postMessage(response, [image.pixels.buffer as ArrayBuffer])
  } catch (err) {
    const failure: ImportFailure =
      err instanceof ImportError ? { kind: 'refused', format: err.format, reason: err.reason, values: { ...err.values } } : { kind: 'error', message: (err as Error)?.message ?? 'import failed' }
    const response: ImportResponse = { id, ok: false, failure }
    ctx.postMessage(response)
  }
}

/// <reference lib="webworker" />
import { traceImage, type TraceOptions, type TraceResult } from './imageTrace'

/**
 * Image Trace off the main thread: a photograph traced in sixteen colours is
 * seconds of work, and the canvas and the dialog stay live meanwhile.
 */

export interface TraceRequest {
  id: number
  width: number
  height: number
  data: ArrayBuffer
  options: Partial<TraceOptions>
}

export type TraceResponse = { id: number; ok: true; result: TraceResult } | { id: number; ok: false; message: string }

const ctx = self as unknown as DedicatedWorkerGlobalScope

ctx.onmessage = (e: MessageEvent<TraceRequest>) => {
  const { id, width, height, data, options } = e.data
  try {
    const result = traceImage({ width, height, data: new Uint8ClampedArray(data) }, options)
    const response: TraceResponse = { id, ok: true, result }
    ctx.postMessage(response)
  } catch (err) {
    const response: TraceResponse = { id, ok: false, message: err instanceof Error ? err.message : String(err) }
    ctx.postMessage(response)
  }
}

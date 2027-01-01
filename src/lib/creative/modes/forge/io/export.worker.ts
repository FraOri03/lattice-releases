/// <reference lib="webworker" />
import { runExportOp, type ExportOp } from './exportOps'

/** The export worker (28.13): see `exportOps.ts`. */

export interface ExportRequest {
  id: number
  request: ExportOp
}

export type ExportResponse = { id: number; ok: true; result: Awaited<ReturnType<typeof runExportOp>> } | { id: number; ok: false; message: string }

const ctx = self as unknown as DedicatedWorkerGlobalScope

ctx.onmessage = async (e: MessageEvent<ExportRequest>) => {
  const { id, request } = e.data
  try {
    const result = await runExportOp(request)
    ctx.postMessage({ id, ok: true, result } satisfies ExportResponse, [result.buffer as ArrayBuffer])
  } catch (error) {
    ctx.postMessage({ id, ok: false, message: (error as Error)?.message ?? 'export failed' } satisfies ExportResponse)
  }
}

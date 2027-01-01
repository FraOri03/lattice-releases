import { forWorker, type FileBytes } from '@/lib/storage/fileBytes'
import type { MediaFile } from '../model/types'
import type { Peaks } from './heights'

/** Asks the worker for the shape of a sound; where there is none, or it cannot, it is read here. */
let worker: Worker | null | undefined
let last = 0
const waiting = new Map<number, (peaks: Peaks | null) => void>()

function open(): Worker | null {
  if (worker !== undefined) return worker
  try {
    worker = new Worker(new URL('./peaks.worker.ts', import.meta.url), { type: 'module' })
  } catch {
    return (worker = null)
  }
  worker.onmessage = (e: MessageEvent<{ id: number; peaks?: Peaks }>) => {
    waiting.get(e.data.id)?.(e.data.peaks ?? null)
    waiting.delete(e.data.id)
  }
  worker.onerror = () => {
    worker = null
    for (const done of waiting.values()) done(null)
    waiting.clear()
  }
  return worker
}

export async function peaksApart(blob: FileBytes, file: MediaFile): Promise<Peaks> {
  const w = open()
  const made = w && (await new Promise<Peaks | null>((done) => {
    waiting.set(++last, done)
    w.postMessage({ id: last, blob: forWorker(blob), durationUs: file.durationUs })
  }))
  return made ?? (await import('./peaks')).readPeaks(blob, file.durationUs)
}

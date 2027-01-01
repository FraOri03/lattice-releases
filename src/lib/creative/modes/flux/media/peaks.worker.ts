import type { FileTicket } from '@/lib/storage/fileBytes'
import { fromPage } from '@/lib/storage/seal/file'
import { readPeaks } from './peaks'

/** Reads the shape of sounds away from the page's own thread: an hour of sound is minutes of arithmetic in all. */
self.onmessage = async (e: MessageEvent<{ id: number; blob: Blob | FileTicket; durationUs: number }>) => {
  const { id, blob, durationUs } = e.data
  try {
    const peaks = await readPeaks(await fromPage(blob), durationUs)
    ;(self as unknown as Worker).postMessage({ id, peaks }, [peaks.buffer as ArrayBuffer])
  } catch (error) {
    ;(self as unknown as Worker).postMessage({ id, error: (error as Error)?.message ?? 'failed' })
  }
}

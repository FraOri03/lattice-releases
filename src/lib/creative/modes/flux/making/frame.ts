import { FRAMES_MOST } from '@/lib/ai/minimax'
import type { FluxEditor } from '../editor/editor'
import { stillOf } from '../render/still'

const LONGEST = 2048
const MOST = Math.floor(FRAMES_MOST / 2) - 100

/** The frame at the playhead, as MiniMax takes one: a JPEG of a size that two of can be sent. Null when there is none, or it is of a shape it does not take. */
export async function frameToSend(e: FluxEditor): Promise<string | null> {
  const still = await stillOf(e)
  if (!still) return null
  const bitmap = await createImageBitmap(still.blob)
  try {
    const { width, height } = bitmap
    if (width / height < 0.4 || width / height > 2.5) return null
    const canvas = document.createElement('canvas')
    for (let k = Math.min(1, LONGEST / Math.max(width, height)); Math.min(width, height) * k >= 256; k *= 0.75) {
      canvas.width = Math.round(width * k)
      canvas.height = Math.round(height * k)
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      // a JPEG has no transparency
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      for (const quality of [0.92, 0.8]) {
        const url = canvas.toDataURL('image/jpeg', quality)
        if (url.length <= MOST) return url
      }
    }
    return null
  } finally {
    bitmap.close()
  }
}

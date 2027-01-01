import { softRender, toRgba8 } from '../../trace/render/softRaster'
import type { DrawAnswer, DrawRequest } from './pagePixels.worker'

/**
 * The pixels of a page from its display list (29.13). A page of text takes a
 * fifth of a second, which nothing on screen may wait for: a worker draws it,
 * or this thread where there is none or it does not answer. Both do the same sums.
 */
export type Drawing = Omit<DrawRequest, 'id'>

const drawPixels = (d: Drawing): Uint8ClampedArray => toRgba8(softRender(d.nodes, d.view, d.width, d.height, d.paper, { rasterScale: d.scale }))

let worker: Worker | null = null
let failed = false
let serial = 0
const asked = new Map<number, { done: (data: Uint8ClampedArray) => void; here: () => void }>()

function open(): Worker | null {
  if (worker || failed || typeof Worker === 'undefined') return worker
  try {
    worker = new Worker(new URL('./pagePixels.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data: said }: MessageEvent<DrawAnswer>) => {
      const one = asked.get(said.id)
      asked.delete(said.id)
      if ('data' in said) one?.done(said.data)
      else one?.here()
    }
    worker.onerror = () => {
      failed = true
      worker?.terminate()
      worker = null
      const left = [...asked.values()]
      asked.clear()
      for (const one of left) one.here()
    }
  } catch {
    failed = true
  }
  return worker
}

export function drawAway(drawing: Drawing, signal?: AbortSignal): Promise<Uint8ClampedArray> {
  return new Promise((done, fail) => {
    const here = () => {
      try {
        done(drawPixels(drawing))
      } catch (e) {
        fail(e)
      }
    }
    if (signal?.aborted) return fail(new DOMException('cancelled', 'AbortError'))
    const to = open()
    if (!to) return here()
    const id = ++serial
    asked.set(id, { done, here })
    // it is drawn to its end all the same, and nobody waits for it
    signal?.addEventListener('abort', () => asked.delete(id) && fail(new DOMException('cancelled', 'AbortError')), { once: true })
    try {
      to.postMessage({ id, ...drawing } satisfies DrawRequest)
    } catch {
      asked.delete(id)
      here()
    }
  })
}

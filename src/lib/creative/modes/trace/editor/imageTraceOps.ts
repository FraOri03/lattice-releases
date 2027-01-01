import { orderBetween } from '../../../object/node'
import { childrenOf } from '../../../object/tree'
import type { Matrix } from '../../../object/transform'
import { srgb } from '../../../services/color'
import { creativeImages, type ImagePixels } from '../../../services/images'
import type { TraceOptions, TraceResult } from '../geometry/imageTrace'
import type { TraceRequest, TraceResponse } from '../geometry/imageTrace.worker'
import { transformGeometry } from '../geometry/path'
import { basicAppearance } from '../model/appearance'
import { groupObject, pathObject } from '../model/document'
import { batch, type TracePatch } from '../model/patch'
import { objectSelection } from '../model/selection'
import type { ImageDomain, TraceObject, TracePayload } from '../model/types'
import type { Edit } from './pathOps'

/**
 * Image Trace's two halves around the algorithm (`geometry/imageTrace.ts`):
 * the picture's pixels in, off the main thread where there is a worker; and
 * the traced colours out as paths — one group in place of the image, its
 * paths in the image's own space, each colour one even-odd compound path.
 */

let worker: Worker | null = null
let nextId = 1
const waiting = new Map<number, (r: TraceResponse) => void>()

function traceWorker(): Worker | null {
  if (worker) return worker
  if (typeof Worker === 'undefined') return null
  try {
    worker = new Worker(new URL('../geometry/imageTrace.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<TraceResponse>) => {
      waiting.get(e.data.id)?.(e.data)
      waiting.delete(e.data.id)
    }
    worker.onerror = () => {
      for (const [, done] of waiting) done({ id: -1, ok: false, message: 'the trace worker failed' })
      waiting.clear()
      worker?.terminate()
      worker = null
    }
    return worker
  } catch {
    return null
  }
}

/** Trace pixels — in the worker when there is one, here when not. */
export async function tracePixels(px: ImagePixels, options: Partial<TraceOptions>): Promise<TraceResult> {
  const w = traceWorker()
  if (!w) {
    const { traceImage } = await import('../geometry/imageTrace')
    return traceImage(px, options)
  }
  const id = nextId++
  const data = px.data.slice().buffer as ArrayBuffer
  const request: TraceRequest = { id, width: px.width, height: px.height, data, options }
  return new Promise<TraceResult>((resolve, reject) => {
    waiting.set(id, (r) => (r.ok ? resolve(r.result) : reject(new Error(r.message))))
    w.postMessage(request, [data])
  })
}

/** The pixels of a placed image, loaded if they are not yet. */
export function imagePixels(domain: ImageDomain): Promise<ImagePixels | null> {
  return creativeImages.load(domain.source.blobId)
}

const hex = (c: readonly [number, number, number]) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`

/**
 * The traced picture as a group where the image is: the group takes the
 * image's place in the stack and its transform; each colour is a compound
 * path, scaled from the traced pixels to the image's own rectangle. With
 * `replace`, the image goes; without, it stays under the tracing.
 */
export function placeTrace(
  payload: TracePayload,
  imageId: string,
  result: TraceResult,
  names: { group: (image: string) => string; colour: (hex: string) => string },
  replace: boolean,
): Edit & { groupId?: string } {
  const image = payload.tree.objects[imageId] as TraceObject | undefined
  if (!image || image.domain.type !== 'trace.image' || !image.parentId || !result.layers.length) return { patch: null }
  const domain = image.domain
  const siblings = childrenOf(payload.tree, image.parentId)
  const at = siblings.findIndex((o) => o.id === imageId)
  const order = orderBetween(image.order, siblings[at + 1]?.order ?? null)
  const group = groupObject(names.group(image.name || domain.fileName), image.parentId, order, image.transform as Matrix)
  const toImage: Matrix = [domain.width / result.width, 0, 0, domain.height / result.height, 0, 0]
  const objects: TraceObject[] = [group]
  let last: string | null = null
  for (const layer of result.layers) {
    const colour = hex(layer.color)
    const o = pathObject({
      name: names.colour(colour),
      parentId: group.id,
      order: orderBetween(last, null),
      geometry: transformGeometry({ subpaths: layer.subpaths }, toImage),
      fillRule: 'evenodd',
      appearance: basicAppearance(srgb(layer.color[0] / 255, layer.color[1] / 255, layer.color[2] / 255), null),
    })
    last = o.order
    objects.push(o)
  }
  const patches: TracePatch[] = [{ op: 'insert', objects }]
  if (replace) patches.push({ op: 'remove', ids: [imageId] })
  return { patch: batch(patches), selection: objectSelection([group.id]), groupId: group.id }
}

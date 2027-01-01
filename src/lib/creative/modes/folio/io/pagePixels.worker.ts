import type { Matrix } from '../../../object/transform'
import type { DisplayNode, RGBA } from '../../trace/render/displayList'
import { softRender, toRgba8 } from '../../trace/render/softRaster'

/** Draws pages away from the thread that shows them (28.18): what is to be drawn is plain data, and so is what comes back. */

export interface DrawRequest {
  id: number
  nodes: DisplayNode[]
  view: Matrix
  width: number
  height: number
  paper: RGBA
  scale: number
}
export type DrawAnswer = { id: number; data: Uint8ClampedArray } | { id: number; failed: string }

const scope = self as unknown as { onmessage: ((e: MessageEvent<DrawRequest>) => void) | null; postMessage(message: DrawAnswer, transfer: Transferable[]): void }
scope.onmessage = ({ data: r }) => {
  try {
    const data = toRgba8(softRender(r.nodes, r.view, r.width, r.height, r.paper, { rasterScale: r.scale }))
    scope.postMessage({ id: r.id, data }, [data.buffer])
  } catch (e) {
    scope.postMessage({ id: r.id, failed: String(e) }, [])
  }
}

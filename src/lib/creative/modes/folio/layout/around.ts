import { transformRect, type Rect } from '../../../object/bounds'
import { applyToPoint, compose, translation, type Matrix } from '../../../object/transform'
import { clipRing } from '../../../services/imageOutline'
import type { LayoutLine } from '../../../services/richLayout'
import type { FlowExclusion } from '../../../services/textFlow'
import { frameRings, isPlainRect } from '../model/shape'
import type { PlacedPage } from '../model/spreads'
import type { FolioFrame } from '../model/types'

/** What text goes round on a page, and where the text puts what stands in it (29.3, 29.8). */

export const upright = (f: FolioFrame) => Math.abs(f.transform[1]) < 1e-9 && Math.abs(f.transform[2]) < 1e-9

export type WrapShape = FlowExclusion & { mode: 'box' | 'jump' | 'column' }

/** Worked out once for a frame: the same frame gives the same shape, which is how a column knows nothing in its way has moved. */
const SHAPES = new WeakMap<FolioFrame, WrapShape>()

/** What a frame keeps text away from, on its page; nothing, when text does not go round it. */
export function wrapShape(f: FolioFrame): WrapShape | null {
  if (f.domain.wrap.mode === 'none' || f.flags.hidden) return null
  const have = SHAPES.get(f)
  if (have) return have
  const made = shapeOf(f)
  SHAPES.set(f, made)
  return made
}

/** The outline of the picture in a frame, as far as the frame shows it, in page coordinates. */
function pictureRings(f: FolioFrame): number[][] {
  const { image, width, height } = f.domain
  if (!image?.outline || f.domain.content !== 'image') return []
  const rings = image.outline.rings
    .map((r) => clipRing(r.map((v, i) => (i % 2 ? image.y + v * image.height * image.scaleY : image.x + v * image.width * image.scaleX)), 0, 0, width, height))
    .filter((r) => r.length >= 6)
  // turned inside out, it is the frame with a hole in it the shape of the picture
  if (image.outline.invert) rings.push([0, 0, width, 0, width, height, 0, height])
  return rings.map((r) => {
    const out: number[] = []
    for (let i = 0; i < r.length; i += 2) {
      const p = applyToPoint(f.transform, { x: r[i], y: r[i + 1] })
      out.push(p.x, p.y)
    }
    return out
  })
}

/** What a frame keeps text away from, in page coordinates: its box or what its picture shows, grown by its offsets. */
function shapeOf(f: FolioFrame): WrapShape {
  const { mode, offsets, side } = f.domain.wrap
  const only = side === 'both' ? {} : { side }
  let rings = mode === 'contour' ? pictureRings(f) : []
  if (mode === 'contour' && !rings.length && !isPlainRect(f.domain) && !(f.domain.shape === 'ellipse' && upright(f))) rings = frameRings(f.domain, f.transform)
  else if (mode === 'contour' && !rings.length && !upright(f)) rings = frameRings(f.domain, f.transform)
  if (rings.length) {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
    for (const r of rings) {
      for (let i = 0; i < r.length; i += 2) {
        x0 = Math.min(x0, r[i])
        x1 = Math.max(x1, r[i])
        y0 = Math.min(y0, r[i + 1])
        y1 = Math.max(y1, r[i + 1])
      }
    }
    const x = x0 - offsets.inside
    const y = y0 - offsets.top
    return {
      shape: 'polygon',
      mode: 'box',
      x,
      y,
      width: x1 - x0 + offsets.inside + offsets.outside,
      height: y1 - y0 + offsets.top + offsets.bottom,
      rings: rings.map((r) => r.map((v, i) => v - (i % 2 ? y : x))),
      pad: { left: offsets.inside, right: offsets.outside, top: offsets.top, bottom: offsets.bottom },
      ...only,
    }
  }
  const box = transformRect(f.transform, { x: 0, y: 0, width: f.domain.width, height: f.domain.height })
  const shape = mode === 'contour' && f.domain.shape === 'ellipse' && upright(f) ? 'ellipse' : 'rect'
  return {
    shape,
    mode: mode === 'jump' || mode === 'column' ? mode : 'box',
    x: box.x - offsets.inside,
    y: box.y - offsets.top,
    width: box.width + offsets.inside + offsets.outside,
    height: box.height + offsets.top + offsets.bottom,
    ...only,
  }
}

export interface Place {
  x: number
  y: number
  width: number
  height: number
}

/** The same frame put in the same place is the same object: it is what a page knows it by. */
const STOOD = new WeakMap<FolioFrame, Map<string, FolioFrame>>()

/** A frame that stands in a text, where that line of it puts it on the page. */
export function stand(f: FolioFrame, placed: PlacedPage, host: FolioFrame, column: Place, shift: number, line: LayoutLine, o: { x: number; y: number }): FolioFrame {
  const a = f.domain.anchor!
  const { width, height } = f.domain
  let at: Matrix
  if (a.mode === 'inline') at = compose(host.transform, translation(column.x + o.x, column.y + shift + o.y - height))
  else {
    // the box each edge is measured from, in the host's own space
    const back = { x: -host.transform[4], y: -host.transform[5] }
    const foot = column.y + shift + line.baseline
    const boxes = {
      character: { x: column.x + o.x, y: 0, width: 0, height: 0 },
      line: { x: 0, y: foot - line.ascent, width: 0, height: line.ascent + line.descent },
      column,
      frame: { x: 0, y: 0, width: host.domain.width, height: host.domain.height },
      page: { ...back, width: placed.width, height: placed.height },
    }
    const kx = { left: 0, center: 0.5, right: 1 }[a.x]
    const ky = { top: 0, center: 0.5, bottom: 1 }[a.y]
    const h = boxes[a.overX]
    const v = boxes[a.overY]
    at = compose(host.transform, translation(h.x + h.width * kx - width * kx + a.dx, v.y + v.height * ky - height * ky + a.dy))
  }
  // turned about its middle
  const turn: Matrix = [f.transform[0], f.transform[1], f.transform[2], f.transform[3], 0, 0]
  const transform = compose(at, compose(translation(width / 2, height / 2), compose(turn, translation(-width / 2, -height / 2))))
  const key = `${placed.page.id}|${transform.map((n) => Math.round(n * 1e6) / 1e6).join()}`
  let kept = STOOD.get(f)
  if (!kept) STOOD.set(f, (kept = new Map()))
  let made = kept.get(key)
  if (!made) {
    if (kept.size > 64) kept.clear()
    kept.set(key, (made = { ...f, transform }))
  }
  return made
}

const EDGES = new WeakMap<FolioFrame['domain'], Map<string, FlowExclusion>>()

/** What of a column is outside its frame's shape: text in an ellipse or a free shape is kept inside its edge. */
export function outsideOf(frame: FolioFrame, box: Rect, column: { x: number; width: number }): FlowExclusion | null {
  const d = frame.domain
  if (isPlainRect(d) || d.shape === 'rect') return null
  const key = `${column.x}|${column.width}|${box.y}|${box.height}`
  let kept = EDGES.get(d)
  if (!kept) EDGES.set(d, (kept = new Map()))
  let made = kept.get(key)
  if (!made) {
    const [w, h, room] = [column.width, box.height, 10]
    const rings = frameRings(d).map((r) => r.map((v, i) => v - (i % 2 ? box.y : column.x) + room))
    // everything round the column, with the shape let out of it
    rings.push([0, 0, w + room * 2, 0, w + room * 2, h + room * 2, 0, h + room * 2])
    const inset = d.text?.insets
    made = { shape: 'polygon', x: -room, y: -room, width: w + room * 2, height: h + room * 2, rings, pad: { left: inset?.outside ?? 0, right: inset?.inside ?? 0, top: 0, bottom: 0 } }
    kept.set(key, made)
  }
  return made
}

/** What a shape keeps a column's text away from: itself, or the column's whole width beside it or below it. */
export function inColumn(shape: WrapShape, x: number, y: number, column: { width: number; height: number }): FlowExclusion | null {
  if (x >= column.width || x + shape.width <= 0 || y >= column.height || y + shape.height <= 0) return null
  if (shape.mode === 'box') return { ...shape, x, y }
  return { shape: 'rect', x: 0, y, width: column.width, height: shape.mode === 'jump' ? shape.height : Math.max(0, column.height - y) }
}

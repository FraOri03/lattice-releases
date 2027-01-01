/** What text goes round, and where between such things there is room for a line (29.5, 29.8). */

/** Something text in a region goes around, in the region's own coordinates. */
export interface FlowExclusion {
  shape: 'rect' | 'ellipse' | 'polygon'
  x: number
  y: number
  width: number
  height: number
  /** A polygon's closed rings, `[x, y, …]` from the exclusion's corner, and how far from them text is kept. The box above takes in both. */
  rings?: readonly (readonly number[])[]
  pad?: { left: number; right: number; top: number; bottom: number }
  /** The side of it text may be on; both, when it is not said. */
  side?: 'left' | 'right' | 'largest'
}

/** A band of text and what is in its way. */
export interface Around {
  width: number
  exclusions: readonly FlowExclusion[]
}

const EPS = 1e-6

/** The free stretches of a band of the region, left to right. */
export function freeStretches(region: Around, top: number, bottom: number): { x: number; width: number }[] {
  let free = [{ x: 0, width: region.width }]
  for (const e of region.exclusions) {
    if (e.y + e.height <= top + EPS || e.y >= bottom - EPS) continue
    if (e.shape === 'polygon') {
      const taken = sided(e, polygonCover(e, top, bottom), region.width)
      free = taken.reduce((list, [a, b]) => list.flatMap((s) => without(s, a, b)), free)
      continue
    }
    let x0 = e.x
    let x1 = e.x + e.width
    if (e.shape === 'ellipse') {
      // the widest the curve is within the band: at its middle if the band crosses it, else at the edge nearer to it
      const cy = e.y + e.height / 2
      const y = cy < top ? top : cy > bottom ? bottom : cy
      const half = (e.width / 2) * Math.sqrt(Math.max(0, 1 - ((y - cy) / (e.height / 2)) ** 2))
      x0 = e.x + e.width / 2 - half
      x1 = e.x + e.width / 2 + half
    }
    for (const [a, b] of sided(e, [[x0, x1]], region.width)) free = free.flatMap((s) => without(s, a, b))
  }
  return free
}

/** A stretch with what lies between two places taken out of it. */
function without(s: { x: number; width: number }, x0: number, x1: number): { x: number; width: number }[] {
  const end = s.x + s.width
  if (x1 <= s.x || x0 >= end) return [s]
  const out: { x: number; width: number }[] = []
  if (x0 > s.x) out.push({ x: s.x, width: x0 - s.x })
  if (x1 < end) out.push({ x: x1, width: end - x1 })
  return out
}

/** What is taken when text may be on one side only: everything from there to the region's edge. */
function sided(e: FlowExclusion, taken: [number, number][], width: number): [number, number][] {
  if (!e.side || !taken.length) return taken
  const from = Math.min(...taken.map((t) => t[0]))
  const to = Math.max(...taken.map((t) => t[1]))
  const left = e.side === 'left' || (e.side === 'largest' && from >= width - to)
  return [left ? [from, Infinity] : [-Infinity, to]]
}

/**
 * Where a polygon is within a band: what of its edges is in the band, and what
 * is inside it at the band's top — between them, every place it touches.
 */
function polygonCover(e: FlowExclusion, top: number, bottom: number): [number, number][] {
  const pad = e.pad ?? { left: 0, right: 0, top: 0, bottom: 0 }
  // kept a distance above and below, it is met that much sooner and left that much later
  const y0 = top - e.y - pad.bottom
  const y1 = bottom - e.y + pad.top
  const spans: [number, number][] = []
  const crossings: number[] = []
  for (const ring of e.rings ?? []) {
    for (let i = 0; i < ring.length; i += 2) {
      const j = (i + 2) % ring.length
      const [ax, ay, bx, by] = [ring[i], ring[i + 1], ring[j], ring[j + 1]]
      if (ay <= y0 !== by <= y0) crossings.push(ax + ((y0 - ay) * (bx - ax)) / (by - ay))
      if (Math.max(ay, by) <= y0 || Math.min(ay, by) >= y1) continue
      const place = (y: number) => (ay === by ? ax : ax + ((Math.min(Math.max(ay, by), Math.max(Math.min(ay, by), y)) - ay) * (bx - ax)) / (by - ay))
      const [p, q] = ay === by ? [ax, bx] : [place(y0), place(y1)]
      spans.push([Math.min(p, q), Math.max(p, q)])
    }
  }
  crossings.sort((a, b) => a - b)
  for (let i = 0; i + 1 < crossings.length; i += 2) spans.push([crossings[i], crossings[i + 1]])
  return spans.map(([a, b]) => [e.x + a - pad.left, e.x + b + pad.right])
}

/** How far down a line is tried again beside a polygon, which may be narrower a little further on. */
export const POLYGON_STEP = 2

/** The nearest place below `top` where something in the band's way ends. */
export function clearOf(region: Pick<Around, 'exclusions'>, top: number, bottom: number): number {
  let y = Infinity
  for (const e of region.exclusions) if (e.y + e.height > top + EPS && e.y < bottom - EPS) y = Math.min(y, e.shape === 'polygon' ? Math.min(top + POLYGON_STEP, e.y + e.height) : e.y + e.height)
  return y
}

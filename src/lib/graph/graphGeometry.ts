import type { LatticeGraphEdge } from './graphTypes'

/**
 * Canvas geometry for the Graph view (19B).
 *
 * The renderer is a canvas, so there are no DOM nodes to hit-test against and
 * no layout engine to keep labels apart — both have to be arithmetic. Keeping
 * that arithmetic here means it can be tested without a canvas, and the
 * renderer stays a renderer.
 */

export interface Pt {
  x: number
  y: number
}

/**
 * Distance from a point to a line segment.
 *
 * The classic mistake is measuring to the infinite line, which makes a distant
 * point "on" an edge whenever it happens to be in line with it. Clamping the
 * projection to the segment is what stops a click far past a node's neighbour
 * from selecting the edge between them.
 */
export function distanceToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSq = dx * dx + dy * dy
  if (lengthSq === 0) return Math.hypot(p.x - a.x, p.y - a.y)
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq))
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

export interface EdgeHitInput {
  edges: readonly LatticeGraphEdge[]
  /** screen position of each node, already projected */
  screenOf: (nodeId: string) => Pt | undefined
  /** how close a click has to be, in screen px */
  threshold: number
}

/**
 * The edge nearest a point, when one is close enough.
 *
 * Nodes are hit-tested first by the caller — an edge that ends under the
 * cursor must never win over the node itself — so this only ever runs on the
 * empty space between nodes, which is exactly where an edge is selectable.
 */
export function edgeAt(p: Pt, input: EdgeHitInput): LatticeGraphEdge | null {
  let best: LatticeGraphEdge | null = null
  let bestDistance = input.threshold
  for (const edge of input.edges) {
    const a = input.screenOf(edge.source)
    const b = input.screenOf(edge.target)
    if (!a || !b) continue
    const d = distanceToSegment(p, a, b)
    if (d <= bestDistance) {
      bestDistance = d
      best = edge
    }
  }
  return best
}

export interface LabelBox {
  x: number
  y: number
  w: number
  h: number
}

export const boxesOverlap = (a: LabelBox, b: LabelBox): boolean =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y

/**
 * A greedy collision pass: take labels in priority order and keep the ones
 * that do not overlap anything already kept.
 *
 * Greedy is the right shape here because the input is already sorted by how
 * much each label matters — the selection, then its neighbours, then hubs. A
 * cleverer packing could fit more labels, but it would fit them by dropping
 * more important ones, which is the wrong trade for a map you are reading.
 */
export function placeLabels<T extends { box: LabelBox }>(candidates: readonly T[], cap: number): T[] {
  const kept: T[] = []
  const taken: LabelBox[] = []
  for (const candidate of candidates) {
    if (kept.length >= cap) break
    if (taken.some((b) => boxesOverlap(candidate.box, b))) continue
    kept.push(candidate)
    taken.push(candidate.box)
  }
  return kept
}

/** Ease-out cubic: fast to start, settles rather than stops. */
export const easeOutCubic = (t: number): number => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3)

/**
 * One step of a camera flight.
 *
 * Returned as a value rather than applied, so the tween can be tested and so
 * a reduced-motion caller can simply take the `to` position instead of
 * running the animation at all.
 */
export function tweenCamera(from: Pt, to: Pt, progress: number): Pt {
  const e = easeOutCubic(progress)
  return { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e }
}

/** What stands over the canvas, or is written beside a node: kept out of a fitted view. */
const FIT_INSET = { top: 44, right: 72, bottom: 92, left: 72 }
/** Two items do not need to fill the screen between them. */
const FIT_MAX_ZOOM = 1.8

/**
 * The camera that shows every point clear of the bar at the foot of the canvas.
 *
 * It used to centre the points in the whole canvas with 60px on every side, and
 * the lowest item — with its name under it — ended up beneath the zoom bar.
 */
export function fitCamera(points: readonly Pt[], size: { w: number; h: number }, minZoom: number): { x: number; y: number; zoom: number } | null {
  if (!points.length) return null
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const p of points) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  const { top, right, bottom, left } = FIT_INSET
  const w = Math.max(1, size.w - left - right)
  const h = Math.max(1, size.h - top - bottom)
  const zoom = Math.min(FIT_MAX_ZOOM, Math.max(minZoom, Math.min(w / Math.max(1, maxX - minX), h / Math.max(1, maxY - minY))))
  return { x: (minX + maxX) / 2 + (right - left) / 2 / zoom, y: (minY + maxY) / 2 + (bottom - top) / 2 / zoom, zoom }
}

/** Up to here every link is read on its own. */
const FEW_EDGES = 60
/** From here on the links are a texture, and a strong one would hide the items. */
const MANY_EDGES = 800

/**
 * How a link that nothing singles out is drawn, by how many there are: `ink` is
 * how much of the text's grey it takes over the background.
 */
export function restingEdge(count: number): { ink: number; width: number } {
  const crowd = Math.min(1, Math.max(0, (count - FEW_EDGES) / (MANY_EDGES - FEW_EDGES)))
  return { ink: 0.85 - crowd * 0.5, width: 1.6 - crowd * 0.6 }
}

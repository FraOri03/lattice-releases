import type { PixelSource } from './pixelSource'

/**
 * The magnetic lasso's path (28.2): "intelligent scissors" (Mortensen and
 * Barrett), the cheapest path between two points where crossing a strong
 * edge is cheap and crossing flat colour is dear — so the path snaps to the
 * edge the person is tracing.
 *
 * Bounded on purpose: the search runs in a window around the two points with
 * `margin` pixels of slack, so a step costs the window's area and not the
 * picture's. The tool adds an anchor every `ANCHOR_EVERY` pixels of path,
 * which keeps the window small however long the outline grows.
 */

export const ANCHOR_EVERY = 48

/** Gradient magnitude of luminance in a window, scaled to 0..1 by the window's own maximum. */
function edgeStrength(src: PixelSource, x0: number, y0: number, w: number, h: number): Float32Array {
  const lum = new Float32Array(w * h)
  const px = new Float32Array(4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      lum[y * w + x] = src.get(x0 + x, y0 + y, px) ? (0.2126 * px[0] + 0.7152 * px[1] + 0.0722 * px[2]) * px[3] : 0
    }
  }
  const g = new Float32Array(w * h)
  let max = 1e-6
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      // Sobel
      const gx = lum[i - w + 1] + 2 * lum[i + 1] + lum[i + w + 1] - lum[i - w - 1] - 2 * lum[i - 1] - lum[i + w - 1]
      const gy = lum[i + w - 1] + 2 * lum[i + w] + lum[i + w + 1] - lum[i - w - 1] - 2 * lum[i - w] - lum[i - w + 1]
      const m = Math.hypot(gx, gy)
      g[i] = m
      if (m > max) max = m
    }
  }
  for (let i = 0; i < g.length; i++) g[i] /= max
  return g
}

/** A binary min-heap of node indices by cost. */
class Heap {
  private readonly items: number[] = []
  constructor(private readonly cost: Float32Array) {}
  get size(): number {
    return this.items.length
  }
  push(i: number): void {
    const a = this.items
    a.push(i)
    let k = a.length - 1
    while (k > 0) {
      const p = (k - 1) >> 1
      if (this.cost[a[p]] <= this.cost[a[k]]) break
      ;[a[p], a[k]] = [a[k], a[p]]
      k = p
    }
  }
  pop(): number {
    const a = this.items
    const top = a[0]
    const last = a.pop() as number
    if (a.length) {
      a[0] = last
      let k = 0
      for (;;) {
        const l = 2 * k + 1
        const r = l + 1
        let m = k
        if (l < a.length && this.cost[a[l]] < this.cost[a[m]]) m = l
        if (r < a.length && this.cost[a[r]] < this.cost[a[m]]) m = r
        if (m === k) break
        ;[a[m], a[k]] = [a[k], a[m]]
        k = m
      }
    }
    return top
  }
}

/**
 * The cheapest 8-connected path from `from` to `to`, following edges.
 * Returns the path's pixels, `from` first; a straight line when the two are
 * the same pixel or the window is degenerate.
 */
export function liveWire(src: PixelSource, from: { x: number; y: number }, to: { x: number; y: number }, margin = 24): { x: number; y: number }[] {
  const fx = Math.round(from.x)
  const fy = Math.round(from.y)
  const tx = Math.round(to.x)
  const ty = Math.round(to.y)
  if (fx === tx && fy === ty) return [{ x: fx, y: fy }]
  const x0 = Math.max(0, Math.min(fx, tx) - margin)
  const y0 = Math.max(0, Math.min(fy, ty) - margin)
  const x1 = Math.min(src.width - 1, Math.max(fx, tx) + margin)
  const y1 = Math.min(src.height - 1, Math.max(fy, ty) + margin)
  const w = x1 - x0 + 1
  const h = y1 - y0 + 1
  if (w < 2 || h < 2) return [{ x: fx, y: fy }, { x: tx, y: ty }]
  const edge = edgeStrength(src, x0, y0, w, h)
  const dist = new Float32Array(w * h).fill(Infinity)
  const prev = new Int32Array(w * h).fill(-1)
  const done = new Uint8Array(w * h)
  const start = (fy - y0) * w + (fx - x0)
  const goal = (ty - y0) * w + (tx - x0)
  dist[start] = 0
  const heap = new Heap(dist)
  heap.push(start)
  const steps = [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1]
  while (heap.size) {
    const i = heap.pop()
    if (done[i]) continue
    done[i] = 1
    if (i === goal) break
    const ix = i % w
    for (const s of steps) {
      const j = i + s
      if (j < 0 || j >= w * h) continue
      const jx = j % w
      if (Math.abs(jx - ix) > 1 || done[j]) continue
      const diagonal = jx !== ix && j - i !== 1 && j - i !== -1 && Math.abs(j - i) !== w
      // crossing flat colour costs a lot, following an edge almost nothing
      const step = (1 - edge[j]) * 0.9 + 0.1
      const d = dist[i] + step * (diagonal ? Math.SQRT2 : 1)
      if (d < dist[j]) {
        dist[j] = d
        prev[j] = i
        heap.push(j)
      }
    }
  }
  const path: { x: number; y: number }[] = []
  let k = goal
  while (k >= 0) {
    path.push({ x: x0 + (k % w), y: y0 + Math.floor(k / w) })
    if (k === start) break
    k = prev[k]
  }
  return path.reverse()
}

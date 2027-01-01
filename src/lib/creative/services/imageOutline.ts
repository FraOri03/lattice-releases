import type { ImagePixels } from './images'

/**
 * The outline of what a picture shows (29.8): traced from its alpha channel, or
 * read from the paths Photoshop keeps in a file. Either way it is a list of
 * closed rings of points, `[x, y, x, y, …]`, each a fraction of the picture's
 * width and height — so it holds for any version of the picture and any size.
 */
export type OutlineRings = readonly (readonly number[])[]

/* ------------------------------ alpha ------------------------------ */

export interface AlphaOutlineOptions {
  /** Opacity, 0–1, at and above which a pixel is part of the picture. */
  threshold: number
  /** Points in all, at most. */
  most?: number
}

/** Whether a picture has any pixel one can see through. */
export function hasAlpha(px: ImagePixels): boolean {
  for (let i = 3; i < px.data.length; i += 4) if (px.data[i] < 255) return true
  return false
}

/**
 * The outer edges of what is opaque, by marching squares. Holes are left out:
 * text does not go into them. A picture with nothing to see has no rings.
 */
export function alphaOutline(px: ImagePixels, options: AlphaOutlineOptions): number[][] {
  const { width: w, height: h, data } = px
  const cut = Math.max(1, options.threshold * 255)
  // a border of nothing around it, so every edge closes
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : data[(y * w + x) * 4 + 3])
  const inside = (x: number, y: number) => at(x, y) >= cut
  // an edge of the grid of pixel centres, crossed where the opacity passes the threshold
  const across = (x: number, y: number) => {
    const [a, b] = [at(x, y), at(x + 1, y)]
    return [x + (cut - a) / (b - a || 1), y]
  }
  const down = (x: number, y: number) => {
    const [a, b] = [at(x, y), at(x, y + 1)]
    return [x, y + (cut - a) / (b - a || 1)]
  }
  // each cell's segments, from edge to edge, what is opaque on the left; keyed by the edge they leave
  const next = new Map<number, { to: number; point: number[] }>()
  const stride = w + 2
  const edge = (x: number, y: number, vertical: boolean) => ((y + 1) * stride + (x + 1)) * 2 + (vertical ? 1 : 0)
  for (let y = -1; y < h; y++) {
    for (let x = -1; x < w; x++) {
      const nw = inside(x, y)
      const ne = inside(x + 1, y)
      const se = inside(x + 1, y + 1)
      const sw = inside(x, y + 1)
      if (nw === ne && ne === se && se === sw) continue
      const top = { id: edge(x, y, false), p: () => across(x, y) }
      const bottom = { id: edge(x, y + 1, false), p: () => across(x, y + 1) }
      const left = { id: edge(x, y, true), p: () => down(x, y) }
      const right = { id: edge(x + 1, y, true), p: () => down(x + 1, y) }
      const link = (from: typeof top, to: typeof top) => next.set(from.id, { to: to.id, point: from.p() })
      const key = (nw ? 8 : 0) | (ne ? 4 : 0) | (se ? 2 : 0) | (sw ? 1 : 0)
      switch (key) {
        case 1: link(bottom, left); break
        case 2: link(right, bottom); break
        case 3: link(right, left); break
        case 4: link(top, right); break
        case 5: link(top, left); link(bottom, right); break
        case 6: link(top, bottom); break
        case 7: link(top, left); break
        case 8: link(left, top); break
        case 9: link(bottom, top); break
        case 10: link(left, bottom); link(right, top); break
        case 11: link(right, top); break
        case 12: link(left, right); break
        case 13: link(bottom, right); break
        case 14: link(left, bottom); break
      }
    }
  }
  const rings: number[][] = []
  while (next.size) {
    const [start] = next.keys()
    const ring: number[] = []
    let id = start
    for (;;) {
      const step = next.get(id)
      if (!step) break
      next.delete(id)
      // pixel centres are half a pixel in
      ring.push((step.point[0] + 0.5) / w, (step.point[1] + 0.5) / h)
      id = step.to
      if (id === start) break
    }
    // what is opaque lies on one side: a hole runs the other way round
    if (ring.length >= 6 && ringArea(ring) < 0) rings.push(ring.map((v) => Math.min(1, Math.max(0, v))))
  }
  // specks are not what a picture is of
  const largest = rings.reduce((m, r) => Math.max(m, Math.abs(ringArea(r))), 0)
  return tidyRings(
    rings.filter((r) => Math.abs(ringArea(r)) > Math.max(largest * 0.002, 4 / (w * h))),
    options.most ?? 400,
  )
}

/** A ring's signed area: positive when the ring runs clockwise as seen, y down. */
export function ringArea(ring: readonly number[]): number {
  let sum = 0
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length
    sum += ring[i] * ring[j + 1] - ring[j] * ring[i + 1]
  }
  return sum / 2
}

/** Rings with the points that say nothing left out, loosened until there are no more than `most`. */
export function tidyRings(rings: OutlineRings, most: number): number[][] {
  for (let tolerance = 0.0008; ; tolerance *= 1.6) {
    const made = rings.map((r) => simplify(r, tolerance)).filter((r) => r.length >= 6)
    if (made.reduce((n, r) => n + r.length / 2, 0) <= most || tolerance > 0.1) return made.slice(0, Math.floor(most / 3)).map((r) => r.map((v) => Math.round(v * 1e5) / 1e5))
  }
}

/** Douglas–Peucker on a closed ring: cut at the two points farthest apart, so neither end is arbitrary. */
function simplify(ring: readonly number[], tolerance: number): number[] {
  const n = ring.length / 2
  if (n < 4) return [...ring]
  let far = 0
  let best = -1
  for (let i = 1; i < n; i++) {
    const d = (ring[i * 2] - ring[0]) ** 2 + (ring[i * 2 + 1] - ring[1]) ** 2
    if (d > best) [best, far] = [d, i]
  }
  const keep = new Uint8Array(n + 1)
  keep[0] = keep[far] = keep[n] = 1
  const stack = [[0, far], [far, n]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    const [ax, ay] = [ring[a * 2], ring[a * 2 + 1]]
    const [bx, by] = [ring[(b % n) * 2], ring[(b % n) * 2 + 1]]
    const length = Math.hypot(bx - ax, by - ay)
    let most = 0
    let at = -1
    for (let i = a + 1; i < b; i++) {
      const [px, py] = [ring[i * 2], ring[i * 2 + 1]]
      const d = length < 1e-9 ? Math.hypot(px - ax, py - ay) : Math.abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / length
      if (d > most) [most, at] = [d, i]
    }
    if (at < 0 || most <= tolerance) continue
    keep[at] = 1
    stack.push([a, at], [at, b])
  }
  const out: number[] = []
  for (let i = 0; i < n; i++) if (keep[i]) out.push(ring[i * 2], ring[i * 2 + 1])
  return out
}

/* ------------------------------ paths in the file ------------------------------ */

export interface ImagePath {
  name: string
  /** The one the file says it is to be cut out by. */
  clipping: boolean
  rings: number[][]
}

/** Points a curve is drawn with. */
const CURVE_STEPS = 10

/** The paths a JPEG carries: Photoshop's image resources, in its `APP13` segments. */
export function readImagePaths(bytes: Uint8Array): ImagePath[] {
  const data = photoshopResources(bytes)
  if (!data) return []
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const out: ImagePath[] = []
  let clipping = ''
  for (let i = 0; i + 12 <= data.length; ) {
    if (ascii(data, i, 4) !== '8BIM') break
    const id = v.getUint16(i + 4)
    const nameLength = data[i + 6]
    const name = latin(data, i + 7, nameLength)
    const start = i + 6 + ((nameLength + 2) & ~1)
    if (start + 4 > data.length) break
    const size = v.getUint32(start)
    const body = start + 4
    if (body + size > data.length) break
    if (id >= 2000 && id <= 2997) {
      const rings = pathRings(data.subarray(body, body + size))
      if (rings.length) out.push({ name: name || `Path ${id - 1999}`, clipping: false, rings })
    } else if (id === 2999) clipping = latin(data, body + 1, data[body])
    i = body + ((size + 1) & ~1)
  }
  return out.map((p) => ({ ...p, clipping: !!clipping && p.name === clipping }))
}

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n))
const latin = ascii

function photoshopResources(b: Uint8Array): Uint8Array | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null
  const parts: Uint8Array[] = []
  for (let i = 2; i + 4 <= b.length && b[i] === 0xff; ) {
    const marker = b[i + 1]
    if (marker === 0xff) {
      i++
      continue
    }
    if (marker === 0xda || marker === 0xd9) break
    const length = (b[i + 2] << 8) | b[i + 3]
    // a long list of resources goes on from one segment into the next
    if (marker === 0xed && ascii(b, i + 4, 13) === 'Photoshop 3.0') parts.push(b.subarray(i + 18, i + 2 + length))
    i += 2 + length
  }
  if (!parts.length) return null
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    all.set(p, at)
    at += p.length
  }
  return all
}

/** The closed subpaths of a path resource: records of 26 bytes, each point a fraction of the picture's height and width. */
function pathRings(b: Uint8Array): number[][] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  type Knot = { before: [number, number]; at: [number, number]; after: [number, number] }
  const subpaths: { closed: boolean; knots: Knot[] }[] = []
  const fixed = (i: number) => v.getInt32(i) / 0x1000000
  const point = (i: number): [number, number] => [fixed(i + 4), fixed(i)]
  for (let i = 0; i + 26 <= b.length; i += 26) {
    const kind = v.getUint16(i)
    if (kind === 0 || kind === 3) subpaths.push({ closed: kind === 0, knots: [] })
    else if (kind === 1 || kind === 2 || kind === 4 || kind === 5) subpaths[subpaths.length - 1]?.knots.push({ before: point(i + 2), at: point(i + 10), after: point(i + 18) })
  }
  return subpaths.flatMap(({ closed, knots }) => {
    if (!closed || knots.length < 2) return []
    const ring: number[] = []
    knots.forEach((k, i) => {
      const n = knots[(i + 1) % knots.length]
      const straight = k.after[0] === k.at[0] && k.after[1] === k.at[1] && n.before[0] === n.at[0] && n.before[1] === n.at[1]
      const steps = straight ? 1 : CURVE_STEPS
      for (let s = 0; s < steps; s++) {
        const t = s / steps
        const u = 1 - t
        const mix = (axis: 0 | 1) => u * u * u * k.at[axis] + 3 * u * u * t * k.after[axis] + 3 * u * t * t * n.before[axis] + t * t * t * n.at[axis]
        ring.push(mix(0), mix(1))
      }
    })
    return ring.length >= 6 ? [ring] : []
  })
}

/* ------------------------------ in a frame ------------------------------ */

/** A ring cut to a rectangle (Sutherland–Hodgman). */
export function clipRing(ring: readonly number[], x0: number, y0: number, x1: number, y1: number): number[] {
  let out = [...ring]
  const cut = (inside: (x: number, y: number) => boolean, cross: (ax: number, ay: number, bx: number, by: number) => [number, number]) => {
    const from = out
    out = []
    for (let i = 0; i < from.length; i += 2) {
      const p = (i + from.length - 2) % from.length
      const [ax, ay, bx, by] = [from[p], from[p + 1], from[i], from[i + 1]]
      const [a, b] = [inside(ax, ay), inside(bx, by)]
      if (a !== b) out.push(...cross(ax, ay, bx, by))
      if (b) out.push(bx, by)
    }
  }
  const atX = (x: number) => (ax: number, ay: number, bx: number, by: number): [number, number] => [x, ay + ((x - ax) * (by - ay)) / (bx - ax)]
  const atY = (y: number) => (ax: number, ay: number, bx: number, by: number): [number, number] => [ax + ((y - ay) * (bx - ax)) / (by - ay), y]
  cut((x) => x >= x0, atX(x0))
  cut((x) => x <= x1, atX(x1))
  cut((_, y) => y >= y0, atY(y0))
  cut((_, y) => y <= y1, atY(y1))
  return out
}

import { fitPoints } from './fit'
import { subpathFrom, type Anchor, type Subpath } from './path'
import type { Vec } from './vec'

/**
 * Image Trace — vectorising a placed image into editable paths (owner,
 * 2026-11-21: "andrebbe inserita la funzione di vettorializzazione
 * dell'immagine"), as Illustrator's Image Trace does.
 *
 * Four steps, each one a thing a person can reason about through the dialog:
 *
 * 1. **Colours.** The picture is reduced to a few colours: black and white by
 *    a threshold, a number of greys, or a number of colours (k-means over a
 *    sample of its pixels, seeded the same way every time, so the same image
 *    and settings always trace the same).
 * 2. **Stacked regions, no gaps.** The colours are ordered light to dark and
 *    each is traced as the region of every pixel *that dark or darker*. Each
 *    region holds the next one, they are drawn bottom to top, and every pixel
 *    ends up under its own colour — with no hairline gaps between neighbouring
 *    colours, which shapes traced side by side always have.
 * 3. **Outlines.** Each region's boundary is followed along the pixels' edges
 *    (holes run the other way round, so the shapes are drawn even-odd), specks
 *    smaller than the noise setting are dropped, and the staircase of pixel
 *    edges is read through the midpoints of its steps — a diagonal of pixels
 *    is a straight line, not a saw.
 * 4. **Curves.** The outline is fitted with Béziers (Schneider's fit, the
 *    Pencil's) no further than the path fidelity from it, with corners where it
 *    turns sharper than the corner setting.
 *
 * Pure: pixels in, subpaths in pixel space out. The caller places them.
 */

export type TraceMode = 'bw' | 'gray' | 'color'

export interface TraceOptions {
  mode: TraceMode
  /** Black and white: pixels darker than this (0–255) are black. */
  threshold: number
  /** Greys or colours: how many. */
  colors: number
  /** 0–100: how closely the curves follow the outline (100 = within a third of a pixel). */
  fidelity: number
  /** 0–100: how readily a turn becomes a corner (100 = every turn sharper than 40°). */
  corners: number
  /** Regions smaller than this many pixels (of the traced image) are dropped. */
  noise: number
  /** Leave the lightest colour out when it is white (as the vector editors' "Ignore white"). */
  ignoreWhite: boolean
  /** The longer side the picture is traced at, at most — a bigger one is scaled down first. */
  maxSide: number
}

export const DEFAULT_TRACE: TraceOptions = {
  mode: 'color',
  threshold: 128,
  colors: 6,
  fidelity: 60,
  corners: 60,
  noise: 8,
  ignoreWhite: false,
  maxSide: 1000,
}

/** The presets a person starts from, as the vector editors name theirs. */
export const TRACE_PRESETS: readonly { id: string; options: Partial<TraceOptions> }[] = [
  { id: 'blackWhite', options: { mode: 'bw', threshold: 128, ignoreWhite: true, fidelity: 60, corners: 60, noise: 8 } },
  { id: 'silhouette', options: { mode: 'bw', threshold: 200, ignoreWhite: true, fidelity: 45, corners: 50, noise: 25 } },
  { id: 'lineArt', options: { mode: 'bw', threshold: 160, ignoreWhite: true, fidelity: 80, corners: 75, noise: 3 } },
  { id: 'gray4', options: { mode: 'gray', colors: 4, ignoreWhite: false, fidelity: 55, corners: 55, noise: 10 } },
  { id: 'color6', options: { mode: 'color', colors: 6, ignoreWhite: false, fidelity: 60, corners: 60, noise: 8 } },
  { id: 'color16', options: { mode: 'color', colors: 16, ignoreWhite: false, fidelity: 75, corners: 60, noise: 4 } },
  { id: 'logo', options: { mode: 'color', colors: 4, ignoreWhite: true, fidelity: 70, corners: 80, noise: 12 } },
]

export interface TracedLayer {
  /** sRGB, 0–255. */
  color: [number, number, number]
  /** Closed subpaths, in the traced image's pixel space; drawn even-odd. */
  subpaths: Subpath[]
}

export interface TraceResult {
  /** Bottom to top. */
  layers: TracedLayer[]
  /** The traced image's size: the subpaths' space. */
  width: number
  height: number
  /** How many anchors, all told — what the dialog reports. */
  anchors: number
}

export interface TracePixels {
  width: number
  height: number
  /** Straight RGBA, 8 bits a channel. */
  data: Uint8ClampedArray | Uint8Array
}

const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b

/** The picture at most `maxSide` on its longer side, by averaging (alpha-weighted, so transparent pixels do not darken edges). */
export function downscale(src: TracePixels, maxSide: number): TracePixels {
  const longer = Math.max(src.width, src.height)
  if (longer <= maxSide) return src
  const s = maxSide / longer
  const w = Math.max(1, Math.round(src.width * s))
  const h = Math.max(1, Math.round(src.height * s))
  const out = new Uint8ClampedArray(w * h * 4)
  const fx = src.width / w
  const fy = src.height / h
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * fy)
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * fy))
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * fx)
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * fx))
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      let n = 0
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * src.width + xx) * 4
          const al = src.data[i + 3]
          r += src.data[i] * al
          g += src.data[i + 1] * al
          b += src.data[i + 2] * al
          a += al
          n++
        }
      }
      const o = (y * w + x) * 4
      if (a > 0) {
        out[o] = r / a
        out[o + 1] = g / a
        out[o + 2] = b / a
      }
      out[o + 3] = a / n
    }
  }
  return { width: w, height: h, data: out }
}

/** A small deterministic generator: the same image and settings trace the same. */
function random(seed: number): () => number {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return (s >>> 0) / 4294967296
  }
}

/** k-means over a sample of the opaque pixels; the palette, and each pixel's index (−1 where transparent). */
export function quantize(px: TracePixels, k: number): { palette: [number, number, number][]; index: Int16Array } {
  const n = px.width * px.height
  const index = new Int16Array(n).fill(-1)
  const opaque: number[] = []
  for (let i = 0; i < n; i++) if (px.data[i * 4 + 3] >= 128) opaque.push(i)
  if (!opaque.length) return { palette: [], index }
  const rand = random(0x9e3779b9 ^ n)
  const sample: number[] = []
  const step = Math.max(1, Math.floor(opaque.length / 20000))
  for (let i = 0; i < opaque.length; i += step) sample.push(opaque[i])
  const at = (p: number): [number, number, number] => [px.data[p * 4], px.data[p * 4 + 1], px.data[p * 4 + 2]]
  const d2 = (a: readonly number[], b: readonly number[]) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2
  // k-means++ seeding
  const centres: [number, number, number][] = [at(sample[Math.floor(rand() * sample.length)])]
  const dist = sample.map((p) => d2(at(p), centres[0]))
  while (centres.length < Math.min(k, sample.length)) {
    const total = dist.reduce((s, v) => s + v, 0)
    if (total <= 0) break
    let r = rand() * total
    let pick = 0
    for (; pick < dist.length - 1; pick++) {
      r -= dist[pick]
      if (r <= 0) break
    }
    const c = at(sample[pick])
    centres.push(c)
    for (let i = 0; i < sample.length; i++) dist[i] = Math.min(dist[i], d2(at(sample[i]), c))
  }
  const nearest = (c: readonly number[]) => {
    let best = 0
    let bestD = Infinity
    for (let j = 0; j < centres.length; j++) {
      const d = d2(c, centres[j])
      if (d < bestD) {
        bestD = d
        best = j
      }
    }
    return best
  }
  for (let iteration = 0; iteration < 10; iteration++) {
    const sums = centres.map(() => [0, 0, 0, 0])
    for (const p of sample) {
      const c = at(p)
      const j = nearest(c)
      sums[j][0] += c[0]
      sums[j][1] += c[1]
      sums[j][2] += c[2]
      sums[j][3]++
    }
    let moved = 0
    sums.forEach((s, j) => {
      if (!s[3]) return
      const next: [number, number, number] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]
      moved += d2(next, centres[j])
      centres[j] = next
    })
    if (moved < 1) break
  }
  for (const p of opaque) index[p] = nearest(at(p))
  return { palette: centres.map((c) => [Math.round(c[0]), Math.round(c[1]), Math.round(c[2])]), index }
}

/** Each opaque pixel's colour class, and the classes' colours: the mode's reduction of the picture. */
export function classify(px: TracePixels, options: Pick<TraceOptions, 'mode' | 'threshold' | 'colors'>): { palette: [number, number, number][]; index: Int16Array } {
  const n = px.width * px.height
  if (options.mode === 'color') return quantize(px, Math.max(2, Math.min(64, Math.round(options.colors))))
  const index = new Int16Array(n).fill(-1)
  if (options.mode === 'bw') {
    for (let i = 0; i < n; i++) {
      const o = i * 4
      if (px.data[o + 3] < 128) continue
      index[i] = luma(px.data[o], px.data[o + 1], px.data[o + 2]) < options.threshold ? 0 : 1
    }
    return { palette: [[0, 0, 0], [255, 255, 255]], index }
  }
  const levels = Math.max(2, Math.min(32, Math.round(options.colors)))
  const sums = Array.from({ length: levels }, () => [0, 0])
  for (let i = 0; i < n; i++) {
    const o = i * 4
    if (px.data[o + 3] < 128) continue
    const l = luma(px.data[o], px.data[o + 1], px.data[o + 2])
    const k = Math.min(levels - 1, Math.floor((l / 256) * levels))
    index[i] = k
    sums[k][0] += l
    sums[k][1]++
  }
  const palette = sums.map(([s, c], k): [number, number, number] => {
    const v = Math.round(c ? s / c : ((k + 0.5) * 256) / levels)
    return [v, v, v]
  })
  return { palette, index }
}

/**
 * The closed outlines of a binary mask, along the pixels' edges, as loops of
 * unit-edge midpoints. The inside is on the right of the walk (y down): outer
 * outlines run clockwise on screen, holes counter-clockwise. Where two inside
 * pixels touch only at a corner, the walk turns right — they stay two shapes.
 */
export function outlines(mask: Uint8Array, w: number, h: number, minArea: number): Vec[][] {
  return outlineLoops(mask, w, h, minArea).map((l) => l.mids)
}

/** {@link outlines}, with each unit edge's end vertex beside its midpoint: where a corner really is. */
export function outlineLoops(mask: Uint8Array, w: number, h: number, minArea: number): { mids: Vec[]; ends: Vec[] }[] {
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1
  // a directed edge per boundary side, keyed by its start vertex; directions 0 right, 1 down, 2 left, 3 up
  const W = w + 1
  const out = new Map<number, number[]>()
  const push = (vx: number, vy: number, dir: number) => {
    const key = vy * W + vx
    const list = out.get(key)
    if (list) list.push(dir)
    else out.set(key, [dir])
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!inside(x, y)) continue
      if (!inside(x, y - 1)) push(x, y, 0)
      if (!inside(x + 1, y)) push(x + 1, y, 1)
      if (!inside(x, y + 1)) push(x + 1, y + 1, 2)
      if (!inside(x - 1, y)) push(x, y + 1, 3)
    }
  }
  const DX = [1, 0, -1, 0]
  const DY = [0, 1, 0, -1]
  const loops: { mids: Vec[]; ends: Vec[] }[] = []
  for (const [startKey, startDirs] of out) {
    while (startDirs.length) {
      const first = startDirs.pop()!
      let vx = startKey % W
      let vy = Math.floor(startKey / W)
      let dir = first
      const pts: Vec[] = []
      const ends: Vec[] = []
      let area = 0
      for (let guard = 0; guard < 4 * (w + 2) * (h + 2); guard++) {
        const nx = vx + DX[dir]
        const ny = vy + DY[dir]
        pts.push({ x: (vx + nx) / 2, y: (vy + ny) / 2 })
        ends.push({ x: nx, y: ny })
        area += vx * ny - nx * vy
        vx = nx
        vy = ny
        const key = vy * W + vx
        // round to where it started: one loop (a loop never passes a vertex twice, turning right)
        if (key === startKey) break
        const dirs = out.get(key)
        if (!dirs || !dirs.length) break
        // turn right first, then straight, then left: corner-touching pixels stay apart
        const prefer = [(dir + 1) % 4, dir, (dir + 3) % 4]
        let next = -1
        for (const d of prefer) {
          const i = dirs.indexOf(d)
          if (i >= 0) {
            next = d
            dirs.splice(i, 1)
            break
          }
        }
        if (next < 0) break
        dir = next
      }
      if (Math.abs(area / 2) >= minArea && pts.length >= 4) loops.push({ mids: pts, ends })
    }
  }
  return loops
}

/** How many points either side a turn is measured over: a straight staircase repeats within it, a corner does not. */
const CORNER_WINDOW = 3

/** The turn at each point of a loop, degrees, measured over {@link CORNER_WINDOW} points either side. */
function turns(pts: readonly Vec[]): number[] {
  const n = pts.length
  const k = Math.max(1, Math.min(CORNER_WINDOW, Math.floor(n / 4)))
  return pts.map((p, i) => {
    const a = pts[(i - k + n) % n]
    const b = pts[(i + k) % n]
    const ux = p.x - a.x
    const uy = p.y - a.y
    const vx = b.x - p.x
    const vy = b.y - p.y
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy)
    if (!len) return 0
    return (Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / len))) * 180) / Math.PI
  })
}

/** Where a loop turns sharper than `cornerDegrees`: the sharpest point of each turn (the first, of a tie). */
function loopCorners(pts: readonly Vec[], cornerDegrees: number): number[] {
  const t = turns(pts)
  const n = pts.length
  const k = Math.max(1, Math.min(CORNER_WINDOW, Math.floor(n / 4)))
  const out: number[] = []
  for (let i = 0; i < n; i++) {
    if (t[i] < cornerDegrees) continue
    let best = true
    for (let j = 1; j <= k && best; j++) {
      if (t[(i - j + n) % n] >= t[i]) best = false
      if (t[(i + j) % n] > t[i]) best = false
    }
    if (best) out.push(i)
  }
  return out
}

/** One pass of [1 2 1] smoothing over a run, its two ends kept where they are. */
function smoothRun(pts: readonly Vec[]): Vec[] {
  if (pts.length < 5) return [...pts]
  return pts.map((p, i) => (i === 0 || i === pts.length - 1 ? p : { x: (pts[i - 1].x + 2 * p.x + pts[i + 1].x) / 4, y: (pts[i - 1].y + 2 * p.y + pts[i + 1].y) / 4 }))
}

/** One pass of [1 2 1] smoothing round a whole loop. */
function smoothLoop(pts: readonly Vec[]): Vec[] {
  const n = pts.length
  if (n < 8) return [...pts]
  return pts.map((p, i) => {
    const a = pts[(i + n - 1) % n]
    const b = pts[(i + 1) % n]
    return { x: (a.x + 2 * p.x + b.x) / 4, y: (a.y + 2 * p.y + b.y) / 4 }
  })
}

/**
 * A loop of unit-edge midpoints (with each edge's end vertex) as a closed
 * Bézier subpath within `tolerance`. Corners are found on the raw outline and
 * put on the pixels' own corner; the runs between them are smoothed and
 * fitted on their own, so a corner is never rounded and a curve never kinked.
 */
export function fitLoop(loop: readonly Vec[], tolerance: number, cornerDegrees: number, ends?: readonly Vec[]): Subpath | null {
  const n = loop.length
  if (n < 3) return null
  const corners = loopCorners(loop, cornerDegrees)
  if (!corners.length) {
    const pts = smoothLoop(loop)
    const anchors = fitPoints([...pts, pts[0]], tolerance, { closed: true, cornerDegrees: 179 })
    return anchors.length >= 2 ? subpathFrom(anchors, true) : null
  }
  const at = (i: number): Vec => (ends ? ends[i] : loop[i])
  const anchors: Anchor[] = []
  for (let c = 0; c < corners.length; c++) {
    const from = corners[c]
    const to = corners[(c + 1) % corners.length]
    const run: Vec[] = [at(from)]
    for (let i = (from + 1) % n; i !== to; i = (i + 1) % n) run.push(loop[i])
    run.push(at(to))
    const fitted = fitPoints(smoothRun(run), tolerance, { cornerDegrees: 179 })
    if (fitted.length < 2) continue
    if (anchors.length) {
      // the corner between two runs: this run's first anchor is the last one's end
      const joint = anchors[anchors.length - 1]
      joint.outX = fitted[0].outX
      joint.outY = fitted[0].outY
      joint.kind = 'c'
      anchors.push(...fitted.slice(1))
    } else anchors.push(...fitted)
  }
  if (anchors.length < 3) return null
  // round to the first corner: the last anchor is the first one again
  const first = anchors[0]
  const last = anchors.pop()!
  first.inX = last.inX
  first.inY = last.inY
  first.kind = 'c'
  return subpathFrom(anchors, true)
}

/** Trace a picture: its stacked colour regions as closed Bézier subpaths, bottom to top. */
export function traceImage(source: TracePixels, opts: Partial<TraceOptions> = {}): TraceResult {
  const options = { ...DEFAULT_TRACE, ...opts }
  const px = downscale(source, Math.max(64, options.maxSide))
  const { width: w, height: h } = px
  const { palette, index } = classify(px, options)
  // light to dark: each region holds every pixel that dark or darker
  const order = palette.map((c, i) => ({ i, l: luma(c[0], c[1], c[2]) })).sort((a, b) => b.l - a.l)
  const rank = new Int16Array(palette.length)
  order.forEach((o, r) => (rank[o.i] = r))
  const tolerance = 2.5 - (Math.max(0, Math.min(100, options.fidelity)) / 100) * (2.5 - 0.33)
  // a pixel-perfect right angle measures about 79° over the window: the default (60) keeps it a corner
  const cornerDegrees = 120 - (Math.max(0, Math.min(100, options.corners)) / 100) * (120 - 40)
  const minArea = Math.max(0.5, options.noise)
  const layers: TracedLayer[] = []
  let anchors = 0
  const mask = new Uint8Array(w * h)
  for (let r = 0; r < order.length; r++) {
    const colour = palette[order[r].i]
    // the lightest, white, left out: what is not traced is the paper
    if (r === 0 && options.ignoreWhite && luma(colour[0], colour[1], colour[2]) > 235) continue
    let any = false
    for (let p = 0; p < w * h; p++) {
      const k = index[p]
      const on = k >= 0 && rank[k] >= r ? 1 : 0
      mask[p] = on
      if (on) any = true
    }
    if (!any) continue
    const subpaths: Subpath[] = []
    for (const loop of outlineLoops(mask, w, h, minArea)) {
      const sp = fitLoop(loop.mids, tolerance, cornerDegrees, loop.ends)
      if (sp) {
        subpaths.push(sp)
        anchors += sp.kinds.length
      }
    }
    if (subpaths.length) layers.push({ color: colour, subpaths })
  }
  return { layers, width: w, height: h, anchors }
}

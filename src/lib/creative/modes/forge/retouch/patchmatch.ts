/**
 * Content-aware fill (28.7): patch-based synthesis of a hole from what is
 * around it.
 *
 * The method is Wexler, Shechtman and Irani's (2007) with Barnes et al.'s
 * PatchMatch (2009) for the search: find, for every patch that touches the
 * hole, the most similar patch in the sampling area (the nearest-neighbour
 * field); then make each hole pixel the weighted mean of what those patches
 * say it should be (the vote); repeat, so the hole converges to something
 * every one of its patches has seen elsewhere. It is done coarse to fine —
 * at the coarsest level the hole is a few pixels across, so structure is
 * decided there, and each finer level only refines texture starting from the
 * coarser answer.
 *
 * Plain functions over arrays, so the same code runs in the worker
 * (`fill.worker.ts`) and in a test. It reports progress and checks for
 * cancellation between passes. Deterministic for a given seed.
 */

export interface FillInput {
  width: number
  height: number
  /** Straight working-space RGBA, row by row; hole pixels are ignored. */
  pixels: Float32Array
  /** 1 where to fill. */
  hole: Uint8Array
  /** 1 where content may be taken from — the sampling area, never inside the hole. */
  valid: Uint8Array
  seed?: number
}

export interface FillOptions {
  /** Patch side, odd; 7 by default. */
  patch?: number
  onProgress?: (fraction: number) => void
  shouldStop?: () => boolean
}

export class FillCancelled extends Error {
  constructor() {
    super('content-aware fill cancelled')
    this.name = 'AbortError'
  }
}

interface Level {
  w: number
  h: number
  img: Float32Array
  hole: Uint8Array
  valid: Uint8Array
}

function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function downsample(l: Level): Level {
  const w = Math.ceil(l.w / 2)
  const h = Math.ceil(l.h / 2)
  const img = new Float32Array(w * h * 4)
  const hole = new Uint8Array(w * h)
  const valid = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let n = 0
      let anyHole = false
      let allValid = true
      const acc = [0, 0, 0, 0]
      for (let k = 0; k < 4; k++) {
        const fx = x * 2 + (k & 1)
        const fy = y * 2 + (k >> 1)
        if (fx >= l.w || fy >= l.h) continue
        const p = fy * l.w + fx
        if (l.hole[p]) anyHole = true
        if (!l.valid[p]) allValid = false
        if (l.hole[p]) continue
        n++
        for (let c = 0; c < 4; c++) acc[c] += l.img[p * 4 + c]
      }
      const q = y * w + x
      hole[q] = anyHole ? 1 : 0
      valid[q] = allValid && !anyHole ? 1 : 0
      if (n) for (let c = 0; c < 4; c++) img[q * 4 + c] = acc[c] / n
    }
  }
  return { w, h, img, hole, valid }
}

/** Fill the hole from its edge inwards, each pixel the mean of its known neighbours: the coarsest start. */
function onionPeel(l: Level): void {
  const { w, h, img } = l
  const known = new Uint8Array(w * h)
  let left = 0
  for (let p = 0; p < w * h; p++) {
    if (l.hole[p]) left++
    else known[p] = 1
  }
  while (left > 0) {
    const ring: number[] = []
    for (let p = 0; p < w * h; p++) {
      if (known[p]) continue
      const x = p % w
      const y = (p / w) | 0
      const acc = [0, 0, 0, 0]
      let n = 0
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx
          const yy = y + dy
          if ((!dx && !dy) || xx < 0 || yy < 0 || xx >= w || yy >= h) continue
          const q = yy * w + xx
          if (!known[q]) continue
          n++
          for (let c = 0; c < 4; c++) acc[c] += img[q * 4 + c]
        }
      }
      if (n) {
        for (let c = 0; c < 4; c++) img[p * 4 + c] = acc[c] / n
        ring.push(p)
      }
    }
    if (!ring.length) break
    for (const p of ring) known[p] = 1
    left -= ring.length
  }
}

/**
 * Fill the hole. Returns the whole region's pixels, the hole filled and
 * everything else as given.
 */
export function contentAwareFill(input: FillInput, options: FillOptions = {}): Float32Array {
  const patch = Math.max(3, (options.patch ?? 7) | 1)
  const r = patch >> 1
  const random = rng(input.seed ?? 1)
  const stop = () => {
    if (options.shouldStop?.()) throw new FillCancelled()
  }
  const holeCount = input.hole.reduce((s, v) => s + v, 0)
  const result = new Float32Array(input.pixels)
  if (!holeCount) {
    options.onProgress?.(1)
    return result
  }
  const levels: Level[] = [{ w: input.width, h: input.height, img: new Float32Array(input.pixels), hole: input.hole, valid: input.valid }]
  for (;;) {
    const l = levels[levels.length - 1]
    let holes = 0
    for (let p = 0; p < l.w * l.h; p++) holes += l.hole[p]
    if (levels.length >= 7 || Math.min(l.w, l.h) < 4 * patch || holes < patch * patch) break
    levels.push(downsample(l))
  }
  // the work, to report progress by: iterations × patches per level
  const iterationsAt = (i: number) => (i === levels.length - 1 ? 8 : i === 0 ? 3 : 4)
  const targetsAt = (l: Level) => {
    const t: number[] = []
    for (let y = r; y < l.h - r; y++) {
      for (let x = r; x < l.w - r; x++) {
        let touches = false
        for (let dy = -r; dy <= r && !touches; dy++) for (let dx = -r; dx <= r && !touches; dx++) if (l.hole[(y + dy) * l.w + x + dx]) touches = true
        if (touches) t.push(y * l.w + x)
      }
    }
    return t
  }
  const targets = levels.map(targetsAt)
  let total = 0
  levels.forEach((_, i) => (total += iterationsAt(i) * Math.max(1, targets[i].length)))
  let done = 0

  let prev: { l: Level; nnx: Int32Array; nny: Int32Array } | null = null
  for (let li = levels.length - 1; li >= 0; li--) {
    const l = levels[li]
    const { w, h, img, hole } = l
    if (li === levels.length - 1) onionPeel(l)
    else if (prev) {
      // the coarser answer, as the start here
      for (let p = 0; p < w * h; p++) {
        if (!hole[p]) continue
        const x = p % w
        const y = (p / w) | 0
        const q = Math.min(prev.l.h - 1, y >> 1) * prev.l.w + Math.min(prev.l.w - 1, x >> 1)
        for (let c = 0; c < 4; c++) img[p * 4 + c] = prev.l.img[q * 4 + c]
      }
    }
    // where a source patch may sit: wholly inside the sampling area
    const ok = new Uint8Array(w * h)
    const sources: number[] = []
    for (let y = r; y < h - r; y++) {
      for (let x = r; x < w - r; x++) {
        let all = true
        for (let dy = -r; dy <= r && all; dy++) for (let dx = -r; dx <= r && all; dx++) if (!l.valid[(y + dy) * w + x + dx]) all = false
        if (all) {
          ok[y * w + x] = 1
          sources.push(y * w + x)
        }
      }
    }
    const T = targets[li]
    if (!sources.length || !T.length) {
      prev = null
      continue
    }
    const nnx = new Int32Array(w * h).fill(-1)
    const nny = new Int32Array(w * h).fill(-1)
    const nnd = new Float32Array(w * h).fill(Infinity)
    const dist = (p: number, qx: number, qy: number, limit: number) => {
      const px = p % w
      const py = (p / w) | 0
      let d = 0
      for (let dy = -r; dy <= r; dy++) {
        const a0 = ((py + dy) * w + px - r) * 4
        const b0 = ((qy + dy) * w + qx - r) * 4
        for (let k = 0; k < patch * 4; k += 4) {
          const e0 = img[a0 + k] - img[b0 + k]
          const e1 = img[a0 + k + 1] - img[b0 + k + 1]
          const e2 = img[a0 + k + 2] - img[b0 + k + 2]
          d += e0 * e0 + e1 * e1 + e2 * e2
        }
        if (d >= limit) return d
      }
      return d
    }
    const tryMatch = (p: number, qx: number, qy: number) => {
      if (qx < r || qy < r || qx >= w - r || qy >= h - r || !ok[qy * w + qx]) return
      const d = dist(p, qx, qy, nnd[p])
      if (d < nnd[p]) {
        nnd[p] = d
        nnx[p] = qx
        nny[p] = qy
      }
    }
    // a start for the field: the coarser field doubled, else chance
    for (const p of T) {
      const x = p % w
      const y = (p / w) | 0
      if (prev) {
        const c = Math.min(prev.l.h - 1, y >> 1) * prev.l.w + Math.min(prev.l.w - 1, x >> 1)
        if (prev.nnx[c] >= 0) tryMatch(p, prev.nnx[c] * 2 + (x & 1), prev.nny[c] * 2 + (y & 1))
      }
      if (nnx[p] < 0) {
        const s = sources[Math.floor(random() * sources.length)]
        tryMatch(p, s % w, (s / w) | 0)
      }
    }
    const maxRadius = Math.max(w, h)
    const iterations = iterationsAt(li)
    for (let it = 0; it < iterations; it++) {
      // E: PatchMatch — propagate from the neighbours already visited, then search at shrinking radii
      const forward = it % 2 === 0
      const order = forward ? T : [...T].reverse()
      const step = forward ? 1 : -1
      let count = 0
      for (const p of order) {
        if ((++count & 4095) === 0) stop()
        const x = p % w
        const y = (p / w) | 0
        if (x - step >= 0 && x - step < w && nnx[p - step] >= 0) tryMatch(p, nnx[p - step] + step, nny[p - step])
        if (y - step >= 0 && y - step < h && nnx[p - step * w] >= 0) tryMatch(p, nnx[p - step * w], nny[p - step * w] + step)
        for (let rad = maxRadius; rad >= 1; rad >>= 1) {
          if (nnx[p] < 0) break
          tryMatch(p, nnx[p] + Math.round((random() * 2 - 1) * rad), nny[p] + Math.round((random() * 2 - 1) * rad))
        }
      }
      // M: each hole pixel the weighted vote of the patches over it
      const ds = T.map((p) => nnd[p]).filter(Number.isFinite).sort((a, b) => a - b)
      const sigma2 = Math.max(1e-6, ds[Math.floor(ds.length * 0.75)] ?? 1)
      const acc = new Float32Array(w * h * 4)
      const wsum = new Float32Array(w * h)
      for (const p of T) {
        if (nnx[p] < 0) continue
        const wt = Math.exp(-nnd[p] / (2 * sigma2))
        const px = p % w
        const py = (p / w) | 0
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            const t = (py + dy) * w + px + dx
            if (!hole[t]) continue
            const s = ((nny[p] + dy) * w + nnx[p] + dx) * 4
            acc[t * 4] += img[s] * wt
            acc[t * 4 + 1] += img[s + 1] * wt
            acc[t * 4 + 2] += img[s + 2] * wt
            acc[t * 4 + 3] += img[s + 3] * wt
            wsum[t] += wt
          }
        }
      }
      for (let t = 0; t < w * h; t++) {
        if (!hole[t] || wsum[t] <= 0) continue
        for (let c = 0; c < 4; c++) img[t * 4 + c] = acc[t * 4 + c] / wsum[t]
      }
      // the field's distances were measured against the old hole: measure again
      for (const p of T) if (nnx[p] >= 0) nnd[p] = dist(p, nnx[p], nny[p], Infinity)
      done += T.length
      options.onProgress?.(Math.min(0.999, done / total))
      stop()
    }
    prev = { l, nnx, nny }
  }
  const finest = levels[0]
  for (let p = 0; p < finest.w * finest.h; p++) if (input.hole[p]) for (let c = 0; c < 4; c++) result[p * 4 + c] = finest.img[p * 4 + c]
  options.onProgress?.(1)
  return result
}

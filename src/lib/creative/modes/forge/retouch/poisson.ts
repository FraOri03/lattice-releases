import { gaussianBlur } from '../raster/blur'

/**
 * Healing (28.7): gradient-domain blending.
 *
 * A healed area keeps the *texture* of what it was cloned from and takes the
 * *tone and colour* of where it lands. In the gradient domain that is a
 * Poisson problem: find f inside the area whose gradients are the source's,
 * and which equals the destination on the area's edge (Pérez et al. 2003;
 * Georgiev's healing brush, 2004). Written as f = source + c, the correction
 * c is the **membrane**: the smoothest function that equals destination −
 * source on the edge, ∇²c = 0 inside. A smooth correction changes tone and
 * colour, never texture — which is why a healed patch shows no seam and no
 * smudge.
 *
 * The membrane is solved coarse to fine: the area at half resolution, and
 * half again, down to a few pixels, solved there to convergence; each level
 * starts from the coarser answer and needs only a handful of over-relaxed
 * Gauss–Seidel sweeps. Plain relaxation at full resolution would need
 * thousands of sweeps for a large area, as a correction diffuses one pixel
 * per sweep.
 */

/**
 * Solve ∇²c = 0 where `inside` is set, with c = `value` wherever it is not
 * (Dirichlet). Neighbours beyond the array are ignored (Neumann): an area
 * at the canvas's edge is held only by the edge it has.
 */
export function membrane(value: Float32Array, inside: Uint8Array, w: number, h: number, channels: number): Float32Array {
  const out = new Float32Array(value)
  for (let p = 0; p < w * h; p++) if (inside[p]) for (let c = 0; c < channels; c++) out[p * channels + c] = 0
  solveLevel(out, inside, w, h, channels, 0)
  return out
}

function solveLevel(f: Float32Array, inside: Uint8Array, w: number, h: number, ch: number, depth: number): void {
  let unknowns = 0
  for (let p = 0; p < w * h; p++) if (inside[p]) unknowns++
  if (!unknowns) return
  const small = w <= 8 || h <= 8 || depth > 12
  if (!small) {
    // the coarser problem: a coarse pixel is known if any of its four is (their mean), unknown only if all are
    const cw = Math.ceil(w / 2)
    const chh = Math.ceil(h / 2)
    const cf = new Float32Array(cw * chh * ch)
    const cin = new Uint8Array(cw * chh)
    for (let y = 0; y < chh; y++) {
      for (let x = 0; x < cw; x++) {
        let known = 0
        let total = 0
        const acc = new Float32Array(ch)
        for (let k = 0; k < 4; k++) {
          const fx = x * 2 + (k & 1)
          const fy = y * 2 + (k >> 1)
          if (fx >= w || fy >= h) continue
          total++
          const p = fy * w + fx
          if (inside[p]) continue
          known++
          for (let c = 0; c < ch; c++) acc[c] += f[p * ch + c]
        }
        const q = y * cw + x
        if (known && total) for (let c = 0; c < ch; c++) cf[q * ch + c] = acc[c] / known
        else cin[q] = 1
      }
    }
    solveLevel(cf, cin, cw, chh, ch, depth + 1)
    // start from the coarse answer, bilinearly
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x
        if (!inside[p]) continue
        const gx = Math.min(cw - 1, Math.max(0, (x - 0.5) / 2))
        const gy = Math.min(chh - 1, Math.max(0, (y - 0.5) / 2))
        const x0 = Math.floor(gx)
        const y0 = Math.floor(gy)
        const x1 = Math.min(cw - 1, x0 + 1)
        const y1 = Math.min(chh - 1, y0 + 1)
        const ax = gx - x0
        const ay = gy - y0
        for (let c = 0; c < ch; c++) {
          const a = cf[(y0 * cw + x0) * ch + c] * (1 - ax) + cf[(y0 * cw + x1) * ch + c] * ax
          const b = cf[(y1 * cw + x0) * ch + c] * (1 - ax) + cf[(y1 * cw + x1) * ch + c] * ax
          f[p * ch + c] = a * (1 - ay) + b * ay
        }
      }
    }
  }
  // over-relaxed Gauss–Seidel: to convergence at the coarsest level, a few dozen sweeps above it
  // (the coarser answer leaves mostly short-range error, which a sweep removes quickly)
  const sweeps = small ? 4000 : 80
  const omega = small ? 1.85 : 1.7
  // each unknown's neighbours, worked out once rather than every sweep (offsets into `f`, −1 beyond the edge)
  const idx: number[] = []
  for (let p = 0; p < w * h; p++) if (inside[p]) idx.push(p)
  const m = idx.length
  const nb = new Int32Array(m * 4)
  const inv = new Float32Array(m)
  for (let k = 0; k < m; k++) {
    const p = idx[k]
    const x = p % w
    const y = (p / w) | 0
    nb[k * 4] = x > 0 ? (p - 1) * ch : -1
    nb[k * 4 + 1] = x < w - 1 ? (p + 1) * ch : -1
    nb[k * 4 + 2] = y > 0 ? (p - w) * ch : -1
    nb[k * 4 + 3] = y < h - 1 ? (p + w) * ch : -1
    let n = 0
    for (let j = 0; j < 4; j++) if (nb[k * 4 + j] >= 0) n++
    inv[k] = n ? 1 / n : 0
  }
  // a twenty-thousandth of the range: a hundredth of an 8-bit level
  const tolerance = 5e-5
  for (let s = 0; s < sweeps; s++) {
    let change = 0
    for (let k = 0; k < m; k++) {
      const n = inv[k]
      if (!n) continue
      const base = idx[k] * ch
      const a = nb[k * 4]
      const b = nb[k * 4 + 1]
      const c0 = nb[k * 4 + 2]
      const d = nb[k * 4 + 3]
      for (let c = 0; c < ch; c++) {
        let sum = 0
        if (a >= 0) sum += f[a + c]
        if (b >= 0) sum += f[b + c]
        if (c0 >= 0) sum += f[c0 + c]
        if (d >= 0) sum += f[d + c]
        const i = base + c
        const delta = omega * (sum * n - f[i])
        f[i] += delta
        const ad = delta < 0 ? -delta : delta
        if (ad > change) change = ad
      }
    }
    if (change < tolerance) break
  }
}

export interface HealInput {
  /** What is there now: straight working-space RGBA, `w × h`. */
  dest: Float32Array
  /** What is cloned in, at the same pixels. */
  src: Float32Array
  /** How much each pixel is healed, 0..1 — the stroke or the selection. */
  coverage: Float32Array
  w: number
  h: number
  /**
   * 1..7: how wide the band is where the healed texture fades into the
   * surrounding one. Low for grain and fine detail, high for smooth surfaces.
   */
  diffusion: number
}

/**
 * The healed colours: source texture, destination tone. Returned as the
 * colour each pixel should *become where the coverage is full*, so a caller
 * that composites it by the coverage gets `dest + (healed − dest) × fade`.
 */
export function heal(input: HealInput): Float32Array {
  const { dest, src, coverage, w, h } = input
  const n = w * h
  const inside = new Uint8Array(n)
  // alpha is corrected only when source and destination differ in it: a photograph's never do
  let alphaDiffers = false
  for (let p = 0; p < n; p++) {
    if (coverage[p] > 0) inside[p] = 1
    if (dest[p * 4 + 3] !== src[p * 4 + 3]) alphaDiffers = true
  }
  const ch = alphaDiffers ? 4 : 3
  const diff = new Float32Array(n * ch)
  for (let p = 0; p < n; p++) for (let c = 0; c < ch; c++) diff[p * ch + c] = dest[p * 4 + c] - src[p * 4 + c]
  const solved = membrane(diff, inside, w, h, ch)
  const corr = new Float32Array(n * 4)
  for (let p = 0; p < n; p++) for (let c = 0; c < ch; c++) corr[p * 4 + c] = solved[p * ch + c]
  // the texture's fade at the edge: the coverage, softened by the diffusion
  const sigma = Math.max(0, (input.diffusion - 1) * 0.75)
  const fade = sigma > 0 ? gaussianBlur(coverage, w, h, 1, sigma) : coverage
  const out = new Float32Array(dest)
  for (let p = 0; p < n; p++) {
    const cov = coverage[p]
    if (cov <= 0) continue
    const k = Math.min(1, fade[p] / cov)
    for (let c = 0; c < 4; c++) {
      const i = p * 4 + c
      const healed = Math.min(1, Math.max(0, src[i] + corr[i]))
      out[i] = dest[i] + (healed - dest[i]) * k
    }
  }
  return out
}

/**
 * Red eye (28.7): a flash's reflection off the retina, found and darkened.
 *
 * Within the area clicked or dragged, a pixel is "red" when red dominates
 * both other channels by a margin. The pupil is the red region connected to
 * the reddest pixel near the middle — not every red thing in the box, so a
 * red lip or a red shirt nearby is left alone — with its holes filled (the
 * catchlight, a white glint, sits inside it and must not leave a red ring)
 * and grown by the pupil size. Red is then replaced by the mean of green and
 * blue, which keeps the iris's own shading, and the result darkened, with a
 * soft edge so no outline shows.
 */

export interface RedEyeOptions {
  /** 0..1: how much the found pupil is grown before it is corrected. */
  pupil: number
  /** 0..1: how much darker the corrected pupil is. */
  darken: number
}

function redness(r: number, g: number, b: number): number {
  const m = Math.max(g, b)
  return r > 0.08 ? (r - m) / r : 0
}

/** The pupil's coverage in a region of straight RGBA, 0..1 (empty when there is no red eye). */
export function redEyeMask(pixels: Float32Array, w: number, h: number, options: Pick<RedEyeOptions, 'pupil'>): Float32Array {
  const n = w * h
  const red = new Uint8Array(n)
  for (let p = 0; p < n; p++) {
    const i = p * 4
    if (pixels[i + 3] > 0.5 && redness(pixels[i], pixels[i + 1], pixels[i + 2]) > 0.4) red[p] = 1
  }
  // the seed: the reddest pixel in the middle half
  let seed = -1
  let best = 0
  for (let y = Math.floor(h / 4); y < Math.ceil((3 * h) / 4); y++) {
    for (let x = Math.floor(w / 4); x < Math.ceil((3 * w) / 4); x++) {
      const p = y * w + x
      if (!red[p]) continue
      const v = redness(pixels[p * 4], pixels[p * 4 + 1], pixels[p * 4 + 2])
      if (v > best) {
        best = v
        seed = p
      }
    }
  }
  const mask = new Float32Array(n)
  if (seed < 0) return mask
  // the connected red region
  const region = new Uint8Array(n)
  const stack = [seed]
  region[seed] = 1
  while (stack.length) {
    const p = stack.pop() as number
    const x = p % w
    const y = (p / w) | 0
    for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
      if (q >= 0 && red[q] && !region[q]) {
        region[q] = 1
        stack.push(q)
      }
    }
  }
  // holes filled: whatever the border cannot reach without crossing the region
  const outside = new Uint8Array(n)
  const edge: number[] = []
  for (let x = 0; x < w; x++) edge.push(x, (h - 1) * w + x)
  for (let y = 0; y < h; y++) edge.push(y * w, y * w + w - 1)
  for (const p of edge) {
    if (region[p] || outside[p]) continue
    outside[p] = 1
    const s = [p]
    while (s.length) {
      const q = s.pop() as number
      const x = q % w
      const y = (q / w) | 0
      for (const r of [x > 0 ? q - 1 : -1, x < w - 1 ? q + 1 : -1, y > 0 ? q - w : -1, y < h - 1 ? q + w : -1]) {
        if (r >= 0 && !region[r] && !outside[r]) {
          outside[r] = 1
          s.push(r)
        }
      }
    }
  }
  // grown by the pupil size, then a one-pixel soft edge
  let size = 0
  for (let p = 0; p < n; p++) if (!outside[p]) size++
  const grow = Math.round(Math.sqrt(size / Math.PI) * 0.35 * options.pupil)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let d = Infinity
      for (let dy = -grow - 1; dy <= grow + 1; dy++) {
        for (let dx = -grow - 1; dx <= grow + 1; dx++) {
          const xx = x + dx
          const yy = y + dy
          if (xx < 0 || yy < 0 || xx >= w || yy >= h || outside[yy * w + xx]) continue
          d = Math.min(d, Math.hypot(dx, dy))
        }
      }
      mask[y * w + x] = d <= grow ? 1 : d <= grow + 1 ? grow + 1 - d : 0
    }
  }
  return mask
}

/** The corrected colours where the mask says, straight RGBA: red replaced, then darkened. */
export function fixRedEye(pixels: Float32Array, mask: Float32Array, options: Pick<RedEyeOptions, 'darken'>): Float32Array {
  const out = new Float32Array(pixels)
  const keep = 1 - options.darken * 0.75
  for (let p = 0; p < mask.length; p++) {
    const m = mask[p]
    if (m <= 0) continue
    const i = p * 4
    const r = pixels[i]
    const g = pixels[i + 1]
    const b = pixels[i + 2]
    const nr = ((g + b) / 2) * keep
    const ng = g * keep
    const nb = b * keep
    out[i] = r + (nr - r) * m
    out[i + 1] = g + (ng - g) * m
    out[i + 2] = b + (nb - b) * m
  }
  return out
}

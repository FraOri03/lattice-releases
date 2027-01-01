/**
 * Gaussian blur (28.7's healing and frequency separation; 28.9's filters).
 *
 * Separable, on floats, any number of interleaved channels; edges extend the
 * last pixel, so a blur does not darken towards the border. Below σ = 3 the
 * kernel is exact; above, three box passes (Kovesi's widths) approximate it to
 * within a few percent at a cost that does not grow with the radius — a σ of
 * 40 costs what a σ of 4 does. Callers blur premultiplied colour, so
 * transparency does not bleed dark edges into what it touches.
 *
 * Written for speed in plain JavaScript: running sums for the boxes, both
 * passes walking memory row by row (the vertical one keeps a running sum per
 * column), no closures in the inner loops — a 318 × 318 RGBA region blurs in
 * a few milliseconds instead of hundreds.
 */

function exactKernel(sigma: number): Float32Array {
  const r = Math.max(1, Math.ceil(sigma * 3))
  const k = new Float32Array(2 * r + 1)
  let sum = 0
  for (let i = -r; i <= r; i++) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma))
    k[i + r] = v
    sum += v
  }
  for (let i = 0; i < k.length; i++) k[i] /= sum
  return k
}

function convolveRows(src: Float32Array, dst: Float32Array, w: number, h: number, ch: number, k: Float32Array): void {
  const r = (k.length - 1) >> 1
  const rowLen = w * ch
  for (let y = 0; y < h; y++) {
    const row = y * rowLen
    for (let x = 0; x < w; x++) {
      const o = row + x * ch
      for (let c = 0; c < ch; c++) {
        let acc = 0
        for (let j = -r; j <= r; j++) {
          let xx = x + j
          if (xx < 0) xx = 0
          else if (xx >= w) xx = w - 1
          acc += src[row + xx * ch + c] * k[j + r]
        }
        dst[o + c] = acc
      }
    }
  }
}

function convolveColumns(src: Float32Array, dst: Float32Array, w: number, h: number, ch: number, k: Float32Array): void {
  const r = (k.length - 1) >> 1
  const rowLen = w * ch
  for (let y = 0; y < h; y++) {
    const out = y * rowLen
    for (let i = 0; i < rowLen; i++) dst[out + i] = 0
    for (let j = -r; j <= r; j++) {
      let yy = y + j
      if (yy < 0) yy = 0
      else if (yy >= h) yy = h - 1
      const wt = k[j + r]
      const row = yy * rowLen
      for (let i = 0; i < rowLen; i++) dst[out + i] += src[row + i] * wt
    }
  }
}

/** Box widths whose three passes approximate a Gaussian of σ (Kovesi). */
export function boxWidths(sigma: number, passes = 3): number[] {
  const ideal = Math.sqrt((12 * sigma * sigma) / passes + 1)
  let wl = Math.floor(ideal)
  if (wl % 2 === 0) wl--
  const wu = wl + 2
  const m = Math.round((12 * sigma * sigma - passes * wl * wl - 4 * passes * wl - 3 * passes) / (-4 * wl - 4))
  return Array.from({ length: passes }, (_, i) => (i < m ? wl : wu))
}

function boxRows(src: Float32Array, dst: Float32Array, w: number, h: number, ch: number, width: number): void {
  const r = (width - 1) >> 1
  const inv = 1 / (2 * r + 1)
  const rowLen = w * ch
  for (let y = 0; y < h; y++) {
    const row = y * rowLen
    for (let c = 0; c < ch; c++) {
      // the window over x = −r..r, the edge extended
      let acc = 0
      for (let j = -r; j <= r; j++) {
        const xx = j < 0 ? 0 : j >= w ? w - 1 : j
        acc += src[row + xx * ch + c]
      }
      for (let x = 0; x < w; x++) {
        dst[row + x * ch + c] = acc * inv
        const add = x + r + 1 >= w ? w - 1 : x + r + 1
        const sub = x - r < 0 ? 0 : x - r
        acc += src[row + add * ch + c] - src[row + sub * ch + c]
      }
    }
  }
}

function boxColumns(src: Float32Array, dst: Float32Array, w: number, h: number, ch: number, width: number, acc: Float64Array): void {
  const r = (width - 1) >> 1
  const inv = 1 / (2 * r + 1)
  const rowLen = w * ch
  acc.fill(0)
  for (let j = -r; j <= r; j++) {
    const yy = j < 0 ? 0 : j >= h ? h - 1 : j
    const row = yy * rowLen
    for (let i = 0; i < rowLen; i++) acc[i] += src[row + i]
  }
  for (let y = 0; y < h; y++) {
    const out = y * rowLen
    for (let i = 0; i < rowLen; i++) dst[out + i] = acc[i] * inv
    const add = (y + r + 1 >= h ? h - 1 : y + r + 1) * rowLen
    const sub = (y - r < 0 ? 0 : y - r) * rowLen
    for (let i = 0; i < rowLen; i++) acc[i] += src[add + i] - src[sub + i]
  }
}

/** A copy of `data` blurred by σ (pixels). σ ≤ 0 returns a plain copy. */
export function gaussianBlur(data: Float32Array, w: number, h: number, channels: number, sigma: number): Float32Array {
  const out = new Float32Array(data)
  if (sigma <= 0 || w <= 0 || h <= 0) return out
  const tmp = new Float32Array(data.length)
  if (sigma < 3) {
    const k = exactKernel(sigma)
    convolveRows(out, tmp, w, h, channels, k)
    convolveColumns(tmp, out, w, h, channels, k)
    return out
  }
  const acc = new Float64Array(w * channels)
  for (const width of boxWidths(sigma)) {
    boxRows(out, tmp, w, h, channels, width)
    boxColumns(tmp, out, w, h, channels, width, acc)
  }
  return out
}

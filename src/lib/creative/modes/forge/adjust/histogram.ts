/**
 * Histogram and statistics (28.8): counts of the composited picture's values
 * per channel and of its luminosity, and the figures the reference editors'
 * histogram panel shows — mean, standard deviation, median, pixel count — and
 * how much is clipped at each end, which the clipping warnings read.
 *
 * Computed from 8-bit samples of the picture as displayed (display-encoded),
 * because that is what a histogram is read against; the samples come from
 * the composite at a size that keeps the count bounded (`sampleForHistogram`
 * in the editor) and are counted off the main thread (`histogram.worker.ts`).
 */

export interface HistogramStats {
  /** 256 counts each: red, green, blue, luminosity. */
  red: Uint32Array
  green: Uint32Array
  blue: Uint32Array
  luminosity: Uint32Array
  pixels: number
  mean: number
  stdDev: number
  /** The lower median: the first level at which half the pixels are counted. */
  median: number
  /** Share of pixels with any channel at 0, and at 255. */
  clippedShadows: number
  clippedHighlights: number
}

/**
 * Count RGBA bytes. `mask`, when given, is one weight per pixel (the
 * selection): a pixel counts where it is above half, so a soft edge does not
 * double-count.
 */
export function histogram(rgba: Uint8ClampedArray | Uint8Array, mask?: Uint8Array | null): HistogramStats {
  const red = new Uint32Array(256)
  const green = new Uint32Array(256)
  const blue = new Uint32Array(256)
  const lum = new Uint32Array(256)
  let n = 0
  let sum = 0
  let sum2 = 0
  let lo = 0
  let hi = 0
  for (let p = 0, i = 0; i < rgba.length; p++, i += 4) {
    if (rgba[i + 3] < 128) continue
    if (mask && mask[p] < 128) continue
    const r = rgba[i]
    const g = rgba[i + 1]
    const b = rgba[i + 2]
    red[r]++
    green[g]++
    blue[b]++
    const l = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)
    lum[l]++
    sum += l
    sum2 += l * l
    if (r === 0 || g === 0 || b === 0) lo++
    if (r === 255 || g === 255 || b === 255) hi++
    n++
  }
  let median = 0
  let acc = 0
  for (let v = 0; v < 256; v++) {
    acc += lum[v]
    if (acc * 2 >= n) {
      median = v
      break
    }
  }
  const mean = n ? sum / n : 0
  return {
    red,
    green,
    blue,
    luminosity: lum,
    pixels: n,
    mean,
    stdDev: n ? Math.sqrt(Math.max(0, sum2 / n - mean * mean)) : 0,
    median,
    clippedShadows: n ? lo / n : 0,
    clippedHighlights: n ? hi / n : 0,
  }
}

/** A sound as its frequencies and back: the plain transform, its tables made once for a length. */
export class Fft {
  private readonly cos: Float32Array
  private readonly sin: Float32Array
  private readonly order: Uint32Array

  /** `size`: a power of two. */
  constructor(readonly size: number) {
    this.cos = Float32Array.from({ length: size / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / size))
    this.sin = Float32Array.from({ length: size / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / size))
    this.order = new Uint32Array(size)
    const bits = Math.log2(size)
    for (let i = 0; i < size; i++) {
      let r = 0
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b)
      this.order[i] = r
    }
  }

  /** In place. */
  forward(re: Float32Array, im: Float32Array): void {
    const { size, order, cos, sin } = this
    for (let i = 0; i < size; i++) {
      const j = order[i]
      if (j > i) [re[i], re[j], im[i], im[j]] = [re[j], re[i], im[j], im[i]]
    }
    for (let half = 1; half < size; half *= 2) {
      const step = size / (half * 2)
      for (let i = 0; i < size; i += half * 2)
        for (let k = 0; k < half; k++) {
          const [a, b, c, s] = [i + k, i + k + half, cos[k * step], sin[k * step]]
          const x = re[b] * c - im[b] * s
          const y = re[b] * s + im[b] * c
          re[b] = re[a] - x
          im[b] = im[a] - y
          re[a] += x
          im[a] += y
        }
    }
  }

  back(re: Float32Array, im: Float32Array): void {
    this.forward(im, re)
    for (let i = 0; i < this.size; i++) (re[i] /= this.size), (im[i] /= this.size)
  }
}

export const hann = (size: number): Float32Array => Float32Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size))

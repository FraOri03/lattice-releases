/** What a picture's colours measure (30.8): how light it is across, how much of each colour there is, and which. */

export const SCOPE = 256

export interface Reading {
  /** For each column, how many of its points are at each level: luma, then red, green and blue. */
  luma: Uint32Array
  red: Uint32Array
  green: Uint32Array
  blue: Uint32Array
  /** Cb across and Cr up. */
  chroma: Uint32Array
  histogram: { red: Uint32Array; green: Uint32Array; blue: Uint32Array }
  columns: number
  /** 0 to 100. */
  least: number
  most: number
}

/** Rec. 709, as the sequence is. */
export function read(data: Uint8ClampedArray, width: number, height: number): Reading {
  const waves = () => new Uint32Array(width * SCOPE)
  const out: Reading = { luma: waves(), red: waves(), green: waves(), blue: waves(), chroma: new Uint32Array(SCOPE * SCOPE), histogram: { red: new Uint32Array(SCOPE), green: new Uint32Array(SCOPE), blue: new Uint32Array(SCOPE) }, columns: width, least: 100, most: 0 }
  let [least, most] = [255, 0]
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]]
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b
      if (l < least) least = l
      if (l > most) most = l
      const at = x * SCOPE
      out.luma[at + Math.round(l)]++
      out.red[at + r]++
      out.green[at + g]++
      out.blue[at + b]++
      out.histogram.red[r]++
      out.histogram.green[g]++
      out.histogram.blue[b]++
      const cb = Math.min(255, Math.max(0, Math.round(128 + (b - l) / 1.8556)))
      const cr = Math.min(255, Math.max(0, Math.round(128 + (r - l) / 1.5748)))
      out.chroma[(255 - cr) * SCOPE + cb]++
    }
  }
  return { ...out, least: (least / 255) * 100, most: (most / 255) * 100 }
}

/** A colour of the wheels as where its handle is and how light it is made: neutral grey is the middle, at nought. */
export function wheelOf(colour: number): { x: number; y: number; level: number } {
  const [r, g, b] = [(colour >> 16) & 255, (colour >> 8) & 255, colour & 255].map((v) => v - 128)
  return { x: (2 * r - g - b) / 3 / 127, y: (g - b) / Math.sqrt(3) / 127, level: (r + g + b) / 3 / 127 }
}

export function colourOf(x: number, y: number, level: number): number {
  const far = Math.hypot(x, y)
  const [cx, cy] = far > 1 ? [x / far, y / far] : [x, y]
  const to = (v: number) => Math.min(255, Math.max(0, Math.round(128 + (v + level) * 127)))
  return (to(cx) << 16) | (to(-cx / 2 + (cy * Math.sqrt(3)) / 2) << 8) | to(-cx / 2 - (cy * Math.sqrt(3)) / 2)
}

/** An animated GIF (30.13): each frame with the 256 colours that suit it, and packed as the format asks. */

/** The colours of a picture, 256 at most, by halving the box that holds the most difference. */
export function paletteOf(data: Uint8ClampedArray, most = 256): Uint8Array {
  // five bits of each are plenty to choose by
  const counts = new Uint32Array(32768)
  for (let i = 0; i < data.length; i += 4) counts[((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3)]++
  const points: number[] = []
  for (let i = 0; i < 32768; i++) if (counts[i]) points.push(i)
  const channel = (p: number, c: number) => (p >> (10 - c * 5)) & 31
  const boxOf = (list: number[]) => {
    let [axis, spread, total] = [0, -1, 0]
    for (let c = 0; c < 3; c++) {
      let [lo, hi] = [31, 0]
      for (const p of list) (lo = Math.min(lo, channel(p, c))), (hi = Math.max(hi, channel(p, c)))
      if (hi - lo > spread) (spread = hi - lo), (axis = c)
    }
    for (const p of list) total += counts[p]
    return { list, axis, spread, total }
  }
  const boxes = [boxOf(points)]
  while (boxes.length < most) {
    let at = -1
    for (let i = 0; i < boxes.length; i++) if (boxes[i].spread > 0 && (at < 0 || boxes[i].spread * Math.sqrt(boxes[i].total) > boxes[at].spread * Math.sqrt(boxes[at].total))) at = i
    if (at < 0) break
    const { list, axis, total } = boxes[at]
    list.sort((a, b) => channel(a, axis) - channel(b, axis))
    let [sum, cut] = [0, 1]
    for (; cut < list.length - 1; cut++) if ((sum += counts[list[cut - 1]]) >= total / 2) break
    // two of one level belong together
    boxes.splice(at, 1, boxOf(list.slice(0, cut)), boxOf(list.slice(cut)))
  }
  const out = new Uint8Array(most * 3)
  boxes.forEach(({ list, total }, i) => {
    for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.min(255, Math.round((list.reduce((a, p) => a + channel(p, c) * counts[p], 0) / (total || 1)) * (255 / 31)))
  })
  return out
}

/** Which colour of the palette each point is closest to. */
export function indexed(data: Uint8ClampedArray, palette: Uint8Array): Uint8Array {
  const near = new Int16Array(32768).fill(-1)
  const out = new Uint8Array(data.length / 4)
  for (let i = 0, n = 0; i < data.length; i += 4, n++) {
    const key = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3)
    if (near[key] < 0) {
      let [best, at] = [Infinity, 0]
      for (let p = 0; p < palette.length; p += 3) {
        const d = (palette[p] - data[i]) ** 2 + (palette[p + 1] - data[i + 1]) ** 2 + (palette[p + 2] - data[i + 2]) ** 2
        if (d < best) (best = d), (at = p / 3)
      }
      near[key] = at
    }
    out[n] = near[key]
  }
  return out
}

/** The format's own packing, a table of what has been seen that grows as it goes. */
export function lzw(indices: Uint8Array, bits = 8): Uint8Array {
  const [clear, end] = [1 << bits, (1 << bits) + 1]
  const out: number[] = []
  let [acc, held, size, next] = [0, 0, bits + 1, end + 1]
  let table = new Map<number, number>()
  const put = (code: number) => {
    acc |= code << held
    held += size
    while (held >= 8) {
      out.push(acc & 255)
      acc >>>= 8
      held -= 8
    }
  }
  put(clear)
  let prefix = indices[0]
  for (let i = 1; i < indices.length; i++) {
    const key = (prefix << 8) | indices[i]
    const known = table.get(key)
    if (known !== undefined) {
      prefix = known
      continue
    }
    put(prefix)
    if (next === 4096) {
      put(clear)
      table = new Map()
      size = bits + 1
      next = end + 1
    } else {
      if (next === 1 << size) size++
      table.set(key, next++)
    }
    prefix = indices[i]
  }
  put(prefix)
  put(end)
  if (held) out.push(acc & 255)
  return Uint8Array.from(out)
}

export class GifWriter {
  private readonly parts: Uint8Array<ArrayBuffer>[] = []
  private owed = 0

  constructor(
    private readonly width: number,
    private readonly height: number,
  ) {
    const w16 = (n: number) => [n & 255, n >> 8]
    this.parts.push(Uint8Array.from([...'GIF89a'].map((c) => c.charCodeAt(0)).concat(w16(width), w16(height), [0x70, 0, 0])))
    // for ever
    this.parts.push(Uint8Array.from([0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 3, 1, 0, 0, 0]))
  }

  /** `seconds`: how long it stays. The format counts in hundredths; what is left over goes to the next. */
  add(data: Uint8ClampedArray, seconds: number): void {
    this.owed += seconds * 100
    const delay = Math.max(2, Math.round(this.owed))
    this.owed -= delay
    const palette = paletteOf(data)
    const packed = lzw(indexed(data, palette))
    const { width: w, height: h } = this
    this.parts.push(Uint8Array.from([0x21, 0xf9, 4, 4, delay & 255, delay >> 8, 0, 0, 0x2c, 0, 0, 0, 0, w & 255, w >> 8, h & 255, h >> 8, 0x87]), palette as Uint8Array<ArrayBuffer>, Uint8Array.of(8))
    const blocks = new Uint8Array(packed.length + Math.ceil(packed.length / 255) + 1)
    let at = 0
    for (let i = 0; i < packed.length; i += 255) {
      const piece = packed.subarray(i, i + 255)
      blocks[at++] = piece.length
      blocks.set(piece, at)
      at += piece.length
    }
    this.parts.push(blocks)
  }

  finish(): Blob {
    return new Blob([...this.parts, Uint8Array.of(0x3b)], { type: 'image/gif' })
  }
}

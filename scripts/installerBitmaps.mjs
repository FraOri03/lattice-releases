import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'

/**
 * The installer's picture at the size of each screen. NSIS shows bitmaps alone,
 * and stretches them badly; kept as bitmaps they would be six megabytes in the
 * repository, so they are made at every build from the one large PNG
 * (`scripts/installer-art.mjs` draws it).
 */
const PANEL = { width: 300, height: 440 }
/** Windows' own steps, in percent. `desktop/installer/window.nsh` asks for one of these. */
export const SCALES = [100, 125, 150, 175, 200, 250, 300]

/** What a browser's screenshot is: 8 bits, red green blue, sometimes opacity, no interlacing. */
export function readPng(file) {
  const parts = []
  let width = 0
  let height = 0
  let bytes = 3
  for (let at = 8; at < file.length; ) {
    const size = file.readUInt32BE(at)
    const kind = file.toString('latin1', at + 4, at + 8)
    const data = file.subarray(at + 8, at + 8 + size)
    if (kind === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      if (data[8] !== 8 || (data[9] !== 2 && data[9] !== 6) || data[12]) throw new Error('not a PNG this can read')
      bytes = data[9] === 6 ? 4 : 3
    }
    if (kind === 'IDAT') parts.push(data)
    at += size + 12
  }
  const raw = inflateSync(Buffer.concat(parts))
  const row = width * bytes
  const rgb = Buffer.alloc(width * height * 3)
  let above = Buffer.alloc(row)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (row + 1)]
    const line = Buffer.from(raw.subarray(y * (row + 1) + 1, (y + 1) * (row + 1)))
    for (let x = 0; x < row; x++) {
      const left = x < bytes ? 0 : line[x - bytes]
      const up = above[x]
      const corner = x < bytes ? 0 : above[x - bytes]
      let add = 0
      if (filter === 1) add = left
      else if (filter === 2) add = up
      else if (filter === 3) add = (left + up) >> 1
      else if (filter === 4) {
        const guess = left + up - corner
        const [a, b, c] = [Math.abs(guess - left), Math.abs(guess - up), Math.abs(guess - corner)]
        add = a <= b && a <= c ? left : b <= c ? up : corner
      }
      line[x] = line[x] + add
    }
    for (let x = 0; x < width; x++) line.copy(rgb, (y * width + x) * 3, x * bytes, x * bytes + 3)
    above = line
  }
  return { width, height, rgb }
}

/** Each pixel is the average of what it covers, in parts of a pixel too. */
export function shrink(image, width, height) {
  const out = Buffer.alloc(width * height * 3)
  const covers = (i, size, from) => {
    const list = []
    const start = (i * from) / size
    const end = ((i + 1) * from) / size
    for (let p = Math.floor(start); p < end - 1e-9; p++) list.push([p, Math.min(end, p + 1) - Math.max(start, p)])
    return list
  }
  const columns = Array.from({ length: width }, (_, x) => covers(x, width, image.width))
  for (let y = 0; y < height; y++) {
    const rows = covers(y, height, image.height)
    for (let x = 0; x < width; x++) {
      let [r, g, b, whole] = [0, 0, 0, 0]
      for (const [py, tall] of rows) {
        for (const [px, wide] of columns[x]) {
          const at = (py * image.width + px) * 3
          const part = tall * wide
          r += image.rgb[at] * part
          g += image.rgb[at + 1] * part
          b += image.rgb[at + 2] * part
          whole += part
        }
      }
      const to = (y * width + x) * 3
      out[to] = Math.round(r / whole)
      out[to + 1] = Math.round(g / whole)
      out[to + 2] = Math.round(b / whole)
    }
  }
  return { width, height, rgb: out }
}

/** 24 bits, from the bottom up, each row padded to four bytes. */
export function bitmap({ width, height, rgb }) {
  const row = Math.ceil((width * 3) / 4) * 4
  const file = Buffer.alloc(54 + row * height)
  file.write('BM', 0, 'latin1')
  file.writeUInt32LE(file.length, 2)
  file.writeUInt32LE(54, 10)
  file.writeUInt32LE(40, 14)
  file.writeInt32LE(width, 18)
  file.writeInt32LE(height, 22)
  file.writeUInt16LE(1, 26)
  file.writeUInt16LE(24, 28)
  file.writeUInt32LE(row * height, 34)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 3
      const to = 54 + (height - 1 - y) * row + x * 3
      file[to] = rgb[from + 2]
      file[to + 1] = rgb[from + 1]
      file[to + 2] = rgb[from]
    }
  }
  return file
}

export function installerBitmaps(from = 'desktop/installer/panel.png', out = 'desktop/target/installer') {
  const image = readPng(readFileSync(from))
  mkdirSync(out, { recursive: true })
  for (const scale of SCALES) {
    writeFileSync(join(out, `panel-${scale}.bmp`), bitmap(shrink(image, (PANEL.width * scale) / 100, (PANEL.height * scale) / 100)))
  }
}

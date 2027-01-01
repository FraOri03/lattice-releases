/**
 * EXIF orientation, applied by Forge (28.12) rather than left to a browser —
 * browsers disagree about it across formats and decoding paths — so the
 * pixels Forge keeps are upright and an export says orientation 1.
 *
 * 1 upright · 2 mirrored · 3 turned 180° · 4 flipped · 5 mirrored and turned
 * 90° anticlockwise (transposed) · 6 turned 90° clockwise · 7 mirrored and
 * turned 90° clockwise (transversed) · 8 turned 90° anticlockwise.
 */

export function orientedSize(width: number, height: number, orientation: number): { width: number; height: number } {
  return orientation >= 5 && orientation <= 8 ? { width: height, height: width } : { width, height }
}

/** RGBA pixels turned upright. Returns the input itself for orientation 1 (or an unknown one). */
export function orient<T extends Uint8ClampedArray | Uint16Array>(pixels: T, width: number, height: number, orientation: number): { pixels: T; width: number; height: number } {
  if (!(orientation >= 2 && orientation <= 8)) return { pixels, width, height }
  const size = orientedSize(width, height, orientation)
  const out = new (pixels.constructor as { new (n: number): T })(pixels.length)
  const W = size.width
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let dx: number
      let dy: number
      switch (orientation) {
        case 2:
          dx = width - 1 - x
          dy = y
          break
        case 3:
          dx = width - 1 - x
          dy = height - 1 - y
          break
        case 4:
          dx = x
          dy = height - 1 - y
          break
        case 5:
          dx = y
          dy = x
          break
        case 6:
          dx = height - 1 - y
          dy = x
          break
        case 7:
          dx = height - 1 - y
          dy = width - 1 - x
          break
        default:
          dx = y
          dy = width - 1 - x
      }
      const s = (y * width + x) * 4
      const d = (dy * W + dx) * 4
      out[d] = pixels[s]
      out[d + 1] = pixels[s + 1]
      out[d + 2] = pixels[s + 2]
      out[d + 3] = pixels[s + 3]
    }
  }
  return { pixels: out, width: size.width, height: size.height }
}

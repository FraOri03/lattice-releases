import type { PixelRect } from '../raster/tiles'
import type { RetouchSource } from './source'

/**
 * Where a spot heals from (28.7's spot healing, "proximity match"): the
 * nearby area whose surroundings look most like the spot's own.
 *
 * Candidates are offsets on rings around the spot, one to two of its sizes
 * away, in sixteen directions. Each is scored by how well the band just
 * outside the spot matches the band just outside the candidate (so the
 * texture lines up where they meet), plus how busy the candidate's inside is
 * compared with the band (so an edge or a second blemish is not copied in).
 * The lowest score wins; healing then takes care of tone and colour.
 */

export interface ProximityResult {
  dx: number
  dy: number
  score: number
}

const BAND = 4

export function proximityOffset(source: RetouchSource, rect: PixelRect, coverage: Float32Array): ProximityResult | null {
  const { width: w, height: h } = rect
  // the band: pixels outside the spot within BAND of it
  const inSpot = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && coverage[y * w + x] > 0
  const band: number[] = []
  const spot: number[] = []
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (inSpot(x, y)) {
        spot.push(y * w + x)
        continue
      }
      let near = false
      for (let dy = -BAND; dy <= BAND && !near; dy++) for (let dx = -BAND; dx <= BAND && !near; dx++) if (inSpot(x + dx, y + dy)) near = true
      if (near) band.push(y * w + x)
    }
  }
  if (!spot.length || !band.length) return null
  let minX = w
  let minY = h
  let maxX = -1
  let maxY = -1
  for (const p of spot) {
    const x = p % w
    const y = (p / w) | 0
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minY = Math.min(minY, y)
    maxY = Math.max(maxY, y)
  }
  const extent = Math.max(maxX - minX + 1, maxY - minY + 1)
  const here = new Float32Array(4)
  const there = new Float32Array(4)
  // the band as it is, and how busy it is (mean absolute neighbour difference)
  const bandValues = new Float32Array(band.length * 3)
  band.forEach((p, i) => {
    source.get(rect.x + (p % w), rect.y + ((p / w) | 0), here)
    bandValues.set([here[0], here[1], here[2]], i * 3)
  })
  const busy = (ox: number, oy: number, pixels: number[]) => {
    let sum = 0
    for (const p of pixels) {
      const x = rect.x + (p % w) + ox
      const y = rect.y + ((p / w) | 0) + oy
      source.get(x, y, here)
      source.get(x + 1, y, there)
      sum += Math.abs(here[0] - there[0]) + Math.abs(here[1] - there[1]) + Math.abs(here[2] - there[2])
      source.get(x, y + 1, there)
      sum += Math.abs(here[0] - there[0]) + Math.abs(here[1] - there[1]) + Math.abs(here[2] - there[2])
    }
    return sum / Math.max(1, pixels.length)
  }
  const bandBusy = busy(0, 0, band)
  let best: ProximityResult | null = null
  for (const ring of [1.1, 1.5, 2.1]) {
    const r = Math.max(extent * ring, extent + 2 * BAND)
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2
      const dx = Math.round(Math.cos(a) * r)
      const dy = Math.round(Math.sin(a) * r)
      // the candidate must lie on the canvas
      if (rect.x + minX + dx - BAND < 0 || rect.y + minY + dy - BAND < 0) continue
      if (rect.x + maxX + dx + BAND >= source.width || rect.y + maxY + dy + BAND >= source.height) continue
      let ssd = 0
      band.forEach((p, i) => {
        source.get(rect.x + (p % w) + dx, rect.y + ((p / w) | 0) + dy, there)
        const er = there[0] - bandValues[i * 3]
        const eg = there[1] - bandValues[i * 3 + 1]
        const eb = there[2] - bandValues[i * 3 + 2]
        ssd += er * er + eg * eg + eb * eb
      })
      ssd /= band.length
      const inner = busy(dx, dy, spot)
      const score = ssd + 0.05 * Math.abs(inner - bandBusy) ** 2 + 0.02 * Math.max(0, inner - bandBusy)
      if (!best || score < best.score) best = { dx, dy, score }
    }
  }
  return best
}

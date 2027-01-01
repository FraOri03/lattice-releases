import type { GeoBounds, MapPoint } from './model.js'

const rad = Math.PI / 180
const mercator = (latitude: number) => Math.asinh(Math.tan(latitude * rad))
const latitude = (y: number) => Math.atan(Math.sinh(y)) / rad

export function validBounds(value: unknown): value is GeoBounds {
  if (!value || typeof value !== 'object') return false
  const { west, east, north, south, projection } = value as GeoBounds
  const limit = projection === 'mercator' ? 85.051129 : 90
  return (projection === 'linear' || projection === 'mercator') &&
    [west, east, north, south].every(Number.isFinite) &&
    west >= -180 && west < east && east <= 180 && south >= -limit && south < north && north <= limit
}

/** Degrees to normalized UV, with the origin at top left. Never pin an outside point to an edge. */
export function projectGPS(b: GeoBounds, p: MapPoint): MapPoint | null {
  if (!validBounds(b) || !Number.isFinite(p.x) || !Number.isFinite(p.y) ||
    p.x < b.west || p.x > b.east || p.y < b.south || p.y > b.north) return null
  const f = b.projection === 'mercator' ? mercator : (n: number) => n
  return { x: (p.x - b.west) / (b.east - b.west), y: (f(b.north) - f(p.y)) / (f(b.north) - f(b.south)) }
}

export function readGPS(b: GeoBounds, p: MapPoint): MapPoint {
  const x = b.west + (b.east - b.west) * p.x
  const y = b.projection === 'linear' ? b.north + (b.south - b.north) * p.y
    : latitude(mercator(b.north) * (1 - p.y) + mercator(b.south) * p.y)
  return { x, y }
}

/** Fixed size snapshot, at most 5 x 4 tiles per source. */
export function snapshotArea(centre: MapPoint, z: number) {
  const n = 2 ** z
  if (!Number.isInteger(z) || z < 5 || z > 14 || !Number.isFinite(centre.x) || !Number.isFinite(centre.y)
    || Math.abs(centre.x) > 180 || Math.abs(centre.y) > 85) throw Error('GPS')
  const left = Math.max(0, Math.min(n - 4, n * (centre.x + 180) / 360 - 2))
  const top = Math.max(0, Math.min(n - 2.25, n * (1 - mercator(centre.y) / Math.PI) / 2 - 1.125))
  const bounds: GeoBounds = {
    projection: 'mercator', west: left * 360 / n - 180, east: (left + 4) * 360 / n - 180,
    north: latitude(Math.PI * (1 - 2 * top / n)), south: latitude(Math.PI * (1 - 2 * (top + 2.25) / n)),
  }
  return { bounds, left, top }
}

export const terrarium = (r: number, g: number, b: number) => r * 256 + g + b / 256 - 32768

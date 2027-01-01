import type { MapPoint } from '../model'

/**
 * The land a globe draws when the deck gives it no picture (after 43): the
 * continents at 1:110m, decoded once from `worldLand.ts`. Without them a
 * globe was a sphere and a graticule, and nobody could tell where a marker
 * stood. The flat drawing — the editor, PDF, print, a viewer without WebGL —
 * fills them over the ocean; the 3D runtime paints them into the sphere's
 * texture (it is handed the rings, so the data travels once per file).
 *
 * The data itself (`worldLand.ts`, ~9 kB gzip) is not imported here, so the
 * player carries it only in a deck that paints land: the editor hands it in
 * with `provideLand`, and a deck's page writes it as `window.__pitchLand`
 * before the player (`playerDocument`'s `land`). Without it a globe is the
 * ocean and its graticule, as it was in 43.
 */

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
/** degrees per unit of the encoded integers */
const STEP = 0.2

let provided: string | undefined
let cache: { text: string; rings: MapPoint[][] } | null = null

/** Hand in the continents' encoded text (`LAND_110M`): the editor does, at load. */
export function provideLand(text: string): void {
  provided = text
}

/** Decode a dot-separated list of rings of zig-zag varints (see `worldLand.ts`). */
export function decodeRings(text: string, step = STEP): MapPoint[][] {
  const value = new Map<string, number>()
  for (let i = 0; i < ALPHABET.length; i++) value.set(ALPHABET[i], i)
  const rings: MapPoint[][] = []
  for (const part of text.split('.')) {
    const ints: number[] = []
    let z = 0
    let shift = 0
    for (const ch of part) {
      const b = value.get(ch)
      if (b === undefined) continue
      z += (b & 31) * 2 ** shift
      shift += 5
      if (b & 32) continue
      ints.push(z % 2 ? -(z - 1) / 2 : z / 2)
      z = 0
      shift = 0
    }
    const ring: MapPoint[] = []
    let x = 0
    let y = 0
    for (let i = 0; i + 1 < ints.length; i += 2) {
      x += ints[i]
      y += ints[i + 1]
      ring.push({ x: Math.round(x * step * 100) / 100, y: Math.round(y * step * 100) / 100 })
    }
    if (ring.length >= 3) rings.push(ring)
  }
  return rings
}

/** The world's land, as rings of longitude (x) and latitude (y) in degrees. */
export function landRings(): MapPoint[][] {
  const text = provided ?? (globalThis as { __pitchLand?: unknown }).__pitchLand
  if (typeof text !== 'string' || !text) return []
  if (cache?.text !== text) cache = { text, rings: decodeRings(text) }
  return cache.rings
}

/** Whether a point is on land: even-odd over the rings, in degrees (good enough for a test or a hint). */
export function onLand(p: MapPoint, rings = landRings()): boolean {
  let inside = false
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i]
      const b = ring[j]
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
    }
  }
  return inside
}

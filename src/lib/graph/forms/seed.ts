/**
 * Seeded randomness and value noise for the graph's 3D forms.
 *
 * Every form is drawn from a seed (the project's or the workspace's id), so a
 * project keeps its own shape between visits and no two look alike. Nothing
 * here reads a clock or `Math.random`.
 */

export function hashSeed(input: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** mulberry32: small, fast, deterministic. */
export function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function lattice(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ seed
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}

const smooth = (t: number) => t * t * (3 - 2 * t)
const mix = (a: number, b: number, t: number) => a + (b - a) * t

/** Trilinear value noise, 0–1. */
export function noise3(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const zi = Math.floor(z)
  const u = smooth(x - xi)
  const v = smooth(y - yi)
  const w = smooth(z - zi)
  const at = (dx: number, dy: number, dz: number) => lattice(xi + dx, yi + dy, zi + dz, seed)
  return mix(
    mix(mix(at(0, 0, 0), at(1, 0, 0), u), mix(at(0, 1, 0), at(1, 1, 0), u), v),
    mix(mix(at(0, 0, 1), at(1, 0, 1), u), mix(at(0, 1, 1), at(1, 1, 1), u), v),
    w,
  )
}

/** Three octaves of {@link noise3}, 0–1. */
export function fbm(x: number, y: number, z: number, seed: number): number {
  return (noise3(x, y, z, seed) * 4 + noise3(x * 2.1, y * 2.1, z * 2.1, seed + 17) * 2 + noise3(x * 4.3, y * 4.3, z * 4.3, seed + 43)) / 7
}

import { CanvasTexture, RepeatWrapping, type Texture } from 'three'
import type { Grain } from '../papers.js'

/**
 * The touch of a paper, as light finds it (28.18): a square of its surface that
 * goes on over the whole sheet. Drawn here, from what each finish is made by:
 * the felt a paper dries on, the wires it was laid on, the cloth it was pressed with.
 */

interface Pattern {
  /** Millimetres of paper in the square. */
  size: number
  /** How deep it is. */
  depth: number
  draw(at: (fn: (x: number, y: number) => number) => void, noise: (cells: number, seed?: number) => (x: number, y: number) => number): void
}

const TAU = Math.PI * 2
const wave = (v: number) => 0.5 + 0.5 * Math.cos(v * TAU)
const cloth = (n: number) => (x: number, y: number) => {
  // threads over and under, one after the other
  const [i, j] = [Math.floor(x * n), Math.floor(y * n)]
  const over = (i + j) % 2 === 0
  const [fx, fy] = [(x * n) % 1, (y * n) % 1]
  return over ? Math.sin(fy * Math.PI) * (0.75 + 0.25 * wave(fx * 2)) : Math.sin(fx * Math.PI) * 0.82 * (0.75 + 0.25 * wave(fy * 2))
}

const PATTERNS: Partial<Record<Grain, Pattern>> = {
  smooth: { size: 40, depth: 0.05, draw: (at, noise) => ((a) => at((x, y) => a(x, y)))(noise(90)) },
  soft: { size: 30, depth: 0.05, draw: (at, noise) => ((a) => at((x, y) => a(x, y)))(noise(110)) },
  rough: { size: 40, depth: 0.34, draw: (at, noise) => ((a, b, c) => at((x, y) => 0.5 * a(x, y) + 0.32 * b(x, y) + 0.18 * c(x, y)))(noise(22), noise(48, 3), noise(100, 7)) },
  felt: { size: 46, depth: 0.55, draw: (at, noise) => ((a, b, c) => at((x, y) => 0.55 * a(x + 0.012 * b(x, y), y) + 0.35 * b(x, y) + 0.1 * c(x, y)))(noise(20), noise(34, 5), noise(110, 9)) },
  laid: { size: 24, depth: 0.4, draw: (at, noise) => ((a) => at((x, y) => 0.75 * wave(y * 24) + (x < 0.012 || x > 0.988 ? 0.5 : 0) + 0.12 * a(x, y)))(noise(60)) },
  linen: { size: 20, depth: 0.5, draw: (at, noise) => ((t, a) => at((x, y) => t(x, y) * 0.85 + 0.15 * a(x, y)))(cloth(26), noise(26)) },
  aida: { size: 24, depth: 0.6, draw: (at) => ((t) => at((x, y) => t(x, y) * (0.85 + 0.15 * wave(x * 32) * wave(y * 32))))(cloth(16)) },
  weave: { size: 20, depth: 0.4, draw: (at) => at((x, y) => 0.5 * wave((x + y) * 20) + 0.5 * wave(x * 40)) },
  emboss: { size: 36, depth: 0.5, draw: (at, noise) => ((a, b) => at((x, y) => Math.abs(a(x, y) - 0.5) * 1.6 + 0.2 * b(x, y)))(noise(16), noise(40, 4)) },
  pinstripe: { size: 24, depth: 0.32, draw: (at, noise) => ((a) => at((x, y) => (wave(x * 8) > 0.93 ? 1 : 0.35) + 0.3 * a(x, y)))(noise(70)) },
  tweed: { size: 26, depth: 0.45, draw: (at, noise) => ((a) => at((x, y) => 0.6 * wave((x + Math.abs(((y * 6) % 1) - 0.5) / 3) * 30) + 0.4 * a(x, y)))(noise(60)) },
}

const SIDE = 384
const made = new Map<Grain, Texture | null>()

/** Smooth noise that meets itself at the edges, 0–1. */
function noiseOf(cells: number, seed = 1): (x: number, y: number) => number {
  const at = (i: number, j: number) => {
    const h = Math.sin((((i % cells) + cells) % cells) * 127.1 + (((j % cells) + cells) % cells) * 311.7 + seed * 74.7) * 43758.5453
    return h - Math.floor(h)
  }
  const ease = (t: number) => t * t * (3 - 2 * t)
  return (x, y) => {
    const [px, py] = [x * cells, y * cells]
    const [i, j] = [Math.floor(px), Math.floor(py)]
    const [fx, fy] = [ease(px - i), ease(py - j)]
    return (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fy) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fy
  }
}

/** The relief of a paper over a face of this size, and how much of it there is. Null for one with none. Shared: whoever uses it does not let go of it. */
export function grainOf(grain: Grain, width: number, height: number): { map: Texture; depth: number } | null {
  const p = PATTERNS[grain]
  if (!p) return null
  let base = made.get(grain)
  if (base === undefined) {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = SIDE
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    const image = ctx.createImageData(SIDE, SIDE)
    p.draw((fn) => {
      for (let j = 0; j < SIDE; j++) {
        for (let i = 0; i < SIDE; i++) {
          const v = Math.max(0, Math.min(1, fn(i / SIDE, j / SIDE))) * 255
          const k = (j * SIDE + i) * 4
          image.data[k] = image.data[k + 1] = image.data[k + 2] = v
          image.data[k + 3] = 255
        }
      }
    }, noiseOf)
    ctx.putImageData(image, 0, 0)
    base = new CanvasTexture(canvas)
    base.wrapS = base.wrapT = RepeatWrapping
    base.anisotropy = 8
    made.set(grain, base)
  }
  if (!base) return null
  // the same picture, as many times as the face is large
  const map = base.clone()
  map.repeat.set(width / p.size, height / p.size)
  return { map, depth: p.depth }
}

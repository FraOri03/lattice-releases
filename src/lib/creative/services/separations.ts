import { srgbToLinear, linearToSrgb, type CreativeColor } from './color'
import { gridAt, spotTint, type ColorEngine } from './colorManagement'

/**
 * Separations (26.11): artwork as the plates a press prints — one per ink,
 * each a field of ink amounts — and what they look like printed together.
 *
 * How an environment *makes* its plates is its own (Trace renders its display
 * list once per plate, `render/separations.ts`); what a plate is, how plates
 * are told apart, how they are put back together for the screen and how much
 * ink they add up to is shared, so a layout's prepress (29.12) reads a
 * drawing's plates the way the drawing does.
 *
 * ## Overprint and knockout
 *
 * A colour **knocks out** by default: where it is painted, every plate it does
 * not use is cleared, as a press would leave paper there. A colour set to
 * **overprint** leaves the plates it does not use alone — the inks beneath
 * show through and mix. A process colour's zero components are "does not
 * use" (PDF's nonzero overprint mode), so 100 % yellow overprinting cyan
 * prints green.
 *
 * ## Back to the screen
 *
 * The process plates go through the document's CMYK profile; each spot ink is
 * then laid over them as a filter, its tinted appearance multiplied in linear
 * light — how a transparent ink darkens what is under it. A simulation, as
 * every overprint preview is: an opaque ink (a metallic, a white) does not
 * multiply, and says so with its `solidity` (29.12): by that much it covers what
 * is beneath instead of filtering it.
 */

/** The ink that is every ink: what registration marks are printed in, by the name PDF gives it. */
export const REGISTRATION = 'All'

export interface Ink {
  name: string
  kind: 'process' | 'spot'
  /** What the ink looks like at full strength: process inks their CMYK, spots their alternate. */
  appearance: CreativeColor
  /** How much of what is under it a spot ink hides at full strength, 0–1 (29.12): 0 for the usual transparent one, 1 for a metallic or an opaque white. */
  solidity?: number
}

export const PROCESS_INKS: readonly Ink[] = [
  { name: 'Cyan', kind: 'process', appearance: { space: 'cmyk', components: [1, 0, 0, 0], alpha: 1 } },
  { name: 'Magenta', kind: 'process', appearance: { space: 'cmyk', components: [0, 1, 0, 0], alpha: 1 } },
  { name: 'Yellow', kind: 'process', appearance: { space: 'cmyk', components: [0, 0, 1, 0], alpha: 1 } },
  { name: 'Black', kind: 'process', appearance: { space: 'cmyk', components: [0, 0, 0, 1], alpha: 1 } },
]

export interface Separations {
  width: number
  height: number
  /** The four process inks, then each spot ink, in the order their plates are in. */
  inks: readonly Ink[]
  /** One plate per ink: the ink amount at each pixel, 0..1, row by row. */
  planes: readonly Float32Array[]
}

/** The total ink at each pixel — the sum over the plates shown — as a fraction (3 is 300 %). */
export function totalInk(sep: Separations, shown?: readonly boolean[]): Float32Array {
  const n = sep.width * sep.height
  const out = new Float32Array(n)
  sep.planes.forEach((plane, k) => {
    if (shown && !shown[k]) return
    for (let i = 0; i < n; i++) out[i] += plane[i]
  })
  return out
}

export interface CoverageStats {
  /** The most ink anywhere, as a fraction. */
  max: number
  /** The share of inked pixels above the limit. */
  overShare: number
  /** How many pixels are above it. */
  over: number
  limit: number
}

/** How the total ink compares with a limit — 3 for the 300 % a coated sheet takes, typically. */
export function coverageStats(total: Float32Array, limit: number): CoverageStats {
  let max = 0
  let over = 0
  let inked = 0
  // a hair above the limit is the limit: plates rendered from antialiased edges round
  const edge = limit + 0.005
  for (let i = 0; i < total.length; i++) {
    const t = total[i]
    if (t > max) max = t
    if (t > 0.001) inked++
    if (t > edge) over++
  }
  return { max, over, overShare: inked ? over / inked : 0, limit }
}

/** A spot's tints as linear-light filters, 256 steps: what multiplying by the ink at a tint does. */
function spotFilter(ink: Ink, engine: ColorEngine): Float32Array {
  const table = new Float32Array(256 * 3)
  for (let i = 0; i < 256; i++) {
    const c = engine.display(spotTint(ink.appearance, i / 255))
    table[i * 3] = srgbToLinear(c.r)
    table[i * 3 + 1] = srgbToLinear(c.g)
    table[i * 3 + 2] = srgbToLinear(c.b)
  }
  return table
}

/**
 * The plates printed together, for the screen: RGBA, 8 bits, opaque — paper
 * where nothing is inked. `shown` hides plates, as an output preview's
 * checkboxes do.
 */
export function compositeSeparations(sep: Separations, engine: ColorEngine, shown?: readonly boolean[]): Uint8ClampedArray {
  const n = sep.width * sep.height
  const out = new Uint8ClampedArray(n * 4)
  const grid = engine.cmykDisplayGrid()
  const process = [0, 1, 2, 3].map((k) => sep.inks[k]?.kind === 'process' && (!shown || shown[k]) ? sep.planes[k] : null)
  const spots = sep.inks
    .map((ink, k) => ({ ink, k }))
    .filter(({ ink, k }) => ink.kind === 'spot' && (!shown || shown[k]))
    .map(({ ink, k }) => ({ plane: sep.planes[k], filter: spotFilter(ink, engine), solidity: ink.solidity ?? 0 }))
  const cmyk = [0, 0, 0, 0]
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 4; k++) cmyk[k] = process[k] ? process[k]![i] : 0
    let r: number
    let g: number
    let b: number
    if (grid) [r, g, b] = gridAt(grid, cmyk)
    else {
      r = 1 - Math.min(1, cmyk[0] + cmyk[3])
      g = 1 - Math.min(1, cmyk[1] + cmyk[3])
      b = 1 - Math.min(1, cmyk[2] + cmyk[3])
    }
    if (spots.length) {
      let lr = srgbToLinear(r)
      let lg = srgbToLinear(g)
      let lb = srgbToLinear(b)
      for (const s of spots) {
        const amount = Math.min(1, Math.max(0, s.plane[i]))
        const t = Math.round(amount * 255) * 3
        const cover = s.solidity * amount
        lr = lr * s.filter[t] * (1 - cover) + s.filter[765] * cover
        lg = lg * s.filter[t + 1] * (1 - cover) + s.filter[766] * cover
        lb = lb * s.filter[t + 2] * (1 - cover) + s.filter[767] * cover
      }
      r = linearToSrgb(lr)
      g = linearToSrgb(lg)
      b = linearToSrgb(lb)
    }
    const o = i * 4
    out[o] = Math.round(Math.min(1, Math.max(0, r)) * 255)
    out[o + 1] = Math.round(Math.min(1, Math.max(0, g)) * 255)
    out[o + 2] = Math.round(Math.min(1, Math.max(0, b)) * 255)
    out[o + 3] = 255
  }
  return out
}

/**
 * One plate on its own, as a separation is shown: the ink's amount as its
 * own colour on white, or as grey (black for full ink) when the person asks
 * for plates in black.
 */
export function plateImage(sep: Separations, index: number, engine: ColorEngine, asGrey = false): Uint8ClampedArray {
  const n = sep.width * sep.height
  const out = new Uint8ClampedArray(n * 4)
  const plane = sep.planes[index]
  const ink = sep.inks[index]
  const full = asGrey ? { r: 0, g: 0, b: 0 } : engine.display(ink.appearance)
  for (let i = 0; i < n; i++) {
    const t = Math.min(1, Math.max(0, plane[i]))
    const o = i * 4
    out[o] = Math.round((1 - t + t * full.r) * 255)
    out[o + 1] = Math.round((1 - t + t * full.g) * 255)
    out[o + 2] = Math.round((1 - t + t * full.b) * 255)
    out[o + 3] = 255
  }
  return out
}

/** The ink amounts at one pixel, for a readout under the pointer. */
export function inksAt(sep: Separations, x: number, y: number): number[] | null {
  const px = Math.floor(x)
  const py = Math.floor(y)
  if (px < 0 || py < 0 || px >= sep.width || py >= sep.height) return null
  const i = py * sep.width + px
  return sep.planes.map((p) => p[i])
}

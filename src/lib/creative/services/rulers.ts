/**
 * Rulers and guides (25.5) — **shared model, per-mode unit**.
 *
 * The third deliberately specialised service, and the smallest of them: three
 * environments have a spatial axis and the fourth's axis is time. What they
 * share is a guide (a position on an axis a person placed and can lock), a
 * ruler origin, and the arithmetic that maps a document coordinate to a
 * tick. What they do not share is what a coordinate *means*.
 *
 * So the unit is a value on the document rather than a constant in the shell,
 * and every readout — the status bar's cursor slot included — formats through
 * {@link formatMeasure} rather than appending `px`. #212 is explicit that
 * units follow the document's own setting and are never hard-coded, and the
 * only way to hold that is to have one formatter.
 */

export type SpatialUnit = 'px' | 'pt' | 'pc' | 'mm' | 'cm' | 'in'
export type TimeUnit = 'ms' | 'frames' | 'timecode'
export type MeasureUnit = SpatialUnit | TimeUnit

/** Every spatial unit, in the order a unit menu lists them. */
export const SPATIAL_UNITS: readonly SpatialUnit[] = ['px', 'pt', 'pc', 'mm', 'cm', 'in']

/**
 * Document units per unit of measure, as an exact ratio (26.2).
 *
 * The document unit is the point, 1/72 inch, and a pixel is one of them —
 * the convention of print-first vector tools, where "72 px" and "1 in" are the
 * same length on every screen. Stored as a fraction because the metric units
 * are not binary fractions: a millimetre is 360/127 points, and 72/25.4 as a
 * float is already rounded before anything is multiplied by it. With the
 * ratio, `25.4 mm`, `2.54 cm`, `6 pc` and `1 in` are all *exactly* 72 — see
 * `measure.ts`, which parses a typed decimal without a float in between.
 */
export const UNIT_RATIO: Readonly<Record<SpatialUnit, { num: number; den: number }>> = {
  px: { num: 1, den: 1 },
  pt: { num: 1, den: 1 },
  pc: { num: 12, den: 1 },
  in: { num: 72, den: 1 },
  mm: { num: 360, den: 127 },
  cm: { num: 3600, den: 127 },
}

const SPATIAL_FACTORS: Record<SpatialUnit, number> = {
  px: 1,
  pt: 1,
  pc: 12,
  in: 72,
  mm: 360 / 127,
  cm: 3600 / 127,
}

export function isSpatial(unit: MeasureUnit): unit is SpatialUnit {
  return unit in SPATIAL_FACTORS
}

/** Convert a document-space value into the document's display unit. */
export function toUnit(value: number, unit: MeasureUnit, frameRate = 25): number {
  if (isSpatial(unit)) return (value * UNIT_RATIO[unit].den) / UNIT_RATIO[unit].num
  if (unit === 'ms') return value
  if (unit === 'frames') return (value / 1000) * frameRate
  return value
}

/** A value in `unit` as document units: the inverse of {@link toUnit}. */
export function fromUnit(value: number, unit: SpatialUnit): number {
  return (value * UNIT_RATIO[unit].num) / UNIT_RATIO[unit].den
}

/**
 * A measurement, formatted for a readout. Timecode gets its own branch because
 * `01:23:04:11` is not a number with a suffix, and the environment whose ruler
 * is time is the one that needs it most.
 */
export function formatMeasure(
  value: number,
  unit: MeasureUnit,
  options: { frameRate?: number; decimals?: number } = {},
): string {
  const frameRate = options.frameRate ?? 25
  if (unit === 'timecode') {
    const totalFrames = Math.max(0, Math.round((value / 1000) * frameRate))
    const frames = totalFrames % frameRate
    const seconds = Math.floor(totalFrames / frameRate) % 60
    const minutes = Math.floor(totalFrames / (frameRate * 60)) % 60
    const hours = Math.floor(totalFrames / (frameRate * 3600))
    const pad = (n: number) => n.toString().padStart(2, '0')
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}:${pad(frames)}`
  }
  const converted = toUnit(value, unit, frameRate)
  const decimals = options.decimals ?? (unit === 'px' || unit === 'frames' ? 0 : 2)
  return `${converted.toFixed(decimals)} ${unit}`
}

export interface Guide {
  id: string
  axis: 'x' | 'y'
  /** In document units, whatever those are for this document. */
  at: number
  locked: boolean
}

export interface RulerState {
  unit: MeasureUnit
  /** Document-space origin the ruler counts from. */
  origin: { x: number; y: number }
  guides: Guide[]
  visible: boolean
}

export function defaultRulers(unit: MeasureUnit): RulerState {
  return { unit, origin: { x: 0, y: 0 }, guides: [], visible: true }
}

/**
 * Tick positions for a ruler across `[from, to]` at a given zoom.
 *
 * The step is chosen so ticks stay at least `minPx` apart on screen — which is
 * why the ruler stays readable at 2% and at 3200% without either being a
 * special case.
 */
export function ticks(
  from: number,
  to: number,
  scale: number,
  unit: MeasureUnit,
  minPx = 60,
): number[] {
  const perUnit = isSpatial(unit) ? SPATIAL_FACTORS[unit] : 1
  const candidates = [1, 2, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000]
  const step =
    (candidates.find((c) => c * perUnit * scale >= minPx) ??
      candidates[candidates.length - 1]) * perUnit
  const out: number[] = []
  const start = Math.ceil(from / step) * step
  for (let at = start; at <= to; at += step) out.push(at)
  return out
}

/**
 * A document grid — the third piece of this shared model, given its shape in
 * 26.10 and kept here so every environment with a spatial axis reads the same
 * one: square, every `spacing` units with each cell divided into
 * `subdivisions`; or isometric, lines at 30° either side of horizontal and
 * verticals, every `spacing` units. A value on the document, like its unit.
 */
export interface GridSettings {
  kind: 'rect' | 'iso'
  spacing: number
  subdivisions: number
}

/** One inch, in quarters. */
export const DEFAULT_GRID: GridSettings = { kind: 'rect', spacing: 72, subdivisions: 4 }

/** Beyond this many lines per axis in view, a grid offers only its major lines. */
const MAX_GRID_LINES = 400

/**
 * A grid's axis-aligned lines across `[from, to]` on one axis: every
 * subdivision, or only the major lines when those are too many to tell apart.
 * An isometric grid's only axis-aligned lines are its verticals.
 */
export function gridLines(grid: GridSettings, from: number, to: number, axis: 'x' | 'y'): number[] {
  // an isometric grid's verticals are every half cell across
  const major = grid.kind === 'iso' ? (axis === 'x' ? (grid.spacing * Math.sqrt(3)) / 2 : 0) : grid.spacing
  if (!(major > 0)) return []
  const minor = grid.kind === 'iso' ? major : major / Math.max(1, grid.subdivisions)
  const step = (to - from) / minor > MAX_GRID_LINES ? major : minor
  if ((to - from) / step > MAX_GRID_LINES * 2) return []
  const out: number[] = []
  for (let at = Math.ceil(from / step) * step; at <= to + 1e-9; at += step) out.push(Math.round(at * 1e6) / 1e6)
  return out
}

/** The nearest point of an isometric grid: the lattice of equilateral triangles its lines make. */
export function nearestIsoPoint(p: { x: number; y: number }, spacing: number): { x: number; y: number } {
  const w = (spacing * Math.sqrt(3)) / 2
  const j0 = Math.round(p.x / w)
  let best = p
  let d = Infinity
  for (let j = j0 - 1; j <= j0 + 1; j++) {
    const x = j * w
    const i0 = Math.round((p.y - (j * spacing) / 2) / spacing)
    for (let i = i0 - 1; i <= i0 + 1; i++) {
      const y = i * spacing + (j * spacing) / 2
      const dist = Math.hypot(x - p.x, y - p.y)
      if (dist < d) {
        d = dist
        best = { x, y }
      }
    }
  }
  return best
}

import type { Pt } from '../construction/geom.js'
import type { VectorPath } from '../construction/items.js'

/** What the geometrizer is asked, and what it answers. */

export type Fidelity = 'conservative' | 'balanced' | 'geometric'

export interface GeometrizeOptions {
  /** How far the outline may move to keep a rule. */
  fidelity: Fidelity
  /** The grid's squares over the larger side; `auto`: the mark's own module. */
  grid: number | 'auto'
  /** What radii are brought to: the grid's steps, or the golden series from the largest. */
  radii: 'module' | 'golden'
  symmetry: boolean
  /** `false`: the lines and arcs as they are drawn, and no rule for them. */
  rules?: boolean
  /** One unit of the drawing in the outlines' coordinates; a module near a whole number of them becomes one. */
  unit?: number
  /** What somebody decided about a part, by its id. */
  decisions?: Readonly<Record<string, Decision>>
  /** Parts that pass here stay where they are. */
  keep?: readonly Pt[]
  /** Corners here go to the grid from farther away. */
  force?: readonly Pt[]
}

/** About one line or arc; lengths in modules, from the grid's origin. */
export interface Decision {
  /** No rule of the grid for it: only what joins it to its neighbours. */
  free?: boolean
  radius?: number
  /** An arc's centre, or where an upright or level line lies. */
  x?: number
  y?: number
  /** A line's angle, in degrees, counter-clockwise from level. */
  angle?: number
}

export const DEFAULT_OPTIONS: GeometrizeOptions = { fidelity: 'balanced', grid: 'auto', radii: 'module', symmetry: true }

/** Fractions of the drawing's diagonal, and degrees. */
export interface Limits {
  /** How closely the lines and arcs follow the source before any rule. */
  follow: number
  /** How far a number may go to a rule. */
  reach: number
  /** How far the outline may end up from the source. */
  away: number
  degrees: number
}

export const LIMITS: Record<Fidelity, Limits> = {
  conservative: { follow: 0.0024, reach: 0.005, away: 0.0065, degrees: 1.2 },
  balanced: { follow: 0.004, reach: 0.0095, away: 0.0115, degrees: 2.5 },
  geometric: { follow: 0.006, reach: 0.016, away: 0.019, degrees: 4 },
}

/** A rule a part keeps, exactly. */
export type Kept = 'tangent' | 'symmetric' | 'angle' | 'parallel' | 'radius' | 'equal' | 'centre' | 'position' | 'node' | 'width' | 'decided'

/** One line or arc of the result, or a whole circle or ellipse. */
export interface Part {
  /** The same for the same source: `2.3` is the third part of the second outline. */
  id: string
  kind: 'line' | 'arc' | 'circle' | 'ellipse'
  /** In the outlines' coordinates. */
  from?: Pt
  to?: Pt
  centre?: Pt
  radius?: number
  radii?: [number, number]
  /** A line's direction, or an ellipse's axis, in degrees from level, 0 – 180. */
  angle?: number
  /** How far an arc turns, in degrees. */
  sweep?: number
  kept: Kept[]
  /** It could still move without breaking a rule. */
  free: boolean
  /** How far it is from the source at most. */
  off: number
  /** How many times symmetry repeats it. */
  times: number
}

/** A line, an arc or a whole circle where it stands, each of symmetry's images too. */
export interface Figure {
  /** The part it is, or is an image of. */
  of: string
  kind: Part['kind']
  from?: Pt
  to?: Pt
  centre?: Pt
  radius?: number
  radii?: [number, number]
  angle?: number
  /** In degrees, and which way: an arc's `from` to its `to`. */
  sweep?: number
  /** It goes on into the next one without a corner. */
  smooth?: boolean
}

export type OutlineState =
  /** Rebuilt, with rules. */
  | 'geometrized'
  /** Rebuilt from lines and arcs, but no rule could be added. */
  | 'rebuilt'
  /** Left as it was. */
  | 'kept'

export interface OutlineResult {
  /** The source path's key. */
  key: string
  state: OutlineState
  path: VectorPath
  parts: Part[]
  /** What draws it, in its own order. */
  figures: Figure[]
  anchorsBefore: number
  anchorsAfter: number
  off: number
}

export interface GridUsed {
  size: number
  /** A corner of the grid. */
  origin: Pt
  /** The grid's squares that cover the drawing. */
  x0: number
  y0: number
  cols: number
  rows: number
  /** It is the drawing's own module, and not one laid over it. */
  found: boolean
  confidence: number
  /** How much of the result whole modules measure, and how much halves, 0 – 1: how far it is a system and not a backdrop. */
  whole: number
  half: number
}

export interface GeometrizeResult {
  outlines: OutlineResult[]
  grid: GridUsed
  symmetry: { turns: number; axes: number[]; centre: Pt }
  /** What it was made at: less than was asked where outlines would have begun to cross. */
  fidelity: Fidelity
  /** How much of what could vary a rule decides, 0 – 1. */
  ruled: number
  /** The farthest any outline is from its source, and that over the drawing's diagonal. */
  off: number
  offRelative: number
}

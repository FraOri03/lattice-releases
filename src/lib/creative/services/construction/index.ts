/**
 * Construction (26.17): the automatic recognition of an artwork's geometry —
 * Logo Construction, the Illustrator plugin, brought into the Core as a
 * service any environment can drive from its own panel.
 *
 * - `items.ts` — the vector items an environment hands in, and the snapshot;
 * - `geom.ts`, `analyze.ts` — the analysis: axes, diagonals, circles, arcs,
 *   ellipses, tangents, key points, symmetry, the x unit, proportions;
 * - `drawing.ts` — the construction board, described;
 * - `grid.ts`, `rebuild.ts` — the geometrized copy, made by the geometrizer
 *   (`../geometrizer/`, 26.21), and what its board draws;
 * - `review.ts` — the guided review of the lines and arcs a copy is made of;
 * - `operations.ts` — the panel's operations, end to end.
 *
 * The engine works y up, as Illustrator does. The analysis is the plugin's;
 * what it recognises as circles and slanted lines, and the geometrized copy,
 * are the geometrizer's. `docs/architecture/trace.md` (26.17) says what was kept, what
 * changed and why.
 */

export * from './analyze'
export * from './drawing'
export * from './geom'
export * from './grid'
export * from './host'
export * from './items'
export * from './operations'
export * from './rebuild'
export * from './review'
export type { Decision, GeometrizeResult, Kept, Part } from '../geometrizer/types'

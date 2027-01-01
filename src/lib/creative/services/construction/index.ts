/**
 * Construction (26.17): the automatic recognition of an artwork's geometry —
 * Logo Construction, the Illustrator plugin, brought into the Core as a
 * service any environment can drive from its own panel.
 *
 * - `items.ts` — the vector items an environment hands in, and the snapshot;
 * - `geom.ts`, `analyze.ts` — the analysis: axes, diagonals, circles, arcs,
 *   ellipses, tangents, key points, symmetry, the x unit, proportions;
 * - `drawing.ts` — the construction board, described;
 * - `regularize.ts` — the geometrized copy on a 16 × 16 or 64 × 64 grid;
 * - `review.ts` — the guided review of the references a copy is built on;
 * - `operations.ts` — the panel's operations, end to end.
 *
 * The engine works y up, as Illustrator does, and is the plugin's to the
 * threshold; `docs/architecture/trace.md` (26.17) says what was kept, what
 * changed and why.
 */

export * from './analyze'
export * from './drawing'
export * from './geom'
export * from './host'
export * from './items'
export * from './operations'
export * from './regularize'
export * from './review'

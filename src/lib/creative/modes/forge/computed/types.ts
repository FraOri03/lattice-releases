import type { TilePixels } from '../raster/tiles'

/**
 * What a tile of a layer's own pixels is, before its filters and styles (28.3):
 *
 * - a **uniform** value, all 256 × 256 pixels the same (stored encoded values,
 *   straight alpha) — a solid fill, or a stored tile that is one colour;
 * - **pixels** — a stored tile read, or a computed one made;
 * - `null`: nothing here;
 * - `undefined`: not known yet, because a tile it needs is on its way.
 */
export type SourceTile = { readonly uniform: readonly number[] } | { readonly pixels: TilePixels } | null | undefined

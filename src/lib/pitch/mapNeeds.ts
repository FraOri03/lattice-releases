import type { MapComponent, PitchBody } from './model.js'

/**
 * What a deck's maps ask of the player and of the editor (43.10, after 43,
 * #965). They lived in `model.ts`, which the first load carries for the
 * dashboard's project cards; only Pitch reads these, so they wait for Pitch.
 */

/** Whether a deck draws a globe or a terrain, and so carries the 3D runtime (43.10). */
export const needs3d = (body: PitchBody): boolean =>
  body.scenes.some((s) => s.components.some((c) => c.type === 'map' && !c.world && c.kind !== 'markers'))

/**
 * Whether the map studio edits a map (after 43): a world map, a terrain or a
 * marker map. A classic globe keeps the inspector and the stage, and becomes
 * a world map only when its owner converts it.
 */
export const studioEdits = (m: Pick<MapComponent, 'kind' | 'world'>): boolean => !!m.world || m.kind !== 'globe'

/** Whether a deck draws a globe of the world's land, and so carries the continents (after 43). */
export const needsLand = (body: PitchBody): boolean =>
  body.scenes.some((s) => s.components.some((c) => c.type === 'map' && c.kind === 'globe' && !c.imageAssetId && c.land !== false))

/** Whether a deck streams a live world map, and so carries MapLibre and the world player (#965). */
export const streamsWorld = (body: PitchBody): boolean =>
  body.scenes.some((s) => s.components.some((c) => c.type === 'map' && !!c.world && !!c.worldLive))

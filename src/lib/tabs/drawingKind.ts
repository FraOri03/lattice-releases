import type { DrawingSummary } from '@/lib/creative/modes/drawingIndex'

/**
 * Which tab kind a creative document in the store's mirror opens as (28.1):
 * a Trace drawing, a Forge image, (28.16.2) a 3D Studio scene, (29.1) a Folio publication, (30.1) a Flux project, or (28.18) a product. Its own module, with nothing but a type
 * import, so the store and the URL can ask without pulling the Creative Core's
 * storage into the first load.
 */
export function summaryTabKind(summary: DrawingSummary | undefined): CreativeTabKind | null {
  if (!summary) return null
  return summary.kind ?? 'drawing'
}

/** The tab kinds that hold a creative document: a drawing, an image, a 3D scene (28.16.2), a publication (29.1), a film (30.1), a product (28.18). */
export type CreativeTabKind = 'drawing' | 'image' | 'scene' | 'layout' | 'film' | 'product'

export function isCreativeTabKind(kind: string): kind is CreativeTabKind {
  return kind === 'drawing' || kind === 'image' || kind === 'scene' || kind === 'layout' || kind === 'film' || kind === 'product'
}

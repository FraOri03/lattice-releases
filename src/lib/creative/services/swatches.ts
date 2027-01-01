import { colorEquals, type CreativeColor } from './color'
import type { Gradient } from './gradients'

/**
 * Swatches and the project palette (25.5).
 *
 * One palette per project, shared by every environment. That is the difference
 * #205 names between a suite and four applications: *"one project palette; a
 * swatch edit propagates to every mode that uses it"*.
 *
 * ## Global and local, and why both exist
 *
 * A **global** swatch is a reference: objects point at it, and editing it
 * changes everywhere it is used, in every environment, at once. A **local**
 * swatch is a copy, kept in one document, for a colour that is genuinely that
 * document's business. Both are needed — a brand red is global and a one-off
 * tint is not — and a system with only global swatches makes every experiment
 * a change to the brand.
 *
 * Objects store a `SwatchRef`, never a colour, when they use a global swatch.
 * Resolving is a lookup; the propagation the interop contract promises is that
 * lookup, and nothing more elaborate.
 */

export type SwatchScope = 'global' | 'local'

export interface Swatch {
  id: string
  /** User-authored, so not an i18n key. Never rendered through the catalogue. */
  name: string
  scope: SwatchScope
  /** A gradient swatch's colour is its first stop's — what a colour-only surface shows. */
  color: CreativeColor
  /** Present for a gradient swatch (26.5); its stops and space are shared like a colour. */
  gradient?: Gradient
  /**
   * A spot colour (26.11): an ink of its own, printed on its own plate under
   * its own name, which `color` — its alternate, in Lab or CMYK — only stands
   * in for on screen and where a separation cannot be made. Objects using it
   * keep the ink's name and their tint, so it stays an ink everywhere they go.
   */
  spot?: boolean
  /** Optional grouping, e.g. a brand family. */
  group?: string
}

/** How an object refers to a swatch. Resolved at paint time, never inlined. */
export interface SwatchRef {
  swatchId: string
}

export interface Palette {
  /** Project-wide swatches, shared by every environment. */
  global: Swatch[]
  /** Document-local swatches, by document id. */
  local: Record<string, Swatch[]>
}

export const EMPTY_PALETTE: Palette = { global: [], local: {} }

export function addSwatch(
  palette: Palette,
  swatch: Swatch,
  documentId?: string,
): Palette {
  if (swatch.scope === 'global') {
    return { ...palette, global: [...palette.global, swatch] }
  }
  if (!documentId) throw new Error('a local swatch must name the document it belongs to')
  return {
    ...palette,
    local: { ...palette.local, [documentId]: [...(palette.local[documentId] ?? []), swatch] },
  }
}

/**
 * Edit a global swatch. Returns the new palette; every object referring to it
 * repaints, because objects hold a reference rather than a copy.
 */
export function editSwatch(palette: Palette, id: string, color: CreativeColor, gradient?: Gradient): Palette {
  const change = (s: Swatch): Swatch => (s.id !== id ? s : gradient ? { ...s, color, gradient } : { ...s, color })
  return {
    ...palette,
    global: palette.global.map(change),
    local: Object.fromEntries(Object.entries(palette.local).map(([doc, list]) => [doc, list.map(change)])),
  }
}

/**
 * Make a swatch a spot ink, or a plain colour again (26.11). Refused — the
 * palette back unchanged — when another spot ink already has its name: a
 * plate is called by its ink's name, and two inks of one name are one plate.
 */
export function setSwatchSpot(palette: Palette, id: string, spot: boolean): Palette {
  const all = [...palette.global, ...Object.values(palette.local).flat()]
  const target = all.find((s) => s.id === id)
  if (!target) return palette
  if (spot && all.some((s) => s.id !== id && s.spot && s.name === target.name)) return palette
  const change = (s: Swatch): Swatch => {
    if (s.id !== id) return s
    if (spot) return { ...s, spot: true }
    const { spot: _spot, ...rest } = s
    return rest
  }
  return {
    ...palette,
    global: palette.global.map(change),
    local: Object.fromEntries(Object.entries(palette.local).map(([doc, list]) => [doc, list.map(change)])),
  }
}

/** Rename a swatch, wherever it is. */
export function renameSwatch(palette: Palette, id: string, name: string): Palette {
  const change = (s: Swatch): Swatch => (s.id === id ? { ...s, name } : s)
  return {
    ...palette,
    global: palette.global.map(change),
    local: Object.fromEntries(Object.entries(palette.local).map(([doc, list]) => [doc, list.map(change)])),
  }
}

/**
 * Remove a swatch. Objects that referred to it keep the colour they last
 * showed — they store it beside the reference for exactly this — so deleting
 * a swatch never repaints anything black.
 */
export function removeSwatch(palette: Palette, id: string): Palette {
  return {
    global: palette.global.filter((s) => s.id !== id),
    local: Object.fromEntries(Object.entries(palette.local).map(([doc, list]) => [doc, list.filter((s) => s.id !== id)])),
  }
}

export function resolveSwatch(
  palette: Palette,
  ref: SwatchRef,
  documentId?: string,
): Swatch | undefined {
  const local = documentId ? palette.local[documentId]?.find((s) => s.id === ref.swatchId) : undefined
  return local ?? palette.global.find((s) => s.id === ref.swatchId)
}

/** Is this exact colour already a swatch? Stops a palette of nine near-blacks. */
export function findByColor(
  palette: Palette,
  color: CreativeColor,
  documentId?: string,
): Swatch | undefined {
  const pool = [...(documentId ? (palette.local[documentId] ?? []) : []), ...palette.global]
  return pool.find((s) => colorEquals(s.color, color))
}

/**
 * Promote a local swatch to the project palette. The document's copy is
 * removed rather than left behind, so a colour is not simultaneously two
 * swatches with the same name and a diverging future.
 */
export function promoteSwatch(palette: Palette, documentId: string, id: string): Palette {
  const list = palette.local[documentId] ?? []
  const swatch = list.find((s) => s.id === id)
  if (!swatch) return palette
  return {
    global: [...palette.global, { ...swatch, scope: 'global' }],
    local: { ...palette.local, [documentId]: list.filter((s) => s.id !== id) },
  }
}

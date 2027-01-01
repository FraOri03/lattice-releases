import { embedLinked, ENGLISH_LINK_WORDS, type LinkWords } from './linkedObjects'
import { ENGLISH_KIND_WORDS, rasterizeLayer, type LayerKindWords } from './layerKinds'
import type { ForgeEditor } from './editor'

/**
 * How placed content arrives (28.11): a link, a copy, or pixels — asked, never
 * assumed (#169: "placing Trace content always asks how… and remembers
 * per-project preference"; 25.6: no silent conversion).
 *
 * - **link**: a smart object that stays tied to its source and updates when the
 *   source changes (28.3);
 * - **embed**: the picture as it is now, kept inside this document as pixels;
 *   the link is dropped and nothing will update it;
 * - **rasterize**: pixels, and nothing of what made them is kept.
 *
 * Embedding and rasterising are each their own undoable step after the placement,
 * so a person who chose either can take it back one step at a time. The choice is
 * remembered for the project on this machine — a way of working, not document
 * state — and is what the dialogue offers first the next time, never what it does
 * without asking.
 */

export type PlaceHow = 'link' | 'embed' | 'rasterize'

export const PLACE_HOWS: readonly PlaceHow[] = ['link', 'embed', 'rasterize']

const KEY = 'lattice.forge.placeHow.v1'

export function readPlaceHow(projectId: string): PlaceHow {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>
    return PLACE_HOWS.find((h) => h === all[projectId]) ?? 'link'
  } catch {
    return 'link'
  }
}

export function writePlaceHow(projectId: string, how: PlaceHow): void {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>
    all[projectId] = how
    localStorage.setItem(KEY, JSON.stringify(all))
  } catch {
    // a private window or a full store: the choice still applies now, it is only not remembered
  }
}

/** Carry out the choice on a layer just placed as a link: nothing for a link, the next step for the others. */
export async function finishPlacement(editor: ForgeEditor, id: string, how: PlaceHow, linkWords: LinkWords = ENGLISH_LINK_WORDS, kindWords: LayerKindWords = ENGLISH_KIND_WORDS): Promise<boolean> {
  if (how === 'link') return true
  if (how === 'embed') return embedLinked(editor, id, linkWords)
  return rasterizeLayer(editor, id, kindWords)
}

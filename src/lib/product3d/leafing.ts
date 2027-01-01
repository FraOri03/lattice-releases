import { pairAt, pairsIn, type ProductDoc, type ViewId } from './model'
import { productType } from './catalogue'

/**
 * Where a book is open (28.18), as one number: 0 is closed with its front up,
 * 1 its cover turned back on the first pair, and so on to the last pair; one more
 * and it is closed on its back. Between two of them something is in the air: the
 * cover, a page, or the back cover.
 */
export interface Leafing {
  at: number
  /** Degrees between its halves where it is open: less than 180 is ajar. */
  ajar: number
  /** −1 to 1: whether the tip of what turns is ahead of its foot, as in a hand, or behind it. */
  lean: number
  /** −1 to 1: which corner it is held by, the foot or the head. */
  corner: number
}

export const isBook = (doc: ProductDoc): boolean => productType(doc.type).form === 'book'
export const pairsOf = (doc: ProductDoc): number => (doc.inside ? pairsIn(doc.inside.pages.length) : 1)
/** Closed on its back. */
export const lastStop = (doc: ProductDoc): number => pairsOf(doc) + 1

/** The book as it was left, as a view shows it: a face shows it closed, and its inside always open. */
export function restIn(doc: ProductDoc, view: ViewId): Leafing {
  if (view === 'front' || view === 'back') return { at: 0, ajar: 180, lean: 0, corner: 0 }
  const rest = restOf(doc)
  return view === 'detail' ? { ...rest, at: (doc.inside?.openAt ?? 0) + 1, ajar: Math.max(165, doc.build.opening) } : rest
}

const restOf = (doc: ProductDoc): Leafing => ({ at: doc.build.opening > 0 ? (doc.inside?.openAt ?? 0) + 1 : 0, ajar: doc.build.opening || 180, lean: 0, corner: 0 })

/** The pages a book shows around a place in it: what is seen, and what a turn either way brings up. */
export function pagesAround(doc: ProductDoc, at: number): string[] {
  const { inside } = doc
  if (!inside) return []
  const pairs = pairsOf(doc)
  const here = Math.floor(at) - 1
  const out = new Set<string>()
  // nearest first: they are drawn one at a time
  for (const j of [here, here + 1, here - 1, here + 2]) if (j >= 0 && j < pairs) for (const v of pairAt({ ...inside, openAt: j }, false)) if (v) out.add(v)
  return [...out]
}

/** The view left at a place, kept with the product: null for closed on its back, which is only looked at. */
export function leftAt(doc: ProductDoc, l: Leafing): { openAt: number; opening: number } | null {
  const at = Math.round(l.at)
  if (at === 0) return { openAt: doc.inside?.openAt ?? 0, opening: 0 }
  return at > pairsOf(doc) ? null : { openAt: at - 1, opening: Math.round(l.ajar) }
}

/**
 * How far round a page is, 0–1, when the hand on it has gone this far across:
 * both it and where it was taken are in widths of a page. A book being opened
 * moves over to make room for itself, and what is held moves with it.
 */
export function roundFrom(travel: number, reach: number, opening: boolean): number {
  const gone = (p: number) => reach * (1 - Math.cos(Math.PI * p)) - (opening ? 0.5 * p * p * (3 - 2 * p) : 0)
  let [low, high] = [0, 1]
  for (let i = 0; i < 24; i++) {
    const p = (low + high) / 2
    if (gone(p) < travel) low = p
    else high = p
  }
  return low < 1e-6 ? 0 : (low + high) / 2
}

import { MATERIALS } from './catalogue'
import type { ProductDoc } from './model'
import { lookOf, type PaperLook } from './papers.js'

/** What a side of a product is printed on, as light meets it: a paper of the catalogue, or the material. */
export function groundOf(doc: ProductDoc, of: 'paper' | 'insidePaper' = 'paper'): PaperLook {
  const chosen = doc[of] && lookOf(doc[of])
  if (chosen) return of === 'paper' && doc.materialColor ? { ...chosen, color: doc.materialColor } : chosen
  const color = doc.materialColor ?? MATERIALS[doc.material].color
  const plain = doc.material === 'uncoated' || doc.material === 'kraft'
  // the pages of a book are paper, whatever its cover is
  if (of === 'insidePaper') return { color: plain ? color : '#fbfaf6', roughness: Math.max(0.7, doc.roughness), grain: 'smooth', coated: !plain }
  return { color, roughness: doc.roughness, grain: 'smooth', coated: !plain }
}

/** The colour of what a product is printed on. */
export const paperOf = (doc: ProductDoc): string => groundOf(doc).color

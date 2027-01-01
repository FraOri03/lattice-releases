import { productType } from './catalogue'
import type { ProductDoc, ViewId } from './model'

/** The frame a picture of a product has when nobody gives one: 2,400 px along its longest side, as tall as the thing is. */
export function frameOf(doc: ProductDoc, view: ViewId): { width: number; height: number } {
  const { form } = productType(doc.type)
  if (view === 'detail' && form === 'book') return { width: 2400, height: 1800 }
  if (form === 'rollup' || form === 'floor' || form === 'totem') return { width: 1600, height: 2400 }
  if (form === 'card' || form === 'foldCard' || doc.width > doc.height * 1.05) return { width: 2400, height: 1800 }
  return { width: 2000, height: 2400 }
}

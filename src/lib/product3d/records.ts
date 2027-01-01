import type { Records } from '../creative/services/sharedRecords.js'
import { normalizeProduct, type ProductDoc } from './model.js'

/**
 * A product shared (45.1): a record for each of its fields, and one for each
 * field of what is nested, so that one person turns the light while another
 * takes the artwork again.
 *
 * Shared with the server, which writes the same records for an agent (28.18):
 * relative imports, with `.js`.
 */
export const PRODUCT_RECORDS = 'forge.product'
const NESTED: readonly string[] = ['surfaces', 'build', 'pose', 'views', 'studio']

export function flattenProduct(doc: ProductDoc): Records {
  const out = new Map<string, unknown>()
  for (const [key, value] of Object.entries(doc)) {
    if (NESTED.includes(key)) for (const [k, v] of Object.entries(value as object)) out.set(`${key}|${k}`, v)
    else out.set(key, value)
  }
  return out
}

export function buildProduct(records: Records): ProductDoc | null {
  const raw: Record<string, unknown> = {}
  for (const [key, value] of records) {
    const [head, field] = key.split('|')
    if (field) ((raw[head] ??= {}) as Record<string, unknown>)[field] = value
    else raw[head] = value
  }
  return normalizeProduct(raw)
}

/** Each record is a thing of its own: undoing an agent's work goes field by field. */
export const objectOfRecord = (key: string): string => key

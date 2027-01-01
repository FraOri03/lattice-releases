let lastMs = 0
let sequence = 0

/**
 * Short unique id, e.g. "card_m4k2x1a9q".
 *
 * Unique within this page however many are minted in one millisecond (26.14):
 * a time and five random characters alone collided now and then when an
 * import or a paste minted thousands of ids in a tight loop — about one run in
 * thirty at two thousand per millisecond, an object overwriting another. Ids
 * minted in the millisecond of the one before carry a count after the random
 * part; every part before it has a fixed length, so no two can read alike.
 */
export function nid(prefix = 'id'): string {
  const now = Date.now()
  sequence = now === lastMs ? sequence + 1 : 0
  lastMs = now
  const random = Math.random().toString(36).slice(2, 7).padEnd(5, '0')
  return `${prefix}_${now.toString(36)}${random}${sequence ? sequence.toString(36) : ''}`
}

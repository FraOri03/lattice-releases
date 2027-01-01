import type { PitchBody, PitchComponent, PitchScene } from './model.js'

/**
 * A deck as a flat map of parts (43.14, 44.2).
 *
 * The deck's theme, settings, stage and sections; each asset; each scene's own
 * fields, its steps and its components, one by one; and the two orders (scenes
 * in the deck, components in a scene). It is the grain two people's work is
 * compared at (`merge.ts`) and the grain a shared deck is stored at
 * (`deckDoc.ts`), so what does not overlap in one cannot collide in the other.
 *
 * Imported by the server as well as the browser: relative imports, with `.js`.
 */

export type Parts = Map<string, unknown>

export const DECK_FIELDS = ['theme', 'settings', 'stage', 'sections'] as const

export function flatten(body: PitchBody): Parts {
  const parts: Parts = new Map()
  for (const f of DECK_FIELDS) if (body[f] !== undefined) parts.set(`deck:${f}`, body[f])
  for (const [id, a] of Object.entries(body.assets)) parts.set(`asset:${id}`, a)
  parts.set('order:scenes', body.scenes.map((s) => s.id))
  for (const s of body.scenes) {
    const { components, steps, ...own } = s
    parts.set(`scene:${s.id}`, own)
    parts.set(`steps:${s.id}`, steps)
    parts.set(`order:${s.id}`, components.map((c) => c.id))
    for (const c of components) parts.set(`component:${s.id}:${c.id}`, c)
  }
  return parts
}

const json = (v: unknown) => (v === undefined ? undefined : JSON.stringify(v))
export const same = (a: unknown, b: unknown) => a === b || json(a) === json(b)

/**
 * `next`, holding the very objects of `prev` wherever a part reads the same.
 * A deck read again from its document is all new objects; with this, what did
 * not change is the same object still, so nothing compares or draws it twice.
 */
export function reuse(prev: PitchBody, next: PitchBody): PitchBody {
  const before = flatten(prev)
  const parts: Parts = new Map()
  for (const [key, value] of flatten(next)) parts.set(key, same(before.get(key), value) ? before.get(key) : value)
  return unflatten(next, parts)
}

export function unflatten(shape: PitchBody, parts: Parts): PitchBody {
  const deck: Partial<PitchBody> = {}
  for (const f of DECK_FIELDS) {
    // absent here means one side took it away
    ;(deck as Record<string, unknown>)[f] = parts.get(`deck:${f}`)
  }
  const assets: PitchBody['assets'] = {}
  for (const [k, v] of parts) if (k.startsWith('asset:')) assets[k.slice(6)] = v as PitchBody['assets'][string]
  const scenes: PitchScene[] = ((parts.get('order:scenes') as string[]) ?? []).map((sid) => {
    const own = parts.get(`scene:${sid}`) as Omit<PitchScene, 'components' | 'steps'>
    const components = ((parts.get(`order:${sid}`) as string[]) ?? []).map((cid) => parts.get(`component:${sid}:${cid}`) as PitchComponent)
    return { ...own, components, steps: (parts.get(`steps:${sid}`) as PitchScene['steps']) ?? [] } as PitchScene
  })
  return { ...shape, ...deck, assets, scenes }
}

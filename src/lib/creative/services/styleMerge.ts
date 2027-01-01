import { styleChain, type TypeStyles } from './typeStyles'

/**
 * Styles that come with something from another document (29.6): a paste, or an
 * import. A style is the same one when it has the same id, else when it has the
 * same name. When the two say different things, `keep` leaves this document's
 * and what comes in is set in it; `replace` gives this document's the look of
 * the one coming in; `rename` brings that one in beside it, under another name.
 */
export type StyleConflict = 'keep' | 'replace' | 'rename'

interface Named {
  id: string
  name: string
  basedOn: string | null
}

export interface MergedStyles<T> {
  list: readonly T[]
  /** What each style that came in is called here. */
  ids: ReadonlyMap<string, string>
  /** The names two different styles had. */
  conflicts: readonly string[]
}

/** Everything of a style but which one it is. */
function content(s: Named, ids: ReadonlyMap<string, string>): string {
  const { id: _i, name: _n, ...rest } = s as Named & Record<string, unknown>
  const flat = (v: unknown): unknown => (Array.isArray(v) ? v.map(flat) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, flat(x)])) : v)
  return JSON.stringify(flat({ ...rest, basedOn: s.basedOn && (ids.get(s.basedOn) ?? s.basedOn) }))
}

export function mergeStyleList<T extends Named>(into: readonly T[], from: readonly T[], used: Iterable<string>, policy: StyleConflict, newId: () => string): MergedStyles<T> {
  const list = [...into]
  const ids = new Map<string, string>()
  const conflicts: string[] = []
  // what each is based on comes first, so that it is known by its name here
  const coming = new Map([...used].flatMap((id) => styleChain(from, id)).map((s) => [s.id, s]))
  for (const s of coming.values()) {
    const here = list.find((x) => x.id === s.id) ?? list.find((x) => x.name === s.name)
    const mine = { ...s, basedOn: s.basedOn && (ids.get(s.basedOn) ?? null) }
    if (!here) {
      ids.set(s.id, s.id)
      list.push(mine)
      continue
    }
    ids.set(s.id, here.id)
    if (content(s, ids) === content(here, new Map())) continue
    conflicts.push(s.name)
    if (policy === 'replace') list[list.indexOf(here)] = { ...mine, id: here.id, name: here.name }
    else if (policy === 'rename') {
      const taken = new Set(list.map((x) => x.name))
      let n = 2
      while (taken.has(`${s.name} ${n}`)) n++
      const id = newId()
      ids.set(s.id, id)
      list.push({ ...mine, id, name: `${s.name} ${n}` })
    }
  }
  // a style that names another it goes with names it as it is called here
  const placed = new Set(ids.values())
  return {
    list: list.map((s) => {
      const next = (s as T & { next?: string | null }).next
      return next && placed.has(s.id) && !into.includes(s) && ids.has(next) ? { ...s, next: ids.get(next) } : s
    }),
    ids,
    conflicts,
  }
}

export interface MergedTypeStyles {
  styles: TypeStyles
  paragraph: ReadonlyMap<string, string>
  character: ReadonlyMap<string, string>
  conflicts: readonly string[]
}

export function mergeTypeStyles(into: TypeStyles, from: TypeStyles, used: { paragraph: Iterable<string>; character: Iterable<string> }, policy: StyleConflict, newId: () => string): MergedTypeStyles {
  const paragraph = mergeStyleList(into.paragraph, from.paragraph, used.paragraph, policy, newId)
  const character = mergeStyleList(into.character, from.character, used.character, policy, newId)
  return { styles: { ...into, paragraph: paragraph.list, character: character.list }, paragraph: paragraph.ids, character: character.ids, conflicts: [...paragraph.conflicts, ...character.conflicts] }
}

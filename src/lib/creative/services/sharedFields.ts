import type * as Y from 'yjs'

/**
 * A value shared field by field (29.14): what two people change in different
 * places of one record both stays, and what they change in the same place is
 * one person's, whole.
 *
 * A record is kept as it was when it was made, and beside it what has changed
 * since, each change under the path of the field it is of. So a document put in
 * the shared state costs an entry a record and not one a field, and an edit
 * costs the fields it altered.
 *
 * Which fields are fields is the environment's to say ({@link Opened}): a colour
 * is one value, because half of one person's and half of another's is a colour
 * nobody chose.
 *
 * ## Lists
 *
 * A list whose members have an `id` is opened by member. Its order is one value,
 * the last writer's; a member that order does not name — put in by somebody else
 * at the same moment — goes after the one it was put after, so nothing added is
 * dropped by somebody else's sorting.
 */
export type Opened = (path: readonly string[]) => boolean

type Raw = Record<string, unknown>
interface Named {
  id: string
}

/** One field's change: `[value]`, `[value, after]` for a member of a list, `[]` when it is gone. */
type Stored = readonly unknown[]
export type FieldChanges = ReadonlyMap<string, Stored>

const SEP = '\u001F'
const BASE = ''
const ORDER = '@'
const member = (id: string) => `#${id}`

const isRaw = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v)
const isNamed = (v: unknown): v is readonly Named[] => Array.isArray(v) && v.every((x) => isRaw(x) && typeof x.id === 'string')

export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameValue(x, b[i]))
  const x = a as Raw
  const y = b as Raw
  const keys = Object.keys(x).filter((k) => x[k] !== undefined)
  return keys.length === Object.keys(y).filter((k) => y[k] !== undefined).length && keys.every((k) => sameValue(x[k], y[k]))
}

/** What of a value changed, by field. */
export function fieldChanges(before: unknown, after: unknown, opened: Opened): Map<string, Stored> {
  const out = new Map<string, Stored>()
  const visit = (a: unknown, b: unknown, path: string[]) => {
    if (a === b || sameValue(a, b)) return
    const open = opened(path)
    if (open && isRaw(a) && isRaw(b)) {
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (b[k] === undefined) a[k] !== undefined && out.set([...path, k].join(SEP), [])
        else if (a[k] === undefined) out.set([...path, k].join(SEP), [b[k]])
        else visit(a[k], b[k], [...path, k])
      }
      return
    }
    if (open && isNamed(a) && isNamed(b)) {
      const was = new Map(a.map((x) => [x.id, x]))
      const kept = new Set(b.map((x) => x.id))
      for (const id of was.keys()) if (!kept.has(id)) out.set([...path, member(id)].join(SEP), [])
      b.forEach((x, i) => {
        const old = was.get(x.id)
        if (old) visit(old, x, [...path, member(x.id)])
        else out.set([...path, member(x.id)].join(SEP), [x, b[i - 1]?.id ?? null])
      })
      // what is left in the order it was in says nothing about order
      const stays = a.filter((x) => kept.has(x.id))
      if (stays.length !== b.length || stays.some((x, i) => x.id !== b[i].id)) out.set([...path, ORDER].join(SEP), [b.map((x) => x.id)])
      return
    }
    out.set(path.join(SEP), [b])
  }
  visit(before, after, [])
  return out
}

interface Node {
  own?: Stored
  children?: Map<string, Node>
}

function withNode(value: unknown, node: Node): unknown {
  let v = node.own?.length ? node.own[0] : value
  if (!node.children) return v
  if (isRaw(v)) {
    const next: Raw = { ...v }
    for (const [k, child] of node.children) {
      // a field of something that was taken away meanwhile is not a new one
      if (!child.own && !(k in next)) continue
      if (child.own && !child.own.length) delete next[k]
      else next[k] = withNode(next[k], child)
    }
    v = next
  } else if (isNamed(v)) {
    const { children } = node
    const list = new Map<string, Named>(v.map((x) => [x.id, x]))
    const order = v.map((x) => x.id)
    const placed: [string, string | null][] = []
    for (const [k, child] of children) {
      if (k === ORDER) continue
      const id = k.slice(1)
      if (child.own && !child.own.length) list.delete(id)
      else if (child.own || list.has(id)) {
        if (!list.has(id)) placed.push([id, (child.own?.[1] as string | null | undefined) ?? null])
        list.set(id, withNode(list.get(id), child) as Named)
      }
    }
    const said = children.get(ORDER)?.own?.[0]
    const now = (Array.isArray(said) ? (said as string[]) : order).filter((id) => list.has(id))
    const known = new Set(now)
    // the ones that order leaves out: those of the value itself where they were, those put in after what they were put after
    const rest: [string, string | null][] = [...order.flatMap((id, i): [string, string | null][] => (known.has(id) || !list.has(id) ? [] : [[id, order[i - 1] ?? null]])), ...placed.filter(([id]) => !known.has(id) && list.has(id)).sort((a, b) => (a[0] < b[0] ? 1 : -1))]
    for (let waiting = rest; waiting.length; ) {
      const later: typeof rest = []
      for (const [id, after] of waiting) {
        const at = after === null ? -1 : now.indexOf(after)
        if (at < 0 && after !== null && waiting.some(([other]) => other === after)) later.push([id, after])
        else now.splice(after === null ? 0 : at < 0 ? now.length : at + 1, 0, id)
      }
      if (later.length === waiting.length) {
        now.push(...later.map(([id]) => id))
        break
      }
      waiting = later
    }
    v = now.map((id) => list.get(id)!)
  }
  return v
}

/** A value with changes made to it. What the changes are of and is not there any more is left alone. */
export function withChanges<T>(value: T, changes: Iterable<readonly [string, Stored]>): T {
  const root: Node = {}
  for (const [path, own] of changes) {
    let node = root
    if (path !== '') {
      for (const k of path.split(SEP)) {
        const children = (node.children ??= new Map<string, Node>())
        let next = children.get(k)
        if (!next) children.set(k, (next = {}))
        node = next
      }
    }
    node.own = own
  }
  return withNode(value, root) as T
}

/** Where the changes of a record are kept, beside what else its map has. */
const FIELD = 'f:'

/** Put a record in a map of the shared state, whole. */
export function writeRecord(map: Y.Map<unknown>, value: unknown): void {
  for (const k of [...map.keys()]) if (k.startsWith(FIELD)) map.delete(k)
  map.set(FIELD + BASE, [structuredClone(value)])
}

/** Write what changed of it, and nothing else. */
export function updateRecord(map: Y.Map<unknown>, changes: FieldChanges): void {
  if (!changes.size) return
  if (changes.has(BASE)) return writeRecord(map, changes.get(BASE)![0])
  // what was changed inside a field that is now another value was of the one before
  if (map.size > 1) {
    for (const k of [...map.keys()]) {
      if (!k.startsWith(FIELD) || k === FIELD) continue
      const path = k.slice(FIELD.length)
      for (let at = path.lastIndexOf(SEP); at > 0; at = path.lastIndexOf(SEP, at - 1)) {
        const above = path.slice(0, at)
        if (!changes.has(above)) continue
        map.delete(k)
        break
      }
    }
  }
  for (const [path, stored] of changes) map.set(FIELD + path, structuredClone(stored))
}

/** The record a map holds, or `undefined`. */
export function readRecord(map: Y.Map<unknown>): unknown {
  const base = map.get(FIELD + BASE) as Stored | undefined
  if (!base) return undefined
  const changes: [string, Stored][] = []
  // by path, so that every copy of the state is read to the same value
  for (const k of [...map.keys()].sort()) if (k.startsWith(FIELD) && k !== FIELD) changes.push([k.slice(FIELD.length), map.get(k) as Stored])
  return changes.length ? withChanges(base[0], changes) : base[0]
}

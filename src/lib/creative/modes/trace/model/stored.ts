import * as Y from 'yjs'
import type { CreativeObject, CreativeObjectFlags, DomainPayload } from '../../../object/node.js'
import type { Matrix } from '../../../object/transform.js'
import type { TextSpan } from '../../../services/richText.js'
import type { Subpath } from '../geometry/path.js'

/**
 * How a Trace drawing is kept in its shared document: the names of its maps
 * and what every object of it has there. `crdt.ts` binds an editor to it;
 * `agent/` reads and writes it with no editor, on the server (26.21).
 *
 * Shared with the server: relative imports, with `.js`, and none of
 * `types.ts`, whose types reach all of the suite.
 */

export const OBJECTS = 'trace.objects'
export const DOCUMENT = 'trace.document'
export const SYMBOLS = 'trace.symbols'

export type YObject = Y.Map<unknown>

const KNOWN_OBJECT_KEYS = new Set([
  'id',
  'parentId',
  'order',
  'name',
  'transform',
  'flags',
  'metadata',
  'references',
  'schema',
  'domain',
])

export function encodeSubpath(sp: Subpath): { c: boolean; p: number[]; k: string } {
  return { c: sp.closed, p: sp.pts.slice(), k: sp.kinds }
}

/**
 * A subpath is a one-key `Y.Map` — a **register**. Replacing its value is a
 * last-writer-wins write, which is the defined behaviour for two people editing
 * the same subpath. Storing the value straight in the array instead would make
 * a replacement a delete plus an insert, and two concurrent replacements would
 * then merge into *two* subpaths — a duplicate neither author drew.
 */
export function subpathRegister(sp: Subpath): Y.Map<unknown> {
  const register = new Y.Map<unknown>()
  register.set('v', encodeSubpath(sp))
  return register
}

export function decodeSubpath(raw: unknown): Subpath {
  const value = raw instanceof Y.Map ? raw.get('v') : raw
  const v = (value ?? {}) as { c?: unknown; p?: unknown; k?: unknown }
  return {
    closed: v.c === true,
    pts: Array.isArray(v.p) ? (v.p as number[]).slice() : [],
    kinds: typeof v.k === 'string' ? v.k : '',
  }
}

export function writeSubpaths(ymap: YObject, subpaths: readonly Subpath[]): void {
  const g = new Y.Array<unknown>()
  g.push(subpaths.map(subpathRegister))
  ymap.set('g', g)
}

export function readSubpaths(ymap: YObject): Subpath[] {
  const g = ymap.get('g')
  return g instanceof Y.Array ? g.toArray().map(decodeSubpath) : []
}

export function extrasOf(object: object): Record<string, unknown> {
  const extras: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(object)) if (!KNOWN_OBJECT_KEYS.has(k)) extras[k] = v
  return extras
}

/** Everything of an object but its domain. */
export function writeBase(ymap: YObject, object: CreativeObject<DomainPayload>): void {
  ymap.set('p', object.parentId)
  ymap.set('o', object.order)
  ymap.set('t', [...object.transform])
  ymap.set('n', object.name)
  ymap.set('f', { ...object.flags })
  ymap.set('m', {
    metadata: object.metadata,
    references: object.references,
    schema: object.schema,
    extras: extrasOf(object),
  })
}

export function readBase<D extends DomainPayload>(id: string, ymap: YObject, domain: D): CreativeObject<D> {
  const m = (ymap.get('m') as { metadata?: unknown; references?: unknown; schema?: unknown; extras?: unknown }) ?? {}
  const transform = ymap.get('t')
  return {
    ...((m.extras as Record<string, unknown>) ?? {}),
    id,
    parentId: (ymap.get('p') as string | null) ?? null,
    order: (ymap.get('o') as string) ?? 'V',
    name: (ymap.get('n') as string) ?? '',
    transform: (Array.isArray(transform) && transform.length === 6 ? transform : [1, 0, 0, 1, 0, 0]) as unknown as Matrix,
    flags: (ymap.get('f') as CreativeObjectFlags) ?? {
      hidden: false,
      excludeFromExport: false,
      locked: false,
      hitTestable: true,
    },
    metadata: (m.metadata as CreativeObject['metadata']) ?? {},
    references: (m.references as CreativeObject['references']) ?? [],
    schema: typeof m.schema === 'number' ? m.schema : 1,
    domain,
  }
}

/** JSON with object keys sorted, so two equal values always print the same. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v
    const sorted: Record<string, unknown> = {}
    for (const k of Object.keys(v as Record<string, unknown>).sort()) {
      sorted[k] = (v as Record<string, unknown>)[k]
    }
    return sorted
  })
}

/* ---------------- text content, as a Y.Text (26.8) ---------------- */

type Chars = { ch: string; key: string; a: Record<string, unknown> }[]

export function charsOf(content: readonly TextSpan[]): Chars {
  const out: Chars = []
  for (const span of content) {
    const a = (span.attributes ?? {}) as Record<string, unknown>
    const key = canonicalJson(a)
    for (const ch of span.insert) out.push({ ch, key, a })
  }
  return out
}

/** Every attribute key a span list uses: an insertion clears the ones it has not got. */
export function keysOf(...lists: Chars[]): Set<string> {
  const keys = new Set<string>()
  for (const list of lists) for (const c of list) for (const k of Object.keys(c.a)) keys.add(k)
  return keys
}

export function withNulls(a: Record<string, unknown>, keys: Set<string>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of keys) out[k] = k in a ? a[k] : null
  return out
}

export function writeText(ytext: Y.Text, content: readonly TextSpan[]): void {
  const chars = charsOf(content)
  const keys = keysOf(chars)
  let at = 0
  for (const span of content) {
    ytext.insert(at, span.insert, withNulls((span.attributes ?? {}) as Record<string, unknown>, keys))
    at += span.insert.length
  }
}

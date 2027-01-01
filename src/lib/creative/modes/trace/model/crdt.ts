import * as Y from 'yjs'
import type { CreativeObjectFlags } from '../../../object/node'
import { childrenOf, treeFromObjects, updateObjects } from '../../../object/tree'
import type { Matrix } from '../../../object/transform'
import type { PathGeometry, Subpath } from '../geometry/path'
import { isValidShape, shapeGeometry } from '../geometry/shapes'
import { applyTracePatch, applyTracePatchStep, subtree, touchedIds, type TracePatch } from './patch'
import { normalizeRich, type TextSpan } from '../../../services/richText'
import { cleanTypeStyles, type TypeStyles } from '../../../services/typeStyles'
import { bindDocument } from './patch'
import { deepEqual } from './diff'
import { mergeOverride, overrideFromParts, overrideParts, sparseOverride } from './overrides'

function hasRemove(patch: TracePatch): boolean {
  return patch.op === 'remove' || (patch.op === 'batch' && patch.patches.some(hasRemove))
}

function hasDocumentStep(patch: TracePatch): boolean {
  if (patch.op === 'batch') return patch.patches.some(hasDocumentStep)
  return (
    patch.op === 'setArtboards' ||
    patch.op === 'setSettings' ||
    patch.op === 'setPatterns' ||
    patch.op === 'setStyles' ||
    patch.op === 'setTypeStyles' ||
    patch.op === 'setSymbols' ||
    patch.op === 'setGuides'
  )
}
import {
  DEFAULT_SETTINGS,
  type Artboard,
  type TraceDomain,
  type TracePattern,
  type GraphicStyle,
  type TraceObject,
  type TracePayload,
  type TraceSettings,
  type TraceSymbol,
  type TraceTree,
  type SymbolOverride,
  type TraceGuide,
} from './types'

/**
 * The CRDT binding of a Trace document (26.1, extended by 26.13).
 *
 * Structure, transforms, metadata and vector geometry are synchronised through
 * Yjs, as `creative-core.md` §5 settles for every creative document; render
 * caches are not. The binding mirrors local patches into a `Y.Doc` and turns
 * remote Yjs updates back into a document the editor can render.
 *
 * ## The representation is chosen for the merge, not the other way round
 *
 * 26.13 asks for exactly that: "concurrent edits to the same path's anchors
 * need a defined merge behaviour, not whatever Yjs happens to do with the
 * chosen representation". So each object is a `Y.Map` of a few independent
 * fields, and the grouping of fields into those keys *is* the merge policy:
 *
 * | key | holds | two people editing it at once |
 * |---|---|---|
 * | `p`, `o` | parent, order | last writer wins per field; a reparent never tears a subtree |
 * | `t` | transform | last writer wins, atomically — never an x from one and a y from the other |
 * | `n`, `f`, `m` | name, flags, metadata | independent of each other and of geometry |
 * | `d` | domain minus geometry (fill rule, appearance, layer props) | last writer wins |
 * | `g` | geometry: a `Y.Array` of **atomic subpaths** | different subpaths merge; the same subpath resolves to one author's whole subpath |
 * | `x` | a text object's content (26.8): a `Y.Text` with its formatting | two people typing in one text both keep their words, in an order every client agrees on; formatting merges by range |
 * | `v` | a symbol instance's overrides (26.9): a `Y.Map` keyed by the overridden object's path and, since 37.11, the part of its override — `card#opacity`, `card#item:ap_1` | overrides of different objects merge, and so do different properties, items and effects of one object; one part is last writer wins |
 *
 * The document's symbols (26.9) are a map of their own, one entry per symbol:
 * two people editing two definitions keep both, and one definition edited by
 * two at once is the last writer's — a definition is written as a whole, by
 * each commit that edits its main on the canvas (37.10).
 *
 * So recolouring a path while a colleague moves it keeps both, and so does
 * editing different subpaths of one compound path. Two people editing *the
 * same subpath* at the same moment get one person's subpath, complete and
 * well-formed — never an interleaving of two sets of anchor edits, which would
 * be a curve neither of them drew, with handles computed against geometry that
 * no longer exists. Finer granularity (an entry per anchor) was measured
 * against the 25.7 target and rejected: at 50,000 paths it is on the order of
 * a million CRDT items, a memory cost paid on every open for a merge case
 * that is rare and whose "merged" result is usually wrong anyway.
 *
 * ## Repairs happen in the projection, deterministically
 *
 * Concurrency can produce a state no single client would: a child inserted
 * into a group another client deleted, or two groups each moved into the other.
 * The Yjs state is not rewritten to fix that — a repair written back would be
 * one more concurrent edit to race. Instead the *projection* repairs it, by a
 * rule every client applies identically to identical state: an orphan is shown
 * in the first layer, and a cycle is broken at its smallest id. The raw parent
 * is remembered, so if the deleted group comes back (an undo re-inserts it with
 * its old id) the child returns to it.
 */

/**
 * Between an overridden object's path and the part of its override (37.11):
 * a path is object ids joined by `/`, and an id never has one.
 */
const PART = '#'

/** An instance's overrides as the `v` map holds them: one entry per part of each object's override. */
function flatOverrides(overrides: Readonly<Record<string, SymbolOverride>> | undefined): Map<string, unknown> {
  const out = new Map<string, unknown>()
  for (const [path, override] of Object.entries(overrides ?? {})) for (const [part, value] of overrideParts(override)) out.set(path + PART + part, value)
  return out
}

const OBJECTS = 'trace.objects'
const DOCUMENT = 'trace.document'
const SYMBOLS = 'trace.symbols'

type YObject = Y.Map<unknown>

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

function encodeSubpath(sp: Subpath): { c: boolean; p: number[]; k: string } {
  return { c: sp.closed, p: sp.pts.slice(), k: sp.kinds }
}

/**
 * A subpath is a one-key `Y.Map` — a **register**. Replacing its value is a
 * last-writer-wins write, which is the defined behaviour for two people editing
 * the same subpath. Storing the value straight in the array instead would make
 * a replacement a delete plus an insert, and two concurrent replacements would
 * then merge into *two* subpaths — a duplicate neither author drew.
 */
function subpathRegister(sp: Subpath): Y.Map<unknown> {
  const register = new Y.Map<unknown>()
  register.set('v', encodeSubpath(sp))
  return register
}

function decodeSubpath(raw: unknown): Subpath {
  const value = raw instanceof Y.Map ? raw.get('v') : raw
  const v = (value ?? {}) as { c?: unknown; p?: unknown; k?: unknown }
  return {
    closed: v.c === true,
    pts: Array.isArray(v.p) ? (v.p as number[]).slice() : [],
    kinds: typeof v.k === 'string' ? v.k : '',
  }
}

function subpathEquals(a: Subpath, b: Subpath): boolean {
  if (a.closed !== b.closed || a.kinds !== b.kinds || a.pts.length !== b.pts.length) return false
  for (let i = 0; i < a.pts.length; i++) if (a.pts[i] !== b.pts[i]) return false
  return true
}

function domainWithoutGeometry(domain: TraceDomain): Record<string, unknown> {
  if (domain.type === 'trace.instance') {
    const { overrides: _overrides, ...rest } = domain
    return rest
  }
  if (domain.type === 'trace.text') {
    const { content: _content, ...rest } = domain
    return rest
  }
  if (domain.type !== 'trace.path') return { ...domain }
  const { geometry: _geometry, ...rest } = domain
  return rest
}

/* ------------------------------------------------------------------ */
/* Text content, as a Y.Text (26.8)                                     */
/* ------------------------------------------------------------------ */

type Chars = { ch: string; key: string; a: Record<string, unknown> }[]

function charsOf(content: readonly TextSpan[]): Chars {
  const out: Chars = []
  for (const span of content) {
    const a = (span.attributes ?? {}) as Record<string, unknown>
    const key = canonicalJson(a)
    for (const ch of span.insert) out.push({ ch, key, a })
  }
  return out
}

/** Every attribute key a span list uses: an insertion clears the ones it has not got. */
function keysOf(...lists: Chars[]): Set<string> {
  const keys = new Set<string>()
  for (const list of lists) for (const c of list) for (const k of Object.keys(c.a)) keys.add(k)
  return keys
}

function withNulls(a: Record<string, unknown>, keys: Set<string>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of keys) out[k] = k in a ? a[k] : null
  return out
}

function writeText(ytext: Y.Text, content: readonly TextSpan[]): void {
  const chars = charsOf(content)
  const keys = keysOf(chars)
  let at = 0
  for (const span of content) {
    ytext.insert(at, span.insert, withNulls((span.attributes ?? {}) as Record<string, unknown>, keys))
    at += span.insert.length
  }
}

/**
 * Write the difference between two contents: the unchanged ends stay, a
 * change of formatting only is a format of its range (so a colleague typing
 * inside it keeps their characters), anything else a delete and an insert of
 * the changed middle.
 */
function updateText(ytext: Y.Text, before: readonly TextSpan[], after: readonly TextSpan[]): void {
  const a = charsOf(before)
  const b = charsOf(after)
  let head = 0
  while (head < a.length && head < b.length && a[head].ch === b[head].ch && a[head].key === b[head].key) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail].ch === b[b.length - 1 - tail].ch && a[a.length - 1 - tail].key === b[b.length - 1 - tail].key) tail++
  const oldMid = a.slice(head, a.length - tail)
  const newMid = b.slice(head, b.length - tail)
  const keys = keysOf(a, b)
  if (oldMid.map((c) => c.ch).join('') === newMid.map((c) => c.ch).join('')) {
    let k = 0
    while (k < newMid.length) {
      let j = k + 1
      while (j < newMid.length && newMid[j].key === newMid[k].key && oldMid[j].key === oldMid[k].key) j++
      if (newMid[k].key !== oldMid[k].key) ytext.format(head + k, j - k, withNulls(newMid[k].a, keys))
      k = j
    }
    return
  }
  if (oldMid.length) ytext.delete(head, oldMid.length)
  let at = head
  let k = 0
  while (k < newMid.length) {
    let j = k + 1
    while (j < newMid.length && newMid[j].key === newMid[k].key) j++
    const text = newMid.slice(k, j).map((c) => c.ch).join('')
    ytext.insert(at, text, withNulls(newMid[k].a, keys))
    at += text.length
    k = j
  }
}

function readText(ytext: unknown): TextSpan[] {
  if (!(ytext instanceof Y.Text)) return normalizeRich([])
  const delta = ytext.toDelta() as { insert?: unknown; attributes?: Record<string, unknown> }[]
  return normalizeRich(
    delta
      .filter((d) => typeof d.insert === 'string')
      .map((d) => {
        const attrs: Record<string, unknown> = {}
        for (const [k, v] of Object.entries(d.attributes ?? {})) if (v !== null && v !== undefined) attrs[k] = v
        return Object.keys(attrs).length ? { insert: d.insert as string, attributes: attrs } : { insert: d.insert as string }
      }),
  )
}

function extrasOf(object: TraceObject): Record<string, unknown> {
  const extras: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(object)) if (!KNOWN_OBJECT_KEYS.has(k)) extras[k] = v
  return extras
}

function writeObject(ymap: YObject, object: TraceObject): void {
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
  ymap.set('d', domainWithoutGeometry(object.domain))
  if (object.domain.type === 'trace.path') {
    const g = new Y.Array<unknown>()
    g.push(object.domain.geometry.subpaths.map(subpathRegister))
    ymap.set('g', g)
  }
  if (object.domain.type === 'trace.text') {
    const x = new Y.Text()
    ymap.set('x', x)
    writeText(x, object.domain.content)
  }
  if (object.domain.type === 'trace.instance') {
    const v = new Y.Map<unknown>()
    for (const [key, value] of flatOverrides(object.domain.overrides)) v.set(key, value)
    ymap.set('v', v)
  }
}

/**
 * An instance's overrides, one part at a time (37.11): an untouched part is
 * not a concurrent edit, so two people changing two properties of one object
 * keep both. A whole override 26.9 wrote under its path is written again a
 * part at a time the first time the instance changes.
 */
function updateOverrides(ymap: YObject, before: Record<string, SymbolOverride> | undefined, after: Record<string, SymbolOverride> | undefined): void {
  let v = ymap.get('v')
  if (!(v instanceof Y.Map)) {
    v = new Y.Map<unknown>()
    ymap.set('v', v)
  }
  const map = v as Y.Map<unknown>
  const prev = flatOverrides(before)
  const next = flatOverrides(after)
  const whole = new Set([...map.keys()].filter((key) => !key.includes(PART)))
  for (const path of whole) map.delete(path)
  for (const key of prev.keys()) if (!next.has(key)) map.delete(key)
  for (const [key, value] of next) {
    if (whole.has(key.slice(0, key.indexOf(PART))) || !jsonEquals(prev.get(key), value)) map.set(key, value)
  }
}

function jsonEquals(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** Write only what changed, so an untouched field is not a concurrent edit. */
function updateObject(ymap: YObject, before: TraceObject, after: TraceObject): void {
  if (before.parentId !== after.parentId) ymap.set('p', after.parentId)
  if (before.order !== after.order) ymap.set('o', after.order)
  if (before.transform !== after.transform && !jsonEquals(before.transform, after.transform)) {
    ymap.set('t', [...after.transform])
  }
  if (before.name !== after.name) ymap.set('n', after.name)
  if (before.flags !== after.flags && !jsonEquals(before.flags, after.flags)) ymap.set('f', { ...after.flags })
  if (
    before.metadata !== after.metadata ||
    before.references !== after.references ||
    before.schema !== after.schema
  ) {
    ymap.set('m', {
      metadata: after.metadata,
      references: after.references,
      schema: after.schema,
      extras: extrasOf(after),
    })
  }
  if (before.domain === after.domain) return
  const d0 = domainWithoutGeometry(before.domain)
  const d1 = domainWithoutGeometry(after.domain)
  if (!jsonEquals(d0, d1)) ymap.set('d', d1)
  if (after.domain.type === 'trace.instance') {
    updateOverrides(ymap, before.domain.type === 'trace.instance' ? before.domain.overrides : undefined, after.domain.overrides)
    return
  }
  if (after.domain.type === 'trace.text') {
    const x = ymap.get('x')
    if (!(x instanceof Y.Text)) {
      const fresh = new Y.Text()
      ymap.set('x', fresh)
      writeText(fresh, after.domain.content)
    } else if (before.domain.type === 'trace.text' && before.domain.content !== after.domain.content) {
      updateText(x, before.domain.content, after.domain.content)
    }
    return
  }
  if (after.domain.type === 'trace.path') {
    const next = after.domain.geometry.subpaths
    let g = ymap.get('g') as Y.Array<unknown> | undefined
    if (!(g instanceof Y.Array)) {
      g = new Y.Array<unknown>()
      g.push(next.map(subpathRegister))
      ymap.set('g', g)
      return
    }
    const prev = before.domain.type === 'trace.path' ? before.domain.geometry.subpaths : []
    // unchanged subpaths at either end keep their registers, so an edit to a
    // compound path's last subpath does not touch its first
    let head = 0
    while (head < prev.length && head < next.length && subpathEquals(prev[head], next[head])) head++
    let tail = 0
    while (
      tail < prev.length - head &&
      tail < next.length - head &&
      subpathEquals(prev[prev.length - 1 - tail], next[next.length - 1 - tail])
    ) {
      tail++
    }
    const prevMid = prev.length - head - tail
    const nextMid = next.length - head - tail
    const overlap = Math.min(prevMid, nextMid)
    // same position, new value: write the register (last writer wins)
    for (let i = 0; i < overlap; i++) {
      const register = g.get(head + i)
      if (register instanceof Y.Map) register.set('v', encodeSubpath(next[head + i]))
      else {
        g.delete(head + i, 1)
        g.insert(head + i, [subpathRegister(next[head + i])])
      }
    }
    if (nextMid > prevMid) {
      g.insert(head + overlap, next.slice(head + overlap, head + nextMid).map(subpathRegister))
    } else if (prevMid > nextMid) {
      g.delete(head + overlap, prevMid - nextMid)
    }
  } else if (ymap.has('g')) {
    ymap.delete('g')
  }
}

function decodeObject(id: string, ymap: YObject): TraceObject | null {
  const d = ymap.get('d') as Record<string, unknown> | undefined
  if (!d || typeof d.type !== 'string') return null
  const m = (ymap.get('m') as { metadata?: unknown; references?: unknown; schema?: unknown; extras?: unknown }) ?? {}
  let domain = { ...d } as unknown as TraceDomain
  if (d.type === 'trace.path') {
    const g = ymap.get('g')
    const subpaths = g instanceof Y.Array ? g.toArray().map(decodeSubpath) : []
    domain = { ...(d as object), geometry: { subpaths } as PathGeometry } as TraceDomain
    // a live shape's geometry is its parameters' (26.4): two people changing
    // one and the other at once must not leave them disagreeing
    const shape = (d as { shape?: unknown }).shape
    if (shape !== undefined && isValidShape(shape)) domain = { ...domain, geometry: shapeGeometry(shape) } as TraceDomain
  }
  if (d.type === 'trace.text') domain = { ...(d as object), content: readText(ymap.get('x')) } as TraceDomain
  if (d.type === 'trace.instance') {
    const v = ymap.get('v')
    const overrides: Record<string, SymbolOverride> = {}
    if (v instanceof Y.Map) {
      // 26.9's whole overrides, and 37.11's parts, which win over them
      const whole = new Map<string, SymbolOverride>()
      const parts = new Map<string, [string, unknown][]>()
      for (const key of v.keys()) {
        const value = v.get(key)
        const at = key.indexOf(PART)
        if (at < 0) {
          if (value && typeof value === 'object') whole.set(key, value as SymbolOverride)
          continue
        }
        const path = key.slice(0, at)
        if (!parts.has(path)) parts.set(path, [])
        parts.get(path)!.push([key.slice(at + PART.length), value])
      }
      // sorted, so that every client builds the same object from the same state
      for (const path of [...new Set([...whole.keys(), ...parts.keys()])].sort()) {
        const own = parts.has(path) ? overrideFromParts(parts.get(path)!.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) : undefined
        const o = whole.has(path) ? sparseOverride(mergeOverride(whole.get(path), own)) : own
        if (o) overrides[path] = o
      }
    }
    const { overrides: _stale, ...rest } = d as Record<string, unknown>
    domain = (Object.keys(overrides).length ? { ...rest, overrides } : rest) as unknown as TraceDomain
  }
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
    metadata: (m.metadata as TraceObject['metadata']) ?? {},
    references: (m.references as TraceObject['references']) ?? [],
    schema: typeof m.schema === 'number' ? m.schema : 1,
    domain,
  }
}

export interface RemoteChange {
  /** Object ids whose Yjs state changed. */
  objects: Set<string>
  /** Settings or artboards changed. */
  document: boolean
}

/**
 * The binding. One per open document per client; the `Y.Doc` it wraps is the
 * one the collaboration provider syncs (26.13), or a standalone doc when the
 * document is edited alone.
 */
export class TraceCrdt {
  readonly doc: Y.Doc
  /** Transactions carrying this are ours, and are not echoed back as remote. */
  readonly origin: object
  private readonly objects: Y.Map<YObject>
  private readonly meta: Y.Map<unknown>
  private readonly symbolMap: Y.Map<unknown>
  private readonly listeners = new Set<(change: RemoteChange) => void>()
  private readonly rawParent = new Map<string, string | null>()
  /** Objects the projection currently shows somewhere other than their stored parent. */
  private readonly repaired = new Set<string>()
  private readonly observer: (events: Y.YEvent<Y.AbstractType<unknown>>[], txn: Y.Transaction) => void
  private readonly metaObserver: (event: Y.YMapEvent<unknown>, txn: Y.Transaction) => void
  private readonly symbolObserver: (event: Y.YMapEvent<unknown>, txn: Y.Transaction) => void

  constructor(doc: Y.Doc = new Y.Doc(), origin: object = {}) {
    this.doc = doc
    this.origin = origin
    this.objects = doc.getMap<YObject>(OBJECTS)
    this.meta = doc.getMap<unknown>(DOCUMENT)
    this.symbolMap = doc.getMap<unknown>(SYMBOLS)
    this.observer = (events, txn) => {
      if (txn.origin === this.origin) return
      const changed = new Set<string>()
      for (const event of events) {
        if (event.target === this.objects) {
          for (const key of (event as Y.YMapEvent<YObject>).keysChanged) changed.add(key)
        } else {
          const first = event.path[0]
          if (typeof first === 'string') changed.add(first)
          else {
            // an event on an object's own map has an empty path; find its key
            const parent = (event.target as Y.AbstractType<unknown>).parent
            if (parent === this.objects) {
              for (const [key, value] of this.objects) {
                if (value === event.target) changed.add(key)
              }
            }
          }
        }
      }
      if (changed.size) this.emit({ objects: changed, document: false })
    }
    this.metaObserver = (_event, txn) => {
      if (txn.origin === this.origin) return
      this.emit({ objects: new Set(), document: true })
    }
    this.symbolObserver = (_event, txn) => {
      if (txn.origin === this.origin) return
      this.emit({ objects: new Set(), document: true })
    }
    this.objects.observeDeep(this.observer)
    this.meta.observe(this.metaObserver)
    this.symbolMap.observe(this.symbolObserver)
  }

  destroy(): void {
    this.objects.unobserveDeep(this.observer)
    this.meta.unobserve(this.metaObserver)
    this.symbolMap.unobserve(this.symbolObserver)
    this.listeners.clear()
  }

  private emit(change: RemoteChange): void {
    for (const fn of this.listeners) fn(change)
  }

  /** Called with every remote change; returns the unsubscribe. */
  onRemote(fn: (change: RemoteChange) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  /** True when the Yjs document holds no Trace content yet. */
  get isEmpty(): boolean {
    return this.objects.size === 0 && !this.meta.has('settings')
  }

  /** Put a whole document into an empty `Y.Doc` — the first client to open it. */
  seed(payload: TracePayload): void {
    this.doc.transact(() => {
      for (const object of Object.values(payload.tree.objects)) {
        const ymap = new Y.Map<unknown>()
        this.objects.set(object.id, ymap)
        writeObject(ymap, object)
      }
      this.meta.set('settings', { ...payload.settings })
      this.meta.set('artboards', payload.artboards.map((a) => ({ ...a })))
      if (payload.guides?.length) this.meta.set('guides', payload.guides.map((g) => ({ ...g })))
      if (payload.patterns?.length) this.meta.set('patterns', payload.patterns)
      if (payload.styles?.length) this.meta.set('styles', payload.styles)
      if (payload.typeStyles) this.meta.set('typeStyles', payload.typeStyles)
      for (const s of payload.symbols ?? []) this.symbolMap.set(s.id, s)
    }, this.origin)
  }

  /**
   * Apply a local patch: to the document, and to the shared state, and return
   * the document the editor should now show.
   *
   * The returned document is the patch applied *and then settled through the
   * same projection a remote change goes through*. Without that step a client
   * keeps its own view of an object the projection had repaired — a child it
   * saw re-homed in the first layer stays there locally even after its group
   * comes back, while every other client puts it back in the group — and the
   * two diverge on exactly the cases the repairs exist for.
   *
   * The binding walks a batch step by step, so a removal inside it removes the
   * subtree that existed at that step.
   */
  commitLocal(before: TracePayload, patch: TracePatch, applied?: TracePayload): TracePayload {
    // `applied` is the patch already applied to `before` by the caller, who had
    // to apply it anyway to know it was legal: at the 25.7 target every extra
    // application is another copy of a fifty-thousand-entry map
    const after = applied ?? applyTracePatch(before, patch)
    this.doc.transact(() => this.write(before, patch, patch.op === 'batch' ? undefined : after), this.origin)
    const touched = new Set(touchedIds(patch))
    // a removal takes its subtree with it; those ids are touched too
    if (hasRemove(patch)) {
      const collect = (p: TracePatch, state: TracePayload): TracePayload => {
        if (p.op === 'batch') {
          let s = state
          for (const q of p.patches) s = collect(q, s)
          return s
        }
        if (p.op === 'remove') for (const id of p.ids) for (const o of subtree(state.tree, id)) touched.add(o.id)
        return applyTracePatchStep(state, p)
      }
      collect(patch, before)
    }
    const documentChanged = hasDocumentStep(patch)
    return this.reproject(after, { objects: touched, document: documentChanged }, false, true)
  }

  private write(before: TracePayload, patch: TracePatch, applied?: TracePayload): TracePayload {
    const after = applied ?? applyTracePatchStep(before, patch)
    switch (patch.op) {
      case 'batch': {
        let state = before
        for (const step of patch.patches) state = this.write(state, step)
        return state
      }
      case 'insert':
        for (const object of patch.objects) {
          const created = after.tree.objects[object.id]
          if (!created) continue
          const ymap = new Y.Map<unknown>()
          this.objects.set(object.id, ymap)
          writeObject(ymap, created)
        }
        return after
      case 'remove':
        for (const id of patch.ids) {
          for (const o of subtree(before.tree, id)) this.objects.delete(o.id)
        }
        return after
      case 'setArtboards':
        this.meta.set('artboards', patch.artboards.map((a) => ({ ...a })))
        return after
      case 'setGuides':
        // edited one at a time, whole: last writer wins, like the artboards
        this.meta.set('guides', patch.guides.map((g) => ({ ...g })))
        return after
      case 'setSettings':
        this.meta.set('settings', { ...patch.settings })
        return after
      case 'setPatterns':
        // the library is small and edited whole: last writer wins, like the artboards
        this.meta.set('patterns', patch.patterns)
        return after
      case 'setStyles':
        this.meta.set('styles', patch.styles)
        return after
      case 'setTypeStyles':
        // edited a style at a time, whole: last writer wins, like the other libraries
        this.meta.set('typeStyles', patch.typeStyles)
        return after
      case 'setSymbols': {
        // one entry per symbol, written only where the definition changed
        const previous = new Map((before.symbols ?? []).map((s) => [s.id, s]))
        const next = new Set(patch.symbols.map((s) => s.id))
        for (const id of previous.keys()) if (!next.has(id)) this.symbolMap.delete(id)
        for (const s of patch.symbols) if (previous.get(s.id) !== s && !jsonEquals(previous.get(s.id), s)) this.symbolMap.set(s.id, s)
        return after
      }
      default:
        for (const e of patch.entries) {
          const b = before.tree.objects[e.id]
          const a = after.tree.objects[e.id]
          const ymap = this.objects.get(e.id)
          if (!b || !a || !ymap) continue
          updateObject(ymap, b, a)
        }
        return after
    }
  }

  private settings(): TraceSettings {
    const s = this.meta.get('settings')
    return { ...DEFAULT_SETTINGS, ...(s && typeof s === 'object' ? (s as TraceSettings) : {}) }
  }

  private artboards(): Artboard[] {
    const a = this.meta.get('artboards')
    return Array.isArray(a) ? (a as Artboard[]).map((x) => ({ ...x })) : []
  }

  private guides(): TraceGuide[] | undefined {
    const g = this.meta.get('guides')
    return Array.isArray(g) && g.length ? (g as TraceGuide[]).map((x) => ({ ...x })) : undefined
  }

  private patterns(): TracePattern[] | undefined {
    const p = this.meta.get('patterns')
    return Array.isArray(p) && p.length ? (p as TracePattern[]) : undefined
  }

  private typeStyles(): TypeStyles | undefined {
    const t = this.meta.get('typeStyles')
    return t && typeof t === 'object' ? cleanTypeStyles(t) : undefined
  }

  private styles(): GraphicStyle[] | undefined {
    const s = this.meta.get('styles')
    return Array.isArray(s) && s.length ? (s as GraphicStyle[]) : undefined
  }

  /** The symbols, by id: the map's own order is not the same on every client. */
  private symbols(): TraceSymbol[] | undefined {
    const out: TraceSymbol[] = []
    for (const id of [...this.symbolMap.keys()].sort()) {
      const s = this.symbolMap.get(id) as TraceSymbol | undefined
      if (s && typeof s === 'object' && Array.isArray(s.objects)) out.push(s)
    }
    return out.length ? out : undefined
  }

  /** The whole document, from the Yjs state. */
  project(base?: Pick<TracePayload, 'revision' | 'unknown'>): TracePayload {
    const decoded: TraceObject[] = []
    this.rawParent.clear()
    for (const [id, ymap] of this.objects) {
      const o = decodeObject(id, ymap)
      if (!o) continue
      this.rawParent.set(id, o.parentId)
      decoded.push(o)
    }
    return bindDocument({
      tree: this.buildTree(decoded),
      revision: (base?.revision ?? 0) + 1,
      settings: this.settings(),
      artboards: this.artboards(),
      ...(this.guides() ? { guides: this.guides() } : {}),
      ...(this.patterns() ? { patterns: this.patterns() } : {}),
      ...(this.styles() ? { styles: this.styles() } : {}),
      ...(this.typeStyles() ? { typeStyles: this.typeStyles() } : {}),
      ...(this.symbols() ? { symbols: this.symbols() } : {}),
      ...(base?.unknown ? { unknown: base.unknown } : {}),
    })
  }

  /**
   * Fold a change into the current document. Decodes only the objects that
   * changed. When none of them changed its parent, its order or its existence,
   * and nothing is currently repaired, the tree's shape is untouched and the
   * objects are swapped in place (`updateObjects`) — the common case, a remote
   * move or recolour, costs what it touched. Anything structural re-runs the
   * repair over the whole tree, because a deletion can orphan objects nobody
   * touched.
   */
  reproject(payload: TracePayload, change: RemoteChange, bumpRevision = true, local = false): TracePayload {
    const decoded = new Map<string, TraceObject | null>()
    let structural = this.repaired.size > 0
    for (const id of change.objects) {
      const ymap = this.objects.get(id)
      const o = ymap ? decodeObject(id, ymap) : null
      decoded.set(id, o)
      const current = payload.tree.objects[id]
      if (!o || !current || current.parentId !== o.parentId || current.order !== o.order) structural = true
    }
    for (const [id, o] of decoded) {
      if (o) this.rawParent.set(id, o.parentId)
      else this.rawParent.delete(id)
    }
    let tree: TraceTree
    if (!structural) {
      // a local edit's own objects usually decode to what the edit made: those
      // are kept as they are, so the tree is copied only for what the shared
      // state changed — never, in the common case
      const changed = [...decoded.values()].filter((o): o is TraceObject => !!o && !(local && deepEqual(o, payload.tree.objects[o.id])))
      tree = updateObjects(payload.tree, changed)
    } else {
      const objects = new Map<string, TraceObject>()
      for (const o of Object.values(payload.tree.objects)) {
        const raw = this.rawParent.has(o.id) ? (this.rawParent.get(o.id) ?? null) : o.parentId
        objects.set(o.id, raw === o.parentId ? o : { ...o, parentId: raw })
      }
      for (const [id, o] of decoded) {
        if (o) objects.set(id, o)
        else objects.delete(id)
      }
      tree = this.buildTree([...objects.values()])
    }
    const typeStyles = change.document ? this.typeStyles() : payload.typeStyles
    const symbols = change.document ? this.symbols() : payload.symbols
    // new styles or symbols are a new tree, as a local setTypeStyles or setSymbols makes one
    if ((typeStyles !== payload.typeStyles || symbols !== payload.symbols) && tree === payload.tree) tree = { objects: tree.objects }
    return bindDocument({
      ...payload,
      tree,
      revision: bumpRevision ? payload.revision + 1 : payload.revision,
      settings: change.document ? this.settings() : payload.settings,
      artboards: change.document ? this.artboards() : payload.artboards,
      guides: change.document ? this.guides() : payload.guides,
      patterns: change.document ? this.patterns() : payload.patterns,
      styles: change.document ? this.styles() : payload.styles,
      typeStyles,
      symbols,
    })
  }

  /**
   * Assemble decoded objects into a valid tree, applying the repairs described
   * in the module comment. Deterministic: the result depends only on the set
   * of objects, never on the order they arrived in.
   */
  private buildTree(decoded: TraceObject[]): TraceTree {
    const byId = new Map(decoded.map((o) => [o.id, o]))
    const layers = decoded
      .filter((o) => o.parentId === null && o.domain.type === 'trace.layer')
      .sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : a.id < b.id ? -1 : 1))
    const home = layers[0]?.id ?? null

    const parent = new Map<string, string | null>()
    for (const o of decoded) {
      let p = o.parentId
      if (p !== null && !byId.has(p)) p = home === o.id ? null : home
      if (p === null && o.domain.type !== 'trace.layer' && home && home !== o.id) p = home
      parent.set(o.id, p)
    }
    // break cycles at their smallest member, deterministically
    const ids = [...byId.keys()].sort()
    for (const id of ids) {
      const path: string[] = []
      const onPath = new Set<string>()
      let cur: string | null = id
      while (cur !== null && !onPath.has(cur)) {
        onPath.add(cur)
        path.push(cur)
        cur = parent.get(cur) ?? null
      }
      if (cur !== null) {
        const cycle = path.slice(path.indexOf(cur))
        const breakAt = [...cycle].sort()[0]
        parent.set(breakAt, breakAt === home ? null : home)
      }
    }

    // sorted by id so that even the map's key order is the same on every client
    const ordered = [...decoded].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    this.repaired.clear()
    return treeFromObjects(
      ordered.map((o) => {
        const p = parent.get(o.id) ?? null
        if (p === o.parentId) return o
        this.repaired.add(o.id)
        return { ...o, parentId: p }
      }),
    )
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

/**
 * A document's identity as a string: the tree in paint order, the settings and
 * the artboards, with keys sorted. Two clients have converged when these are
 * equal — which is a statement about content, not about which order either of
 * them happened to build its objects in.
 */
export function documentFingerprint(payload: TracePayload): string {
  const walkOut: unknown[] = []
  const visit = (parentId: string | null) => {
    for (const child of childrenOf(payload.tree, parentId)) {
      walkOut.push([child.id, child.parentId, child.order, child.name, child.transform, child.flags, child.domain])
      visit(child.id)
    }
  }
  visit(null)
  const symbols = [...(payload.symbols ?? [])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return canonicalJson([walkOut, payload.settings, payload.artboards, payload.patterns ?? [], payload.styles ?? [], payload.typeStyles ?? null, symbols, payload.guides ?? []])
}

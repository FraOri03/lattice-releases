import type { Matrix } from '../../../object/transform'
import type { Subpath } from '../geometry/path'
import type { TextSpan } from '../../../services/richText'
import { canonicalJson } from './crdt'
import { deepEqual } from './diff'
import { layersOf } from './document'
import { batch, type TracePatch } from './patch'
import type { TraceDomain, TraceObject, TracePayload, TraceSymbol } from './types'

/**
 * Undo in company (26.13): a step taken back narrowed to what is still the
 * person's own to take back.
 *
 * The history is per person already — an entry carries its origin and undo
 * walks only the local one (`services/history.ts`). What that does not settle
 * is *what* undoing applies. An entry's inverse was computed against the
 * drawing as it was; replayed as it stands it puts back every field the step
 * touched, including the ones a collaborator has changed since. That is undo
 * rolling back somebody else's work, which the Core promises it never does.
 *
 * So undo is a three-way decision per field, on the same fields the CRDT
 * merges by (`crdt.ts`): a field the step set is put back only where it still
 * holds the value the step left. Where it does not, somebody wrote it after
 * this person did, and their value stays — exactly what Yjs's own UndoManager
 * does when "the item conflicts with a change from another client". Redo is
 * the same rule the other way round.
 *
 * Alone, every field still holds what the step left — undo is strictly last in,
 * first out — so the narrowing changes nothing, and undo behaves the same alone
 * and in a session, as `creative-core.md` §7 requires.
 *
 * The fields, finer where the CRDT is finer:
 *
 * | field | put back when |
 * |---|---|
 * | parent and order | both still as the step left them |
 * | transform · name · flags · metadata | each still as the step left it |
 * | a domain's own properties (appearance, fill rule, layer settings…) | still as the step left them |
 * | a path's geometry | still as left — or, subpath by subpath, those still as left |
 * | a text's content | still as left — or the step's own run of characters, when a collaborator's typing is elsewhere in the text |
 * | an instance's overrides | each object's override, independently |
 * | artboards, guides, settings, libraries | still as left; symbols one by one |
 *
 * An object the step created is removed by undo whatever was done to it since
 * — creating it was this person's action. An object the step deleted comes
 * back with its id, under its old parent, or in the first layer when that
 * parent has gone meanwhile (the same rule the shared state's projection
 * applies to an orphan).
 */

type Fields = {
  inserted?: TraceObject
  removed?: boolean
  parent?: { parentId: string | null; order: string }
  transform?: Matrix
  domain?: TraceDomain
  name?: string
  flags?: TraceObject['flags']
  metadata?: TraceObject['metadata']
}

type DocumentFields = {
  settings?: TracePayload['settings']
  artboards?: TracePayload['artboards']
  guides?: NonNullable<TracePayload['guides']>
  patterns?: NonNullable<TracePayload['patterns']>
  styles?: NonNullable<TracePayload['styles']>
  typeStyles?: NonNullable<TracePayload['typeStyles']>
  /** A list replaces the document's whole list: what it does not hold, it removes. */
  symbols?: Map<string, TraceSymbol>
}

interface Recorded {
  objects: Map<string, Fields>
  document: DocumentFields
}

/** What a patch sets, field by field, the last write to a field winning — what the drawing holds after it. */
function recordFields(patch: TracePatch, into: Recorded = { objects: new Map(), document: {} }): Recorded {
  const at = (id: string) => {
    let f = into.objects.get(id)
    if (!f) into.objects.set(id, (f = {}))
    return f
  }
  switch (patch.op) {
    case 'batch':
      for (const p of patch.patches) recordFields(p, into)
      break
    case 'insert':
      for (const o of patch.objects) {
        const f = at(o.id)
        delete f.removed
        Object.assign(f, {
          inserted: o,
          parent: { parentId: o.parentId, order: o.order },
          transform: o.transform,
          domain: o.domain,
          name: o.name,
          flags: o.flags,
          metadata: o.metadata,
        })
      }
      break
    case 'remove': {
      const gone = new Set(patch.ids)
      // and what the same step had put inside: a remove names only its roots
      const isGone = (id: string | null): boolean => id !== null && (gone.has(id) || isGone(into.objects.get(id)?.parent?.parentId ?? null))
      for (const [id, f] of into.objects) if (f.inserted && isGone(id)) gone.add(id)
      for (const id of gone) {
        const f = at(id)
        delete f.inserted
        f.removed = true
      }
      break
    }
    case 'setTransform':
      for (const e of patch.entries) at(e.id).transform = e.transform
      break
    case 'setDomain':
      for (const e of patch.entries) at(e.id).domain = e.domain
      break
    case 'reparent':
      for (const e of patch.entries) at(e.id).parent = { parentId: e.parentId, order: e.order }
      break
    case 'setMeta':
      for (const e of patch.entries) {
        const f = at(e.id)
        if (e.name !== undefined) f.name = e.name
        if (e.flags !== undefined) f.flags = e.flags
        if (e.metadata !== undefined) f.metadata = e.metadata
      }
      break
    case 'setSettings':
      into.document.settings = patch.settings
      break
    case 'setArtboards':
      into.document.artboards = patch.artboards
      break
    case 'setGuides':
      into.document.guides = patch.guides
      break
    case 'setPatterns':
      into.document.patterns = patch.patterns
      break
    case 'setStyles':
      into.document.styles = patch.styles
      break
    case 'setTypeStyles':
      into.document.typeStyles = patch.typeStyles
      break
    case 'setSymbols':
      into.document.symbols = new Map(patch.symbols.map((s) => [s.id, s]))
      break
  }
  return into
}

/**
 * `apply` narrowed to the fields that still hold what `expected` left —
 * `apply` an entry's inverse and `expected` its patch for an undo, the other
 * way round for a redo. `null` when nothing is left to apply.
 */
export function rebaseStep(current: TracePayload, apply: TracePatch, expected: TracePatch): TracePatch | null {
  const want = recordFields(apply)
  const left = recordFields(expected)
  const objects = current.tree.objects
  const inserts: TraceObject[] = []
  const insertedIds = new Set<string>()
  for (const [id, f] of want.objects) if (f.inserted && !objects[id]) insertedIds.add(id)
  const firstLayer = layersOf(current.tree)[0]?.id ?? null
  for (const id of insertedIds) {
    const o = want.objects.get(id)!.inserted!
    // its old parent may have gone while it was away: the first layer takes it, as the projection would
    const parentOk = o.parentId === null || !!objects[o.parentId] || insertedIds.has(o.parentId)
    inserts.push(parentOk ? o : { ...o, parentId: o.domain.type === 'trace.layer' ? null : firstLayer })
  }
  const removes: string[] = []
  const reparents: { id: string; parentId: string | null; order: string }[] = []
  const transforms: { id: string; transform: Matrix }[] = []
  const domains: { id: string; domain: TraceDomain }[] = []
  const metas: { id: string; name?: string; flags?: TraceObject['flags']; metadata?: TraceObject['metadata'] }[] = []
  for (const [id, f] of want.objects) {
    if (insertedIds.has(id)) continue
    const cur = objects[id]
    if (!cur) continue
    if (f.removed) {
      // what this person created goes with their undo, whatever was done to it since
      removes.push(id)
      continue
    }
    if (f.inserted) continue
    const exp = left.objects.get(id)
    if (f.parent && (!exp?.parent || (cur.parentId === exp.parent.parentId && cur.order === exp.parent.order))) {
      if (cur.parentId !== f.parent.parentId || cur.order !== f.parent.order) reparents.push({ id, ...f.parent })
    }
    if (f.transform && (!exp?.transform || deepEqual(cur.transform, exp.transform)) && !deepEqual(cur.transform, f.transform)) {
      transforms.push({ id, transform: f.transform })
    }
    if (f.domain) {
      const domain = exp?.domain ? mergeDomain(cur.domain, exp.domain, f.domain) : f.domain
      if (domain && !deepEqual(domain, cur.domain)) domains.push({ id, domain })
    }
    const m: (typeof metas)[number] = { id }
    if (f.name !== undefined && (exp?.name === undefined || cur.name === exp.name) && cur.name !== f.name) m.name = f.name
    if (f.flags && (!exp?.flags || deepEqual(cur.flags, exp.flags)) && !deepEqual(cur.flags, f.flags)) m.flags = f.flags
    if (f.metadata && (!exp?.metadata || deepEqual(cur.metadata, exp.metadata)) && !deepEqual(cur.metadata, f.metadata)) m.metadata = f.metadata
    if (Object.keys(m).length > 1) metas.push(m)
  }
  const document: TracePatch[] = []
  const d = want.document
  const e = left.document
  const still = <T,>(value: T | undefined, expectedValue: T | undefined, now: T): boolean =>
    value !== undefined && (expectedValue === undefined || deepEqual(now, expectedValue)) && !deepEqual(now, value)
  if (still(d.settings, e.settings, current.settings)) document.push({ op: 'setSettings', settings: d.settings! })
  if (still(d.artboards, e.artboards, current.artboards)) document.push({ op: 'setArtboards', artboards: d.artboards! })
  if (still(d.guides, e.guides, current.guides ?? [])) document.push({ op: 'setGuides', guides: d.guides! })
  if (still(d.patterns, e.patterns, current.patterns ?? [])) document.push({ op: 'setPatterns', patterns: d.patterns! })
  if (still(d.styles, e.styles, current.styles ?? [])) document.push({ op: 'setStyles', styles: d.styles! })
  if (d.typeStyles && current.typeStyles && still(d.typeStyles, e.typeStyles, current.typeStyles)) document.push({ op: 'setTypeStyles', typeStyles: d.typeStyles })
  if (d.symbols) {
    // symbol by symbol: two people's edits to two definitions are both theirs
    const now = new Map((current.symbols ?? []).map((s) => [s.id, s]))
    let changed = false
    for (const id of new Set([...d.symbols.keys(), ...(e.symbols?.keys() ?? []), ...now.keys()])) {
      const target = d.symbols.get(id) ?? null
      const present = now.get(id) ?? null
      // what the step left for this symbol — absent when its list did not hold it
      if (e.symbols && !deepEqual(present, e.symbols.get(id) ?? null)) continue
      if (deepEqual(present, target)) continue
      changed = true
      if (target) now.set(id, target)
      else now.delete(id)
    }
    if (changed) document.push({ op: 'setSymbols', symbols: [...now.values()] })
  }
  return batch([
    ...document.filter((p) => p.op === 'setSymbols' || p.op === 'setTypeStyles' || p.op === 'setPatterns' || p.op === 'setStyles'),
    { op: 'insert', objects: inserts },
    { op: 'reparent', entries: reparents },
    { op: 'setTransform', entries: transforms },
    { op: 'setDomain', entries: domains },
    { op: 'setMeta', entries: metas },
    { op: 'remove', ids: removes },
    ...document.filter((p) => !(p.op === 'setSymbols' || p.op === 'setTypeStyles' || p.op === 'setPatterns' || p.op === 'setStyles')),
  ])
}

/* ------------------------------------------------------------------ */
/* A domain, part by part                                              */
/* ------------------------------------------------------------------ */

const PARTS = ['geometry', 'content', 'overrides'] as const

function own(domain: TraceDomain): Record<string, unknown> {
  const out: Record<string, unknown> = { ...domain }
  for (const k of PARTS) delete out[k]
  return out
}

/**
 * The domain to set: `target`'s parts where `current` still holds what
 * `expected` left, `current`'s elsewhere. `null` when nothing would change.
 */
function mergeDomain(current: TraceDomain, expected: TraceDomain, target: TraceDomain): TraceDomain | null {
  if (deepEqual(current, expected)) return target
  // a domain whose kind changed is one value: put back whole or not at all
  if (current.type !== expected.type || current.type !== target.type) return null
  const merged: Record<string, unknown> = deepEqual(own(current), own(expected)) ? own(target) : own(current)
  if (current.type === 'trace.path' && expected.type === 'trace.path' && target.type === 'trace.path') {
    const subpaths = mergeSubpaths(current.geometry.subpaths, expected.geometry.subpaths, target.geometry.subpaths)
    // the same geometry object where it is one side's whole: a live shape whose
    // geometry is handed back as a copy reads as edited, and is expanded (26.4)
    merged.geometry = subpaths === current.geometry.subpaths ? current.geometry : subpaths === target.geometry.subpaths ? target.geometry : { ...current.geometry, subpaths }
    // a live shape's parameters belong to its geometry: kept with whichever geometry won
    const shape = merged.geometry === target.geometry ? target.shape : merged.geometry === current.geometry ? current.shape : undefined
    if (shape) merged.shape = shape
    else delete merged.shape
  }
  if (current.type === 'trace.text' && expected.type === 'trace.text' && target.type === 'trace.text') {
    merged.content = mergeText(current.content, expected.content, target.content)
  }
  if (current.type === 'trace.instance' && expected.type === 'trace.instance' && target.type === 'trace.instance') {
    const overrides: Record<string, unknown> = { ...(current.overrides ?? {}) }
    const keys = new Set([...Object.keys(expected.overrides ?? {}), ...Object.keys(target.overrides ?? {})])
    for (const k of keys) {
      const now = current.overrides?.[k]
      if (!deepEqual(now, expected.overrides?.[k])) continue
      const v = target.overrides?.[k]
      if (v === undefined) delete overrides[k]
      else overrides[k] = v
    }
    if (Object.keys(overrides).length) merged.overrides = overrides
    else delete merged.overrides
  }
  return merged as unknown as TraceDomain
}

function mergeSubpaths(current: Subpath[], expected: Subpath[], target: Subpath[]): Subpath[] {
  if (deepEqual(current, expected)) return target
  // subpath by subpath, where the three agree on how many there are; otherwise the newer geometry stands
  if (current.length !== expected.length || expected.length !== target.length) return current
  const merged = current.map((sp, i) => (deepEqual(sp, expected[i]) ? target[i] : sp))
  if (merged.every((sp, i) => sp === current[i])) return current
  if (merged.every((sp, i) => sp === target[i])) return target
  return merged
}

/* ------------------------------------------------------------------ */
/* Text: the step's own run of characters                              */
/* ------------------------------------------------------------------ */

type Char = { ch: string; key: string; attributes?: TextSpan['attributes'] }

function charsOf(content: readonly TextSpan[]): Char[] {
  const out: Char[] = []
  for (const span of content) {
    const key = canonicalJson(span.attributes ?? {})
    for (const ch of span.insert) out.push({ ch, key, attributes: span.attributes })
  }
  return out
}

function spansOf(chars: readonly Char[]): TextSpan[] {
  const out: TextSpan[] = []
  for (const c of chars) {
    const last = out[out.length - 1]
    // a paragraph's newline keeps its own span, as the content model does
    if (last && c.ch !== '\n' && !last.insert.endsWith('\n') && canonicalJson(last.attributes ?? {}) === c.key) last.insert += c.ch
    else out.push(c.attributes && Object.keys(c.attributes).length ? { insert: c.ch, attributes: c.attributes } : { insert: c.ch })
  }
  return out
}

const same = (a: Char, b: Char) => a.ch === b.ch && a.key === b.key

/** Where two runs of characters differ: `[head, a.length - tail)` in `a`, `[head, b.length - tail)` in `b`. */
function region(a: readonly Char[], b: readonly Char[]): { head: number; tail: number } {
  let head = 0
  while (head < a.length && head < b.length && same(a[head], b[head])) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && same(a[a.length - 1 - tail], b[b.length - 1 - tail])) tail++
  return { head, tail }
}

/**
 * Take back the step's own characters when a collaborator's typing is
 * elsewhere in the text: the step changed one run between `target` (what it
 * replaced) and `expected` (what it left); the collaborator another between
 * `expected` and `current`. Runs that do not overlap are independent, and the
 * step's run is replaced in `current` where it now sits. Overlapping runs are
 * one sentence two people wrote into: the newer text stands.
 */
export function mergeText(current: readonly TextSpan[], expected: readonly TextSpan[], target: readonly TextSpan[]): TextSpan[] {
  if (deepEqual(current, expected)) return [...target]
  const c = charsOf(current)
  const a = charsOf(expected)
  const b = charsOf(target)
  const mine = region(b, a)
  const theirs = region(a, c)
  const myStart = mine.head
  const myEnd = a.length - mine.tail
  const replacement = b.slice(mine.head, b.length - mine.tail)
  const theirStart = theirs.head
  const theirEnd = a.length - theirs.tail
  if (theirStart >= theirEnd && c.length === a.length) {
    // nothing of theirs: the step's run is where it was left
    return spansOf([...c.slice(0, myStart), ...replacement, ...c.slice(myEnd)])
  }
  if (theirStart >= myEnd) return spansOf([...c.slice(0, myStart), ...replacement, ...c.slice(myEnd)])
  if (theirEnd <= myStart) {
    const shift = c.length - a.length
    return spansOf([...c.slice(0, myStart + shift), ...replacement, ...c.slice(myEnd + shift)])
  }
  return [...current]
}

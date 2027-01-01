import type { CreativeDocumentStore } from '../../../core/persistence'
import { CycleRefused, creativeDependencies, type DependencyGraph } from '../../../interop/dependencyGraph'
import { findUsages, type UsageRow } from '../../../interop/findUsages'
import type { SymbolRecords } from '../model/symbolRecords'
import { instanceCounts, symbolNode } from '../model/symbols'
import { TRACE_MODE_ID, type TracePayload, type TraceSymbol } from '../model/types'

/**
 * The project's symbol library, and where symbols are used (26.9).
 *
 * ## The library is a project record, live
 *
 * A project symbol lives in the project's record, as the palette's global
 * swatches do (26.5): loaded once, held in memory, stored beside the
 * project's documents, announced to every open document in this window at
 * once and to other windows once stored. An instance of a project symbol
 * draws the record's definition, so an edit made in one document is in every
 * other the moment it is published — no document is rewritten for it.
 *
 * A document still keeps a copy of each project symbol it uses (`payload.symbols`),
 * refreshed when it saves: what it draws where the record is not there — the
 * document exported, or moved to another project, alone.
 *
 * ## An edit is published from the document it was made in
 *
 * A definition is edited in a document, as one undoable step of that
 * document. After every step — the edit, and its undo and redo — the symbols
 * whose copy changed are written to the record. So undoing an edit of a
 * project symbol undoes it in every document, as it did it; and two people
 * editing one project symbol from two machines at once: the last save wins,
 * as for the palette, until shared libraries (26.13).
 *
 * ## Usage is read from what documents record when they save
 *
 * A saved document's envelope lists the project symbols it draws and how many
 * times (`CreativeReference` with a `symbol` target), so "where is this used"
 * across the project reads envelopes — the small records every listing reads —
 * and never opens a drawing. Those edges go into the 25.6 dependency graph,
 * and Find Usages answers over it.
 */

export { projectSymbols, symbolRecords, SYMBOLS_KEY_PREFIX, type SymbolRecords } from '../model/symbolRecords'

/** Put symbols into a library, replacing their namesakes. */
function upsert(list: readonly TraceSymbol[], symbols: readonly TraceSymbol[]): TraceSymbol[] {
  const byId = new Map(symbols.map((s) => [s.id, s]))
  const out = list.map((s) => byId.get(s.id) ?? s)
  for (const s of symbols) if (!list.some((x) => x.id === s.id)) out.push(s)
  return out
}

/**
 * Publish the project symbols whose copy changed from `before` to `after` —
 * a definition edited, renamed, made a project symbol, or put back by an undo.
 * Returns how many were written.
 */
export function publishChanged(records: SymbolRecords, projectId: string, before: TracePayload | null, after: TracePayload): number {
  if (after.symbols === before?.symbols) return 0
  const previous = new Map((before?.symbols ?? []).map((s) => [s.id, s]))
  const changed = (after.symbols ?? []).filter((s) => s.scope === 'project' && previous.get(s.id) !== s)
  if (!changed.length) return 0
  const library = records.get(projectId)
  // a copy placed from the library, and not edited, is the library's already
  const fresh = changed.filter((s) => {
    const known = library.find((x) => x.id === s.id)
    return !known || known.updatedAt !== s.updatedAt || known.name !== s.name || known.objects !== s.objects
  })
  if (!fresh.length) return 0
  records.update(projectId, (list) => upsert(list, fresh))
  return fresh.length
}

/** The document's copies of project symbols the library has a newer definition of — to refresh before saving. */
export function refreshedSymbols(payload: TracePayload, library: readonly TraceSymbol[]): TraceSymbol[] | null {
  const own = payload.symbols ?? []
  let changed = false
  const next = own.map((s) => {
    if (s.scope !== 'project') return s
    const live = library.find((x) => x.id === s.id)
    if (!live || live === s || live.updatedAt <= s.updatedAt) return s
    changed = true
    return live
  })
  return changed ? next : null
}

/** The open document, counted live rather than from its last save. */
export interface CurrentDocument {
  documentId: string
  title: string
  payload: TracePayload
}

export interface SymbolUsage {
  /** Every time the symbol is drawn, in every document. */
  instances: number
  /** The documents that draw it. */
  documents: number
  /** One row per document, and per symbol whose definition places it. */
  rows: UsageRow[]
  /** Of `instances`, those in documents the reader may not open. */
  hidden: number
}

/**
 * Put what documents record about symbols into the dependency graph: one edge
 * per document and project symbol, counting its instances, and one per
 * symbol a definition places. Replaces what each document said before.
 */
export async function indexSymbolUsage(
  store: CreativeDocumentStore,
  projectId: string,
  current: CurrentDocument | null,
  library: readonly TraceSymbol[],
  graph: DependencyGraph = creativeDependencies,
): Promise<Map<string, string>> {
  const titles = new Map<string, string>()
  const metas = await store.listProject(projectId)
  const relink = (documentId: string, counts: Iterable<[string, number]>) => {
    for (const e of graph.outgoing(documentId)) if (e.toKind === 'symbol') graph.unlink(e.referenceId)
    for (const [symbolId, count] of counts) {
      if (!count) continue
      try {
        graph.link({ from: documentId, to: symbolNode(symbolId), toKind: 'symbol', objectId: '', referenceId: `${documentId}#${symbolId}`, count })
      } catch (e) {
        if (!(e instanceof CycleRefused)) throw e
      }
    }
  }
  for (const meta of metas) {
    titles.set(meta.id, meta.title)
    if (meta.id === current?.documentId) continue
    const counts: [string, number][] = []
    for (const r of meta.references ?? []) if (r.target.type === 'symbol') counts.push([r.target.symbolId, r.target.instances])
    relink(meta.id, counts)
  }
  if (current) {
    titles.set(current.documentId, current.title)
    relink(current.documentId, instanceCounts(current.payload.tree))
  }
  // a definition placing a symbol is a usage of it too
  const definitions = new Map<string, TraceSymbol>()
  for (const s of [...(current?.payload.symbols ?? []), ...library]) definitions.set(s.id, s)
  for (const s of definitions.values()) {
    const node = symbolNode(s.id)
    titles.set(node, s.name)
    const counts = new Map<string, number>()
    for (const o of s.objects) if (o.domain.type === 'trace.instance') counts.set(o.domain.symbolId, (counts.get(o.domain.symbolId) ?? 0) + 1)
    relink(node, counts)
  }
  return titles
}

/**
 * Where a symbol is used, across the project: the documents that draw it,
 * and how many times each, and the symbols whose definitions place it.
 */
export async function symbolUsage(
  store: CreativeDocumentStore,
  projectId: string,
  symbolId: string,
  current: CurrentDocument | null,
  library: readonly TraceSymbol[],
  graph: DependencyGraph = creativeDependencies,
): Promise<SymbolUsage> {
  const titles = await indexSymbolUsage(store, projectId, current, library, graph)
  const report = findUsages(graph, symbolNode(symbolId), {
    title: (id) => titles.get(id),
    modeId: (id) => (id.startsWith('symbol:') ? undefined : TRACE_MODE_ID),
    // every document here was read from this device's own store: the reader may open all of them
    readable: () => true,
  })
  const documents = report.rows.filter((r) => !r.documentId.startsWith('symbol:'))
  return {
    instances: documents.reduce((n, r) => n + r.count, 0),
    documents: documents.length,
    rows: report.rows,
    hidden: report.hidden,
  }
}

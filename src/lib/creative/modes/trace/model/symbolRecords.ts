import { ProjectRecords } from '../../../services/projectPalette'
import type { StorageProvider } from '@/lib/storage/StorageProvider'
import type { TraceSymbol } from './types'

/**
 * The project's symbol library as a project record (26.9) — on its own, with
 * no drawing code behind it, so what only lists symbols (the project graph)
 * does not load the drawing engine to do it. See `editor/symbolLibrary.ts`
 * for how the library is read and published.
 */

function isSymbolList(v: unknown): v is TraceSymbol[] {
  return Array.isArray(v) && v.every((s) => !!s && typeof s === 'object' && typeof (s as TraceSymbol).id === 'string' && Array.isArray((s as TraceSymbol).objects))
}

export const SYMBOLS_KEY_PREFIX = 'creative:trace:symbols:'

export type SymbolRecords = ProjectRecords<TraceSymbol[]>

export function symbolRecords(storage?: StorageProvider, channelName: string | null = 'lattice.creative.trace.symbols'): SymbolRecords {
  return new ProjectRecords<TraceSymbol[]>(SYMBOLS_KEY_PREFIX, [], isSymbolList, storage, channelName)
}

/** The project libraries every Trace document in this window reads. */
export const projectSymbols = symbolRecords()

/** The symbols a definition places directly, by id. */
export function placedBy(symbol: Pick<TraceSymbol, 'objects'>): string[] {
  const out = new Set<string>()
  for (const o of symbol.objects) if (o.domain.type === 'trace.instance') out.add(o.domain.symbolId)
  return [...out]
}

import { useMemo } from 'react'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import { instanceCounts, resolveSymbol } from '@/lib/creative/modes/trace/model/symbols'
import type { TraceSymbol } from '@/lib/creative/modes/trace/model/types'
import { useProjectRecord } from '../paint/SwatchesPanel'

/** This drawing's symbols and the project's, for the Assets panel (37.6) and the choosers (37.11, 37.12). */
export interface SymbolLibraries {
  documentSymbols: TraceSymbol[]
  projectSymbols: TraceSymbol[]
  counts: Map<string, number>
  /** A symbol's name, wherever it is defined. */
  nameOf: (id: string) => string
  /** How many symbols the drawing keeps, for the next one's default name. */
  ownCount: number
}

export function byName(a: TraceSymbol, b: TraceSymbol): number {
  return a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1)
}

export function useSymbolLibraries(editor: TraceEditor): SymbolLibraries | null {
  const library = useProjectRecord(editor.symbolRecords, editor.projectId)
  const drawing = editor.drawing
  const counts = useMemo(() => (drawing ? instanceCounts(drawing.tree) : new Map<string, number>()), [drawing])
  if (!drawing) return null
  const own = drawing.symbols ?? []
  const byId = new Map<string, TraceSymbol>()
  for (const s of own) if (s.scope === 'project') byId.set(s.id, s)
  for (const s of library) byId.set(s.id, s)
  return {
    documentSymbols: own.filter((s) => s.scope === 'document').sort(byName),
    projectSymbols: [...byId.values()].sort(byName),
    counts,
    nameOf: (id) => resolveSymbol(drawing.tree, id)?.name ?? byId.get(id)?.name ?? id,
    ownCount: own.length,
  }
}

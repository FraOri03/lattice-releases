import type { Rect } from '../../../object/bounds'
import { childrenOf, updateObjects } from '../../../object/tree'
import { creativeDocuments, type CreativeDocumentStore } from '../../../core/persistence'
import type { SourceDescriber, SourceView } from '../../../interop/renderContract'
import { sortedArtboards } from '../model/document'
import { SceneIndex } from '../model/scene'
import { loadTrace } from '../model/serialize'
import { bindSymbols, symbolTree } from '../model/symbols'
import type { TracePayload, TraceTree } from '../model/types'
import { colorCensus } from '../render/separations'

/**
 * A drawing as another document places it (29.9): one of its artboards, one of
 * its symbols, or all of it — with every layer, or only some.
 *
 * What comes out is a payload like any other, so what renders it, separates it
 * and writes it as PDF is what does so for the drawing itself.
 */

const boxOf = (a: { x: number; y: number; width: number; height: number }): Rect => ({ x: a.x, y: a.y, width: a.width, height: a.height })

/** A symbol as a drawing of its own. */
function symbolDrawing(payload: TracePayload, symbolId: string): TracePayload | null {
  const symbol = payload.symbols?.find((s) => s.id === symbolId)
  return symbol ? bindSymbols({ ...payload, tree: symbolTree(symbol), artboards: [] }) : null
}

export interface PlacedDrawing {
  payload: TracePayload
  region: Rect
}

/** The part of a drawing a placement shows. A view that is no longer there shows all of it. */
export function placedDrawing(source: TracePayload, view?: string | null, layers?: readonly string[] | null): PlacedDrawing {
  const board = view ? source.artboards.find((a) => a.id === view) : undefined
  let payload: TracePayload = (view && !board && symbolDrawing(source, view)) || { ...source, artboards: board ? [board] : [] }
  if (layers) {
    const out = childrenOf(payload.tree, null).filter((o) => !layers.includes(o.id) && !o.flags.hidden)
    if (out.length) payload = bindSymbols({ ...payload, tree: updateObjects(payload.tree, out.map((o) => ({ ...o, flags: { ...o.flags, hidden: true } }))) as TraceTree })
  }
  return { payload, region: board ? boxOf(board) : SceneIndex.forPayload(payload).contentBounds('rendered') }
}

export function traceDescriber(store: CreativeDocumentStore = creativeDocuments): SourceDescriber {
  return async (documentId) => {
    const stored = await store.payload(documentId)
    if (!stored) return null
    const payload = loadTrace(stored.raw, stored.schema)
    const meta = await store.meta(documentId)
    const views: SourceView[] = sortedArtboards(payload.artboards).map((a) => ({ id: a.id, name: a.name, kind: 'page', bounds: boxOf(a) }))
    for (const s of payload.symbols ?? []) {
      const bounds = placedDrawing(payload, s.id).region
      if (bounds.width > 0 && bounds.height > 0) views.push({ id: s.id, name: s.name, kind: 'symbol', bounds })
    }
    return {
      title: meta?.title ?? '',
      modifiedAt: meta?.modifiedAt ?? 0,
      bounds: SceneIndex.forPayload(payload).contentBounds('rendered'),
      points: 1,
      vector: true,
      views,
      layers: [...childrenOf(payload.tree, null)].reverse().map((o) => ({ id: o.id, name: o.name, hidden: o.flags.hidden })),
      spots: colorCensus(payload, { documentId }).spots,
    }
  }
}

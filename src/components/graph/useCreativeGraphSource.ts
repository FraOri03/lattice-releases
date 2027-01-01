import { useEffect, useMemo, useState } from 'react'
import { creativeDocuments } from '@/lib/creative/core/persistence'
import type { CreativeDocumentMeta } from '@/lib/creative/core/document'
import { placedBy, projectSymbols } from '@/lib/creative/modes/trace/model/symbolRecords'
import { creativeAssets, type CreativeAssetRecord } from '@/lib/creative/services/assets'
import type { TraceSymbol } from '@/lib/creative/modes/trace/model/types'
import type { CreativeGraphSource } from '@/lib/graph/graphSource'

/**
 * What the project graph reads of each creative document's envelope: the project
 * symbols it draws, the library files it links and the other documents it places —
 * whichever environment made it (a Forge picture's linked smart objects, 28.14, are
 * edges the same way a drawing's placed images are).
 */
export function graphDocumentsFromMetas(metas: readonly CreativeDocumentMeta[]): CreativeGraphSource['documents'] {
  return metas.map((m) => ({
    id: m.id,
    title: m.title,
    kind: m.kind,
    modeId: m.authoredIn,
    modifiedAt: m.modifiedAt,
    symbols: (m.references ?? []).flatMap((r) => (r.target.type === 'symbol' ? [{ symbolId: r.target.symbolId, instances: r.target.instances }] : [])),
    assets: (m.references ?? []).flatMap((r) => (r.target.type === 'asset' ? [{ assetId: r.target.assetId, placed: r.seenAt }] : [])),
    documents: [...new Set((m.references ?? []).flatMap((r) => (r.target.type === 'document' || r.target.type === 'object' ? [r.target.documentId] : [])))],
  }))
}

/**
 * Creative documents and project symbols for the project graph (26.9).
 *
 * Envelopes only — each drawing's envelope says which project symbols it
 * draws and how many times — and the project's symbol library, both kept
 * current: the envelopes are read again whenever a creative document is
 * saved in this window, the library by subscription.
 */
export function useCreativeGraphSource(projectId: string): CreativeGraphSource | undefined {
  const [metas, setMetas] = useState<CreativeDocumentMeta[] | null>(null)
  const [library, setLibrary] = useState<TraceSymbol[]>(() => projectSymbols.get(projectId))
  // 26.13: the library of linked files, followed like the symbols
  const [files, setFiles] = useState<CreativeAssetRecord[]>(() => creativeAssets.listProject(projectId))

  useEffect(() => {
    let live = true
    const load = () => {
      creativeDocuments.listProject(projectId).then(
        (list) => {
          if (live) setMetas(list)
        },
        () => {
          if (live) setMetas([])
        },
      )
    }
    load()
    const off = creativeDocuments.subscribe(load)
    return () => {
      live = false
      off()
    }
  }, [projectId])

  useEffect(() => {
    setLibrary(projectSymbols.get(projectId))
    return projectSymbols.subscribe(projectId, (list) => setLibrary(list))
  }, [projectId])

  useEffect(() => {
    void creativeAssets.activate(projectId).then(() => setFiles(creativeAssets.listProject(projectId)))
    return creativeAssets.subscribe(() => setFiles(creativeAssets.listProject(projectId)))
  }, [projectId])

  return useMemo(() => {
    if (!metas) return undefined
    return {
      documents: graphDocumentsFromMetas(metas),
      symbols: library.map((s) => ({ id: s.id, name: s.name, updatedAt: s.updatedAt, places: placedBy(s) })),
      assets: files.map((a) => ({ id: a.id, name: a.name, latest: a.versions[a.versions.length - 1]?.version ?? 0, updatedAt: a.versions[a.versions.length - 1]?.createdAt ?? 0 })),
    }
  }, [metas, library, files])
}

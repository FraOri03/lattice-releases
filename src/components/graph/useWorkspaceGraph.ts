import { useEffect, useMemo, useState } from 'react'
import { useStore } from '@/store/useStore'
import { creativeDocuments } from '@/lib/creative/core/persistence'
import { snapshotFromState } from '@/lib/graph/graphSource'
import { graphWorker } from '@/lib/graph/GraphWorkerClient'
import { applyFilters, type FilteredGraph } from '@/lib/graph/GraphFilterService'
import { mergeGraphs } from '@/lib/graph/mergeGraphs'
import type { GraphViewSettings, LatticeGraphData } from '@/lib/graph/graphTypes'
import { graphDocumentsFromMetas } from './useCreativeGraphSource'

export interface WorkspaceGraph {
  readonly data: LatticeGraphData
  readonly view: FilteredGraph
  readonly workspaceId: string
}

/**
 * Every project of the open project's workspace as one graph, for the 3D forms.
 *
 * Each project is built on its own, by the worker, from its own snapshot — the
 * boundary `snapshotFromState` keeps stays the only way an entity gets in —
 * and the results are joined afterwards. Drawings come from their envelopes;
 * the symbol and file libraries are loaded for the open project only, so
 * another project's are not in here.
 */
export function useWorkspaceGraph(
  projectId: string,
  enabled: boolean,
  settings: GraphViewSettings,
  focusId: string | null,
): WorkspaceGraph | null {
  const workspaces = useStore((s) => s.workspaces)
  const projects = useStore((s) => s.projects)
  const notes = useStore((s) => s.notes)
  const docs = useStore((s) => s.docs)
  const codeDocs = useStore((s) => s.codeDocs)
  const sheetDocs = useStore((s) => s.sheetDocs)
  const presentDocs = useStore((s) => s.presentDocs)
  const assets = useStore((s) => s.assets)
  const boards = useStore((s) => s.boards)
  const [data, setData] = useState<{
    workspaceId: string
    data: LatticeGraphData
  } | null>(null)

  const workspace = useMemo(() => Object.values(workspaces).find((w) => w.projectIds.includes(projectId)), [workspaces, projectId])
  const workspaceId = workspace?.id ?? projectId
  const members = useMemo(
    () => (workspace?.projectIds ?? [projectId]).filter((id) => projects[id] && !projects[id].deletedAt && !projects[id].archived).sort(),
    [workspace, projects, projectId],
  )

  useEffect(() => {
    if (!enabled) return
    let live = true
    const state = {
      activeProjectId: projectId,
      projects,
      notes,
      docs,
      codeDocs,
      sheetDocs,
      presentDocs,
      assets,
      boards,
    }
    const timer = setTimeout(() => {
      void Promise.all(
        members.map(async (id) => {
          const metas = await creativeDocuments.listProject(id).catch(() => [])
          const snapshot = snapshotFromState(state, id, {
            documents: graphDocumentsFromMetas(metas),
            symbols: [],
          })
          return graphWorker.buildGraph(snapshot, {
            showCardInstances: settings.showCardInstances,
          })
        }),
      ).then((graphs) => {
        if (live) setData({ workspaceId, data: mergeGraphs(workspaceId, graphs) })
      })
    }, 200)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [
    enabled,
    projectId,
    workspaceId,
    members,
    projects,
    notes,
    docs,
    codeDocs,
    sheetDocs,
    presentDocs,
    assets,
    boards,
    settings.showCardInstances,
  ])

  return useMemo(() => {
    if (!enabled || !data || data.workspaceId !== workspaceId) return null
    return {
      ...data,
      view: applyFilters({ data: data.data, settings, focusId }),
    }
  }, [enabled, data, workspaceId, settings, focusId])
}

import { computeDegrees, countComponents } from './GraphIndex'
import { GRAPH_SCHEMA_VERSION, type LatticeGraphData, type LatticeGraphEdge, type LatticeGraphNode } from './graphTypes'

/**
 * Several projects' graphs as one.
 *
 * Ids are `${kind}:${entityId}`, so the only nodes two projects share are tags:
 * the same tag in both is one node, and is what ties them together. Degrees are
 * counted again for that reason.
 */
export function mergeGraphs(id: string, graphs: readonly LatticeGraphData[]): LatticeGraphData {
  const nodes = new Map<string, LatticeGraphNode>()
  const edges = new Map<string, LatticeGraphEdge>()
  for (const g of graphs) {
    for (const n of g.nodes) if (!nodes.has(n.id)) nodes.set(n.id, n)
    for (const e of g.edges) if (!edges.has(e.id)) edges.set(e.id, e)
  }
  const allEdges = [...edges.values()]
  const degree = computeDegrees([...nodes.values()], allEdges)
  const allNodes = [...nodes.values()].map((n) => ({
    ...n,
    degree: degree.get(n.id) ?? 0,
  }))
  return {
    schemaVersion: GRAPH_SCHEMA_VERSION,
    projectId: id,
    nodes: allNodes,
    edges: allEdges,
    generatedAt: graphs[0]?.generatedAt ?? '',
    revision: graphs.map((g) => g.revision).join('|'),
    statistics: {
      nodeCount: allNodes.length,
      edgeCount: allEdges.length,
      orphanCount: allNodes.filter((n) => n.degree === 0).length,
      clusterCount: countComponents(allNodes, allEdges),
    },
  }
}

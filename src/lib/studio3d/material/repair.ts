import { CATALOGUE, defaultValues, isNodeType } from './catalogue'
import { coerceValue, freeId, linkError, linkInto } from './graph'
import type { GraphLink, GraphNode, MaterialGraph, SocketRef } from './types'

/**
 * Reading a stored graph back, forgiving like the rest of the scene
 * (`persist.ts`): what can be kept is kept, one piece at a time.
 *
 * - a node of a type this version does not know is dropped, with its links;
 * - a value a socket cannot hold falls back to the socket's default, and a
 *   number outside the socket's limits is clamped;
 * - a link that names a missing node or socket, that joins types that do not
 *   convert, that closes a loop, or that is a second link into one input is
 *   dropped;
 * - a second material output is dropped (the first one stored wins);
 * - a node's frame that is gone, or is not a frame, is forgotten.
 *
 * Never the whole material: `null` only when the value is not a graph at all.
 */

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function coordinate(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function socketRef(value: unknown): SocketRef | null {
  const raw = record(value)
  return typeof raw.node === 'string' && typeof raw.socket === 'string' ? { node: raw.node, socket: raw.socket } : null
}

export function normalizeGraph(value: unknown): MaterialGraph | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  const nodes: Record<string, GraphNode> = {}
  const unique = new Set<string>()
  for (const [id, entry] of Object.entries(record(raw.nodes))) {
    const n = record(entry)
    if (!id || !isNodeType(n.type)) continue
    if (CATALOGUE[n.type].unique) {
      if (unique.has(n.type)) continue
      unique.add(n.type)
    }
    const values = defaultValues(n.type)
    const stored = record(n.values)
    for (const key of Object.keys(values)) {
      if (!Object.prototype.hasOwnProperty.call(stored, key)) continue
      const clean = coerceValue(n.type, key, stored[key])
      if (clean !== undefined) values[key] = clean
    }
    const position = Array.isArray(n.position) ? n.position : []
    const node: GraphNode = { id, type: n.type, position: [coordinate(position[0]), coordinate(position[1])], values }
    if (typeof n.label === 'string' && n.label.trim()) node.label = n.label.trim().slice(0, 64)
    if (n.muted === true) node.muted = true
    if (n.collapsed === true) node.collapsed = true
    if (typeof n.parent === 'string') node.parent = n.parent
    nodes[id] = node
  }
  // a frame must exist, be a frame, and not hold itself up the chain
  for (const node of Object.values(nodes)) {
    if (node.parent === undefined) continue
    let keep = node.parent !== node.id && nodes[node.parent]?.type === 'frame'
    const seen = new Set([node.id])
    for (let p: string | undefined = node.parent; keep && p; p = nodes[p]?.parent) {
      if (seen.has(p)) keep = false
      seen.add(p)
    }
    if (!keep) delete node.parent
  }
  const links: GraphLink[] = []
  const graph: MaterialGraph = { version: 1, nodes, links }
  const ids = new Set<string>()
  for (const entry of Array.isArray(raw.links) ? raw.links : []) {
    const l = record(entry)
    const from = socketRef(l.from)
    const to = socketRef(l.to)
    if (!from || !to || linkInto(graph, to) || linkError(graph, from, to)) continue
    const id = typeof l.id === 'string' && l.id && !ids.has(l.id) ? l.id : freeId('l', ids)
    ids.add(id)
    links.push({ id, from, to })
  }
  return graph
}

/** How much a repair dropped: what the node editor can tell the person after loading. */
export function repairLoss(value: unknown, repaired: MaterialGraph): { nodes: number; links: number } {
  const raw = record(value)
  const storedNodes = Object.keys(record(raw.nodes)).length
  const storedLinks = Array.isArray(raw.links) ? raw.links.length : 0
  return { nodes: storedNodes - Object.keys(repaired.nodes).length, links: storedLinks - repaired.links.length }
}

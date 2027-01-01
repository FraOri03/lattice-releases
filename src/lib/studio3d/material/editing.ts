import { CATALOGUE, isNodeType, nodeDef } from './catalogue'
import { addNode, connect, freeId, linksFrom, moveNode, removeNodes, setParent, setValue } from './graph'
import type { GraphNode, MaterialGraph, Vec2 } from './types'

/**
 * The node editor's commands on a graph (28.16.13), pure like the rest of
 * the kernel: duplicate, delete keeping the flow, frame a selection, move many
 * nodes at once. Each returns the graph it was given when it changes nothing,
 * so the editor records no undo step for it.
 */

/** Move nodes to new positions in one edit (a drag of several). */
export function moveNodes(graph: MaterialGraph, positions: Record<string, Vec2>): MaterialGraph {
  let next = graph
  for (const [id, position] of Object.entries(positions)) next = moveNode(next, id, position)
  return next
}

export interface DuplicateResult {
  graph: MaterialGraph
  /** The copies' ids, in the order of the originals. */
  ids: string[]
}

/**
 * Copy nodes, their values and the links between them, offset. A node a graph
 * holds once (the material output) is not copied; a copy sits in the copy of
 * its frame when the frame was copied too, else in the original's frame.
 */
export function duplicateNodes(graph: MaterialGraph, ids: readonly string[], offset: Vec2 = [40, 40]): DuplicateResult {
  const sources = ids.map((id) => graph.nodes[id]).filter((n): n is GraphNode => !!n && isNodeType(n.type) && !CATALOGUE[n.type].unique)
  if (!sources.length) return { graph, ids: [] }
  const nodes = { ...graph.nodes }
  const copies = new Map<string, string>()
  for (const source of sources) {
    const id = freeId('n', nodes)
    copies.set(source.id, id)
    nodes[id] = {
      ...source,
      id,
      position: [source.position[0] + offset[0], source.position[1] + offset[1]],
      values: structuredClone(source.values),
    }
  }
  for (const [from, to] of copies) {
    const parent = graph.nodes[from].parent
    if (parent && copies.has(parent)) nodes[to] = { ...nodes[to], parent: copies.get(parent)! }
  }
  const taken = new Set(graph.links.map((link) => link.id))
  const links = [...graph.links]
  for (const link of graph.links) {
    const from = copies.get(link.from.node)
    const to = copies.get(link.to.node)
    if (!from || !to) continue
    const id = freeId('l', taken)
    taken.add(id)
    links.push({ id, from: { node: from, socket: link.from.socket }, to: { node: to, socket: link.to.socket } })
  }
  return { graph: { ...graph, nodes, links }, ids: [...copies.values()] }
}

/**
 * Delete nodes and keep what flowed through them: every link out of a removed
 * node is fed, where it can be, by what fed that node — an input of the same
 * type first, then any linked input whose value converts. Blender's "Delete
 * with Reconnect".
 */
export function dissolveNodes(graph: MaterialGraph, ids: readonly string[]): MaterialGraph {
  const gone = new Set(ids.filter((id) => graph.nodes[id]))
  if (!gone.size) return graph
  const reconnections: { from: { node: string; socket: string }; to: { node: string; socket: string } }[] = []
  for (const id of gone) {
    const node = graph.nodes[id]
    const def = nodeDef(node.type)
    if (!def) continue
    // what feeds this node, followed back past other removed nodes
    const feeders = graph.links.filter((link) => link.to.node === id)
    for (const output of def.outputs) {
      for (const out of linksFrom(graph, { node: id, socket: output.id })) {
        if (gone.has(out.to.node)) continue
        const sameType = feeders.find((link) => def.inputs.find((i) => i.id === link.to.socket)?.type === output.type)
        const feeder = sameType ?? feeders[0]
        if (!feeder) continue
        let source = feeder.from
        const seen = new Set<string>([id])
        while (gone.has(source.node) && !seen.has(source.node)) {
          seen.add(source.node)
          const upstream = graph.links.find((link) => link.to.node === source.node)
          if (!upstream) break
          source = upstream.from
        }
        if (!gone.has(source.node)) reconnections.push({ from: source, to: out.to })
      }
    }
  }
  let next = removeNodes(graph, [...gone])
  for (const { from, to } of reconnections) next = connect(next, from, to).graph
  return next
}

export interface FrameResult {
  graph: MaterialGraph
  id: string | null
}

/** Put nodes in a new frame that covers `rect` (x, y, width, height, in editor units). */
export function frameNodes(graph: MaterialGraph, ids: readonly string[], rect: { x: number; y: number; width: number; height: number }, label?: string): FrameResult {
  const members = ids.filter((id) => graph.nodes[id] && graph.nodes[id].type !== 'frame')
  if (!members.length) return { graph, id: null }
  const added = addNode(graph, 'frame', [rect.x, rect.y])
  if (!added.id) return { graph, id: null }
  let next = setValue(added.graph, added.id, 'width', Math.round(rect.width))
  next = setValue(next, added.id, 'height', Math.round(rect.height))
  if (label?.trim()) next = { ...next, nodes: { ...next.nodes, [added.id]: { ...next.nodes[added.id], label: label.trim().slice(0, 64) } } }
  for (const id of members) next = setParent(next, id, added.id)
  return { graph: next, id: added.id }
}

/** Every node a frame holds, through frames inside it. */
export function frameMembers(graph: MaterialGraph, frameId: string): string[] {
  const out: string[] = []
  const stack = [frameId]
  const seen = new Set<string>()
  while (stack.length) {
    const id = stack.pop()!
    if (seen.has(id)) continue
    seen.add(id)
    for (const node of Object.values(graph.nodes)) {
      if (node.parent !== id) continue
      out.push(node.id)
      stack.push(node.id)
    }
  }
  return out
}

/** Remove every link into and out of nodes. */
export function disconnectNodes(graph: MaterialGraph, ids: readonly string[]): MaterialGraph {
  const set = new Set(ids)
  const links = graph.links.filter((link) => !set.has(link.from.node) && !set.has(link.to.node))
  return links.length === graph.links.length ? graph : { ...graph, links }
}

/** Mute or collapse nodes: on for all of them, or off when it was on for all already. */
export function toggleFlag(graph: MaterialGraph, ids: readonly string[], flag: 'muted' | 'collapsed'): MaterialGraph {
  const targets = ids.filter((id) => graph.nodes[id] && graph.nodes[id].type !== 'frame' && (flag === 'collapsed' || graph.nodes[id].type !== 'materialOutput'))
  if (!targets.length) return graph
  const on = !targets.every((id) => graph.nodes[id][flag])
  const nodes = { ...graph.nodes }
  for (const id of targets) {
    const { [flag]: _was, ...rest } = nodes[id]
    nodes[id] = on ? { ...rest, [flag]: true } : rest
  }
  return { ...graph, nodes }
}

/** The graph that makes the surface: muted nodes passed by, as if dissolved. The same graph when none is. */
export function activeGraph(graph: MaterialGraph): MaterialGraph {
  return dissolveNodes(graph, Object.values(graph.nodes).filter((node) => node.muted && node.type !== 'materialOutput').map((node) => node.id))
}

import type { Edge, Node } from '@xyflow/react'
import { isLink, readNodes, type ComfyPrompt, type NodePosition } from '@/lib/ai/comfy/workflowDoc'
import type { ComfyCatalogue } from '@/lib/ai/comfy/objectInfo'
import { nodeHeight, NODE_WIDTH, type ComfyNodeData } from './ComfyNodeCard'

/**
 * Prompt → what React Flow draws.
 *
 * Pure, and in its own file because it is the part of the canvas that can be
 * *checked*. A node graph is rendered by a library whose geometry pass runs in
 * a rendering-step callback, so "is the link drawn?" is not a question a
 * jsdom test can answer — but "does the derivation emit an edge from the right
 * handle on the right node?" is, and that is where this file's bugs live. The
 * one that shipped through review was exactly here: a default of one output
 * handle per node, so every link leaving a second output had nothing to land
 * on and React Flow dropped it without a word.
 */

export function toFlowNodes(
  prompt: ComfyPrompt,
  positions: Record<string, NodePosition>,
  catalogue: ComfyCatalogue | null,
  marks: { selected: string | null; active: string | null; failed: string | null },
): Node[] {
  const slotsUsed = outputSlotsUsed(prompt)
  return readNodes(prompt).map((node) => {
    /*
     * Which inputs can take a link is the engine's answer where there is one,
     * and the graph's own where there is not: an input already holding a link
     * plainly takes one. That fallback is what keeps the canvas connectable
     * with ComfyUI switched off.
     */
    const spec = catalogue?.get(node.classType)
    const inputs = spec
      ? spec.inputs.filter((input) => input.kind === 'link').map((input) => input.name)
      : node.links.map((link) => link.input)
    const linked = node.links.map((link) => link.input)
    // a cut link leaves its input waiting, and the port with it (#791)
    for (const name of [...linked, ...node.open]) if (!inputs.includes(name)) inputs.push(name)

    const data: ComfyNodeData = {
      classType: node.classType,
      title: node.title,
      widgets: node.widgets,
      inputs,
      /*
       * The engine's count where it answered, and otherwise the graph's own
       * evidence: a link reading `[thisNode, 2]` proves a third output exists
       * whether or not anything has said so. Taking the maximum rather than
       * the engine's number alone also covers the graph that names a slot the
       * installed version of a node no longer has — the edge still draws, and
       * the run reports the real problem.
       *
       * Defaulting to 1 was the bug this replaces: every link from slot 1 or
       * above had no handle to land on, so React Flow silently dropped it and
       * a fully wired graph drew as eight unconnected boxes.
       */
      outputs: Math.max(spec?.outputs.length ?? 1, slotsUsed.get(node.id) ?? 1),
      active: marks.active === node.id,
      failed: marks.failed === node.id,
      // Only claimed when there is a catalogue to be absent from. With no
      // answer from the engine, every node is "not yet known", and warning
      // about all of them would be noise on a graph that is probably fine.
      unknown: catalogue !== null && !spec,
    }
    return {
      id: node.id,
      type: 'comfy',
      position: positions[node.id] ?? { x: 0, y: 0 },
      data,
      selected: marks.selected === node.id,
      // Declared, not measured — see the note on `nodeHeight`. Without these
      // React Flow waits for a ResizeObserver callback before it will show a
      // node or route an edge into one.
      width: NODE_WIDTH,
      height: nodeHeight(data),
    }
  })
}

/**
 * How many outputs each node is *shown* to have by the links leaving it.
 *
 * One pass over the graph rather than a scan per node: the answer for every
 * node is in the same set of links, and the per-node version would walk the
 * whole graph once for each node in it.
 */
export function outputSlotsUsed(prompt: ComfyPrompt): Map<string, number> {
  const used = new Map<string, number>()
  for (const node of Object.values(prompt)) {
    for (const value of Object.values(node.inputs)) {
      if (!isLink(value)) continue
      const [from, slot] = value
      used.set(from, Math.max(used.get(from) ?? 1, slot + 1))
    }
  }
  return used
}

export function toFlowEdges(prompt: ComfyPrompt): Edge[] {
  const edges: Edge[] = []
  for (const node of readNodes(prompt)) {
    for (const link of node.links) {
      if (!prompt[link.fromNode]) continue
      edges.push({
        id: `${link.fromNode}:${link.fromSlot}->${node.id}:${link.input}`,
        source: link.fromNode,
        sourceHandle: String(link.fromSlot),
        target: node.id,
        targetHandle: link.input,
        style: { stroke: 'var(--bord)' },
      })
    }
  }
  return edges
}

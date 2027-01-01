import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  applyNodeChanges,
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  type Connection,
  type Node,
  type NodeChange,
  type NodeMouseHandler,
} from '@xyflow/react'
import { useStore } from '@/store/useStore'
import { useComfyStore } from '@/store/comfyStore'
import type { ComfyCatalogue } from '@/lib/ai/comfy/objectInfo'
import { ComfyNodeCard } from './ComfyNodeCard'
import { toFlowEdges, toFlowNodes } from './graphToFlow'
import { previewCopy } from '@/lib/i18n/previewMessages'
import { useLocale } from '@/lib/i18n'

/**
 * The graph, drawn.
 *
 * ## The prompt is the state, React Flow is the view
 *
 * Nodes and edges are derived from the prompt on every render rather than
 * held beside it. That is the choice this file is really making: a second
 * copy in React Flow's own state would need reconciling on every edit, and
 * the first time the two disagreed the user would be running a graph that is
 * not the one on screen — the exact failure the whole surface exists to
 * avoid. Derivation is cheap here because these graphs are tens of nodes, not
 * thousands; the Board makes the opposite trade for the opposite reason.
 *
 * Positions are the one thing React Flow owns nothing of and the store keeps,
 * because an API-format prompt has nowhere to put them.
 */

const nodeTypes = { comfy: ComfyNodeCard }

export function ComfyGraph({ catalogue }: { catalogue: ComfyCatalogue | null }) {
  return (
    <ReactFlowProvider>
      <Canvas catalogue={catalogue} />
    </ReactFlowProvider>
  )
}

function Canvas({ catalogue }: { catalogue: ComfyCatalogue | null }) {
  const tx = previewCopy[useLocale()]
  const theme = useStore((s) => s.theme)
  const doc = useComfyStore((s) => s.doc)
  const selected = useComfyStore((s) => s.selected)
  const run = useComfyStore((s) => s.run)
  const select = useComfyStore((s) => s.select)
  const moveNode = useComfyStore((s) => s.moveNode)
  const connect = useComfyStore((s) => s.connect)

  const prompt = doc?.prompt
  const positions = doc?.positions

  const derived = useMemo(
    () =>
      prompt && positions
        ? toFlowNodes(prompt, positions, catalogue, {
            selected,
            active: run.node,
            failed: run.errorNode,
          })
        : [],
    [prompt, positions, catalogue, selected, run.node, run.errorNode],
  )

  /*
   * React Flow's copy of the nodes, and why there has to be one.
   *
   * The prompt stays the source of truth for everything a graph *means* —
   * classes, inputs, links, values. What it cannot hold is what React Flow
   * measures: a node's rendered width and height arrive as a `dimensions`
   * change, and until they land the library has no geometry to route an edge
   * through and silently draws none. Feeding it a freshly derived array on
   * every render threw those measurements away each time, which is exactly
   * how a fully wired graph came to render as eight unconnected boxes.
   *
   * So changes are applied here in full, and the derivation is merged over the
   * top: `{ ...measured, ...fresh }` keeps `measured` (which the derivation
   * never sets) while letting the prompt win on everything it does set.
   */
  const [nodes, setNodes] = useState<Node[]>(derived)

  useEffect(() => {
    setNodes((previous) => {
      const measured = new Map(previous.map((node) => [node.id, node]))
      return derived.map((node: Node) => {
        const known = measured.get(node.id)
        return known ? { ...known, ...node } : node
      })
    })
  }, [derived])

  const edges = useMemo(() => (prompt ? toFlowEdges(prompt) : []), [prompt])

  /*
   * Position lands in the store only when the drag ends. During one, the local
   * copy above carries the motion — writing every intermediate frame through
   * the store would persist the draft to localStorage on each mouse move.
   *
   * Add and remove changes are deliberately not honoured: deleting a node is
   * an edit, and every edit goes through the store so it lands in the graph
   * that actually runs, never in the view alone.
   */
  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      setNodes((previous) => applyNodeChanges(changes, previous))
      for (const change of changes) {
        if (change.type === 'position' && change.position && change.dragging === false) {
          moveNode(change.id, change.position)
        }
      }
    },
    [moveNode],
  )

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target || !connection.targetHandle) return
      connect(
        { node: connection.target, input: connection.targetHandle },
        { node: connection.source, slot: Number(connection.sourceHandle ?? 0) || 0 },
      )
    },
    [connect],
  )

  const onNodeClick = useCallback<NodeMouseHandler>((_, node) => select(node.id), [select])

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      onNodesChange={onNodesChange}
      onConnect={onConnect}
      onNodeClick={onNodeClick}
      onPaneClick={() => select(null)}
      colorMode={theme}
      fitView
      fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
      minZoom={0.15}
      maxZoom={2}
      // Deleting with a key would delete the React Flow node and leave the
      // prompt holding it. The inspector's button is the one way out, and it
      // goes through the store.
      deleteKeyCode={null}
      proOptions={{ hideAttribution: false }}
    >
      <Background variant={BackgroundVariant.Dots} gap={20} size={1} />
      <MiniMap pannable zoomable ariaLabel={tx.workflowMinimap} nodeColor="var(--bord)" />
      <Controls showInteractive={false} />
    </ReactFlow>
  )
}

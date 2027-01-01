import { useCallback, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type MutableRefObject } from 'react'
import {
  applyNodeChanges,
  Background,
  BackgroundVariant,
  BaseEdge,
  getBezierPath,
  MiniMap,
  ReactFlow,
  useReactFlow,
  useStore as useFlowStore,
  type Connection,
  type ConnectionLineComponentProps,
  type Edge,
  type EdgeChange,
  type EdgeProps,
  type FinalConnectionState,
  type Node,
  type NodeChange,
  type OnConnectEnd,
} from '@xyflow/react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import {
  addNode,
  checkEditorLink,
  connect,
  disconnect,
  frameMembers,
  moveNodes,
  portKind,
  PORT_COLORS,
  removeNodes,
  setParent,
  type EditorLinkCheck,
  type MaterialGraph,
  type PortKind,
  type SocketRef,
  type Vec2,
} from '@/lib/studio3d/material'
import { useMaterialEditor } from './editorContext'
import { CardNode, FrameNode } from './NodeCard'
import { cardLayout } from './library'
import { Cable, CABLE_WIDTH } from './cables'

/**
 * The material graph's canvas (28.16.13): React Flow — already the board's —
 * drawing the graph of the studio's store. Positions, links and values live in
 * the scene document; the canvas keeps only what React Flow measures and what
 * is selected. Every change goes through the editor's `edit`, one undo step
 * each: a drag of many nodes is one, a link is one, a delete is one.
 *
 * Left-drag on the empty canvas draws a selection box; the middle or right
 * button, or Space with the left, pans; the wheel zooms. Dropping a link on
 * empty canvas offers the nodes that can take it.
 */

export interface DropRequest {
  /** Where on the canvas, in editor units. */
  at: Vec2
  /** Where on screen, for the menu. */
  client: { x: number; y: number }
  from: SocketRef
  side: 'output' | 'input'
  kind: PortKind | null
}

export interface CanvasController {
  fit(): void
  /** Select these nodes (ones just added included) and only these. */
  select(ids: readonly string[]): void
  focus(nodeId: string): void
  /** The middle of the view, in editor units. */
  center(): Vec2
  /** The selection's bounds, padded, for a frame around it. */
  selectionBounds(ids: readonly string[]): { x: number; y: number; width: number; height: number } | null
}

const NODE_TYPES = { card: CardNode, frame: FrameNode }
const EDGE_TYPES = { material: MaterialEdge }

function socketOf(handle: string | null | undefined): string {
  return handle ? handle.slice(handle.indexOf(':') + 1) : ''
}

/** A link: a bezier in the colour of the kind it carries. */
function MaterialEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, selected, data }: EdgeProps) {
  const [path] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition })
  const kind = (data as { kind?: PortKind | null } | undefined)?.kind
  const color = kind ? PORT_COLORS[kind] : '#97979f'
  return (
    <BaseEdge
      id={id}
      path={path}
      interactionWidth={16}
      style={{ stroke: color, strokeWidth: selected ? 2.6 : CABLE_WIDTH, filter: selected ? `drop-shadow(0 0 3px ${color})` : undefined }}
    />
  )
}

/** The link being drawn: the kind's colour while it can land, dashed red where it cannot. */
function ConnectionLine({ fromX, fromY, toX, toY, fromPosition, toPosition, fromHandle, connectionStatus }: ConnectionLineComponentProps) {
  const api = useMaterialEditor()
  const side = fromHandle?.type === 'source' ? 'output' : 'input'
  const kind = fromHandle?.nodeId ? portKind(api.currentGraph(), { node: fromHandle.nodeId, socket: socketOf(fromHandle.id) }, side) : null
  const [path] = getBezierPath({ sourceX: fromX, sourceY: fromY, sourcePosition: fromPosition, targetX: toX, targetY: toY, targetPosition: toPosition })
  return <Cable d={path} color={kind ? PORT_COLORS[kind] : '#97979f'} refused={connectionStatus === 'invalid'} />
}

/** The zoom, on its own: the canvas does not draw again for it. */
function ZoomLabel() {
  return <>{useFlowStore((s) => Math.round(s.transform[2] * 100))}%</>
}

function depth(graph: MaterialGraph, id: string): number {
  let d = 0
  for (let p = graph.nodes[id]?.parent; p && d < 64; p = graph.nodes[p]?.parent) d++
  return d
}

/** The graph's nodes as React Flow nodes: frames first (a parent before its children), positions relative to the frame. */
function buildNodes(graph: MaterialGraph, previous: Map<string, Node>, readOnly: boolean): Node[] {
  const all = Object.values(graph.nodes)
  const frames = all.filter((n) => n.type === 'frame').sort((a, b) => depth(graph, a.id) - depth(graph, b.id))
  const cards = all.filter((n) => n.type !== 'frame')
  return [...frames, ...cards].map((node): Node => {
    const parent = node.parent ? graph.nodes[node.parent] : undefined
    const position = { x: node.position[0] - (parent?.position[0] ?? 0), y: node.position[1] - (parent?.position[1] ?? 0) }
    const prev = previous.get(node.id)
    const frame = node.type === 'frame'
    if (prev && prev.position.x === position.x && prev.position.y === position.y && prev.parentId === node.parent && prev.draggable === !readOnly) return prev
    return {
      ...(prev ?? {}),
      id: node.id,
      type: frame ? 'frame' : 'card',
      position,
      parentId: node.parent,
      data: {},
      zIndex: frame ? -1 : undefined,
      draggable: !readOnly,
      deletable: !readOnly,
      selected: prev?.selected ?? false,
    }
  })
}

export function GraphCanvas({
  graph,
  controller,
  onSelection,
  onDropLink,
  onRefused,
  onTryLink,
}: {
  graph: MaterialGraph
  controller: MutableRefObject<CanvasController | null>
  onSelection(ids: string[]): void
  onDropLink(request: DropRequest): void
  onRefused(check: EditorLinkCheck, to: SocketRef): void
  onTryLink(): void
}) {
  const api = useMaterialEditor()
  const flow = useReactFlow()
  const box = useRef<HTMLDivElement>(null)
  const [nodes, setNodes] = useState<Node[]>(() => buildNodes(graph, new Map(), api.readOnly))
  const [selectedEdges, setSelectedEdges] = useState<ReadonlySet<string>>(new Set())
  const reconnected = useRef(false)
  /** A selection asked for before its nodes are on the canvas (a node just added): applied when they arrive. */
  const wanted = useRef<ReadonlySet<string> | null>(null)
  const current = useRef(nodes)
  current.current = nodes

  useLayoutEffect(() => {
    // read now: the updater runs later, after the request below is cleared
    const want = wanted.current
    setNodes((previous) => {
      const built = buildNodes(graph, new Map(previous.map((n) => [n.id, n])), api.readOnly)
      // a value edited moves no node: the canvas has nothing to do
      if (!want && built.length === previous.length && built.every((n, i) => n === previous[i])) return previous
      return want ? built.map((n) => (n.selected === want.has(n.id) ? n : { ...n, selected: want.has(n.id) })) : built
    })
    if (want && [...want].every((id) => graph.nodes[id])) wanted.current = null
  }, [graph, api.readOnly])

  /** An edge that did not change is the same object, so a value edited draws no link again. */
  const lastEdges = useRef<Edge[] | null>(null)
  const drawn = useRef(new Map<string, { key: string; edge: Edge }>())
  const edges = useMemo<Edge[]>(() => {
    const next = new Map<string, { key: string; edge: Edge }>()
    const list = graph.links.map((link) => {
      const kind = portKind(graph, link.from, 'output')
      const selected = selectedEdges.has(link.id)
      const key = [link.from.node, link.from.socket, link.to.node, link.to.socket, kind, selected, api.readOnly].join('|')
      const known = drawn.current.get(link.id)
      const edge: Edge =
        known?.key === key
          ? known.edge
          : {
              id: link.id,
              source: link.from.node,
              sourceHandle: `out:${link.from.socket}`,
              target: link.to.node,
              targetHandle: `in:${link.to.socket}`,
              type: 'material',
              selected,
              reconnectable: !api.readOnly,
              deletable: !api.readOnly,
              data: { kind },
            }
      next.set(link.id, { key, edge })
      return edge
    })
    const before = [...drawn.current.values()]
    drawn.current = next
    return before.length === list.length && list.every((edge, i) => edge === before[i].edge) && lastEdges.current ? lastEdges.current : (lastEdges.current = list)
  }, [graph, selectedEdges, api.readOnly])

  controller.current = {
    fit: () => void flow.fitView({ padding: 0.15, maxZoom: 1, duration: 220 }),
    select: (ids) => {
      const want = new Set(ids)
      if (ids.some((id) => !current.current.some((n) => n.id === id))) wanted.current = want
      setNodes((nds) => nds.map((n) => (n.selected === want.has(n.id) ? n : { ...n, selected: want.has(n.id) })))
    },
    focus: (nodeId) => {
      const node = flow.getInternalNode(nodeId)
      if (!node) return
      const { x, y } = node.internals.positionAbsolute
      void flow.setCenter(x + (node.measured.width ?? 200) / 2, y + (node.measured.height ?? 120) / 2, { zoom: Math.max(flow.getZoom(), 0.8), duration: 220 })
    },
    center: () => {
      const rect = box.current?.getBoundingClientRect()
      if (!rect) return [0, 0]
      const p = flow.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
      return [Math.round(p.x), Math.round(p.y)]
    },
    selectionBounds: (ids) => {
      let rect: { x0: number; y0: number; x1: number; y1: number } | null = null
      for (const id of ids) {
        const node = flow.getInternalNode(id)
        if (!node) continue
        const { x, y } = node.internals.positionAbsolute
        const w = node.measured.width ?? 200
        const h = node.measured.height ?? 120
        rect = rect ? { x0: Math.min(rect.x0, x), y0: Math.min(rect.y0, y), x1: Math.max(rect.x1, x + w), y1: Math.max(rect.y1, y + h) } : { x0: x, y0: y, x1: x + w, y1: y + h }
      }
      return rect ? { x: rect.x0 - 16, y: rect.y0 - 34, width: rect.x1 - rect.x0 + 32, height: rect.y1 - rect.y0 + 50 } : null
    },
  }

  // stable: React Flow calls it again whenever its identity changes
  const onSelectionChange = useCallback(({ nodes: picked }: { nodes: Node[] }) => onSelection(picked.map((n) => n.id)), [onSelection])

  const onNodesChange = useCallback((changes: NodeChange[]) => {
    // removal goes through the graph (onDelete); the rest is React Flow's own state
    setNodes((current) => applyNodeChanges(changes.filter((c) => c.type !== 'remove'), current))
  }, [])

  const onEdgesChange = useCallback((changes: EdgeChange[]) => {
    const picks = changes.filter((c): c is Extract<EdgeChange, { type: 'select' }> => c.type === 'select')
    if (!picks.length) return
    setSelectedEdges((current) => {
      const next = new Set(current)
      for (const change of picks) {
        if (change.selected) next.add(change.id)
        else next.delete(change.id)
      }
      return next
    })
  }, [])

  /** A drag ends in one step: every moved node's new place, a frame's members with it, and the frame a node was dropped in. */
  const onNodeDragStop = useCallback(
    (_: unknown, __: Node, dragged: Node[]) => {
      api.edit((g) => {
        const positions: Record<string, Vec2> = {}
        const moved = new Set(dragged.map((n) => n.id))
        for (const n of dragged) {
          const internal = flow.getInternalNode(n.id)
          const abs = internal?.internals.positionAbsolute ?? n.position
          const node = g.nodes[n.id]
          if (!node) continue
          positions[n.id] = [Math.round(abs.x), Math.round(abs.y)]
          if (node.type === 'frame') {
            const dx = positions[n.id][0] - node.position[0]
            const dy = positions[n.id][1] - node.position[1]
            for (const member of frameMembers(g, n.id)) if (!moved.has(member) && g.nodes[member]) positions[member] = [g.nodes[member].position[0] + dx, g.nodes[member].position[1] + dy]
          }
        }
        let next = moveNodes(g, positions)
        // a card let go inside a frame joins it; let go outside its frame, it leaves
        const frames = Object.values(next.nodes).filter((f) => f.type === 'frame' && !moved.has(f.id))
        for (const n of dragged) {
          const node = next.nodes[n.id]
          if (!node || node.type === 'frame') continue
          const internal = flow.getInternalNode(n.id)
          const w = internal?.measured.width ?? cardLayout(node.type).width
          const h = internal?.measured.height ?? 120
          const cx = node.position[0] + w / 2
          const cy = node.position[1] + h / 2
          const inside = frames
            .filter((f) => {
              const fw = typeof f.values.width === 'number' ? f.values.width : 400
              const fh = typeof f.values.height === 'number' ? f.values.height : 300
              return cx >= f.position[0] && cx <= f.position[0] + fw && cy >= f.position[1] && cy <= f.position[1] + fh
            })
            .sort((a, b) => depth(next, b.id) - depth(next, a.id))[0]
          if ((node.parent ?? null) !== (inside?.id ?? null)) next = setParent(next, node.id, inside?.id ?? null)
        }
        return next
      })
    },
    [api, flow],
  )

  const refsOf = (c: Connection | Edge): { from: SocketRef; to: SocketRef } => ({
    from: { node: c.source, socket: socketOf(c.sourceHandle) },
    to: { node: c.target, socket: socketOf(c.targetHandle) },
  })

  const isValidConnection = useCallback(
    (c: Connection | Edge) => {
      const { from, to } = refsOf(c)
      return !checkEditorLink(api.currentGraph(), from, to).error
    },
    [api],
  )

  const onConnect = useCallback(
    (c: Connection) => {
      const { from, to } = refsOf(c)
      api.edit((g) => (checkEditorLink(g, from, to).error ? g : connect(g, from, to).graph))
    },
    [api],
  )

  const onConnectEnd: OnConnectEnd = useCallback(
    (event, state: FinalConnectionState) => {
      if (state.isValid || !state.fromHandle) return
      const fromSide = state.fromHandle.type === 'source' ? 'output' : 'input'
      const fromRef = { node: state.fromHandle.nodeId, socket: socketOf(state.fromHandle.id) }
      if (state.toHandle) {
        // let go on a port that does not take it: say why
        const [from, to] = fromSide === 'output' ? [fromRef, { node: state.toHandle.nodeId, socket: socketOf(state.toHandle.id) }] : [{ node: state.toHandle.nodeId, socket: socketOf(state.toHandle.id) }, fromRef]
        const check = checkEditorLink(api.currentGraph(), from, to)
        if (check.error) onRefused(check, to)
        return
      }
      if (state.toNode || api.readOnly) return
      const point = 'changedTouches' in event ? event.changedTouches[0] : event
      const at = flow.screenToFlowPosition({ x: point.clientX, y: point.clientY })
      onDropLink({ at: [Math.round(at.x), Math.round(at.y)], client: { x: point.clientX, y: point.clientY }, from: fromRef, side: fromSide, kind: portKind(api.currentGraph(), fromRef, fromSide) })
    },
    [api, flow, onDropLink, onRefused],
  )

  const onReconnect = useCallback(
    (old: Edge, c: Connection) => {
      reconnected.current = true
      const { from, to } = refsOf(c)
      api.edit((g) => {
        const without = disconnect(g, old.id)
        return checkEditorLink(without, from, to).error ? g : connect(without, from, to).graph
      })
    },
    [api],
  )

  const onDrop = useCallback(
    (event: DragEvent) => {
      const type = event.dataTransfer.getData('application/x-lattice-material-node')
      if (!type || api.readOnly) return
      event.preventDefault()
      const at = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY })
      const width = cardLayout(type).width
      api.edit((g) => addNode(g, type, [Math.round(at.x - width / 2), Math.round(at.y - 18)]).graph)
    },
    [api, flow],
  )

  const { editor } = api
  return (
    <div ref={box} className="material-canvas relative isolate min-h-0 flex-1 bg-bg" onDragOver={(event) => {
      if (event.dataTransfer.types.includes('application/x-lattice-material-node')) {
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
      }
    }} onDrop={onDrop}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeDragStop={onNodeDragStop}
        onSelectionChange={onSelectionChange}
        onConnect={onConnect}
        onConnectEnd={onConnectEnd}
        isValidConnection={isValidConnection}
        onReconnect={onReconnect}
        onReconnectStart={() => {
          reconnected.current = false
        }}
        onReconnectEnd={(_, edge) => {
          // a link pulled off its input and let go on nothing is removed, as in every node editor
          if (!reconnected.current) api.edit((g) => disconnect(g, edge.id))
        }}
        onDelete={({ nodes: gone, edges: cut }) =>
          api.edit((g) => {
            let next = removeNodes(g, gone.map((n) => n.id))
            for (const edge of cut) next = disconnect(next, edge.id)
            return next
          })
        }
        connectionLineComponent={ConnectionLine}
        nodesDraggable={!api.readOnly}
        nodesConnectable={!api.readOnly}
        edgesReconnectable={!api.readOnly}
        deleteKeyCode={api.readOnly ? null : ['Delete', 'Backspace']}
        selectionOnDrag
        panOnDrag={[1, 2]}
        panActivationKeyCode="Space"
        selectionKeyCode={null}
        multiSelectionKeyCode={['Shift', 'Meta', 'Control']}
        elevateNodesOnSelect={false}
        minZoom={0.15}
        maxZoom={2.5}
        fitView
        fitViewOptions={{ padding: 0.15, maxZoom: 1 }}
        proOptions={{ hideAttribution: true }}
        colorMode="dark"
        aria-label={editor.graphTitle}
      >
        <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="var(--bord)" />
        <div className="absolute right-[18px] bottom-[50px] z-[5] h-[99px] w-[173px] rounded-[6px] border border-bord bg-panel shadow-[0_4px_14px_rgba(0,0,0,0.24)]">
          <span className="absolute top-[7px] left-[11px] text-[10px] leading-[14px] font-medium text-muted">{editor.minimap}</span>
          <MiniMap
            ariaLabel={editor.minimap}
            pannable
            zoomable
            nodeColor={(n) => (n.type === 'frame' ? 'transparent' : n.selected ? '#386aa6' : '#44444d')}
            nodeStrokeColor={(n) => (n.type === 'frame' ? '#948cc055' : 'transparent')}
            nodeBorderRadius={2}
            maskColor="rgba(27,27,31,0.6)"
            bgColor="#1c1c21"
            style={{ position: 'absolute', left: 10, top: 28, right: 'auto', bottom: 'auto', margin: 0, width: 151, height: 58, borderRadius: 4, border: '1px solid var(--bord)', overflow: 'hidden' }}
          />
        </div>
      </ReactFlow>

      <button
        type="button"
        className="absolute bottom-[20px] left-[18px] z-[5] flex h-[30px] items-center gap-[7px] rounded-[6px] border border-bord bg-panel2 pr-[10px] pl-[8px] text-[12px] leading-[18px] font-medium text-ink hover:border-muted"
        onClick={onTryLink}
      >
        <span className="text-muted">
          <CreativeIcon id="studio3d.mat.link" size={16} />
        </span>
        {editor.tryLink}
      </button>

      <div className="absolute right-[18px] bottom-[12px] z-[5] flex h-[30px] w-[173px] items-center rounded-[6px] border border-bord bg-panel2 text-ink">
        <button type="button" aria-label={editor.zoomOut} title={editor.zoomOut} className="grid h-full w-[32px] place-items-center text-muted hover:text-ink" onClick={() => void flow.zoomOut({ duration: 160 })}>
          <CreativeIcon id="studio3d.mat.minus" size={16} />
        </button>
        <span className="w-[42px] text-center text-[13px] leading-[18px] font-medium tabular-nums" aria-live="polite">
          <ZoomLabel />
        </span>
        <button type="button" aria-label={editor.zoomIn} title={editor.zoomIn} className="grid h-full w-[26px] place-items-center text-muted hover:text-ink" onClick={() => void flow.zoomIn({ duration: 160 })}>
          <CreativeIcon id="studio3d.mat.plus" size={16} />
        </button>
        <span aria-hidden className="mx-[4px] h-[18px] w-px bg-bord" />
        <button type="button" aria-label={editor.fitLabel} title={editor.fitLabel} className="flex h-full flex-1 items-center gap-[2px] pl-[6px] text-[10px] leading-[14px] font-medium hover:text-ink" onClick={() => void flow.fitView({ padding: 0.15, maxZoom: 1, duration: 220 })}>
          <span className="text-muted">
            <CreativeIcon id="studio3d.mat.fit" size={16} />
          </span>
          {editor.fit}
        </button>
      </div>
    </div>
  )
}

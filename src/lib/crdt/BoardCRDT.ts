import * as Y from 'yjs'
import type { Edge } from '@xyflow/react'
import type { Board, BoardNode, CardData } from '@/types/model'
import { MIGRATION_ORIGIN, type ProjectRoom } from './ProjectRoom'

/**
 * BoardCRDT — boards as granular CRDT structures:
 *
 *   boards: Y.Map
 *     boardId → Y.Map {
 *       name:  string
 *       nodes: Y.Map  nodeId → serialized node (JSON)
 *       edges: Y.Map  edgeId → edge (JSON)
 *     }
 *
 * Granularity contract: every operation touches only the entries it
 * changes. Two users moving different cards write different keys and can
 * never overwrite each other; two users mutating the same card resolve by
 * CRDT last-writer-wins on that single entry, with drag arbitration
 * handled at the presence layer (one authoritative drag at a time, shown
 * with a manipulation outline).
 *
 * The full board is serialized ONLY when seeding an existing board into
 * an empty CRDT (migration) — never during pointer movement.
 */

/** Persisted shape of a node inside the CRDT (runtime flags stripped). */
export interface CRDTNode {
  id: string
  type: string
  x: number
  y: number
  width: number | null
  height: number | null
  parentId: string | null
  hidden: boolean
  data: CardData
  /** layer order — index in the board's node array (z-stacking) */
  order: number
  /** LWW tiebreaker + "who moved last" for conflict labels */
  movedAt: number
}

export interface NodeGeometryPatch {
  id: string
  position?: { x: number; y: number }
  width?: number
  height?: number
  parentId?: string | null
  hidden?: boolean
  order?: number
  movedAt: number
}

export function serializeNode(n: BoardNode, order = 0): CRDTNode {
  return {
    id: n.id,
    type: n.type ?? 'note',
    x: n.position.x,
    y: n.position.y,
    width: n.width ?? null,
    height: n.height ?? null,
    parentId: n.parentId ?? null,
    hidden: n.hidden ?? false,
    data: n.data,
    order,
    movedAt: Date.now(),
  }
}

export function deserializeNode(rec: CRDTNode): BoardNode {
  const node: BoardNode = {
    id: rec.id,
    type: rec.type,
    position: { x: rec.x, y: rec.y },
    data: rec.data,
    dragHandle: rec.type === 'section' ? '.section-drag' : '.drag-handle',
  }
  if (rec.width != null) node.width = rec.width
  if (rec.height != null) node.height = rec.height
  if (rec.parentId) node.parentId = rec.parentId
  if (rec.hidden) node.hidden = true
  return node
}

/** The root types a board's records live under (22.16). */
const nodesName = (boardId: string) => `board:${boardId}:nodes`
const edgesName = (boardId: string) => `board:${boardId}:edges`

export class BoardCRDT {
  constructor(private readonly room: ProjectRoom) {}

  /**
   * The legacy container of one board, when it has one.
   *
   * Boards used to live entirely inside `boards`: a Y.Map per board holding
   * `name` and two sub-maps. Everything created since 22.16 keeps its nodes
   * and edges in root types instead (see {@link nodesMap}), and the `boards`
   * entry is only the marker that says the board exists. This reads the old
   * shape, for boards that predate the change.
   */
  private legacyMap(boardId: string): Y.Map<unknown> | null {
    return this.room.boards().get(boardId) ?? null
  }

  /**
   * The board's node records.
   *
   * ## Why these are root types (22.16)
   *
   * `boards.set(id, new Y.Map())`, with two more sets of fresh maps inside
   * it, is the create-on-first-open shape that forked. Two peers opening a
   * board neither had opened before each built a container and each set it;
   * Yjs kept one and DELETED the other with every node in it. The losing
   * peer went on dragging cards around a map nothing would ever render, and
   * lost them at the next reload.
   *
   * `Y.Doc.get(name, Type)` resolves by name rather than by write, so two
   * peers converge on one map with nothing to conflict over and both sides'
   * nodes merge. The `boards` entry stays as the existence marker and the
   * name holder: it carries only primitives now, and last-writer-wins on a
   * primitive costs a name at worst, never a subtree.
   */
  private nodesMap(boardId: string, create = false): Y.Map<unknown> | null {
    const legacy = this.legacyMap(boardId)?.get('nodes') as Y.Map<unknown> | undefined
    if (legacy) return legacy
    if (!create && !this.hasBoard(boardId)) return null
    if (create) this.ensureMarker(boardId)
    return this.room.content.get(nodesName(boardId), Y.Map) as Y.Map<unknown>
  }

  private edgesMap(boardId: string, create = false): Y.Map<unknown> | null {
    const legacy = this.legacyMap(boardId)?.get('edges') as Y.Map<unknown> | undefined
    if (legacy) return legacy
    if (!create && !this.hasBoard(boardId)) return null
    if (create) this.ensureMarker(boardId)
    return this.room.content.get(edgesName(boardId), Y.Map) as Y.Map<unknown>
  }

  /**
   * Record that this board exists, so `hasBoard` and the observer see it.
   *
   * A Y.Map holding nothing but a name: two peers creating it concurrently
   * still lose one of the two maps, but all that can cost is a name the
   * next `setName` restores — never a node.
   */
  private ensureMarker(boardId: string): void {
    const boards = this.room.boards()
    if (boards.has(boardId)) return
    this.room.transactContent(() => {
      if (!boards.has(boardId)) boards.set(boardId, new Y.Map<unknown>())
    })
  }

  /** The boards the room holds. */
  boardIds(): string[] {
    return [...this.room.boards().keys()]
  }

  /** True when this board has CRDT state (has been seeded/used). */
  hasBoard(boardId: string): boolean {
    return this.room.boards().has(boardId)
  }

  /**
   * Seed an existing board into an empty CRDT — the one full-board write,
   * used for migration when a board first goes collaborative.
   */
  seedBoard(board: Board): void {
    if (this.hasBoard(board.id)) return
    const nodes = this.room.content.get(nodesName(board.id), Y.Map) as Y.Map<unknown>
    const edges = this.room.content.get(edgesName(board.id), Y.Map) as Y.Map<unknown>
    this.room.content.transact(() => {
      const marker = new Y.Map<unknown>()
      marker.set('name', board.name)
      this.room.boards().set(board.id, marker)
      board.nodes.forEach((n, i) => nodes.set(n.id, serializeNode(n, i)))
      for (const e of board.edges) edges.set(e.id, JSON.parse(JSON.stringify(e)))
    }, MIGRATION_ORIGIN)
  }

  /* ---------------- granular local operations ---------------- */

  setName(boardId: string, name: string): void {
    this.ensureMarker(boardId)
    const map = this.legacyMap(boardId)
    if (map && map.get('name') !== name) {
      this.room.transactContent(() => map.set('name', name))
    }
  }

  upsertNodes(boardId: string, nodesToAdd: { node: BoardNode; order: number }[]): void {
    if (!nodesToAdd.length) return
    const nodes = this.nodesMap(boardId, true)
    if (!nodes) return
    this.room.transactContent(() => {
      for (const { node, order } of nodesToAdd) nodes.set(node.id, serializeNode(node, order))
    })
  }

  /** Update node card payloads (color, title, section metadata…). */
  updateNodeData(boardId: string, nodeId: string, data: CardData): void {
    const nodes = this.nodesMap(boardId)
    const rec = nodes?.get(nodeId) as CRDTNode | undefined
    if (!nodes || !rec) return
    this.room.transactContent(() =>
      nodes.set(nodeId, { ...rec, data, movedAt: Date.now() }),
    )
  }

  /** Committed geometry changes (drag end, resize end, reparent). */
  patchNodes(boardId: string, patches: NodeGeometryPatch[]): void {
    if (!patches.length) return
    const nodes = this.nodesMap(boardId)
    if (!nodes) return
    this.room.transactContent(() => {
      for (const p of patches) {
        const rec = nodes.get(p.id) as CRDTNode | undefined
        if (!rec) continue
        nodes.set(p.id, {
          ...rec,
          x: p.position?.x ?? rec.x,
          y: p.position?.y ?? rec.y,
          width: p.width ?? rec.width,
          height: p.height ?? rec.height,
          parentId: p.parentId === undefined ? rec.parentId : p.parentId,
          hidden: p.hidden ?? rec.hidden,
          order: p.order ?? rec.order,
          movedAt: p.movedAt,
        })
      }
    })
  }

  removeNodes(boardId: string, ids: string[]): void {
    if (!ids.length) return
    const nodes = this.nodesMap(boardId)
    if (!nodes) return
    this.room.transactContent(() => {
      for (const id of ids) nodes.delete(id)
    })
  }

  upsertEdges(boardId: string, edgesToAdd: Edge[]): void {
    if (!edgesToAdd.length) return
    const edges = this.edgesMap(boardId, true)
    if (!edges) return
    this.room.transactContent(() => {
      for (const e of edgesToAdd) edges.set(e.id, JSON.parse(JSON.stringify(e)))
    })
  }

  removeEdges(boardId: string, ids: string[]): void {
    if (!ids.length) return
    const edges = this.edgesMap(boardId)
    if (!edges) return
    this.room.transactContent(() => {
      for (const id of ids) edges.delete(id)
    })
  }

  /**
   * Remove a deleted board entirely.
   *
   * Root types cannot be deleted from a Yjs document, so the node and edge
   * maps are cleared rather than dropped; the `boards` marker goes, which
   * is what `hasBoard` and the observer read.
   */
  removeBoard(boardId: string): void {
    if (!this.hasBoard(boardId)) return
    const nodes = this.nodesMap(boardId)
    const edges = this.edgesMap(boardId)
    this.room.transactContent(() => {
      nodes?.forEach((_v, id) => nodes.delete(id))
      edges?.forEach((_v, id) => edges.delete(id))
      this.room.boards().delete(boardId)
    })
  }

  /* ---------------- reads ---------------- */

  snapshot(boardId: string): { name: string; nodes: BoardNode[]; edges: Edge[] } | null {
    if (!this.hasBoard(boardId)) return null
    const nodesMap = this.nodesMap(boardId)
    const edgesMap = this.edgesMap(boardId)
    const recs: CRDTNode[] = []
    nodesMap?.forEach((rec) => recs.push(rec as CRDTNode))
    // layer order, but sections always precede children (React Flow
    // resolves parents top-down and paints in array order)
    recs.sort((a, b) => {
      const sa = a.type === 'section' ? 0 : 1
      const sb = b.type === 'section' ? 0 : 1
      if (sa !== sb) return sa - sb
      return (a.order ?? 0) - (b.order ?? 0)
    })
    const nodes = recs.map(deserializeNode)
    const edges: Edge[] = []
    edgesMap?.forEach((e) => edges.push(e as Edge))
    const name = (this.legacyMap(boardId)?.get('name') as string) ?? ''
    return { name, nodes, edges }
  }

  /* ---------------- observation ---------------- */

  /**
   * Deep-observe all boards. The callback receives the changed board id
   * and the transaction origin so bridges can skip their own writes.
   */
  observe(cb: (boardId: string, origin: unknown) => void): () => void {
    const boards = this.room.boards()

    /**
     * Nodes and edges live in root types since 22.16, so the `boards` deep
     * observer no longer reaches them: each board's two maps are watched
     * individually, registered as boards appear and torn down together.
     */
    const shared = new Map<string, () => void>()
    type DeepHandler = Parameters<Y.Map<unknown>['observeDeep']>[0]
    const watchShared = (boardId: string) => {
      if (shared.has(boardId)) return
      const nodes = this.nodesMap(boardId, true)
      const edges = this.edgesMap(boardId, true)
      if (!nodes || !edges) return
      const relay = ((_e: unknown, tx: Y.Transaction) =>
        cb(boardId, tx.origin)) as DeepHandler
      nodes.observeDeep(relay)
      edges.observeDeep(relay)
      shared.set(boardId, () => {
        nodes.unobserveDeep(relay)
        edges.unobserveDeep(relay)
      })
    }

    const handler = (events: Y.YEvent<Y.AbstractType<unknown>>[], tx: Y.Transaction) => {
      const changed = new Set<string>()
      for (const event of events) {
        if (event.path.length === 0) {
          // top-level: boards added/removed
          for (const key of event.changes.keys.keys()) changed.add(key)
        } else {
          changed.add(String(event.path[0]))
        }
      }
      for (const boardId of changed) {
        watchShared(boardId)
        cb(boardId, tx.origin)
      }
    }
    boards.observeDeep(handler)
    boards.forEach((_v, id) => watchShared(id))

    return () => {
      boards.unobserveDeep(handler)
      for (const off of shared.values()) off()
      shared.clear()
    }
  }
}

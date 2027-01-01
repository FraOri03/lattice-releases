import type { Connection, Edge, EdgeChange, EdgeMarkerType, Node, NodeChange } from '@xyflow/react'

/**
 * What React Flow tells the store, applied to the store's own arrays (45.3).
 *
 * The library exports these too, from the one file that is all of React Flow:
 * importing them here put the whole canvas in the first load of a visitor who
 * had not opened a board. They are its behaviour exactly, and
 * `flowChanges.test.ts` holds them to it, change by random change.
 */

/** `MarkerType.ArrowClosed`: an enum of the same file, for the same reason. */
export const ARROW_CLOSED = 'arrowclosed' as Extract<EdgeMarkerType, { type: unknown }>['type']

type Change = NodeChange<Node> | EdgeChange<Edge>

function applyOne(change: Change, element: Record<string, unknown>): void {
  switch (change.type) {
    case 'select':
      element.selected = change.selected
      return
    case 'position':
      if (change.position !== undefined) element.position = change.position
      if (change.dragging !== undefined) element.dragging = change.dragging
      return
    case 'dimensions': {
      const { dimensions, setAttributes, resizing } = change
      if (dimensions !== undefined) {
        element.measured = { ...dimensions }
        if (setAttributes === true || setAttributes === 'width') element.width = dimensions.width
        if (setAttributes === true || setAttributes === 'height') element.height = dimensions.height
      }
      if (typeof resizing === 'boolean') element.resizing = resizing
    }
  }
}

function applyChanges<T extends { id: string }>(changes: readonly Change[], elements: readonly T[]): T[] {
  const byId = new Map<string, Change[]>()
  const added: Extract<Change, { type: 'add' }>[] = []
  for (const change of changes) {
    if (change.type === 'add') added.push(change)
    // whatever else was asked of it, it is going, or another takes its place
    else if (change.type === 'remove' || change.type === 'replace') byId.set(change.id, [change])
    else {
      const queued = byId.get(change.id)
      if (queued) queued.push(change)
      else byId.set(change.id, [change])
    }
  }
  const out: T[] = []
  for (const element of elements) {
    const queued = byId.get(element.id)
    // untouched: the same object, so its card is not drawn again
    if (!queued) out.push(element)
    else if (queued[0].type === 'remove') continue
    else if (queued[0].type === 'replace') out.push({ ...(queued[0].item as unknown as T) })
    else {
      const next = { ...element }
      for (const change of queued) applyOne(change, next)
      out.push(next)
    }
  }
  for (const { item, index } of added) out.splice(index ?? out.length, 0, { ...(item as unknown as T) })
  return out
}

export const applyNodeChanges = <N extends Node>(changes: NodeChange<N>[], nodes: N[]): N[] => applyChanges(changes as unknown as Change[], nodes)

export const applyEdgeChanges = <E extends Edge>(changes: EdgeChange<E>[], edges: E[]): E[] => applyChanges(changes as unknown as Change[], edges)

/** `edges` with one more, unless the two are joined at the same handles already. */
export function addEdge<E extends Edge>(edge: E | Connection, edges: E[]): E[] {
  if (!edge.source || !edge.target) return edges
  const at = (a?: string | null, b?: string | null) => a === b || (!a && !b)
  if (edges.some((e) => e.source === edge.source && e.target === edge.target && at(e.sourceHandle, edge.sourceHandle) && at(e.targetHandle, edge.targetHandle))) return edges
  const next = ('id' in edge ? { ...edge } : { ...edge, id: `xy-edge__${edge.source}${edge.sourceHandle || ''}-${edge.target}${edge.targetHandle || ''}` }) as E
  if (next.sourceHandle === null) delete next.sourceHandle
  if (next.targetHandle === null) delete next.targetHandle
  return [...edges, next]
}

import { CATALOGUE, defaultValues, inputDef, isNodeType, nodeDef, outputDef, propDef, type NodeType, type PropDef, type SocketDef } from './catalogue'
import { canConvert, isHexColor } from './sockets'
import type { CurveSet, GraphLink, GraphNode, MaterialGraph, NodeValue, RampStop, SocketRef, SocketType, Vec2, Vec3 } from './types'

/**
 * Editing a material graph: pure functions from a graph to a new graph.
 *
 * An edit that cannot be made returns the graph it was given, the same
 * object, so `next === graph` says "nothing happened" — the store does not
 * record an undo step for it. `connect` also says why it refused, for the node
 * editor to show.
 */

export function emptyGraph(): MaterialGraph {
  return { version: 1, nodes: {}, links: [] }
}

/** The first `prefix` + number not already a key of `taken`. Ids are local to one graph. */
export function freeId(prefix: string, taken: Record<string, unknown> | ReadonlySet<string>): string {
  const has = (id: string) => (taken instanceof Set ? taken.has(id) : Object.prototype.hasOwnProperty.call(taken, id))
  for (let n = 1; ; n++) if (!has(`${prefix}${n}`)) return `${prefix}${n}`
}

export function createNode(type: NodeType, id: string, position: Vec2 = [0, 0]): GraphNode {
  return { id, type, position: [position[0], position[1]], values: defaultValues(type) }
}

/* ---------------- values ---------------- */

function finite(value: unknown): number | undefined {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  return Number.isFinite(n) ? n : undefined
}

function clampTo(n: number, min?: number, max?: number): number {
  return Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n))
}

function vec3(value: unknown): Vec3 | undefined {
  if (!Array.isArray(value) || value.length !== 3) return undefined
  const v = value.map(finite)
  return v.every((c): c is number => c !== undefined) ? [v[0]!, v[1]!, v[2]!] : undefined
}

/** A value for an input socket, or `undefined` when it cannot be one. Floats are clamped to the socket's limits. */
export function coerceInput(def: SocketDef, value: unknown): NodeValue | undefined {
  switch (def.type) {
    case 'float': {
      const n = finite(value)
      return n === undefined ? undefined : clampTo(n, def.min, def.max)
    }
    case 'color':
      return isHexColor(value) ? value : undefined
    case 'vector':
      return vec3(value)
    default:
      return undefined
  }
}

function ramp(value: unknown): RampStop[] | undefined {
  if (!Array.isArray(value)) return undefined
  const stops = value
    .map((raw): RampStop | null => {
      const stop = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
      const position = finite(stop.position)
      if (position === undefined || !isHexColor(stop.color)) return null
      const alpha = finite(stop.alpha)
      return { position: clampTo(position, 0, 1), color: stop.color, alpha: alpha === undefined ? 1 : clampTo(alpha, 0, 1) }
    })
    .filter((stop): stop is RampStop => !!stop)
    .sort((a, b) => a.position - b.position)
  return stops.length ? stops : undefined
}

function curve(value: unknown): Vec2[] | undefined {
  if (!Array.isArray(value)) return undefined
  const points = value
    .map((p): Vec2 | null => {
      if (!Array.isArray(p) || p.length !== 2) return null
      const x = finite(p[0])
      const y = finite(p[1])
      return x === undefined || y === undefined ? null : [clampTo(x, 0, 1), clampTo(y, 0, 1)]
    })
    .filter((p): p is Vec2 => !!p)
    .sort((a, b) => a[0] - b[0])
  return points.length >= 2 ? points : undefined
}

function curves(value: unknown): CurveSet | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  const identity: Vec2[] = [[0, 0], [1, 1]]
  return { c: curve(raw.c) ?? identity, r: curve(raw.r) ?? identity, g: curve(raw.g) ?? identity, b: curve(raw.b) ?? identity }
}

/** A value for a node's setting, or `undefined` when it cannot be one. */
export function coerceProp(def: PropDef, value: unknown): NodeValue | undefined {
  switch (def.kind) {
    case 'enum':
      return typeof value === 'string' && def.options.includes(value) ? value : undefined
    case 'bool':
      return typeof value === 'boolean' ? value : undefined
    case 'number': {
      const n = finite(value)
      return n === undefined ? undefined : clampTo(n, def.min, def.max)
    }
    case 'color':
      return isHexColor(value) ? value : undefined
    case 'string':
      return typeof value === 'string' ? value.slice(0, 256) : undefined
    case 'asset':
      return value === null ? null : typeof value === 'string' && value ? value : undefined
    case 'ramp':
      return ramp(value)
    case 'curves':
      return curves(value)
  }
}

/** A value for an input or a setting of a node type, by id. */
export function coerceValue(type: string, key: string, value: unknown): NodeValue | undefined {
  const input = inputDef(type, key)
  if (input) return coerceInput(input, value)
  const prop = propDef(type, key)
  return prop ? coerceProp(prop, value) : undefined
}

/* ---------------- reading ---------------- */

export function linkInto(graph: MaterialGraph, to: SocketRef): GraphLink | undefined {
  return graph.links.find((link) => link.to.node === to.node && link.to.socket === to.socket)
}

export function linksFrom(graph: MaterialGraph, from: SocketRef): GraphLink[] {
  return graph.links.filter((link) => link.from.node === from.node && link.from.socket === from.socket)
}

/** The material output node: the one a renderer starts from. */
export function outputNode(graph: MaterialGraph): GraphNode | undefined {
  return Object.values(graph.nodes).find((n) => n.type === 'materialOutput')
}

/**
 * What type an output socket carries. A reroute carries what is linked into
 * it, followed upstream; `null` when nothing is, so it takes any link.
 */
export function outputType(graph: MaterialGraph, ref: SocketRef, seen = new Set<string>()): SocketType | null {
  const node = graph.nodes[ref.node]
  if (!node) return null
  const def = nodeDef(node.type)
  if (!def) return null
  if (def.passThrough) {
    if (seen.has(node.id)) return null
    seen.add(node.id)
    const link = linkInto(graph, { node: node.id, socket: def.inputs[0].id })
    return link ? outputType(graph, link.from, seen) : null
  }
  return outputDef(node.type, ref.socket)?.type ?? null
}

/** What type an input socket takes; `null` for a reroute's, which takes anything its consumers can. */
export function inputType(graph: MaterialGraph, ref: SocketRef): SocketType | null {
  const node = graph.nodes[ref.node]
  if (!node) return null
  if (nodeDef(node.type)?.passThrough) return null
  return inputDef(node.type, ref.socket)?.type ?? null
}

/** The input types a reroute ends up feeding, through any reroutes after it. */
function consumerTypes(graph: MaterialGraph, nodeId: string, seen = new Set<string>()): SocketType[] {
  if (seen.has(nodeId)) return []
  seen.add(nodeId)
  const node = graph.nodes[nodeId]
  const def = node && nodeDef(node.type)
  if (!def) return []
  const types: SocketType[] = []
  for (const link of linksFrom(graph, { node: nodeId, socket: def.outputs[0].id })) {
    const target = graph.nodes[link.to.node]
    if (!target) continue
    if (nodeDef(target.type)?.passThrough) types.push(...consumerTypes(graph, target.id, seen))
    else {
      const type = inputType(graph, link.to)
      if (type) types.push(type)
    }
  }
  return types
}

/** Whether `to` is reachable from `from` along links. */
export function reaches(graph: MaterialGraph, from: string, to: string): boolean {
  const stack = [from]
  const seen = new Set<string>()
  while (stack.length) {
    const id = stack.pop()!
    if (id === to) return true
    if (seen.has(id)) continue
    seen.add(id)
    for (const link of graph.links) if (link.from.node === id) stack.push(link.to.node)
  }
  return false
}

export type LinkError = 'missing' | 'self' | 'type' | 'cycle'

/** Why a link from `from` to `to` cannot be made in this graph, or null when it can. */
export function linkError(graph: MaterialGraph, from: SocketRef, to: SocketRef): LinkError | null {
  const source = graph.nodes[from.node]
  const target = graph.nodes[to.node]
  if (!source || !target || !outputDef(source.type, from.socket) || !inputDef(target.type, to.socket)) return 'missing'
  if (from.node === to.node) return 'self'
  const carried = outputType(graph, from)
  // a reroute passes what it receives on to everything it feeds, so those are what take the link
  const takers = nodeDef(target.type)?.passThrough ? consumerTypes(graph, target.id) : [inputType(graph, to)!]
  if (carried) {
    if (takers.some((type) => !canConvert(carried, type))) return 'type'
  } else {
    // from a reroute nothing feeds yet: what it feeds already and what it is to feed must be of one kind
    const fed = consumerTypes(graph, source.id)
    if (fed.some((a) => takers.some((b) => !canConvert(a, b)))) return 'type'
  }
  if (reaches(graph, to.node, from.node)) return 'cycle'
  return null
}

/* ---------------- edits ---------------- */

export interface AddResult {
  graph: MaterialGraph
  /** The new node's id; null when the type is unknown or is unique and already present. */
  id: string | null
}

export function addNode(graph: MaterialGraph, type: string, position: Vec2 = [0, 0], id?: string): AddResult {
  if (!isNodeType(type)) return { graph, id: null }
  if (CATALOGUE[type].unique && Object.values(graph.nodes).some((n) => n.type === type)) return { graph, id: null }
  const nodeId = id && !graph.nodes[id] ? id : freeId('n', graph.nodes)
  return { graph: { ...graph, nodes: { ...graph.nodes, [nodeId]: createNode(type, nodeId, position) } }, id: nodeId }
}

/** Remove nodes and every link that touches them; nodes in a removed frame stay, out of it. */
export function removeNodes(graph: MaterialGraph, ids: readonly string[]): MaterialGraph {
  const gone = new Set(ids.filter((id) => graph.nodes[id]))
  if (!gone.size) return graph
  const nodes: Record<string, GraphNode> = {}
  for (const [id, node] of Object.entries(graph.nodes)) {
    if (gone.has(id)) continue
    if (node.parent && gone.has(node.parent)) {
      const { parent: _parent, ...rest } = node
      nodes[id] = rest
    } else nodes[id] = node
  }
  return { ...graph, nodes, links: graph.links.filter((link) => !gone.has(link.from.node) && !gone.has(link.to.node)) }
}

export function removeNode(graph: MaterialGraph, id: string): MaterialGraph {
  return removeNodes(graph, [id])
}

export interface ConnectResult {
  graph: MaterialGraph
  error: LinkError | null
}

/**
 * Link an output socket to an input socket. An input takes one link, so one
 * already there is replaced. A link whose types cannot convert, that would
 * close a loop, or that names a socket the node does not have is refused.
 */
export function connect(graph: MaterialGraph, from: SocketRef, to: SocketRef): ConnectResult {
  const error = linkError(graph, from, to)
  if (error) return { graph, error }
  const existing = linkInto(graph, to)
  if (existing && existing.from.node === from.node && existing.from.socket === from.socket) return { graph, error: null }
  const links = graph.links.filter((link) => link !== existing)
  const id = freeId('l', new Set(graph.links.map((link) => link.id)))
  links.push({ id, from: { node: from.node, socket: from.socket }, to: { node: to.node, socket: to.socket } })
  return { graph: { ...graph, links }, error: null }
}

export function disconnect(graph: MaterialGraph, linkId: string): MaterialGraph {
  const links = graph.links.filter((link) => link.id !== linkId)
  return links.length === graph.links.length ? graph : { ...graph, links }
}

/** Remove whatever is linked into an input. */
export function disconnectInput(graph: MaterialGraph, to: SocketRef): MaterialGraph {
  const link = linkInto(graph, to)
  return link ? disconnect(graph, link.id) : graph
}

/** Set an input's unlinked value or a node's setting; a value the socket cannot hold is refused. */
export function setValue(graph: MaterialGraph, nodeId: string, key: string, value: unknown): MaterialGraph {
  const node = graph.nodes[nodeId]
  if (!node) return graph
  const clean = coerceValue(node.type, key, value)
  if (clean === undefined || sameValue(node.values[key], clean)) return graph
  return { ...graph, nodes: { ...graph.nodes, [nodeId]: { ...node, values: { ...node.values, [key]: clean } } } }
}

export function moveNode(graph: MaterialGraph, nodeId: string, position: Vec2): MaterialGraph {
  const node = graph.nodes[nodeId]
  const x = finite(position[0])
  const y = finite(position[1])
  if (!node || x === undefined || y === undefined || (node.position[0] === x && node.position[1] === y)) return graph
  return { ...graph, nodes: { ...graph.nodes, [nodeId]: { ...node, position: [x, y] } } }
}

/** Put a node in a frame, or (null) out of any. A frame cannot end up inside itself. */
export function setParent(graph: MaterialGraph, nodeId: string, frameId: string | null): MaterialGraph {
  const node = graph.nodes[nodeId]
  if (!node || (node.parent ?? null) === frameId) return graph
  if (frameId !== null) {
    if (graph.nodes[frameId]?.type !== 'frame' || frameId === nodeId) return graph
    for (let p: string | undefined = frameId; p; p = graph.nodes[p]?.parent) if (p === nodeId) return graph
    return { ...graph, nodes: { ...graph.nodes, [nodeId]: { ...node, parent: frameId } } }
  }
  const { parent: _parent, ...rest } = node
  return { ...graph, nodes: { ...graph.nodes, [nodeId]: rest } }
}

export function setLabel(graph: MaterialGraph, nodeId: string, label: string): MaterialGraph {
  const node = graph.nodes[nodeId]
  const clean = label.trim().slice(0, 64)
  if (!node || (node.label ?? '') === clean) return graph
  if (!clean) {
    const { label: _label, ...rest } = node
    return { ...graph, nodes: { ...graph.nodes, [nodeId]: rest } }
  }
  return { ...graph, nodes: { ...graph.nodes, [nodeId]: { ...node, label: clean } } }
}

function sameValue(a: NodeValue | undefined, b: NodeValue): boolean {
  if (a === b) return true
  return a !== undefined && JSON.stringify(a) === JSON.stringify(b)
}

/** The project's image assets a graph reads: every asset setting of its nodes that names one. */
export function imageAssetIds(graph: MaterialGraph): string[] {
  const out = new Set<string>()
  for (const node of Object.values(graph.nodes)) {
    for (const prop of nodeDef(node.type)?.props ?? []) {
      const value = node.values[prop.id]
      if (prop.kind === 'asset' && typeof value === 'string' && value) out.add(value)
    }
  }
  return [...out]
}

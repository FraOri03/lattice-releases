import { inputDef, nodeDef, outputDef, type NodeType } from './catalogue'
import { linkError, linkInto, type LinkError } from './graph'
import type { MaterialGraph, SocketRef, SocketType } from './types'

/**
 * The node editor's port kinds (28.16.13).
 *
 * The graph carries four socket types (float, colour, vector, shader) and
 * converts between the first three the way node-based shading systems do.
 * The editor shows eight kinds, one colour each — the Figma frames' "porte
 * tipizzate": a vector that is a surface normal, or a displacement, reads
 * apart from a coordinate; a shader that fills a volume apart from one that
 * shades a surface; a value that is a yes or no (Compare's result) apart from
 * any number.
 *
 * And the editor links stricter than the graph allows. The frames refuse a
 * texture's Colour into a Roughness and say what to do instead ("converti il
 * colore in un valore con Luminanza"), so a link the person draws must join
 * kinds of one family; the graph's implicit conversions stay for graphs that
 * arrive from elsewhere (a migration, an import), which load as they are.
 *
 *   value ↔ boolean           a yes or no is 0 or 1
 *   vector ↔ normal → displacement   three numbers that mean a direction
 *   color, shader, volume     only themselves
 */

export type PortKind = 'color' | 'value' | 'vector' | 'normal' | 'shader' | 'volume' | 'displacement' | 'boolean'

/** In the order the frames' legend lists them. */
export const PORT_KINDS: readonly PortKind[] = ['color', 'value', 'vector', 'normal', 'shader', 'volume', 'displacement', 'boolean']

/** The colour of each kind's ring and dot, from the frames' port components. */
export const PORT_COLORS: Record<PortKind, string> = {
  color: '#ebc461',
  value: '#b8bdc8',
  vector: '#8498ff',
  normal: '#ef9ac8',
  shader: '#55cda1',
  volume: '#50c5da',
  displacement: '#f0a56d',
  boolean: '#e78b87',
}

/** Outputs that carry a surface normal. */
const NORMAL_OUTPUTS: Partial<Record<NodeType, readonly string[]>> = {
  normalMap: ['normal'],
  bump: ['normal'],
  geometry: ['normal', 'trueNormal'],
  textureCoordinate: ['normal'],
}

function kindOf(type: SocketType, nodeType: string, socket: string, side: 'input' | 'output', implicit?: string): PortKind {
  switch (type) {
    case 'color':
      return 'color'
    case 'shader':
      if ((nodeType === 'volume' && side === 'output') || (nodeType === 'materialOutput' && socket === 'volume')) return 'volume'
      return 'shader'
    case 'float':
      return nodeType === 'compare' && side === 'output' ? 'boolean' : 'value'
    case 'vector':
      if ((nodeType === 'displacement' && side === 'output') || (nodeType === 'materialOutput' && socket === 'displacement')) return 'displacement'
      if (side === 'input' && implicit === 'normal') return 'normal'
      if (side === 'output' && NORMAL_OUTPUTS[nodeType as NodeType]?.includes(socket)) return 'normal'
      return 'vector'
  }
}

/**
 * The kind of a socket. A reroute's ports take the kind of what flows into
 * it, followed upstream; with nothing flowing in, null (it takes any link).
 */
export function portKind(graph: MaterialGraph, ref: SocketRef, side: 'input' | 'output', seen = new Set<string>()): PortKind | null {
  const node = graph.nodes[ref.node]
  const def = node && nodeDef(node.type)
  if (!node || !def) return null
  if (def.passThrough) {
    if (seen.has(node.id)) return null
    seen.add(node.id)
    const fed = linkInto(graph, { node: node.id, socket: def.inputs[0].id })
    return fed ? portKind(graph, fed.from, 'output', seen) : null
  }
  const socket = side === 'input' ? inputDef(node.type, ref.socket) : outputDef(node.type, ref.socket)
  return socket ? kindOf(socket.type, node.type, ref.socket, side, socket.implicit) : null
}

/** The kind a socket of a node type has, without a graph (the library, the legend). */
export function socketKind(nodeType: string, socket: string, side: 'input' | 'output'): PortKind | null {
  const def = side === 'input' ? inputDef(nodeType, socket) : outputDef(nodeType, socket)
  return def ? kindOf(def.type, nodeType, socket, side, def.implicit) : null
}

const FAMILY: Record<PortKind, string> = {
  value: 'number',
  boolean: 'number',
  vector: 'direction',
  normal: 'direction',
  displacement: 'direction',
  color: 'color',
  shader: 'shader',
  volume: 'volume',
}

/** Whether an output of one kind may be drawn into an input of another. */
export function kindsConnect(from: PortKind, to: PortKind): boolean {
  if (from === to) return true
  // a displacement goes only where a displacement is taken
  if (to === 'displacement') return from === 'vector'
  if (from === 'displacement') return false
  return FAMILY[from] === FAMILY[to]
}

/** Why the editor refuses a link: the graph's reasons, or two kinds that do not join. */
export type EditorLinkError = LinkError | 'kind'

export interface EditorLinkCheck {
  error: EditorLinkError | null
  /** The kinds at either end, when both are known. */
  from: PortKind | null
  to: PortKind | null
  /** A node that converts the one into the other, when there is one. */
  convert: NodeType | null
}

const CONVERTERS: Partial<Record<PortKind, Partial<Record<PortKind, NodeType>>>> = {
  color: { value: 'rgbToBw', boolean: 'rgbToBw', vector: 'separateRgb', normal: 'normalMap' },
  value: { color: 'combineRgb', vector: 'combineXyz', normal: 'combineXyz', displacement: 'displacement' },
  boolean: { color: 'combineRgb', vector: 'combineXyz' },
  vector: { value: 'separateXyz', boolean: 'separateXyz', color: 'separateXyz' },
  normal: { value: 'separateXyz', color: 'separateXyz' },
}

/** The node that turns one kind into another, as the refusal suggests it. */
export function converterFor(from: PortKind, to: PortKind): NodeType | null {
  return CONVERTERS[from]?.[to] ?? null
}

/**
 * Whether the editor makes a link from `from` to `to`: the graph's own check
 * first (a missing socket, a node into itself, a loop, a shader into data),
 * then the kinds. A reroute at either end is judged by the graph alone, since
 * what it carries is what it is given.
 */
export function checkEditorLink(graph: MaterialGraph, from: SocketRef, to: SocketRef): EditorLinkCheck {
  const kindFrom = portKind(graph, from, 'output')
  const kindTo = portKind(graph, to, 'input')
  const base = linkError(graph, from, to)
  const convert = kindFrom && kindTo ? converterFor(kindFrom, kindTo) : null
  if (base) return { error: base, from: kindFrom, to: kindTo, convert: base === 'type' ? convert : null }
  if (!kindFrom || !kindTo || kindsConnect(kindFrom, kindTo)) return { error: null, from: kindFrom, to: kindTo, convert: null }
  return { error: 'kind', from: kindFrom, to: kindTo, convert }
}

/** The inputs of a node a dragged output of `kind` may go into: the halos the frames draw. */
export function acceptingInputs(graph: MaterialGraph, nodeId: string, from: SocketRef): string[] {
  const node = graph.nodes[nodeId]
  const def = node && nodeDef(node.type)
  if (!def) return []
  return def.inputs.filter((input) => !checkEditorLink(graph, from, { node: nodeId, socket: input.id }).error).map((input) => input.id)
}

/** The first input of a node type an output of `kind` can go into, for "drop a link in empty space, pick a node". */
export function firstAccepting(nodeType: NodeType, kind: PortKind): string | null {
  const def = nodeDef(nodeType)
  if (!def) return null
  if (def.passThrough) return def.inputs[0]?.id ?? null
  return def.inputs.find((input) => kindsConnect(kind, kindOf(input.type, nodeType, input.id, 'input', input.implicit)))?.id ?? null
}

/** The first output of a node type that can go into an input of `kind`. */
export function firstOffering(nodeType: NodeType, kind: PortKind): string | null {
  const def = nodeDef(nodeType)
  if (!def) return null
  if (def.passThrough) return def.outputs[0]?.id ?? null
  return def.outputs.find((output) => kindsConnect(kindOf(output.type, nodeType, output.id, 'output', output.implicit), kind))?.id ?? null
}

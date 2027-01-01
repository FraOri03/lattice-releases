import { nodeDef } from './catalogue'
import { activeGraph } from './editing'
import { outputNode } from './graph'
import type { GraphLink, GraphNode, MaterialGraph, RampStop, SocketRef } from './types'

/**
 * What of a material graph its shader depends on (28.16.12, #740): which
 * nodes reach the output, how they are linked, and the settings that choose
 * code — an operation, an image, how many stops a ramp has. Numbers and
 * colours are not in it: they are the shader's uniforms, so dragging one
 * never recompiles, and two materials with the same structure share one
 * shader.
 *
 * A few inputs switch a whole feature of the surface on (clearcoat,
 * transmission, alpha…). Unlinked and at their neutral value the feature is
 * left out of the shader, so for those the structure says whether they are
 * neutral: crossing that one value compiles, moving either side of it does not.
 *
 * Nodes are numbered in the order they are reached from the output, not by
 * their ids, and reroutes are followed through: what a person cannot see in
 * the surface does not make another shader.
 */

/** Node type → inputs that switch code on, and the value at which they leave it out. */
export const FEATURE_INPUTS: Record<string, Record<string, number>> = {
  pbr: { alpha: 1, occlusion: 1, anisotropy: 0, sheen: 0, clearcoat: 0, transmission: 0, iridescence: 0, emissionStrength: 0 },
  metal: { anisotropy: 0 },
  noiseTexture: { distortion: 0 },
  waveTexture: { distortion: 0 },
  voronoiTexture: { detail: 0 },
}

export interface GraphStructure {
  /** The same for two graphs exactly when one shader serves both. */
  key: string
  /** The nodes that reach the output, by their number. */
  order: string[]
  /** What feeds an input, reroutes followed through; null when nothing does. */
  source(node: string, socket: string): SocketRef | null
}

const known = new WeakMap<MaterialGraph, GraphStructure>()

export function graphStructure(graph: MaterialGraph): GraphStructure {
  let structure = known.get(graph)
  if (!structure) known.set(graph, (structure = read(activeGraph(graph))))
  return structure
}

/** Whether a feature input is unlinked at its neutral value. */
export function isNeutral(node: GraphNode, socket: string): boolean {
  const neutral = FEATURE_INPUTS[node.type]?.[socket]
  return neutral !== undefined && node.values[socket] === neutral
}

function read(graph: MaterialGraph): GraphStructure {
  const into = new Map<string, GraphLink>()
  for (const link of graph.links) into.set(`${link.to.node} ${link.to.socket}`, link)
  const source = (node: string, socket: string): SocketRef | null => {
    let link = into.get(`${node} ${socket}`)
    for (let hops = 0; link && hops < 256; hops++) {
      const from = graph.nodes[link.from.node]
      if (!from) return null
      if (!nodeDef(from.type)?.passThrough) return link.from
      link = into.get(`${from.id} ${nodeDef(from.type)!.inputs[0].id}`)
    }
    return null
  }
  const order: string[] = []
  const index = new Map<string, number>()
  const lines: string[] = []
  const visit = (id: string): number => {
    const seen = index.get(id)
    if (seen !== undefined) return seen
    const n = order.length
    index.set(id, n)
    order.push(id)
    const node = graph.nodes[id]
    const def = nodeDef(node.type)!
    const parts: string[] = [node.type]
    for (const prop of def.props) {
      const value = node.values[prop.id]
      if (prop.kind === 'enum' || prop.kind === 'bool' || prop.kind === 'string' || prop.kind === 'asset') parts.push(`${prop.id}:${JSON.stringify(value ?? null)}`)
      else if (prop.kind === 'ramp') parts.push(`${prop.id}:${(value as RampStop[] | undefined)?.length ?? 0}`)
    }
    for (const input of def.inputs) {
      const from = source(id, input.id)
      parts.push(from ? `${input.id}<${visit(from.node)}.${from.socket}` : isNeutral(node, input.id) ? `${input.id}=` : input.id)
    }
    lines[n] = parts.join(',')
    return n
  }
  const output = outputNode(graph)
  if (output) visit(output.id)
  return { key: lines.join(';'), order, source }
}

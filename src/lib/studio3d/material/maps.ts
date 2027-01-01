import { addNode, connect, linkInto, removeNodes, setValue } from './graph'
import { mainPbrNode } from './pbr'
import type { GraphNode, MaterialGraph, SocketRef } from './types'

/**
 * A material's PBR texture maps (28.16.7, #733): an image of the project laid
 * on a surface property — normal, roughness, metalness, ambient occlusion,
 * emission, alpha — each with its own offset, rotation and scale.
 *
 * They live in the material's graph, the material's one source, as the
 * shapes a node artist would build and the node editor shows:
 *
 * ```
 *   Mapping → Image texture → Normal map  → PBR.normal
 *   Mapping → Image texture → Luminance   → PBR.roughness | metallic | occlusion | alpha
 *   Mapping → Image texture               → PBR.emissionColor
 * ```
 *
 * `readMaps` recognises them (the viewport, glTF export and the properties
 * read it); `setMap` builds, changes or removes one, touching only the nodes
 * that chain is made of.
 */

export type MapKind = 'normal' | 'roughness' | 'metalness' | 'occlusion' | 'emission' | 'alpha'
export const MAP_KINDS: readonly MapKind[] = ['normal', 'roughness', 'metalness', 'occlusion', 'emission', 'alpha']

export interface TextureMap {
  assetId: string
  /** Added to the UVs after rotating and scaling. */
  offset: [number, number]
  /** Degrees, about the UV origin. */
  rotation: number
  /** How many times the image repeats across the UV square. */
  scale: [number, number]
  /** The normal map's strength. */
  strength?: number
}

export type PbrMaps = Partial<Record<MapKind, TextureMap>>

/** The PBR input each map drives. */
export const MAP_SOCKET: Record<MapKind, string> = {
  normal: 'normal',
  roughness: 'roughness',
  metalness: 'metallic',
  occlusion: 'occlusion',
  emission: 'emissionColor',
  alpha: 'alpha',
}

/** Whether an image holds colour (sRGB) or data (linear): only emission's is colour. */
export const MAP_COLOR: Record<MapKind, boolean> = { normal: false, roughness: false, metalness: false, occlusion: false, emission: true, alpha: false }

const source = (graph: MaterialGraph, node: string, socket: string): SocketRef | null => linkInto(graph, { node, socket })?.from ?? null

/** The chain on one PBR input: its nodes, and the map it describes; null when the input is not a map. */
function chainOf(graph: MaterialGraph, pbr: GraphNode, kind: MapKind): { nodes: string[]; map: TextureMap } | null {
  const first = source(graph, pbr.id, MAP_SOCKET[kind])
  if (!first) return null
  const nodes: string[] = []
  let at = graph.nodes[first.node]
  let strength: number | undefined
  if (kind === 'normal') {
    if (at?.type !== 'normalMap') return null
    nodes.push(at.id)
    strength = typeof at.values.strength === 'number' ? at.values.strength : 1
    const image = source(graph, at.id, 'color')
    at = image ? graph.nodes[image.node] : (undefined as unknown as GraphNode)
  } else if (kind !== 'emission' && at?.type === 'rgbToBw') {
    nodes.push(at.id)
    const image = source(graph, at.id, 'color')
    at = image ? graph.nodes[image.node] : (undefined as unknown as GraphNode)
  }
  if (at?.type !== 'imageTexture') return null
  const assetId = at.values.image
  if (typeof assetId !== 'string' || !assetId) return null
  nodes.push(at.id)
  const map: TextureMap = { assetId, offset: [0, 0], rotation: 0, scale: [1, 1], ...(strength !== undefined ? { strength } : {}) }
  const vector = source(graph, at.id, 'vector')
  const mapping = vector ? graph.nodes[vector.node] : undefined
  if (mapping?.type === 'mapping' && mapping.values.mappingType === 'point') {
    nodes.push(mapping.id)
    const location = mapping.values.location
    const rotation = mapping.values.rotation
    const scale = mapping.values.scale
    if (Array.isArray(location)) map.offset = [Number(location[0]) || 0, Number(location[1]) || 0]
    if (Array.isArray(rotation)) map.rotation = ((Number(rotation[2]) || 0) * 180) / Math.PI
    if (Array.isArray(scale)) map.scale = [Number(scale[0]) || 1, Number(scale[1]) || 1]
  }
  return { nodes, map }
}

/** Every map the material's main PBR surface has. */
export function readMaps(graph: MaterialGraph): PbrMaps {
  const pbr = mainPbrNode(graph)
  if (!pbr) return {}
  const out: PbrMaps = {}
  for (const kind of MAP_KINDS) {
    const chain = chainOf(graph, pbr, kind)
    if (chain) out[kind] = chain.map
  }
  return out
}

/**
 * Set, change or remove (`map` null) one map. The nodes of the chain that was
 * there go when the input changes hands, unless something else uses them; a
 * map with the same image keeps its nodes and only their values change.
 */
export function setMap(graph: MaterialGraph, kind: MapKind, map: TextureMap | null): MaterialGraph {
  const pbr = mainPbrNode(graph)
  if (!pbr) return graph
  const existing = chainOf(graph, pbr, kind)
  if (existing && map) return updateChain(graph, existing.nodes, kind, map)
  let g = graph
  if (existing) {
    // only the nodes no other input reads
    const others = g.links.filter((link) => !existing.nodes.includes(link.to.node) && link.to.node !== pbr.id)
    const shared = new Set(others.map((link) => link.from.node))
    g = removeNodes(g, existing.nodes.filter((id) => !shared.has(id)))
  }
  if (!map) return g
  const [x, y] = pbr.position
  const row = MAP_KINDS.indexOf(kind)
  const at = (dx: number): [number, number] => [x + dx, y + 220 + row * 140]
  const mapping = addNode(g, 'mapping', at(-760))
  g = setValue(mapping.graph, mapping.id!, 'mappingType', 'point')
  const image = addNode(g, 'imageTexture', at(-520))
  g = setValue(image.graph, image.id!, 'image', map.assetId)
  g = setValue(g, image.id!, 'colorSpace', MAP_COLOR[kind] ? 'srgb' : 'nonColor')
  g = setValue(g, image.id!, 'projection', 'flat')
  g = connect(g, { node: mapping.id!, socket: 'vector' }, { node: image.id!, socket: 'vector' }).graph
  let out: SocketRef = { node: image.id!, socket: 'color' }
  const nodes = [mapping.id!, image.id!]
  if (kind === 'normal') {
    const normal = addNode(g, 'normalMap', at(-260))
    g = connect(normal.graph, out, { node: normal.id!, socket: 'color' }).graph
    out = { node: normal.id!, socket: 'normal' }
    nodes.unshift(normal.id!)
  } else if (kind !== 'emission') {
    const bw = addNode(g, 'rgbToBw', at(-260))
    g = connect(bw.graph, out, { node: bw.id!, socket: 'color' }).graph
    out = { node: bw.id!, socket: 'value' }
    nodes.unshift(bw.id!)
  }
  g = connect(g, out, { node: pbr.id, socket: MAP_SOCKET[kind] }).graph
  return updateChain(g, nodes, kind, map)
}

function updateChain(graph: MaterialGraph, nodes: string[], kind: MapKind, map: TextureMap): MaterialGraph {
  let g = graph
  for (const id of nodes) {
    const node = g.nodes[id]
    if (!node) continue
    if (node.type === 'imageTexture') g = setValue(g, id, 'image', map.assetId)
    if (node.type === 'mapping') {
      g = setValue(g, id, 'location', [map.offset[0], map.offset[1], 0])
      g = setValue(g, id, 'rotation', [0, 0, (map.rotation * Math.PI) / 180])
      g = setValue(g, id, 'scale', [map.scale[0], map.scale[1], 1])
    }
    if (node.type === 'normalMap' && kind === 'normal') g = setValue(g, id, 'strength', map.strength ?? 1)
  }
  return g
}

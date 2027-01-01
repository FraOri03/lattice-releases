import { CATALOGUE, isNodeType, NODE_TYPES, type NodeType } from './catalogue'
import { kindsConnect, portKind, socketKind, type PortKind } from './ports'
import type { MaterialGraph, SocketRef } from './types'

/**
 * What to put at the end of a link dropped on empty canvas (28.16.13): the
 * nodes Lattice would reach for first, each with the socket the link goes to.
 *
 * The order is a node artist's, written down: a noise's factor goes into a
 * colour ramp, a bump's height, a map range; an image's colour into a base
 * colour or a mix; a shader into the material output; a base colour wants an
 * image or a ramp; a roughness wants a noise, or an image through Luminance.
 * It is looked up from the most specific to the most general — this node's
 * socket, this node, this kind of port — and every suggestion is checked
 * against the editor's link rule, so it never offers a link it would refuse.
 *
 * And it names the socket, because the first compatible one is often the
 * wrong one: a value into Bump lands on Height, not on Strength, which comes
 * first in the catalogue.
 */

/** A node type and the socket of it the link joins: `bump.height`. */
export interface Suggestion {
  type: NodeType
  socket: string
}

const MAX = 5

/* ---------------- from an output: the nodes that take it ---------------- */

const SHADER_TAKERS = ['materialOutput.surface', 'mixShader.a', 'addShader.a']
const COLOR_TAKERS = ['pbr.baseColor', 'mixColor.a', 'hueSaturation.color', 'rgbToBw.color', 'invert.color']
const FACTOR_TAKERS = ['colorRamp.fac', 'bump.height', 'mapRange.value', 'mixColor.fac', 'math.a']
const VALUE_TAKERS = ['pbr.roughness', 'colorRamp.fac', 'bump.height', 'math.a', 'mixShader.fac']
const COORD_TAKERS = ['mapping.vector', 'imageTexture.vector', 'noiseTexture.vector', 'voronoiTexture.vector', 'checkerTexture.vector']
const MAPPED_TAKERS = ['imageTexture.vector', 'noiseTexture.vector', 'voronoiTexture.vector', 'waveTexture.vector', 'separateXyz.vector']
const NORMAL_TAKERS = ['pbr.normal', 'glass.normal', 'diffuse.normal', 'metal.normal', 'bump.normal']

const OUTPUT_RULES: Record<string, readonly string[]> = {
  'imageTexture.color': ['pbr.baseColor', 'mixColor.a', 'hueSaturation.color', 'normalMap.color', 'rgbToBw.color'],
  'imageTexture.alpha': ['pbr.alpha', 'mixShader.fac', 'mapRange.value', 'math.a'],
  'triplanarTexture.color': ['pbr.baseColor', 'mixColor.a', 'normalMap.color', 'rgbToBw.color'],
  'noiseTexture.fac': FACTOR_TAKERS,
  'voronoiTexture.distance': ['colorRamp.fac', 'bump.height', 'mapRange.value', 'math.a', 'displacement.height'],
  'waveTexture.fac': FACTOR_TAKERS,
  'checkerTexture.fac': ['mixColor.fac', 'mixShader.fac', 'colorRamp.fac', 'bump.height'],
  'gradientTexture.fac': ['colorRamp.fac', 'mixColor.fac', 'mapRange.value'],
  'brickTexture.fac': ['bump.height', 'mixColor.fac', 'colorRamp.fac'],
  'whiteNoiseTexture.value': ['colorRamp.fac', 'mapRange.value', 'math.a'],
  'voronoiTexture.position': MAPPED_TAKERS,
  'colorRamp.color': ['pbr.baseColor', 'mixColor.a', 'emission.color', 'hueSaturation.color'],
  'colorRamp.alpha': ['pbr.roughness', 'pbr.alpha', 'mixShader.fac', 'bump.height'],
  'compare.result': ['mixShader.fac', 'mixColor.fac', 'math.a'],
  'value.value': ['math.a', 'mapRange.value', 'pbr.roughness', 'combineXyz.x', 'mixColor.fac'],
  'uvMap.uv': COORD_TAKERS,
  'geometry.position': ['noiseTexture.vector', 'voronoiTexture.vector', 'triplanarTexture.vector', 'separateXyz.vector'],
  'geometry.normal': ['triplanarTexture.normal', 'bump.normal', 'pbr.normal', 'vectorMath.a'],
  'geometry.backfacing': ['mixShader.fac', 'mixColor.fac'],
  'bump.normal': NORMAL_TAKERS,
  'normalMap.normal': NORMAL_TAKERS,
  'displacement.displacement': ['materialOutput.displacement'],
  'volume.volume': ['materialOutput.volume'],
  'attribute.color': ['pbr.baseColor', 'mixColor.a', 'rgbToBw.color'],
  'attribute.value': ['mixColor.fac', 'colorRamp.fac', 'mixShader.fac'],
  'fresnel.fac': ['mixShader.fac', 'mixColor.fac', 'colorRamp.fac'],
  'layerWeight.fresnel': ['mixShader.fac', 'mixColor.fac', 'colorRamp.fac'],
  'layerWeight.facing': ['mixShader.fac', 'mixColor.fac', 'colorRamp.fac'],
  'textureCoordinate.*': COORD_TAKERS,
  'mapping.*': MAPPED_TAKERS,
  'vectorMath.vector': MAPPED_TAKERS,
  'vectorTransform.*': MAPPED_TAKERS,
  'combineXyz.*': MAPPED_TAKERS,
  'noiseTexture.color': COLOR_TAKERS,
  'voronoiTexture.color': COLOR_TAKERS,
  'mixColor.*': ['pbr.baseColor', 'mixColor.a', 'emission.color', 'hueSaturation.color', 'rgbToBw.color'],
  'pbr.*': SHADER_TAKERS,
  'glass.*': SHADER_TAKERS,
  'diffuse.*': SHADER_TAKERS,
  'metal.*': SHADER_TAKERS,
  'emission.*': ['materialOutput.surface', 'addShader.a', 'mixShader.a'],
  'transparent.*': ['mixShader.a', 'addShader.a', 'materialOutput.surface'],
  'mixShader.*': SHADER_TAKERS,
  'addShader.*': SHADER_TAKERS,
  'out:color': COLOR_TAKERS,
  'out:value': VALUE_TAKERS,
  'out:boolean': ['mixShader.fac', 'mixColor.fac', 'math.a'],
  'out:vector': MAPPED_TAKERS,
  'out:normal': NORMAL_TAKERS,
  'out:shader': SHADER_TAKERS,
  'out:volume': ['materialOutput.volume'],
  'out:displacement': ['materialOutput.displacement'],
}

/* ---------------- from an input: the nodes that feed it ---------------- */

const COLOR_FEEDERS = ['imageTexture.color', 'colorRamp.color', 'mixColor.result', 'rgb.color', 'noiseTexture.color']
const FACTOR_FEEDERS = ['noiseTexture.fac', 'imageTexture.alpha', 'value.value', 'mapRange.result', 'math.value']
const HEIGHT_FEEDERS = ['noiseTexture.fac', 'voronoiTexture.distance', 'waveTexture.fac', 'rgbToBw.value', 'imageTexture.alpha']
const COORD_FEEDERS = ['mapping.vector', 'uvMap.uv', 'textureCoordinate.generated', 'textureCoordinate.object']
const NORMAL_FEEDERS = ['bump.normal', 'normalMap.normal', 'geometry.normal']
const SURFACE_FEEDERS = ['pbr.bsdf', 'glass.shader', 'mixShader.shader', 'diffuse.shader', 'metal.shader', 'emission.emission']
const BLEND_FEEDERS = ['fresnel.fac', 'layerWeight.facing', 'noiseTexture.fac', 'imageTexture.alpha', 'compare.result']

const INPUT_RULES: Record<string, readonly string[]> = {
  'materialOutput.surface': SURFACE_FEEDERS,
  'materialOutput.volume': ['volume.volume'],
  'materialOutput.displacement': ['displacement.displacement'],
  'pbr.roughness': ['noiseTexture.fac', 'rgbToBw.value', 'colorRamp.alpha', 'mapRange.result', 'value.value'],
  'pbr.metallic': ['rgbToBw.value', 'value.value', 'colorRamp.alpha', 'noiseTexture.fac'],
  'pbr.alpha': ['imageTexture.alpha', 'colorRamp.alpha', 'value.value'],
  'mixShader.fac': BLEND_FEEDERS,
  'mixShader.a': SURFACE_FEEDERS,
  'mixShader.b': ['transparent.shader', 'glass.shader', 'pbr.bsdf', 'emission.emission', 'diffuse.shader'],
  'addShader.a': ['emission.emission', 'pbr.bsdf', 'diffuse.shader'],
  'addShader.b': ['emission.emission', 'pbr.bsdf', 'diffuse.shader'],
  'mixColor.fac': ['noiseTexture.fac', 'checkerTexture.fac', 'gradientTexture.fac', 'imageTexture.alpha', 'value.value'],
  'colorRamp.fac': ['noiseTexture.fac', 'voronoiTexture.distance', 'gradientTexture.fac', 'waveTexture.fac', 'rgbToBw.value'],
  'bump.height': HEIGHT_FEEDERS,
  'displacement.height': HEIGHT_FEEDERS,
  'normalMap.color': ['imageTexture.color', 'triplanarTexture.color'],
  'rgbToBw.color': ['imageTexture.color', 'noiseTexture.color', 'mixColor.result'],
  'mapping.vector': ['uvMap.uv', 'textureCoordinate.uv', 'textureCoordinate.generated', 'textureCoordinate.object'],
  'triplanarTexture.vector': ['textureCoordinate.object', 'geometry.position', 'mapping.vector'],
  'triplanarTexture.normal': ['geometry.normal'],
  'separateXyz.vector': ['textureCoordinate.object', 'geometry.position', 'mapping.vector'],
  '*.vector': COORD_FEEDERS,
  '*.normal': NORMAL_FEEDERS,
  'in:color': COLOR_FEEDERS,
  'in:value': FACTOR_FEEDERS,
  'in:boolean': ['compare.result'],
  'in:vector': COORD_FEEDERS,
  'in:normal': NORMAL_FEEDERS,
  'in:shader': SURFACE_FEEDERS,
  'in:volume': ['volume.volume'],
  'in:displacement': ['displacement.displacement'],
}

/** Whether a graph can take another node of this type (the material output is one per graph). */
function canAdd(graph: MaterialGraph, type: NodeType): boolean {
  return !CATALOGUE[type].unique || !Object.values(graph.nodes).some((n) => n.type === type)
}

function parse(entry: string): Suggestion | null {
  const dot = entry.indexOf('.')
  const type = entry.slice(0, dot)
  return isNodeType(type) ? { type, socket: entry.slice(dot + 1) } : null
}

/** The socket of a new node a dragged port of `kind` joins best: the suggestions' choice, else the first that connects. */
export function bestSocket(type: NodeType, kind: PortKind, side: 'output' | 'input'): string | null {
  const def = CATALOGUE[type]
  if (def.passThrough) return (side === 'output' ? def.inputs : def.outputs)[0]?.id ?? null
  // the dragged side is the one we have: a new node joins it with the opposite one
  const rules = side === 'output' ? OUTPUT_RULES : INPUT_RULES
  for (const list of Object.values(rules)) {
    for (const entry of list) {
      const s = parse(entry)
      if (s?.type === type && joins(type, s.socket, kind, side)) return s.socket
    }
  }
  const sockets = side === 'output' ? def.inputs : def.outputs
  return sockets.find((socket) => joins(type, socket.id, kind, side))?.id ?? null
}

function joins(type: NodeType, socket: string, kind: PortKind, side: 'output' | 'input'): boolean {
  const other = socketKind(type, socket, side === 'output' ? 'input' : 'output')
  return !!other && (side === 'output' ? kindsConnect(kind, other) : kindsConnect(other, kind))
}

/**
 * The nodes to offer first for a link dragged from `from` (an output, or an
 * input when `side` says so) and let go on empty canvas: at most five, best
 * first, each with the socket the link joins. Nothing it offers is refused.
 */
export function suggestNodes(graph: MaterialGraph, from: SocketRef, side: 'output' | 'input'): Suggestion[] {
  const node = graph.nodes[from.node]
  const kind = portKind(graph, from, side)
  if (!node || !kind) return []
  const rules = side === 'output' ? OUTPUT_RULES : INPUT_RULES
  const keys = side === 'output' ? [`${node.type}.${from.socket}`, `${node.type}.*`, `out:${kind}`] : [`${node.type}.${from.socket}`, `*.${from.socket}`, `in:${kind}`]
  const out: Suggestion[] = []
  const seen = new Set<string>()
  for (const key of keys) {
    for (const entry of rules[key] ?? []) {
      const s = parse(entry)
      if (!s || seen.has(s.type) || !canAdd(graph, s.type) || !joins(s.type, s.socket, kind, side)) continue
      seen.add(s.type)
      out.push(s)
      if (out.length === MAX) return out
    }
  }
  return out
}

/** Every node type that can take (or feed) the dragged port, with its best socket: the menu's full list. */
export function compatibleNodes(graph: MaterialGraph, from: SocketRef, side: 'output' | 'input'): Suggestion[] {
  const kind = portKind(graph, from, side)
  if (!kind) return []
  const out: Suggestion[] = []
  for (const type of NODE_TYPES) {
    if (type === 'frame' || !canAdd(graph, type)) continue
    const socket = bestSocket(type, kind, side)
    if (socket) out.push({ type, socket })
  }
  return out
}

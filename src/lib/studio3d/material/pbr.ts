import { CATALOGUE } from './catalogue'
import { activeGraph } from './editing'
import { evaluateInput } from './evaluate'
import { addNode, connect, disconnect, emptyGraph, linkInto, outputNode, reaches, removeNode, setValue } from './graph'
import { linearToHex, isHexColor, hexToLinear } from './sockets'
import type { GraphNode, MaterialGraph, SocketRef, Vec2, Vec3 } from './types'

/**
 * The graph as flat PBR parameters, and back.
 *
 * `reduceToPbr` is what an engine that reads only standard parameters gets:
 * glTF export (28.16.15), and until the viewport compiles graphs to TSL
 * (28.16.12), the viewport itself, through the flat fields `MaterialData`
 * keeps. The reduction follows the material output's surface to a PBR node
 * (through reroutes, and through Mix Shader by mixing the two sides'
 * parameters), folds what is constant upstream of each input, and recognises
 * the one texture today's flat material can carry: an image on the base
 * colour, optionally scaled by a Mapping node and tinted by a Multiply mix.
 * What it cannot fold (a procedural texture, a coordinate) reduces to the
 * value stored in the input it feeds.
 *
 * `graphFromPbr` is the other direction, the migration of every material
 * saved before graphs: a PBR node fed by the flat values, plus, when the
 * material had an image, an image texture on the mesh's UVs, sized by a Mapping node of type
 * Texture, whose scale is the flat `textureScale` as it is.
 */

/** Every parameter of a physical material, flat. */
export interface PbrParams {
  color: string
  metalness: number
  roughness: number
  emissive: string
  emissiveStrength: number
  opacity: number
  transmission: number
  ior: number
  clearcoat: number
  textureAssetId: string | null
  /** Scene units one repeat of the texture covers. */
  textureScale: number
  textureProjection: 'flat' | 'box'
  clearcoatRoughness: number
  specularIntensity: number
  specularColor: string
  anisotropy: number
  /** Radians. */
  anisotropyRotation: number
  sheen: number
  sheenColor: string
  sheenRoughness: number
  thickness: number
  attenuationColor: string
  /** 0 = no absorption (three.js's Infinity). */
  attenuationDistance: number
  iridescence: number
  iridescenceIor: number
  /** Nanometres, [min, max]. */
  iridescenceThicknessRange: [number, number]
}

/** The flat fields `MaterialData` has always had: the reduction the viewport and the exporters read today. */
export const FLAT_PBR_KEYS = [
  'color',
  'metalness',
  'roughness',
  'emissive',
  'emissiveStrength',
  'opacity',
  'transmission',
  'ior',
  'clearcoat',
  'textureAssetId',
  'textureScale',
] as const

export type FlatPbr = Pick<PbrParams, (typeof FLAT_PBR_KEYS)[number]>

/** Just the flat fields of the parameters (or of a material). */
export function flatOf(params: FlatPbr): FlatPbr {
  const flat = {} as Record<string, unknown>
  for (const key of FLAT_PBR_KEYS) flat[key] = params[key]
  return flat as unknown as FlatPbr
}

/** Flat field → the PBR node's input that holds it (base colour and texture aside). */
const SCALAR_SOCKETS: Record<string, string> = {
  metalness: 'metallic',
  roughness: 'roughness',
  opacity: 'alpha',
  transmission: 'transmission',
  ior: 'ior',
  clearcoat: 'clearcoat',
  emissive: 'emissionColor',
  emissiveStrength: 'emissionStrength',
}

/* ---------------- reading the graph ---------------- */

/** Follow reroutes upstream to the socket that really feeds a link. */
function resolve(graph: MaterialGraph, ref: SocketRef): SocketRef {
  const seen = new Set<string>()
  let current = ref
  for (;;) {
    const node = graph.nodes[current.node]
    if (!node || node.type !== 'reroute' || seen.has(node.id)) return current
    seen.add(node.id)
    const link = linkInto(graph, { node: node.id, socket: 'input' })
    if (!link) return current
    current = link.from
  }
}

function source(graph: MaterialGraph, nodeId: string, socket: string): SocketRef | null {
  const link = linkInto(graph, { node: nodeId, socket })
  return link ? resolve(graph, link.from) : null
}

function storedNumber(node: GraphNode, socket: string): number {
  const value = node.values[socket]
  if (typeof value === 'number') return value
  const fallback = CATALOGUE.pbr.inputs.find((s) => s.id === socket)?.default
  return typeof fallback === 'number' ? fallback : 0
}

function storedColor(node: GraphNode, socket: string): string {
  const value = node.values[socket]
  return isHexColor(value) ? value : '#000000'
}

/** A float input: its stored value when unlinked, what folds through its link, else its stored value. */
function floatInput(graph: MaterialGraph, node: GraphNode, socket: string): number {
  if (!linkInto(graph, { node: node.id, socket })) return storedNumber(node, socket)
  const value = evaluateInput(graph, node.id, socket)
  return typeof value === 'number' ? value : storedNumber(node, socket)
}

function colorInput(graph: MaterialGraph, node: GraphNode, socket: string): string {
  if (!linkInto(graph, { node: node.id, socket })) return storedColor(node, socket)
  const value = evaluateInput(graph, node.id, socket)
  return Array.isArray(value) ? linearToHex(value) : storedColor(node, socket)
}

/** Keep a derived number to 12 significant digits, so 1 / (1 / s) gives back s. */
const tidy = (n: number) => Number(n.toPrecision(12))

interface TextureChain {
  image: string
  assetId: string
  scale: number
  projection: 'flat' | 'box'
  mapping: string | null
  /** The Multiply mix that tints the image, and which of its inputs holds the tint. */
  tint: { node: string; socket: 'a' | 'b' } | null
  color: string
}

/** The image on a PBR node's base colour, in the shapes `graphFromPbr` builds and a person would. */
function textureChain(graph: MaterialGraph, pbr: GraphNode): TextureChain | null {
  const from = source(graph, pbr.id, 'baseColor')
  if (!from) return null
  const node = graph.nodes[from.node]
  if (node.type === 'imageTexture' && from.socket === 'color') return imageChain(graph, node, null, '#ffffff')
  if (node.type === 'mixColor' && node.values.blend === 'multiply' && evaluateInput(graph, node.id, 'fac') === 1) {
    for (const [side, other] of [['a', 'b'], ['b', 'a']] as const) {
      const image = source(graph, node.id, side)
      const imageNode = image && graph.nodes[image.node]
      if (image && imageNode?.type === 'imageTexture' && image.socket === 'color') {
        const tint = evaluateInput(graph, node.id, other)
        if (!Array.isArray(tint)) return null
        const color = linkInto(graph, { node: node.id, socket: other }) ? linearToHex(tint) : storedColor(node, other)
        return imageChain(graph, imageNode, { node: node.id, socket: other }, color)
      }
    }
  }
  return null
}

function imageChain(graph: MaterialGraph, image: GraphNode, tint: TextureChain['tint'], color: string): TextureChain | null {
  const assetId = image.values.image
  if (typeof assetId !== 'string' || !assetId) return null
  let scale = 1
  let mapping: string | null = null
  const vector = source(graph, image.id, 'vector')
  const mapNode = vector && graph.nodes[vector.node]
  if (mapNode?.type === 'mapping') {
    const s = evaluateInput(graph, mapNode.id, 'scale')
    const type = mapNode.values.mappingType
    if (Array.isArray(s) && s[0] > 0 && (type === 'point' || type === 'texture')) {
      mapping = mapNode.id
      scale = type === 'point' ? tidy(1 / s[0]) : s[0]
    }
  }
  return { image: image.id, assetId, scale, projection: image.values.projection === 'box' ? 'box' : 'flat', mapping, tint, color }
}

function pbrNodeParams(graph: MaterialGraph, node: GraphNode): PbrParams {
  const f = (socket: string) => floatInput(graph, node, socket)
  const c = (socket: string) => colorInput(graph, node, socket)
  const texture = textureChain(graph, node)
  return {
    color: texture ? texture.color : c('baseColor'),
    metalness: f('metallic'),
    roughness: f('roughness'),
    emissive: c('emissionColor'),
    emissiveStrength: f('emissionStrength'),
    opacity: f('alpha'),
    transmission: f('transmission'),
    ior: f('ior'),
    clearcoat: f('clearcoat'),
    textureAssetId: texture ? texture.assetId : null,
    textureScale: texture ? texture.scale : 1,
    textureProjection: texture ? texture.projection : 'flat',
    clearcoatRoughness: f('clearcoatRoughness'),
    specularIntensity: f('specularIntensity'),
    specularColor: c('specularColor'),
    anisotropy: f('anisotropy'),
    anisotropyRotation: f('anisotropyRotation'),
    sheen: f('sheen'),
    sheenColor: c('sheenColor'),
    sheenRoughness: f('sheenRoughness'),
    thickness: f('thickness'),
    attenuationColor: c('attenuationColor'),
    attenuationDistance: f('attenuationDistance'),
    iridescence: f('iridescence'),
    iridescenceIor: f('iridescenceIor'),
    iridescenceThicknessRange: [f('iridescenceThicknessMin'), f('iridescenceThicknessMax')],
  }
}

/** The parameters of a PBR node nobody has touched. */
export function defaultPbr(): PbrParams {
  const graph = addNode(emptyGraph(), 'pbr', [0, 0], 'pbr').graph
  return pbrNodeParams(graph, graph.nodes.pbr)
}

function mixColor(a: string, b: string, t: number): string {
  const la = hexToLinear(a)
  const lb = hexToLinear(b)
  return linearToHex(la.map((x, i) => x * (1 - t) + lb[i] * t) as Vec3)
}

function mixParams(a: PbrParams, b: PbrParams, t: number): PbrParams {
  const out = { ...a } as Record<string, unknown>
  for (const key of Object.keys(a) as (keyof PbrParams)[]) {
    const x = a[key]
    const y = b[key]
    if (typeof x === 'number' && typeof y === 'number') out[key] = x * (1 - t) + y * t
    else if (typeof x === 'string' && typeof y === 'string' && isHexColor(x) && isHexColor(y)) out[key] = mixColor(x, y, t)
  }
  out.iridescenceThicknessRange = [0, 1].map((i) => a.iridescenceThicknessRange[i] * (1 - t) + b.iridescenceThicknessRange[i] * t)
  // one image only: the side that weighs more, or the one that has it
  const textured = (t < 0.5 ? [a, b] : [b, a]).find((p) => p.textureAssetId)
  out.textureAssetId = textured?.textureAssetId ?? null
  out.textureScale = textured?.textureScale ?? 1
  out.textureProjection = textured?.textureProjection ?? 'flat'
  return out as unknown as PbrParams
}

function shaderParams(graph: MaterialGraph, ref: SocketRef, seen: Set<string>): PbrParams | null {
  const at = resolve(graph, ref)
  const node = graph.nodes[at.node]
  if (!node || seen.has(node.id)) return null
  seen.add(node.id)
  switch (node.type) {
    case 'pbr':
      return pbrNodeParams(graph, node)
    case 'emission':
      return {
        ...defaultPbr(),
        color: '#000000',
        roughness: 1,
        specularIntensity: 0,
        emissive: colorInput(graph, node, 'color'),
        emissiveStrength: floatInput(graph, node, 'strength'),
      }
    // the library's simple shaders are the PBR surface with some parameters fixed
    case 'glass':
      return {
        ...defaultPbr(),
        color: colorInput(graph, node, 'tint'),
        metalness: 0,
        roughness: floatInput(graph, node, 'roughness'),
        ior: floatInput(graph, node, 'ior'),
        transmission: 1,
      }
    case 'diffuse':
      return { ...defaultPbr(), color: colorInput(graph, node, 'baseColor'), metalness: 0, roughness: floatInput(graph, node, 'roughness'), specularIntensity: 0 }
    case 'metal':
      return {
        ...defaultPbr(),
        color: colorInput(graph, node, 'tint'),
        metalness: 1,
        roughness: floatInput(graph, node, 'roughness'),
        anisotropy: floatInput(graph, node, 'anisotropy'),
      }
    case 'transparent':
      return { ...defaultPbr(), color: colorInput(graph, node, 'tint'), opacity: 0, specularIntensity: 0 }
    case 'mixShader':
    case 'addShader': {
      const sideA = linkInto(graph, { node: node.id, socket: 'a' })
      const sideB = linkInto(graph, { node: node.id, socket: 'b' })
      const a = sideA ? shaderParams(graph, sideA.from, new Set(seen)) : null
      const b = sideB ? shaderParams(graph, sideB.from, new Set(seen)) : null
      if (!a || !b) return a ?? b
      if (node.type === 'addShader') {
        // flat parameters cannot add light: the even mix, with both sides' glow kept whole
        const mixed = mixParams(a, b, 0.5)
        const glow = hexToLinear(a.emissive).map((x, i) => x * a.emissiveStrength + hexToLinear(b.emissive)[i] * b.emissiveStrength) as Vec3
        const strength = Math.max(...glow)
        return { ...mixed, emissive: strength > 0 ? linearToHex(glow.map((x) => x / strength) as Vec3) : mixed.emissive, emissiveStrength: strength }
      }
      const fac = evaluateInput(graph, node.id, 'fac')
      const t = Math.min(1, Math.max(0, typeof fac === 'number' ? fac : storedNumber(node, 'fac')))
      return mixParams(a, b, t)
    }
    default:
      return null
  }
}

/**
 * The graph as flat PBR parameters. A graph with nothing on its output's
 * surface reduces to an untouched PBR node's parameters.
 */
export function reduceToPbr(whole: MaterialGraph): PbrParams {
  const graph = activeGraph(whole)
  const output = outputNode(graph)
  const surface = output ? linkInto(graph, { node: output.id, socket: 'surface' }) : undefined
  return (surface && shaderParams(graph, surface.from, new Set())) || defaultPbr()
}

/* ---------------- writing flat values into the graph ---------------- */

/** The PBR node a flat edit lands on: the one on the surface, or the first one under its mixes. */
export function mainPbrNode(graph: MaterialGraph): GraphNode | undefined {
  const output = outputNode(graph)
  if (!output) return undefined
  const seen = new Set<string>()
  const visit = (ref: SocketRef | null): GraphNode | undefined => {
    if (!ref) return undefined
    const node = graph.nodes[resolve(graph, ref).node]
    if (!node || seen.has(node.id)) return undefined
    seen.add(node.id)
    if (node.type === 'pbr') return node
    if (node.type === 'mixShader') {
      return visit(linkInto(graph, { node: node.id, socket: 'a' })?.from ?? null) ?? visit(linkInto(graph, { node: node.id, socket: 'b' })?.from ?? null)
    }
    return undefined
  }
  return visit(linkInto(graph, { node: output.id, socket: 'surface' })?.from ?? null)
}

const at = (node: GraphNode, dx: number, dy = 0): Vec2 => [node.position[0] + dx, node.position[1] + dy]

/** Remove a node that no longer feeds anything, then the same for what fed it. */
function prune(graph: MaterialGraph, nodeId: string): MaterialGraph {
  const node = graph.nodes[nodeId]
  if (!node || node.type === 'materialOutput' || node.type === 'frame' || graph.links.some((link) => link.from.node === nodeId)) return graph
  const feeders = graph.links.filter((link) => link.to.node === nodeId).map((link) => link.from.node)
  let next = removeNode(graph, nodeId)
  for (const feeder of new Set(feeders)) next = prune(next, feeder)
  return next
}

function add(graph: MaterialGraph, type: string, position: Vec2, preferred: string): { graph: MaterialGraph; id: string } {
  const result = addNode(graph, type, position, preferred)
  return { graph: result.graph, id: result.id! }
}

function link(graph: MaterialGraph, from: SocketRef, to: SocketRef): MaterialGraph {
  return connect(graph, from, to).graph
}

/** UVs → Mapping → Image on a PBR node's base colour, tinted when the colour is not white. */
function buildTexture(graph: MaterialGraph, pbr: GraphNode, assetId: string, scale: number, color: string): MaterialGraph {
  let g = graph
  const coords = add(g, 'textureCoordinate', at(pbr, -980), 'coords')
  g = coords.graph
  const mapping = add(g, 'mapping', at(pbr, -760), 'mapping')
  // 'texture' mapping scales the image itself: one repeat covers `scale` units, exactly the flat field
  g = setValue(mapping.graph, mapping.id, 'mappingType', 'texture')
  g = setValue(g, mapping.id, 'scale', [scale, scale, scale])
  const image = add(g, 'imageTexture', at(pbr, -500), 'image')
  g = setValue(image.graph, image.id, 'image', assetId)
  // laid on the mesh's own UVs (28.16.7), which for a mesh nobody unwrapped are the box projection
  g = setValue(g, image.id, 'projection', 'flat')
  g = link(g, { node: coords.id, socket: 'uv' }, { node: mapping.id, socket: 'vector' })
  g = link(g, { node: mapping.id, socket: 'vector' }, { node: image.id, socket: 'vector' })
  return setTint(g, pbr.id, { node: image.id, socket: 'color' }, color)
}

/** Feed the base colour from an image's colour, through a Multiply mix when the tint is not white. */
function setTint(graph: MaterialGraph, pbrId: string, image: SocketRef, color: string): MaterialGraph {
  const pbr = graph.nodes[pbrId]
  if (color.toLowerCase() === '#ffffff') return link(graph, image, { node: pbrId, socket: 'baseColor' })
  const tint = add(graph, 'mixColor', at(pbr, -240, 60), 'tint')
  let g = setValue(tint.graph, tint.id, 'blend', 'multiply')
  g = setValue(g, tint.id, 'fac', 1)
  g = setValue(g, tint.id, 'b', color)
  g = link(g, image, { node: tint.id, socket: 'a' })
  return link(g, { node: tint.id, socket: 'result' }, { node: pbrId, socket: 'baseColor' })
}

function writeBaseColor(graph: MaterialGraph, pbr: GraphNode, patch: Partial<FlatPbr>): MaterialGraph {
  const chain = textureChain(graph, pbr)
  const color = patch.color ?? (chain ? chain.color : storedColor(pbr, 'baseColor'))
  const assetId = 'textureAssetId' in patch ? patch.textureAssetId ?? null : chain?.assetId ?? null
  const scale = patch.textureScale ?? chain?.scale ?? 1
  let g = graph
  if (!assetId) {
    if (chain) {
      const fed = linkInto(g, { node: pbr.id, socket: 'baseColor' })!
      g = prune(disconnect(g, fed.id), fed.from.node)
    }
    return setValue(g, pbr.id, 'baseColor', color)
  }
  g = setValue(g, pbr.id, 'baseColor', color)
  if (!chain) {
    // a texture chosen in the material panel replaces whatever fed the base colour
    const fed = linkInto(g, { node: pbr.id, socket: 'baseColor' })
    if (fed) g = prune(disconnect(g, fed.id), fed.from.node)
    return buildTexture(g, g.nodes[pbr.id], assetId, scale, color)
  }
  g = setValue(g, chain.image, 'image', assetId)
  if (chain.mapping) {
    const k = g.nodes[chain.mapping].values.mappingType === 'texture' ? scale : 1 / scale
    g = setValue(g, chain.mapping, 'scale', [k, k, k])
  } else if (scale !== 1) {
    // a Mapping node in front of the image, fed by what fed the image
    const image = g.nodes[chain.image]
    const mapping = add(g, 'mapping', at(image, -260), 'mapping')
    g = setValue(mapping.graph, mapping.id, 'mappingType', 'texture')
    g = setValue(g, mapping.id, 'scale', [scale, scale, scale])
    const fed = linkInto(g, { node: image.id, socket: 'vector' })
    if (fed) g = link(disconnect(g, fed.id), fed.from, { node: mapping.id, socket: 'vector' })
    g = link(g, { node: mapping.id, socket: 'vector' }, { node: image.id, socket: 'vector' })
  }
  if (chain.tint) {
    const tinted = linkInto(g, chain.tint)
    if (!tinted) return setValue(g, chain.tint.node, chain.tint.socket, color)
    // the tint was itself linked: it becomes the colour now typed
    return setValue(disconnect(g, tinted.id), chain.tint.node, chain.tint.socket, color)
  }
  if (color.toLowerCase() === '#ffffff') return g
  const fed = linkInto(g, { node: pbr.id, socket: 'baseColor' })!
  return setTint(g, pbr.id, fed.from, color)
}

/**
 * Write flat parameters into the graph — what the material panel's fields
 * do. They land on the main PBR node (`mainPbrNode`); a graph whose surface
 * has none, an Emission alone say, is returned as it was. A graph with no
 * output at all gets one, fed by a new PBR node.
 */
export function writePbr(graph: MaterialGraph, patch: Partial<FlatPbr>): MaterialGraph {
  let g = graph
  let output = outputNode(g)
  if (!output) {
    const added = add(g, 'materialOutput', [320, 0], 'output')
    g = added.graph
    output = g.nodes[added.id]
  }
  let pbr = mainPbrNode(g)
  if (!pbr) {
    if (linkInto(g, { node: output.id, socket: 'surface' })) return graph
    const added = add(g, 'pbr', at(output, -320), 'pbr')
    g = link(added.graph, { node: added.id, socket: 'bsdf' }, { node: output.id, socket: 'surface' })
    pbr = g.nodes[added.id]
  }
  for (const [key, socket] of Object.entries(SCALAR_SOCKETS)) {
    if (key in patch) g = setValue(g, pbr.id, socket, patch[key as keyof FlatPbr])
  }
  if ('color' in patch || 'textureAssetId' in patch || 'textureScale' in patch) g = writeBaseColor(g, g.nodes[pbr.id], patch)
  return g
}

/** A material saved before graphs, as a graph: output ← PBR ← (image, box projection) — see the module comment. */
export function graphFromPbr(flat: FlatPbr): MaterialGraph {
  let g = add(emptyGraph(), 'materialOutput', [320, 0], 'output').graph
  const pbr = add(g, 'pbr', [0, 0], 'pbr')
  g = link(pbr.graph, { node: 'pbr', socket: 'bsdf' }, { node: 'output', socket: 'surface' })
  return writePbr(g, flat)
}

/** Whether a node is used by the material: on a path that reaches the output. */
export function reachesOutput(graph: MaterialGraph, nodeId: string): boolean {
  const output = outputNode(graph)
  return !!output && reaches(graph, nodeId, output.id)
}

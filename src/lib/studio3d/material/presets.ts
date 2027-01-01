import { addNode, connect, emptyGraph, moveNode, setValue } from './graph'
import type { MaterialGraph, NodeValue, RampStop, SocketRef, Vec3 } from './types'

/**
 * Ready-made materials (28.16.14, #742): each a node graph like any other, to
 * open, change and learn from. The procedural ones read the object's own box
 * (`generated` coordinates), so they need neither UVs nor images.
 */

export interface MaterialPreset {
  id: string
  name: { en: string; it: string }
  graph: MaterialGraph
}

type Values = Record<string, NodeValue>
interface Recipe {
  id: string
  en: string
  it: string
  /** The PBR surface's own values. */
  pbr?: Values
  /** What feeds it: id → node type and values. */
  nodes?: Record<string, [type: string, values?: Values]>
  /** "noise.fac > ramp.fac", in order. */
  links?: string[]
}

const stops = (...list: [number, string][]): RampStop[] => list.map(([position, color]) => ({ position, color, alpha: 1 }))
const v = (x: number, y: number, z: number): Vec3 => [x, y, z]

const RECIPES: readonly Recipe[] = [
  { id: 'gold', en: 'Gold', it: 'Oro', pbr: { baseColor: '#ffd27a', metallic: 1, roughness: 0.18 } },
  { id: 'chrome', en: 'Chrome', it: 'Cromo', pbr: { baseColor: '#e6e8ec', metallic: 1, roughness: 0.03 } },
  { id: 'copper', en: 'Copper', it: 'Rame', pbr: { baseColor: '#f0a27c', metallic: 1, roughness: 0.28 } },
  {
    id: 'brushedSteel', en: 'Brushed steel', it: 'Acciaio spazzolato',
    pbr: { baseColor: '#c3c6cb', metallic: 1 },
    nodes: { coords: ['textureCoordinate'], stretch: ['mapping', { scale: v(1.5, 90, 1.5) }], noise: ['noiseTexture', { scale: 4, detail: 3 }], range: ['mapRange', { toMin: 0.2, toMax: 0.5 }] },
    links: ['coords.generated > stretch.vector', 'stretch.vector > noise.vector', 'noise.fac > range.value', 'range.result > pbr.roughness'],
  },
  {
    id: 'rust', en: 'Rusted iron', it: 'Ferro arrugginito',
    nodes: {
      noise: ['noiseTexture', { scale: 4, detail: 8, roughness: 0.65 }],
      color: ['colorRamp', { ramp: stops([0.36, '#5f5f63'], [0.5, '#6e3a1e'], [0.64, '#a4562a']) }],
      metal: ['mapRange', { fromMin: 0.38, fromMax: 0.5, toMin: 1, toMax: 0 }],
      rough: ['mapRange', { fromMin: 0.38, fromMax: 0.5, toMin: 0.35, toMax: 0.95 }],
      bump: ['bump', { strength: 0.6, distance: 0.04 }],
    },
    links: ['noise.fac > color.fac', 'color.color > pbr.baseColor', 'noise.fac > metal.value', 'metal.result > pbr.metallic', 'noise.fac > rough.value', 'rough.result > pbr.roughness', 'noise.fac > bump.height', 'bump.normal > pbr.normal'],
  },
  { id: 'glossyPlastic', en: 'Glossy plastic', it: 'Plastica lucida', pbr: { baseColor: '#c8322f', roughness: 0.12 } },
  { id: 'mattePlastic', en: 'Matte plastic', it: 'Plastica opaca', pbr: { baseColor: '#3d6fa8', roughness: 0.55 } },
  { id: 'rubber', en: 'Rubber', it: 'Gomma', pbr: { baseColor: '#1d1d1f', roughness: 0.85, specularIntensity: 0.4 } },
  { id: 'carPaint', en: 'Car paint', it: 'Vernice per auto', pbr: { baseColor: '#0f3d7a', metallic: 0.6, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.03 } },
  { id: 'glass', en: 'Clear glass', it: 'Vetro trasparente', pbr: { baseColor: '#ffffff', roughness: 0, transmission: 1, ior: 1.5 } },
  { id: 'frostedGlass', en: 'Frosted glass', it: 'Vetro satinato', pbr: { baseColor: '#eef4f6', roughness: 0.4, transmission: 1, ior: 1.45 } },
  { id: 'amberGlass', en: 'Amber glass', it: 'Vetro ambrato', pbr: { baseColor: '#e0a04a', roughness: 0.05, transmission: 1, ior: 1.5 } },
  {
    id: 'bubble', en: 'Soap film', it: 'Bolla di sapone',
    pbr: { baseColor: '#ffffff', roughness: 0.02, transmission: 1, ior: 1.05, iridescence: 1, iridescenceIor: 1.4, iridescenceThicknessMin: 200, iridescenceThicknessMax: 520 },
  },
  {
    id: 'oak', en: 'Wood', it: 'Legno',
    pbr: { roughness: 0.5 },
    nodes: {
      coords: ['textureCoordinate'],
      stretch: ['mapping', { scale: v(1, 0.25, 1) }],
      rings: ['waveTexture', { waveType: 'rings', direction: 'y', scale: 6, distortion: 4, detail: 3, detailScale: 1.5 }],
      color: ['colorRamp', { ramp: stops([0, '#6d4526'], [0.6, '#9c6a3c'], [1, '#b98550']) }],
      bump: ['bump', { strength: 0.25, distance: 0.02 }],
    },
    links: ['coords.generated > stretch.vector', 'stretch.vector > rings.vector', 'rings.fac > color.fac', 'color.color > pbr.baseColor', 'rings.fac > bump.height', 'bump.normal > pbr.normal'],
  },
  {
    id: 'marble', en: 'Marble', it: 'Marmo',
    pbr: { roughness: 0.15 },
    nodes: { noise: ['noiseTexture', { scale: 2.5, detail: 8, roughness: 0.6, distortion: 1.6 }], color: ['colorRamp', { ramp: stops([0.3, '#f2f0ec'], [0.47, '#e8e5df'], [0.5, '#77777c'], [0.53, '#e8e5df'], [1, '#f6f4f0']) }] },
    links: ['noise.fac > color.fac', 'color.color > pbr.baseColor'],
  },
  {
    id: 'concrete', en: 'Concrete', it: 'Cemento',
    pbr: { roughness: 0.92 },
    nodes: { noise: ['noiseTexture', { scale: 9, detail: 10, roughness: 0.7 }], color: ['colorRamp', { ramp: stops([0.3, '#77756f'], [0.7, '#a09e98']) }], bump: ['bump', { strength: 0.5, distance: 0.02 }] },
    links: ['noise.fac > color.fac', 'color.color > pbr.baseColor', 'noise.fac > bump.height', 'bump.normal > pbr.normal'],
  },
  { id: 'terracotta', en: 'Terracotta', it: 'Terracotta', pbr: { baseColor: '#b5623f', roughness: 0.85 }, nodes: { noise: ['noiseTexture', { scale: 24, detail: 6 }], bump: ['bump', { strength: 0.3, distance: 0.01 }] }, links: ['noise.fac > bump.height', 'bump.normal > pbr.normal'] },
  {
    id: 'bricks', en: 'Brick wall', it: 'Muro di mattoni',
    pbr: { roughness: 0.9 },
    nodes: { coords: ['uvMap'], brick: ['brickTexture', { color1: '#8f3f2c', color2: '#a8553c', mortar: '#b9b2a6', scale: 4 }], bump: ['bump', { strength: 0.6, distance: 0.02, invert: true }] },
    links: ['coords.uv > brick.vector', 'brick.color > pbr.baseColor', 'brick.fac > bump.height', 'bump.normal > pbr.normal'],
  },
  { id: 'velvet', en: 'Velvet', it: 'Velluto', pbr: { baseColor: '#4a1030', roughness: 0.9, sheen: 1, sheenColor: '#e58ab0', sheenRoughness: 0.35 } },
  {
    id: 'cotton', en: 'Woven cotton', it: 'Cotone intrecciato',
    pbr: { roughness: 0.95, sheen: 0.4, sheenRoughness: 0.6 },
    nodes: { coords: ['uvMap'], weave: ['checkerTexture', { color1: '#cfd6dd', color2: '#aab4be', scale: 60 }], bump: ['bump', { strength: 0.4, distance: 0.005 }] },
    links: ['coords.uv > weave.vector', 'weave.color > pbr.baseColor', 'weave.fac > bump.height', 'bump.normal > pbr.normal'],
  },
  {
    id: 'leather', en: 'Leather', it: 'Pelle',
    pbr: { baseColor: '#5a3220', roughness: 0.5 },
    nodes: { cells: ['voronoiTexture', { scale: 34, feature: 'distanceToEdge' }], range: ['mapRange', { fromMax: 0.12, interpolation: 'smoothstep' }], bump: ['bump', { strength: 0.5, distance: 0.012 }] },
    links: ['cells.distance > range.value', 'range.result > bump.height', 'bump.normal > pbr.normal'],
  },
  { id: 'neon', en: 'Neon', it: 'Neon', pbr: { baseColor: '#101014', roughness: 0.4, emissionColor: '#35e0ff', emissionStrength: 2.5 } },
  {
    id: 'lava', en: 'Lava', it: 'Lava',
    pbr: { baseColor: '#1a1210', roughness: 0.9, emissionStrength: 3 },
    nodes: { noise: ['noiseTexture', { scale: 3, detail: 7, roughness: 0.6, distortion: 0.8 }], glow: ['colorRamp', { ramp: stops([0.46, '#000000'], [0.52, '#c22300'], [0.62, '#ffb03a']) }], bump: ['bump', { strength: 0.7, distance: 0.05, invert: true }] },
    links: ['noise.fac > glow.fac', 'glow.color > pbr.emissionColor', 'noise.fac > bump.height', 'bump.normal > pbr.normal'],
  },
]

const ref = (text: string): SocketRef => {
  const [node, socket] = text.trim().split('.')
  return { node, socket }
}

function build(recipe: Recipe): MaterialGraph {
  let g = addNode(emptyGraph(), 'materialOutput', [320, 0], 'output').graph
  const add = (id: string, type: string, values: Values = {}) => {
    g = addNode(g, type, [0, 0], id).graph
    for (const [key, value] of Object.entries(values)) g = setValue(g, id, key, value)
  }
  add('pbr', 'pbr', recipe.pbr)
  for (const [id, [type, values]] of Object.entries(recipe.nodes ?? {})) add(id, type, values)
  g = connect(g, ref('pbr.bsdf'), ref('output.surface')).graph
  for (const link of recipe.links ?? []) {
    const [from, to] = link.split('>')
    const made = connect(g, ref(from), ref(to))
    if (made.error) throw new Error(`preset ${recipe.id}: ${link}: ${made.error}`)
    g = made.graph
  }
  // each node a column left of what it feeds
  const depth = (id: string): number => Math.max(0, ...g.links.filter((l) => l.from.node === id).map((l) => depth(l.to.node) + 1))
  const rows = new Map<number, number>()
  for (const id of ['pbr', ...Object.keys(recipe.nodes ?? {})]) {
    const column = depth(id)
    const row = rows.get(column) ?? 0
    rows.set(column, row + 1)
    g = moveNode(g, id, [320 - column * 290, row * 320])
  }
  return g
}

let built: MaterialPreset[] | null = null

export function materialPresets(): readonly MaterialPreset[] {
  return (built ??= RECIPES.map((recipe) => ({ id: recipe.id, name: { en: recipe.en, it: recipe.it }, graph: build(recipe) })))
}

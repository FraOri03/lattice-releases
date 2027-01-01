import { CATALOGUE, NODE_TYPES, nodeDef, type NodeCategory, type NodeType } from '@/lib/studio3d/material'
import type { CurveSet, GraphNode, MaterialGraph, NodeValue, RampStop, Vec3 } from '@/lib/studio3d/material'
import type { MaterialWords } from '../materialWords'
import type { EditorWords } from './editorWords'

/**
 * What the material editor shows, as data (28.16.13): the eight families of
 * the Figma "Forge — Materiali" library, the 46 nodes they list, their
 * colours, and each card's rows — which outputs, which inputs, which settings
 * the frames draw, in their order and at their width.
 *
 * A node of the catalogue the frames do not list (Fresnel, Gamma, Separate
 * HSV…) still opens and edits: it gets its family from its category and a
 * card with every socket, and the search finds it under "More nodes".
 */

export type Family = 'input' | 'texture' | 'vector' | 'color' | 'math' | 'shader' | 'relief' | 'groups'

export const FAMILIES: readonly Family[] = ['input', 'texture', 'vector', 'color', 'math', 'shader', 'relief', 'groups']

/** The family bar's and the icon's colour, from the frames. */
export const FAMILY_COLORS: Record<Family, string> = {
  input: '#a29af8',
  texture: '#e6ab66',
  vector: '#91a5fc',
  color: '#efa2bc',
  math: '#bcc4d2',
  shader: '#70d8ad',
  relief: '#f0989f',
  groups: '#ae9ff1',
}

export const FAMILY_ICONS: Record<Family, string> = {
  input: 'studio3d.mat.input',
  texture: 'studio3d.mat.texture',
  vector: 'studio3d.mat.vector',
  color: 'studio3d.mat.color',
  math: 'studio3d.mat.math',
  shader: 'studio3d.mat.shader',
  relief: 'studio3d.mat.relief',
  groups: 'studio3d.mat.groups',
}

/** A library row: a node of the catalogue, or Node group, which is not built yet. */
export type LibraryEntry = NodeType | 'group'

export const LIBRARY: Record<Family, readonly LibraryEntry[]> = {
  input: ['uvMap', 'textureCoordinate', 'value', 'rgb', 'geometry', 'attribute'],
  texture: ['imageTexture', 'noiseTexture', 'voronoiTexture', 'waveTexture', 'checkerTexture', 'gradientTexture', 'brickTexture', 'triplanarTexture'],
  vector: ['mapping', 'vectorMath', 'separateXyz', 'combineXyz', 'vectorTransform'],
  color: ['colorRamp', 'mixColor', 'hueSaturation', 'rgbCurves', 'invert', 'separateRgb', 'combineRgb'],
  math: ['math', 'mapRange', 'clamp', 'compare', 'rgbToBw'],
  shader: ['pbr', 'glass', 'diffuse', 'metal', 'emission', 'transparent', 'mixShader', 'addShader', 'volume'],
  relief: ['bump', 'normalMap', 'displacement', 'materialOutput'],
  groups: ['group', 'reroute'],
}

/** The library's size: the count the frames print. */
export const LIBRARY_SIZE = FAMILIES.reduce((sum, family) => sum + LIBRARY[family].length, 0)

/** "Nodi comuni": the frames' quick-add list. */
export const COMMON: readonly NodeType[] = ['pbr', 'imageTexture', 'colorRamp', 'noiseTexture', 'normalMap', 'materialOutput']

const LISTED = new Map<string, Family>()
for (const family of FAMILIES) for (const entry of LIBRARY[family]) LISTED.set(entry, family)

const BY_CATEGORY: Record<NodeCategory, Family> = {
  input: 'input',
  texture: 'texture',
  vector: 'vector',
  color: 'color',
  converter: 'math',
  shader: 'shader',
  output: 'relief',
  layout: 'groups',
}

export function familyOf(type: string): Family {
  return LISTED.get(type) ?? BY_CATEGORY[nodeDef(type)?.category ?? 'layout']
}

/** Catalogue nodes the frames do not list, which the search still finds. */
export const MORE: readonly NodeType[] = NODE_TYPES.filter((type) => !LISTED.has(type) && type !== 'frame')

/* ---------------- the cards ---------------- */

/** A settings row: a setting or an input drawn as a field, or one of the frames' read-only rows. */
export type FieldSpec = string | 'static:model' | 'static:portType' | 'ramp' | 'curves:channel' | 'curves:points'

export interface CardLayout {
  width: number
  outputs: readonly string[]
  inputs: readonly string[]
  fields: readonly FieldSpec[]
}

const L = (width: number, outputs: string[], inputs: string[], fields: FieldSpec[] = []): CardLayout => ({ width, outputs, inputs, fields })

/** The frames' cards, row by row. */
const LAYOUTS: Partial<Record<NodeType, CardLayout>> = {
  uvMap: L(168, ['uv'], [], ['map']),
  textureCoordinate: L(212, ['object', 'generated', 'world', 'camera'], []),
  value: L(212, ['value'], [], ['value']),
  rgb: L(212, ['color'], [], ['color']),
  geometry: L(212, ['position', 'normal', 'tangent', 'backfacing'], []),
  attribute: L(212, ['color', 'vector', 'value', 'alpha'], [], ['attributeName']),

  imageTexture: L(206, ['color', 'alpha'], ['vector'], ['image', 'colorSpace']),
  noiseTexture: L(182, ['fac', 'color'], ['vector', 'scale', 'detail'], ['dimensions']),
  voronoiTexture: L(212, ['distance', 'color', 'position'], ['vector', 'scale', 'randomness'], ['feature']),
  waveTexture: L(212, ['color', 'fac'], ['vector', 'scale', 'distortion'], ['waveType']),
  checkerTexture: L(212, ['color', 'fac'], ['vector', 'color1', 'color2', 'scale']),
  gradientTexture: L(212, ['color', 'fac'], ['vector'], ['gradient']),
  brickTexture: L(212, ['color', 'fac'], ['vector', 'color1', 'color2', 'mortar', 'scale']),
  triplanarTexture: L(212, ['color'], ['vector', 'normal', 'blend'], ['image', 'space']),

  mapping: L(182, ['vector'], ['vector'], ['location', 'rotation', 'scale']),
  vectorMath: L(212, ['vector'], ['a', 'b'], ['operation']),
  separateXyz: L(212, ['x', 'y', 'z'], ['vector']),
  combineXyz: L(212, ['vector'], ['x', 'y', 'z']),
  vectorTransform: L(212, ['vector'], ['vector'], ['from', 'to']),

  colorRamp: L(212, ['color', 'alpha'], ['fac'], ['interpolation', 'ramp']),
  mixColor: L(212, ['result'], ['fac', 'a', 'b'], ['blend']),
  hueSaturation: L(212, ['color'], ['color', 'hue', 'saturation', 'value']),
  rgbCurves: L(212, ['color'], ['color', 'fac'], ['curves:channel', 'curves:points']),
  invert: L(212, ['color'], ['color', 'fac']),
  separateRgb: L(212, ['r', 'g', 'b'], ['color']),
  combineRgb: L(212, ['color'], ['r', 'g', 'b']),

  math: L(212, ['value'], ['a', 'b'], ['operation']),
  mapRange: L(212, ['result'], ['value', 'fromMin', 'fromMax', 'toMin', 'toMax'], ['interpolation']),
  clamp: L(212, ['result'], ['value', 'min', 'max']),
  compare: L(212, ['result'], ['a', 'b'], ['operation']),
  rgbToBw: L(212, ['value'], ['color']),

  pbr: L(206, ['bsdf'], ['baseColor', 'metallic', 'roughness', 'ior', 'transmission', 'normal', 'alpha'], ['static:model']),
  glass: L(212, ['shader'], ['tint', 'roughness', 'ior', 'normal']),
  diffuse: L(212, ['shader'], ['baseColor', 'roughness', 'normal']),
  metal: L(212, ['shader'], ['tint', 'roughness', 'anisotropy', 'normal']),
  emission: L(212, ['emission'], ['color', 'strength']),
  transparent: L(212, ['shader'], ['tint']),
  mixShader: L(212, ['shader'], ['fac', 'a', 'b']),
  addShader: L(212, ['shader'], ['a', 'b']),
  volume: L(212, ['volume'], ['color', 'density', 'anisotropy']),

  bump: L(206, ['normal'], ['height', 'strength', 'distance', 'normal']),
  normalMap: L(212, ['normal'], ['color', 'strength'], ['space']),
  displacement: L(212, ['displacement'], ['height', 'midlevel', 'scale', 'normal']),
  materialOutput: L(160, [], ['surface', 'volume', 'displacement']),

  reroute: L(156, ['output'], ['input'], ['static:portType']),
}

/** Settings the card leaves to the inspector: it shows them, the card does not. */
const SETTINGS_ONLY = new Set(['map'])

/** A card's rows: the frames' when the node is one of theirs, every socket otherwise or when the person asks for all. */
export function cardLayout(type: string, all = false): CardLayout {
  const def = nodeDef(type)
  if (!def) return L(212, [], [])
  const designed = LAYOUTS[type as NodeType]
  if (designed && !all) return designed
  const fieldInputs = new Set((designed?.fields ?? []).filter((f) => typeof f === 'string' && def.inputs.some((i) => i.id === f)))
  const extras = designed ? designed.fields.filter((f) => !fieldInputs.has(f) && !def.props.some((p) => p.id === f)) : []
  const props = def.props.filter((p) => !SETTINGS_ONLY.has(p.id) || designed?.fields.includes(p.id)).map((p): FieldSpec => (p.kind === 'ramp' ? 'ramp' : p.kind === 'curves' ? 'curves:points' : p.id))
  return {
    width: designed?.width ?? 212,
    outputs: def.outputs.map((s) => s.id),
    inputs: def.inputs.map((s) => s.id),
    fields: [...new Set<FieldSpec>([...extras.filter((f) => f === 'curves:channel'), ...props, ...extras])],
  }
}

/** The label of a socket or setting on a card: the frames' word for it there, else its name. */
export function socketLabel(type: string, id: string, side: 'in' | 'out' | 'field', words: MaterialWords, editor: EditorWords): string {
  const labels = editor.labels[type as NodeType]
  const sided = side === 'field' ? undefined : labels?.[`${side}.${id}`]
  return sided ?? labels?.[id] ?? words.sockets[id] ?? id
}

export function nodeTitle(node: GraphNode, words: MaterialWords): string {
  return node.label || words.nodes[node.type as NodeType] || node.type
}

export function typeName(type: LibraryEntry, words: MaterialWords, group: string): string {
  return type === 'group' ? group : words.nodes[type]
}

/* ---------------- values as the cards print them ---------------- */

const formats = new Map<string, Intl.NumberFormat>()

function formatter(locale: string, min: number, max: number): Intl.NumberFormat {
  const key = `${locale}|${min}|${max}`
  let format = formats.get(key)
  if (!format) {
    format = new Intl.NumberFormat(locale === 'it' ? 'it-IT' : 'en-GB', { minimumFractionDigits: min, maximumFractionDigits: max })
    formats.set(key, format)
  }
  return format
}

/** "0,50": two decimals, the locale's separator, as the frames print values. */
export function formatNumber(value: number, locale: string): string {
  return formatter(locale, 2, 2).format(Number.isFinite(value) ? value : 0)
}

/** "0 · 0 · 0", "0° · 0° · 0°" for a rotation (stored in radians). */
export function formatVec3(value: Vec3, locale: string, angle = false): string {
  const f = formatter(locale, 0, 2)
  return value.map((v) => (angle ? `${f.format((v * 180) / Math.PI)}°` : f.format(v))).join(' · ')
}

export function formatHex(value: string): string {
  return value.toUpperCase()
}

/** The ramp's stops, at most four on a card. */
export function rampStops(value: NodeValue | undefined): RampStop[] {
  return Array.isArray(value) && value.every((s) => typeof s === 'object' && s !== null && 'position' in s) ? (value as RampStop[]) : []
}

/** "0 → 0 · 1 → 1": the combined curve's points. */
export function curvePoints(value: NodeValue | undefined, locale: string): string {
  const curves = value && typeof value === 'object' && !Array.isArray(value) ? (value as CurveSet) : null
  const f = formatter(locale, 0, 2)
  return curves ? curves.c.map(([x, y]) => `${f.format(x)} → ${f.format(y)}`).join(' · ') : ''
}

/** Whether a catalogue type exists (a stored graph may hold one the library does not list). */
export function isCatalogued(type: string): type is NodeType {
  return Object.prototype.hasOwnProperty.call(CATALOGUE, type)
}

/** Nodes, then links: what the status bar counts. Frames are layout, not nodes of the material. */
export function graphCounts(graph: MaterialGraph): { nodes: number; links: number } {
  return { nodes: Object.values(graph.nodes).filter((n) => n.type !== 'frame').length, links: graph.links.length }
}

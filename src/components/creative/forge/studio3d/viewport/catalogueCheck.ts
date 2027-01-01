import { addNode, CATALOGUE, connect, graphFromPbr, NODE_TYPES, setValue, type MaterialGraph, type NodeType } from '@/lib/studio3d/material'
import { defaultMaterial } from '@/lib/studio3d/model'

/**
 * Graphs that between them use every node of the catalogue, every output of
 * it and every option of its settings: what the compiler's test walks and
 * what the development check compiles on the GPU (`__studio3d.compileCatalogue`).
 */

export const baseGraph = (): MaterialGraph => graphFromPbr(defaultMaterial('m', 'M'))

export function catalogueGraphs(types: readonly NodeType[] = NODE_TYPES): { name: string; graph: MaterialGraph }[] {
  const out: { name: string; graph: MaterialGraph }[] = []
  for (const type of types) {
    if (type === 'frame' || type === 'materialOutput') continue
    const def = CATALOGUE[type]
    const image = def.props.some((prop) => prop.kind === 'asset')
    const fresh = () => {
      const g = addNode(baseGraph(), type, [0, 0], 'it').graph
      return image ? setValue(g, 'it', 'image', 'asset1') : g
    }
    const variants: [string, MaterialGraph][] = [['', fresh()]]
    for (const prop of def.props) {
      if (prop.kind === 'enum') for (const option of prop.options) if (option !== prop.default) variants.push([`${prop.id}=${option}`, setValue(fresh(), 'it', prop.id, option)])
      if (prop.kind === 'bool') variants.push([`${prop.id}=${!prop.default}`, setValue(fresh(), 'it', prop.id, !prop.default)])
    }
    // every feature of the surface that a value switches on
    for (const input of def.inputs) {
      if (input.type !== 'float') continue
      variants.push([`${input.id}~`, setValue(fresh(), 'it', input.id, input.default === 1 ? 0.4 : 1)])
    }
    for (const [variant, graph] of variants) for (const output of def.outputs) {
      const from = { node: 'it', socket: output.id }
      const name = [type, output.id, variant].filter(Boolean).join(' ')
      if (output.type === 'shader') out.push({ name, graph: connect(graph, from, { node: 'output', socket: type === 'volume' ? 'volume' : 'surface' }).graph })
      else if (output.type === 'float') out.push({ name, graph: connect(graph, from, { node: 'pbr', socket: 'roughness' }).graph })
      else {
        const colored = connect(graph, from, { node: 'pbr', socket: 'baseColor' }).graph
        out.push({ name, graph: output.type === 'vector' ? connect(connect(colored, from, { node: 'pbr', socket: 'normal' }).graph, from, { node: 'output', socket: 'displacement' }).graph : colored })
      }
    }
  }
  return out
}

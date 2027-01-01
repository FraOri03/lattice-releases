import { updateObjects } from '../../../object/tree'
import { isBlendMode } from '../../../services/blendModes'
import { nid } from '@/lib/id'
import type { ForgeLayer, ForgeLayerDomain, ForgePayload, ForgeTree, LayerComp, LayerCompState } from './types'

/**
 * Layer comps (28.3): a named set of layer states — visible or not, opacity,
 * fill, blend mode, styles on or off — a person can come back to, and a
 * placement can choose among (28.14: "layer-state or comp selection where
 * meaningful"). The reference editors' third, position, is not a state here:
 * a Forge layer is always in document space (`model/types.ts`).
 *
 * A comp names layers by id and keeps nothing of their pixels. Applying one
 * changes the states of the layers it knows and leaves every other as it is,
 * so a layer added since is not hidden by a comp that never saw it. A layer
 * a comp names and the document no longer has is skipped, and reported.
 */

export function stateOf(layer: ForgeLayer): LayerCompState {
  const d = layer.domain
  return { hidden: layer.flags.hidden, opacity: d.opacity, fill: d.fill, blend: d.blend, styles: !d.styles || d.styles.effects.some((e) => e.enabled) }
}

/** A comp of every layer as it is now. */
export function captureComp(payload: ForgePayload, name: string, comment = '', id: string = nid('comp')): LayerComp {
  const layers: Record<string, LayerCompState> = {}
  for (const layer of Object.values(payload.tree.objects)) layers[layer.id] = stateOf(layer)
  return { id, name, comment, layers }
}

/** The layers that differ from a comp, as the layers they would become: nothing when the document already is the comp. */
export function layersForComp(payload: ForgePayload, comp: LayerComp): { changed: ForgeLayer[]; missing: string[] } {
  const changed: ForgeLayer[] = []
  const missing: string[] = []
  for (const [id, state] of Object.entries(comp.layers)) {
    const layer = payload.tree.objects[id]
    if (!layer) {
      missing.push(id)
      continue
    }
    const now = stateOf(layer)
    if (now.hidden === state.hidden && now.opacity === state.opacity && now.fill === state.fill && now.blend === state.blend && now.styles === state.styles) continue
    const d = layer.domain
    const blend = d.type === 'forge.group' ? (state.blend === 'pass-through' || isBlendMode(state.blend) ? state.blend : d.blend) : isBlendMode(state.blend) ? state.blend : d.blend
    let domain = { ...d, opacity: state.opacity, fill: state.fill, blend } as ForgeLayerDomain
    if (d.styles) domain = { ...domain, styles: { ...d.styles, effects: d.styles.effects.map((e) => ({ ...e, enabled: state.styles })) } } as ForgeLayerDomain
    changed.push({ ...layer, flags: { ...layer.flags, hidden: state.hidden }, domain })
  }
  return { changed, missing }
}

/** The tree with a comp applied. */
export function withComp(payload: ForgePayload, comp: LayerComp): ForgeTree {
  const { changed } = layersForComp(payload, comp)
  return changed.length ? (updateObjects(payload.tree, changed) as ForgeTree) : payload.tree
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const unit = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d)

export function checkComps(raw: unknown): LayerComp[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: LayerComp[] = []
  for (const c of raw) {
    if (!isObj(c) || typeof c.id !== 'string' || !isObj(c.layers)) continue
    const layers: Record<string, LayerCompState> = {}
    for (const [id, s] of Object.entries(c.layers)) {
      if (!isObj(s)) continue
      layers[id] = { hidden: s.hidden === true, opacity: unit(s.opacity, 1), fill: unit(s.fill, 1), blend: typeof s.blend === 'string' ? s.blend : 'normal', styles: s.styles !== false }
    }
    out.push({ id: c.id, name: typeof c.name === 'string' ? c.name.slice(0, 200) : 'Comp', comment: typeof c.comment === 'string' ? c.comment.slice(0, 2000) : '', layers })
  }
  return out.length ? out : undefined
}

import { isClip, type FluxTree } from './types.js'

/** The faces a project's titles are set in. */
export function fontsIn(tree: FluxTree): Set<string> {
  const out = new Set<string>()
  for (const o of Object.values(tree.objects)) if (isClip(o) && o.domain.source.kind === 'graphic' && o.domain.source.graphic.type === 'text') out.add(o.domain.source.graphic.font)
  return out
}

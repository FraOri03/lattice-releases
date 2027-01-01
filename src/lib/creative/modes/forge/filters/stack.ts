import { isBlendMode, type RasterBlendMode } from '../../../services/blendModes'
import type { LayerMask } from '../model/types'
import { registerCoreFilters } from './core'
import { checkParams, filterDefinition, type FilterInstance, type FilterParams, type FilterStack } from './registry'

/**
 * Reading a layer's filter stack back (28.9): every instance checked against
 * its filter's declared parameters. An instance of a filter this build does
 * not know — one a newer build or a plugin added — is kept as it was, and
 * drawn as if it were off, rather than dropped: losing a person's filter
 * because this build is older would be worse than not showing it.
 */

registerCoreFilters()

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export function checkFilterStack(raw: unknown, checkMask: (m: unknown) => LayerMask | null): FilterStack | undefined {
  if (!isObj(raw) || !Array.isArray(raw.items)) return undefined
  const items: FilterInstance[] = raw.items.filter(isObj).map((i, n) => {
    const def = typeof i.filter === 'string' ? filterDefinition(i.filter) : undefined
    const params: FilterParams = def ? checkParams(def, i.params) : isObj(i.params) ? (i.params as FilterParams) : {}
    return {
      id: typeof i.id === 'string' ? i.id : `filter-${n}`,
      filter: typeof i.filter === 'string' ? i.filter : 'unknown',
      params,
      enabled: i.enabled !== false,
      opacity: typeof i.opacity === 'number' && Number.isFinite(i.opacity) ? Math.min(1, Math.max(0, i.opacity)) : 1,
      blend: isBlendMode(i.blend) ? (i.blend as RasterBlendMode) : 'normal',
    }
  })
  return { items, mask: checkMask(raw.mask) }
}

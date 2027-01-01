import { isBlendMode, type RasterBlendMode } from '../../../services/blendModes'
import { checkGradient } from '../../../services/gradientRamp'
import { nid } from '@/lib/id'
import { registerCoreStyles } from './core'
import { checkParams, styleDefinition, type LayerStyles, type StyleEffect } from './registry'

/**
 * Reading a layer's styles back (28.3), and making new ones: every effect
 * checked against its style's declared parameters. An effect of a style this
 * build does not know — a newer build's, or a plugin's — is kept as it was and
 * not drawn, rather than dropped: losing a person's effect because this build
 * is older would be worse than not showing it.
 */

registerCoreStyles()

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export function checkStyles(raw: unknown): LayerStyles | undefined {
  if (!isObj(raw) || !Array.isArray(raw.effects)) return undefined
  const effects: StyleEffect[] = raw.effects.filter(isObj).map((e, n) => {
    const def = typeof e.style === 'string' ? styleDefinition(e.style) : undefined
    const gradient = e.gradient === undefined ? undefined : (checkGradient(e.gradient) ?? undefined)
    return {
      id: typeof e.id === 'string' ? e.id : `effect-${n}`,
      style: typeof e.style === 'string' ? e.style : 'unknown',
      enabled: e.enabled !== false,
      opacity: typeof e.opacity === 'number' && Number.isFinite(e.opacity) ? Math.min(1, Math.max(0, e.opacity)) : (def?.defaultOpacity ?? 1),
      blend: isBlendMode(e.blend) ? (e.blend as RasterBlendMode) : (def?.defaultBlend ?? 'normal'),
      params: def ? checkParams(def, e.params) : isObj(e.params) ? (e.params as StyleEffect['params']) : {},
      ...(gradient ? { gradient } : {}),
    }
  })
  return { effects, maskHidesEffects: raw.maskHidesEffects === true }
}

/** A new effect of a style, with the defaults the style declares. */
export function newEffect(style: string, id: string = nid('fx')): StyleEffect | null {
  const def = styleDefinition(style)
  if (!def) return null
  return { id, style, enabled: true, opacity: def.defaultOpacity, blend: def.defaultBlend, params: checkParams(def, {}) }
}

/** The effects that are on, and that this build knows how to draw. */
export function activeEffects(styles: LayerStyles | undefined): StyleEffect[] {
  return styles ? styles.effects.filter((e) => e.enabled && e.opacity > 0 && !!styleDefinition(e.style)) : []
}

export function hasStyles(styles: LayerStyles | undefined): boolean {
  return activeEffects(styles).length > 0
}

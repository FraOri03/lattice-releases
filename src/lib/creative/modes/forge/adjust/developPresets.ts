import { defaultAdjustment, type Adjustment } from './types'

/**
 * The developing presets Forge comes with (2026-12-31): each a set of the Develop
 * layer's own values, so choosing one is moving its sliders and every one of
 * them can be moved again. A project's own are beside them (`presets.ts`).
 */

export type DevelopAdjustment = Extract<Adjustment, { kind: 'develop' }>

export type DevelopPresetId = 'neutral' | 'warmStudio' | 'softContrast' | 'amberFilm' | 'blackWhite' | 'crisp' | 'coolShade'

const neutral = defaultAdjustment('develop') as DevelopAdjustment
const from = (change: Partial<Omit<DevelopAdjustment, 'kind'>>): DevelopAdjustment => ({ ...neutral, ...change })

export const DEVELOP_PRESETS: readonly { id: DevelopPresetId; adjustment: DevelopAdjustment }[] = [
  { id: 'neutral', adjustment: neutral },
  { id: 'warmStudio', adjustment: from({ exposure: 0.1, contrast: 8, highlights: -22, shadows: 14, temperature: 16, tint: 3, vibrance: 10 }) },
  { id: 'softContrast', adjustment: from({ contrast: -18, highlights: -28, shadows: 24, whites: -8, blacks: 14, vibrance: 6 }) },
  { id: 'amberFilm', adjustment: from({ contrast: 12, highlights: -30, shadows: 10, whites: -12, blacks: 18, temperature: 26, tint: 6, vibrance: 8, saturation: -14 }) },
  { id: 'blackWhite', adjustment: from({ contrast: 18, highlights: -12, shadows: 8, whites: 10, blacks: -12, saturation: -100 }) },
  { id: 'crisp', adjustment: from({ exposure: 0.15, contrast: 20, highlights: -16, shadows: 12, whites: 14, blacks: -14, vibrance: 22 }) },
  { id: 'coolShade', adjustment: from({ contrast: 6, highlights: -18, shadows: 16, temperature: -20, tint: -4, vibrance: 6 }) },
]

/** A preset at a strength, 0..1: every value that far from doing nothing. */
export function atStrength(preset: DevelopAdjustment, strength: number): DevelopAdjustment {
  const k = Math.min(1, Math.max(0, strength))
  const out = { ...preset } as Record<string, number | string>
  for (const [key, value] of Object.entries(preset)) if (typeof value === 'number') out[key] = key === 'exposure' ? Math.round(value * k * 100) / 100 : Math.round(value * k) || 0
  return out as unknown as DevelopAdjustment
}

/** The strength a layer's values are a preset at, or null when they are not that preset's. */
export function strengthOf(preset: DevelopAdjustment, value: DevelopAdjustment): number | null {
  for (let s = 100; s >= 0; s--) {
    const at = atStrength(preset, s / 100)
    if (Object.keys(at).every((k) => Object.is(at[k as keyof DevelopAdjustment], value[k as keyof DevelopAdjustment]) || Math.abs(Number(at[k as keyof DevelopAdjustment]) - Number(value[k as keyof DevelopAdjustment])) < 1e-9)) return s
  }
  return null
}

import { nid } from '../../../../id.js'
import { srgb, type CreativeColor } from '../../../services/color.js'

/** The plainest appearance there is, for whoever writes a drawing with an editor or without (26.21): `appearance.ts` has the rest. Shared with the server. */

export const DEFAULT_STROKE = {
  width: 1,
  align: 'center',
  cap: 'butt',
  join: 'miter',
  miterLimit: 10,
  dash: [] as number[],
  dashOffset: 0,
}

const item = (kind: 'fill' | 'stroke', color: CreativeColor | null, more: object) => ({
  id: nid('app'),
  kind,
  paint: color ? { type: 'solid' as const, color } : { type: 'none' as const },
  ...more,
  opacity: 1,
  blend: 'normal' as const,
  visible: true,
})

/** A fill under a stroke, which is what people expect. */
export function plainAppearance(
  fill: CreativeColor | null = srgb(1, 1, 1),
  stroke: CreativeColor | null = srgb(0, 0, 0),
  strokeProps: Partial<Omit<typeof DEFAULT_STROKE, 'dash'>> & { dash?: readonly number[] } = {},
) {
  return {
    items: [item('fill', fill, {}), item('stroke', stroke, { stroke: { ...DEFAULT_STROKE, ...strokeProps, dash: [...(strokeProps.dash ?? DEFAULT_STROKE.dash)] } })],
    opacity: 1,
    blend: 'normal' as const,
  }
}

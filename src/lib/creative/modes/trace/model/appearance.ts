import { nid } from '@/lib/id'
import { srgb, type CreativeColor } from '../../../services/color'
import { linearGradient, type Gradient } from '../../../services/gradients'
import { cornerTangents, segmentCount, type PathGeometry } from '../geometry/path'
import type {
  Appearance,
  AppearanceItem,
  FillItem,
  GradientPaint,
  Paint,
  PatternPaint,
  StrokeItem,
  StrokeProps,
  WidthPoint,
} from './types'

/**
 * Appearance factories and readers (26.1).
 *
 * The appearance is a stack (see `types.ts`); these are the helpers that build
 * the common one- and two-item forms and answer the questions the renderer,
 * the hit test and the bounds code all ask — "does this paint anything", "how
 * far does its stroke reach" — in one place, so the three cannot disagree.
 */

export const DEFAULT_STROKE: StrokeProps = {
  width: 1,
  align: 'center',
  cap: 'butt',
  join: 'miter',
  miterLimit: 10,
  dash: [],
  dashOffset: 0,
}

export function solid(color: CreativeColor): Paint {
  return { type: 'solid', color }
}

export const NONE: Paint = { type: 'none' }

/**
 * A new gradient (26.5): from `from` to `to` across the object, left to right,
 * mixing in the space every environment's new gradients use.
 */
export function gradientPaint(from: CreativeColor, to: CreativeColor, kind: Gradient['kind'] = 'linear'): GradientPaint {
  const gradient: Gradient = {
    ...linearGradient([
      { offset: 0, color: from },
      { offset: 1, color: to },
    ]),
    kind,
  }
  if (kind === 'freeform') {
    gradient.points = [
      { x: 0.2, y: 0.2, color: from },
      { x: 0.8, y: 0.8, color: to },
    ]
  }
  return kind === 'radial' || kind === 'angular'
    ? { type: 'gradient', gradient, origin: { x: 0.5, y: 0.5 }, end: { x: 1, y: 0.5 } }
    : { type: 'gradient', gradient, origin: { x: 0, y: 0.5 }, end: { x: 1, y: 0.5 } }
}

export function patternPaint(patternId: string): PatternPaint {
  return { type: 'pattern', patternId, transform: [1, 0, 0, 1, 0, 0] }
}

/** The width profiles the inspector offers (26.5). Any list of points is valid; these are named. */
export type ProfileId = 'uniform' | 'taper-start' | 'taper-end' | 'taper-both' | 'bulge'

export const PROFILES: Record<ProfileId, WidthPoint[]> = {
  uniform: [],
  'taper-start': [
    { at: 0, width: 0 },
    { at: 1, width: 1 },
  ],
  'taper-end': [
    { at: 0, width: 1 },
    { at: 1, width: 0 },
  ],
  'taper-both': [
    { at: 0, width: 0 },
    { at: 0.5, width: 1 },
    { at: 1, width: 0 },
  ],
  bulge: [
    { at: 0, width: 0.5 },
    { at: 0.5, width: 1.5 },
    { at: 1, width: 0.5 },
  ],
}

/** Which named profile a stroke has, or null for a list of points no name describes. */
export function profileId(stroke: Pick<StrokeProps, 'profile'>): ProfileId | null {
  const points = stroke.profile ?? []
  for (const [id, preset] of Object.entries(PROFILES) as [ProfileId, WidthPoint[]][]) {
    if (preset.length === points.length && preset.every((p, i) => p.at === points[i].at && p.width === points[i].width)) return id
  }
  return null
}

/** The widest a stroke gets along its length, as a multiple of its width. */
export function profileMax(stroke: Pick<StrokeProps, 'profile'>): number {
  return stroke.profile?.length ? Math.max(0, ...stroke.profile.map((p) => p.width)) : 1
}

export function fillItem(paint: Paint, extra: Partial<FillItem> = {}): FillItem {
  return {
    id: extra.id ?? nid('app'),
    kind: 'fill',
    paint,
    opacity: extra.opacity ?? 1,
    blend: extra.blend ?? 'normal',
    visible: extra.visible ?? true,
  }
}

export function strokeItem(
  paint: Paint,
  stroke: Partial<StrokeProps> = {},
  extra: Partial<StrokeItem> = {},
): StrokeItem {
  return {
    id: extra.id ?? nid('app'),
    kind: 'stroke',
    paint,
    stroke: { ...DEFAULT_STROKE, ...stroke, dash: [...(stroke.dash ?? DEFAULT_STROKE.dash)] },
    opacity: extra.opacity ?? 1,
    blend: extra.blend ?? 'normal',
    visible: extra.visible ?? true,
  }
}

/** The appearance a new path gets: a fill under a stroke, which is what people expect. */
export function basicAppearance(
  fill: CreativeColor | null = srgb(1, 1, 1),
  stroke: CreativeColor | null = srgb(0, 0, 0),
  strokeProps: Partial<StrokeProps> = {},
): Appearance {
  const items: AppearanceItem[] = []
  items.push(fillItem(fill ? solid(fill) : NONE))
  items.push(strokeItem(stroke ? solid(stroke) : NONE, strokeProps))
  return { items, opacity: 1, blend: 'normal' }
}

/** Does this item put any paint on the canvas? */
export function paints(item: AppearanceItem): boolean {
  if (!item.visible || item.opacity <= 0) return false
  if (item.paint.type === 'none') return false
  if (item.kind === 'stroke' && !(item.stroke.width > 0)) return false
  return true
}

export function visibleFills(appearance: Appearance): FillItem[] {
  return appearance.items.filter((i): i is FillItem => i.kind === 'fill' && paints(i))
}

export function visibleStrokes(appearance: Appearance): StrokeItem[] {
  return appearance.items.filter((i): i is StrokeItem => i.kind === 'stroke' && paints(i))
}

/**
 * The furthest a stroke can reach beyond its path, as a conservative bound.
 * Used for culling and damage, where being slightly too large costs a little
 * fill and being too small leaves a smear. The exact visual bounds come from
 * the tessellated stroke, where the question is worth that cost.
 */
export function strokeReach(stroke: StrokeProps): number {
  const hw = (stroke.align === 'center' ? stroke.width / 2 : stroke.align === 'outside' ? stroke.width : 0) * profileMax(stroke)
  const miter = stroke.join === 'miter' ? Math.max(1, stroke.miterLimit) : 1
  const cap = stroke.cap === 'square' ? Math.SQRT2 : 1
  return hw * Math.max(miter, cap)
}

export function appearanceReach(appearance: Appearance): number {
  let reach = 0
  for (const s of visibleStrokes(appearance)) reach = Math.max(reach, strokeReach(s.stroke))
  return reach
}

/**
 * How far a stroke reaches beyond *this* geometry — tighter than
 * {@link strokeReach}, which has to assume the sharpest corner there could be.
 *
 * A miter join only reaches `miterLimit × half-width` at a needle-sharp corner;
 * at the right angles most artwork is made of it reaches `√2 ×`. Measuring the
 * actual corners is what keeps a 1 px stroke with the default limit of 10 from
 * giving every rectangle a culling box five pixels too big in every direction
 * — which, on a dense map, is every neighbour counted as overlapping.
 */
/** The two tangents at a corner, written by `cornerTangents`: one buffer, reused. */
const CORNER = new Float64Array(4)

export function geometryStrokeReach(geometry: PathGeometry, stroke: StrokeProps): number {
  const hw = (stroke.align === 'center' ? stroke.width / 2 : stroke.align === 'outside' ? stroke.width : 0) * profileMax(stroke)
  if (hw <= 0) return 0
  let ratio = 1
  if (stroke.cap === 'square') {
    if (geometry.subpaths.some((sp) => !sp.closed)) ratio = Math.SQRT2
  }
  if (stroke.join === 'miter') {
    for (const sp of geometry.subpaths) {
      const count = segmentCount(sp)
      if (count < 1) continue
      const last = sp.closed ? count : count - 1
      for (let i = 0; i < last; i++) {
        // the corner at the anchor segment `i` ends on, without making either segment (26.14)
        cornerTangents(sp, i, CORNER)
        const cos = CORNER[0] * CORNER[2] + CORNER[1] * CORNER[3]
        if (cos > 1 - 1e-9) continue // smooth: no corner, no miter
        // miter length / half-width = 1 / cos(turn / 2)
        const cosHalf = Math.sqrt(Math.max(0, (1 + cos) / 2))
        const miter = cosHalf > 1e-9 ? 1 / cosHalf : Infinity
        ratio = Math.max(ratio, miter <= stroke.miterLimit ? miter : 1)
      }
    }
  }
  return hw * ratio
}

/** The reach of every visible stroke of an appearance over `geometry`. */
export function appearanceReachFor(appearance: Appearance, geometry: PathGeometry): number {
  let reach = 0
  for (const s of visibleStrokes(appearance)) reach = Math.max(reach, geometryStrokeReach(geometry, s.stroke))
  return reach
}

export function isValidAppearance(value: unknown): value is Appearance {
  if (!value || typeof value !== 'object') return false
  const a = value as Partial<Appearance>
  // effects are additive: an effect type from a newer build is carried, not refused
  const effectsOk = (e: unknown) => e === undefined || (Array.isArray(e) && e.every((x) => !!x && typeof x === 'object' && typeof (x as { type?: unknown }).type === 'string'))
  return (
    Array.isArray(a.items) &&
    typeof a.opacity === 'number' &&
    typeof a.blend === 'string' &&
    effectsOk(a.effects) &&
    a.items.every(
      (i) =>
        !!i &&
        typeof i === 'object' &&
        (i.kind === 'fill' || (i.kind === 'stroke' && !!i.stroke && typeof i.stroke.width === 'number')) &&
        !!i.paint &&
        typeof i.paint === 'object',
    )
  )
}

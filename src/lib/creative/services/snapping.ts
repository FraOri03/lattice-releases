/**
 * The snapping engine (25.5) — **shared engine, per-mode candidate providers**.
 *
 * The second of the four deliberately specialised services, and the reasoning
 * is the same shape as export's: snapping to Bézier anchors, to a pixel grid,
 * to a baseline grid and to timeline frames are four different problems. What
 * they share is everything *except* where the candidates come from — the
 * collection, the priority, the tolerance, the tie-break and the indicator are
 * one engine, and each environment contributes providers.
 *
 * ## Priority is what makes snapping feel intelligent
 *
 * With three candidates within tolerance, which one wins decides whether the
 * feature helps or fights. The order here — an explicit guide beats another
 * object's edge, which beats a grid line — encodes the same rule every mature
 * tool converges on: a thing a person *placed* outranks a thing the document
 * merely *has*.
 *
 * ## Tolerance is in screen pixels, not document units
 *
 * Snapping is an aiming aid for a pointer, so its tolerance belongs to the
 * pointer. In document units, a snap that is comfortable at 100% is unusable
 * at 800% and invisible at 10%.
 */

export type SnapAxis = 'x' | 'y'

/** Where a candidate came from. Also its priority — lower wins. */
export type SnapKind = 'guide' | 'bounds' | 'centre' | 'spacing' | 'grid' | 'domain'

const PRIORITY: Record<SnapKind, number> = {
  guide: 0,
  bounds: 1,
  centre: 2,
  /** Equal spacing with neighbours (26.10's smart guides): placed things, measured. */
  spacing: 3,
  grid: 4,
  /** Whatever the environment's own provider contributes, e.g. a frame boundary. */
  domain: 5,
}

/** A kind's priority — lower wins — for code that ranks candidates across axes the engine does not see. */
export function snapPriority(kind: SnapKind): number {
  return PRIORITY[kind]
}

export interface SnapCandidate {
  axis: SnapAxis
  /** Document-space coordinate to snap to. */
  at: number
  kind: SnapKind
  /** Ids the indicator should highlight, so the user sees *what* it snapped to. */
  sourceIds?: readonly string[]
  /** i18n key describing the candidate, for the non-visual affordance. */
  labelKey?: string
  /** A length the candidate stands for — the gap an equal-spacing snap keeps — for the readout. */
  measure?: number
}

export interface SnapContext {
  /** Current zoom, to convert the pixel tolerance into document units. */
  scale: number
  /** Tolerance in *screen* pixels. */
  tolerancePx: number
  /** The object ids being moved, so they cannot snap to themselves. */
  movingIds: readonly string[]
  /** The part of the document in view: a provider offers what can be seen, not the whole document. */
  view?: { x: number; y: number; width: number; height: number }
}

export type SnapProvider = (ctx: SnapContext) => readonly SnapCandidate[]

class SnapEngine {
  private readonly providers = new Map<string, { modeId: string | null; provider: SnapProvider }>()

  register(id: string, provider: SnapProvider, modeId: string | null = null): void {
    if (this.providers.has(id)) throw new Error(`snap provider already registered: ${id}`)
    this.providers.set(id, { modeId, provider })
  }

  has(id: string): boolean {
    return this.providers.has(id)
  }

  unregister(id: string): void {
    this.providers.delete(id)
  }

  reset(): void {
    this.providers.clear()
  }

  /** Candidates from the shared providers plus the active environment's own. */
  collect(ctx: SnapContext, modeId: string | null): SnapCandidate[] {
    const out: SnapCandidate[] = []
    for (const { modeId: owner, provider } of this.providers.values()) {
      if (owner === null || owner === modeId) out.push(...provider(ctx))
    }
    return out
  }
}

export const snapEngine = new SnapEngine()

export interface SnapResult {
  /** The adjusted coordinate, or the input when nothing was within tolerance. */
  value: number
  candidate: SnapCandidate | null
  /** Distance moved, in document units. Zero when nothing snapped. */
  delta: number
}

/**
 * Snap one coordinate on one axis.
 *
 * Ties break by priority, then by distance, then by the candidate's own order —
 * deterministic all the way down, because a snap that picks differently on two
 * runs with the same input is a snap nobody can predict.
 */
export function snap(
  value: number,
  axis: SnapAxis,
  candidates: readonly SnapCandidate[],
  ctx: SnapContext,
): SnapResult {
  const toleranceDoc = ctx.tolerancePx / Math.max(ctx.scale, 1e-6)
  let best: SnapCandidate | null = null
  let bestDistance = Infinity
  for (const candidate of candidates) {
    if (candidate.axis !== axis) continue
    const distance = Math.abs(candidate.at - value)
    if (distance > toleranceDoc) continue
    if (best === null) {
      best = candidate
      bestDistance = distance
      continue
    }
    const betterPriority = PRIORITY[candidate.kind] < PRIORITY[best.kind]
    const samePriority = PRIORITY[candidate.kind] === PRIORITY[best.kind]
    if (betterPriority || (samePriority && distance < bestDistance - 1e-9)) {
      best = candidate
      bestDistance = distance
    }
  }
  return best
    ? { value: best.at, candidate: best, delta: best.at - value }
    : { value, candidate: null, delta: 0 }
}

/** Snap a point on both axes independently, as every direct-manipulation tool does. */
export function snapPoint(
  point: { x: number; y: number },
  candidates: readonly SnapCandidate[],
  ctx: SnapContext,
): { x: SnapResult; y: SnapResult } {
  return {
    x: snap(point.x, 'x', candidates, ctx),
    y: snap(point.y, 'y', candidates, ctx),
  }
}

/**
 * The shared candidate providers every environment gets: explicit guides, and
 * a grid. Object bounds are shared in *shape* but not in *source*, so they
 * arrive through a provider the environment registers with its own geometry.
 */
export function guideProvider(
  guides: () => readonly { axis: SnapAxis; at: number; id: string }[],
): SnapProvider {
  return () =>
    guides().map((g) => ({
      axis: g.axis,
      at: g.at,
      kind: 'guide' as const,
      sourceIds: [g.id],
      labelKey: 'creative.panel.align',
    }))
}

export function gridProvider(step: () => number, extent: () => number): SnapProvider {
  return () => {
    const size = step()
    if (size <= 0) return []
    const lines: SnapCandidate[] = []
    const limit = Math.max(0, extent())
    for (let at = 0; at <= limit; at += size) {
      lines.push({ axis: 'x', at, kind: 'grid' })
      lines.push({ axis: 'y', at, kind: 'grid' })
    }
    return lines
  }
}

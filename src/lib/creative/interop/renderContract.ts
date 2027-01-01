import type { Rect } from '../object/bounds'
import type { ProfileRef } from '../services/colorManagement'
import type { RenderingIntent } from '../services/icc'
import type { Ink } from '../services/separations'

/**
 * The render contract (25.6) — how one environment shows another's content
 * without importing its engine.
 *
 * This is the piece that makes cross-environment placement possible at all. A
 * layout environment showing a live drawing must not statically depend on the
 * drawing environment, or the two chunks become one chunk, the lazy-loading
 * that 25.7 requires collapses, and every environment ships in the first load.
 *
 * So a placement never calls into a source engine. It asks a **provider**,
 * registered by whichever environment owns that document kind, for a
 * rasterisation or a display list at a given resolution and time. The
 * dependency runs through the registry, at runtime, in one direction.
 *
 * ```
 *   placing document ──▶ renderContract ──▶ provider (registered by the owner)
 *          │                                        │
 *          └──────────── no static import ──────────┘
 * ```
 *
 * `noCrossEngineImports.test.ts` asserts the negative.
 *
 * ## Stale but visible
 *
 * Rendering a linked source can be expensive. The policy, settled here: a
 * placement that is re-rendering keeps showing its **last good render**, marked
 * as stale. A page that goes blank while a link re-renders is worse than a page
 * showing a slightly out-of-date preview — and it is worse in the specific way
 * that matters, because it makes the document look broken while it is working.
 */

/**
 * What the placing document is in (26.11), so the source can render into it
 * — and say what that took. A CMYK destination asks for **separations**: its
 * own process plates, and every spot ink as a plate of its own, so an ink
 * placed is an ink printed, never a process build of it.
 */
export interface RenderColor {
  mode: 'rgb' | 'cmyk' | 'gray'
  /** The destination's CMYK profile, by digest. */
  profile?: ProfileRef | null
  /** How the source's colours that must change space do. */
  intent?: RenderingIntent
}

export interface RenderRequest {
  documentId: string
  /** Device pixels per document unit. A placement asks for what it will show. */
  resolution: number
  /** The region wanted, in the source's document space. */
  region?: Rect
  /** Time, in ms, for a source whose content varies with it. */
  timeMs?: number
  signal?: AbortSignal
  /** The destination's colour (26.11). Absent: the screen's, sRGB. */
  color?: RenderColor
  /** One of the source's own views, by id (29.9): a page of it, a state it was saved in. Absent: all of it, as it stands. */
  view?: string | null
  /** Only these of its layers (29.9), by id; what is hidden in the source stays hidden. Absent: every layer. */
  layers?: readonly string[] | null
  /** Things of the view, by their ids (28.18): these alone, on nothing; or everything but these. Asked of a source that names its elements. */
  only?: readonly string[] | null
  without?: readonly string[] | null
  /** The paper of a page left out (28.18): what is drawn white is there, what is bare is not. */
  clear?: boolean
  /**
   * What the placing document would rather have (29.9). `pdf` is asked for by
   * print: artwork that is lines stays lines, and a spot ink stays an ink. A
   * source with nothing to say in it answers with a raster.
   */
  format?: 'raster' | 'pdf'
}

/** A part of a source that can be placed on its own (29.9). */
export interface SourceView {
  id: string
  name: string
  /** A page of it; a state its layers were saved in; a symbol it defines. */
  kind: 'page' | 'state' | 'symbol'
  /** In the source's document space. */
  bounds: Rect
  /** Changes when what this view shows does, and not when the rest of the document does (28.18). Absent: the document's own time is all there is to go by. */
  stamp?: string
}

/** A thing on one of a source's views, to be taken by itself (28.18): asked for as a view, by its id. */
export interface SourceElement extends Omit<SourceView, 'kind'> {
  /** The view it is on. */
  on: string
  /** It is not printed: it says where a finish goes, a varnish or a foil, by this name. */
  finishing?: string
}

/** What a source has to offer a placement, before it is drawn (29.9). */
export interface SourceDescription {
  title: string
  modifiedAt: number
  /** All of it, in its document space. */
  bounds: Rect
  /** Points to one of its document units: how large it is placed. */
  points: number
  /** Made of lines: as sharp as it is asked to be. */
  vector: boolean
  views: readonly SourceView[]
  elements?: readonly SourceElement[]
  layers: readonly { id: string; name: string; hidden: boolean }[]
  /** The spot inks it prints with. */
  spots: readonly string[]
}

/**
 * What a document keeps outside its payload, for whoever makes a copy of one
 * (30.11): the pixels of a picture, stored by the document's id. A kind that keeps
 * nothing outside has none.
 */
export interface SourceBelongings {
  copy(fromId: string, toId: string): Promise<void>
  discard(id: string): Promise<void>
}

export type SourceDescriber = (documentId: string) => Promise<SourceDescription | null>

/** What a provider can hand back. Both are opaque to the placing environment. */
export type RenderOutput =
  /** Pixels. Anything can composite these. */
  | { kind: 'raster'; bitmap: ImageBitmap | Blob; width: number; height: number }
  /**
   * A resolution-independent display list. The placing environment draws it
   * with its own renderer, which is what keeps a placed drawing sharp at
   * every zoom instead of being a picture of itself.
   */
  | { kind: 'display-list'; commands: readonly unknown[]; bounds: Rect }
  /**
   * The plates a press prints (26.11): one field of ink amounts per ink,
   * process then spot — what a CMYK destination composes its own plates from.
   */
  | { kind: 'separations'; width: number; height: number; inks: readonly Ink[]; planes: readonly Float32Array[] }
  /** A one-page PDF of it (29.9), for a placing document that writes one: `width` and `height` are its trim, in points. */
  | { kind: 'pdf'; bytes: Uint8Array; width: number; height: number }

/** One conversion a render made, in words a placement shows: never silent (25.6). */
export interface ColorConversionNotice {
  /** What the colours were in, and what they became: profile or space names. */
  from: string
  to: string
  intent: RenderingIntent | null
  /** Distinct colours it touched. */
  count: number
  /** Numbers kept rather than converted — CMYK placed into CMYK, as print workflows keep them. */
  kept?: boolean
  /** Converted without the profile the conversion needed: a stated approximation. */
  approximate?: boolean
}

/** What a render's colour is, and what it took to make it so (26.11). */
export interface ColorStatement {
  space: 'srgb' | 'separations'
  conversions: readonly ColorConversionNotice[]
  /** The spot inks kept as inks. */
  spots: readonly string[]
}

export interface RenderResult {
  output: RenderOutput
  /** The source's modification time at the moment it was rendered. */
  renderedFrom: number
  /** The colour of the output, and every conversion made for it (26.11). */
  color?: ColorStatement
  /**
   * What the source is in itself (28.14), for a placement that must say how far it
   * may be enlarged before it is soft: a raster's pixels and the resolution its
   * author meant for it. The output may be smaller than this — a placement shown
   * small asks for less — and is never larger: pixels beyond the source's own are
   * invented ones. Absent for a source with no native size, a drawing.
   */
  native?: { width: number; height: number; ppi: number }
}

export type RenderProvider = (request: RenderRequest) => Promise<RenderResult>

export type RenderState =
  | { state: 'empty' }
  | { state: 'rendering'; last?: RenderResult }
  | { state: 'ready'; result: RenderResult }
  | { state: 'stale'; result: RenderResult }
  | { state: 'missing' }
  | { state: 'forbidden' }

class RenderContract {
  private readonly providers = new Map<string, RenderProvider>()
  private readonly describers = new Map<string, SourceDescriber>()
  private readonly keepers = new Map<string, SourceBelongings>()

  /** An environment registers a provider for each document kind it owns. */
  register(documentKind: string, provider: RenderProvider, describe?: SourceDescriber, belongings?: SourceBelongings): void {
    if (this.providers.has(documentKind)) {
      throw new Error(`a render provider is already registered for ${documentKind}`)
    }
    this.providers.set(documentKind, provider)
    if (describe) this.describers.set(documentKind, describe)
    if (belongings) this.keepers.set(documentKind, belongings)
  }

  reset(): void {
    this.providers.clear()
    this.describers.clear()
    this.keepers.clear()
  }

  has(documentKind: string): boolean {
    return this.providers.has(documentKind)
  }

  /**
   * Render a source. Returns `null` when nothing owns that kind — which is the
   * ordinary state during phases 26 to 30, when a document kind may be
   * registered before its engine exists.
   */
  async render(documentKind: string, request: RenderRequest): Promise<RenderResult | null> {
    const provider = this.providers.get(documentKind)
    if (!provider) return null
    return provider(request)
  }

  belongings(documentKind: string): SourceBelongings | null {
    return this.keepers.get(documentKind) ?? null
  }

  /** What a source has to place (29.9), or null when nothing owns its kind, or it is not here. */
  async describe(documentKind: string, documentId: string): Promise<SourceDescription | null> {
    return (await this.describers.get(documentKind)?.(documentId)) ?? null
  }
}

export const renderContract = new RenderContract()

/**
 * The cache a placement keeps.
 *
 * Keyed by document, resolution bucket and time, because a placement at 100%
 * and the same placement at 800% are different renders and sharing one entry
 * between them is how a zoomed-in link becomes a blurry rectangle. Resolution
 * is bucketed to powers of two so that a slow zoom does not evict the cache on
 * every frame.
 */
export function renderCacheKey(request: RenderRequest): string {
  const bucket = Math.pow(2, Math.ceil(Math.log2(Math.max(request.resolution, 1e-6))))
  const time = request.timeMs === undefined ? '' : `@${Math.round(request.timeMs)}`
  // a view of a source, or some of its layers, is a picture of its own
  const part = request.view || request.layers ? `/${request.view ?? ''}/${request.layers?.join(',') ?? '*'}` : ''
  return `${request.documentId}${part}#${bucket}${time}`
}

/**
 * The state a placement should show, given what it has and what it knows about
 * the source. This is where "stale but visible" is actually implemented, and
 * it is one function so all four environments do it identically.
 */
export function placementState(input: {
  cached: RenderResult | undefined
  rendering: boolean
  exists: boolean
  readable: boolean
  sourceModifiedAt: number
}): RenderState {
  if (!input.exists) return { state: 'missing' }
  if (!input.readable) return { state: 'forbidden' }
  if (input.rendering) return input.cached ? { state: 'rendering', last: input.cached } : { state: 'rendering' }
  if (!input.cached) return { state: 'empty' }
  return input.cached.renderedFrom < input.sourceModifiedAt
    ? { state: 'stale', result: input.cached }
    : { state: 'ready', result: input.cached }
}

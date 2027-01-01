import type { Rect } from '../../../object/bounds'
import { fontsEpoch } from '../model/text'
import { rectGeometry } from '../geometry/path'
import { sortedArtboards } from '../model/document'
import type { SceneIndex } from '../model/scene'
import type { TracePayload } from '../model/types'
import type { Palette } from '../../../services/swatches'
import { iccProfiles } from '../../../services/colorManagement'
import { creativeImages } from '../../../services/images'
import { compileScene, type DisplayNode, type DrawOp, type RGBA } from './displayList'

/**
 * Assembling what one frame draws (26.1): the compiled scene, memoised per
 * document value, and the artboards' paper under it.
 *
 * Compilation is per *revision*, not per frame. The display list does not
 * depend on the camera — the renderer culls it against the view — so a pan or
 * a zoom over an unchanged document re-uses the list it already has, and only
 * an edit pays for a walk of the tree.
 */

const COMPILED = new WeakMap<TracePayload, { palette: Palette | undefined; isolate: string | null; epoch: number; profiles: number; images: number; nodes: DisplayNode[] }>()

/**
 * The compiled scene, memoised per document value *and* palette (26.5): a
 * swatch edited in the project palette changes what a global swatch paints
 * without changing the document, so the palette is part of the key. The list
 * itself is what the renderer's content key compares, so a new list is a
 * repaint and the same list is a cached pan. A colour profile arriving is
 * part of the key too (26.11): CMYK repaints through it — and so are a placed
 * image's pixels arriving (26.12), which replace its placeholder.
 */
export function compiledScene(
  payload: TracePayload,
  scene: SceneIndex,
  paint: { palette?: Palette; documentId?: string | null; isolate?: string | null } = {},
): DisplayNode[] {
  const isolate = paint.isolate ?? null
  const epoch = fontsEpoch()
  const profiles = iccProfiles.version
  const images = creativeImages.epoch
  const cached = COMPILED.get(payload)
  if (cached && cached.palette === paint.palette && cached.isolate === isolate && cached.epoch === epoch && cached.profiles === profiles && cached.images === images) return cached.nodes
  const nodes = compileScene(payload, scene, { palette: paint.palette, documentId: paint.documentId, isolate })
  COMPILED.set(payload, { palette: paint.palette, isolate, epoch, profiles, images, nodes })
  return nodes
}

/** The drawing as a render frame takes it (26.14). See {@link frameContent}. */
export interface FrameContent {
  /** What a cached view drawn from this content was drawn from. */
  key: string
  /** The whole display list — compiled on first use, and memoised as `compiledScene` is. */
  nodes: () => readonly DisplayNode[]
  /** The display list of what meets `rect` only: one changed place, redrawn. */
  nodesIn: (rect: Rect) => readonly DisplayNode[]
  /** Where the drawing may look different since the content `key` — or `null` when that is not known. */
  changesSince: (key: unknown) => readonly Rect[] | null
}

const LOOK = new WeakMap<object, number>()
let looks = 0
const lookOf = (o: object | null | undefined): number => {
  if (!o) return 0
  let id = LOOK.get(o)
  if (!id) LOOK.set(o, (id = ++looks))
  return id
}

/**
 * The drawing, for one frame (26.14). Its key is two parts: everything the
 * display list depends on that is not the tree — palette, isolation, fonts,
 * profiles, images, the document's patterns, settings and artboards — and the
 * scene index's revision. While the first part holds, the second says what
 * changed since a view was drawn: the scene index revisited an edit in place
 * and kept the boxes it moved, so the renderer can redraw those places and
 * compile only what meets them — at the 25.7 target, a dragged path costs its
 * own box, not twenty thousand paths compiled and drawn again.
 */
export function frameContent(
  payload: TracePayload,
  scene: SceneIndex,
  paint: { palette?: Palette; documentId?: string | null; isolate?: string | null } = {},
): FrameContent {
  const look = [
    lookOf(paint.palette),
    paint.documentId ?? '',
    paint.isolate ?? '',
    fontsEpoch(),
    iccProfiles.version,
    creativeImages.epoch,
    lookOf(payload.patterns),
    lookOf(payload.settings),
    lookOf(payload.artboards),
  ].join(':')
  return {
    key: `${look}#${scene.serial}`,
    nodes: () => compiledScene(payload, scene, paint),
    nodesIn: (rect) => compileScene(payload, scene, { palette: paint.palette, documentId: paint.documentId, isolate: paint.isolate ?? null, cull: rect }),
    changesSince: (key) => {
      if (typeof key !== 'string') return null
      const at = key.lastIndexOf('#')
      if (at < 0 || key.slice(0, at) !== look) return null
      return scene.changedSince(Number(key.slice(at + 1)))
    },
  }
}

export const PAPER: RGBA = { r: 1, g: 1, b: 1, a: 1 }

const UNDERLAY = new WeakMap<TracePayload['artboards'], DrawOp[]>()

/** The artboards as white paper, painted before any artwork. */
export function artboardUnderlay(payload: TracePayload): DrawOp[] {
  let ops = UNDERLAY.get(payload.artboards)
  if (!ops) {
    ops = sortedArtboards(payload.artboards).map((a) => ({
      kind: 'draw' as const,
      objectId: `artboard:${a.id}`,
      itemId: 'paper',
      coverage: 'fill' as const,
      rule: 'nonzero' as const,
      geometry: rectGeometry(a.x, a.y, a.width, a.height),
      world: [1, 0, 0, 1, 0, 0] as const,
      paint: { kind: 'solid' as const, color: PAPER },
      opacity: 1,
      blend: 'normal' as const,
      bounds: { x: a.x, y: a.y, width: a.width, height: a.height },
    }))
    UNDERLAY.set(payload.artboards, ops)
  }
  return ops
}

/** Parse a computed CSS colour (`rgb(…)`/`rgba(…)`) into straight RGBA. */
export function parseCssColor(value: string, fallback: RGBA): RGBA {
  const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)/.exec(value)
  if (!m) return fallback
  const alpha = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])
  return { r: Number(m[1]) / 255, g: Number(m[2]) / 255, b: Number(m[3]) / 255, a: alpha }
}

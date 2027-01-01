import type { Rect } from '../../../object/bounds'
import type { CreativeColor } from '../../../services/color'
import { engineFor, type ColorEngine } from '../../../services/colorManagement'
import { creativeImages } from '../../../services/images'
import type { ExportTarget } from '../../../services/exportPipeline'
import type { Palette } from '../../../services/swatches'
import { sortedArtboards } from '../model/document'
import { SceneIndex } from '../model/scene'
import type { Artboard, SpotUse, TraceObject, TracePayload } from '../model/types'
import { compileScene, type DisplayNode, type RGBA } from '../render/displayList'
import { displayResolver, type ColorResolver, type PaintUse } from '../render/paint'

/**
 * What every Trace export starts from (26.12): the drawing compiled for one
 * target — an artboard, or the whole drawing — as the display list the
 * renderers draw, so an export draws exactly what the canvas does: the
 * effected geometry, compound shapes, symbols' content, clips and masks.
 *
 * The list's colours are the screen's. An export to print needs what they
 * came from — a CMYK colour's own numbers, a spot ink's name — so the list is
 * compiled through a **recording** resolver: it answers as the screen would,
 * and remembers, for every colour it hands out, the colour and the use it was
 * asked about. The exporter looks a drawn colour up and finds its source.
 */

export interface SourceColor {
  color: CreativeColor
  overprint: boolean
  spot: SpotUse | null
}

export interface RecordingResolver extends ColorResolver {
  /** The colour and use a resolved colour came from. */
  sourceOf(rgba: RGBA): SourceColor | undefined
}

export function recordingResolver(engine: ColorEngine): RecordingResolver {
  const display = displayResolver(engine)
  const sources = new WeakMap<RGBA, SourceColor>()
  return {
    key: `record:${engine.key}:${Math.random().toString(36).slice(2, 8)}`,
    engine,
    resolve(color: CreativeColor, use?: PaintUse) {
      const out = { ...display.resolve(color, use) }
      sources.set(out, { color, overprint: !!use?.overprint, spot: use?.spot ?? null })
      return out
    },
    sourceOf(rgba: RGBA) {
      return sources.get(rgba)
    },
  }
}

/**
 * Load every placed image's pixels a drawing uses — on its canvas and inside
 * its symbols — before it is compiled for export: an export never draws a
 * placeholder because an image had not arrived yet. An image whose bytes are
 * gone stays a placeholder, and the export says so (`missingImages`).
 */
export async function ensureImages(payload: TracePayload): Promise<void> {
  const blobs = new Set<string>()
  for (const o of Object.values(payload.tree.objects)) if (o.domain.type === 'trace.image') blobs.add(o.domain.source.blobId)
  for (const s of payload.symbols ?? []) for (const o of s.objects) if (o.domain.type === 'trace.image') blobs.add(o.domain.source.blobId)
  await Promise.all([...blobs].map((b) => creativeImages.load(b)))
}

/** The prefix an asset target's id carries: an object exported on its own. */
export const ASSET_TARGET = 'object:'

/**
 * What an export can make one file of: each artboard, in export order — and,
 * with objects selected, each of them as an asset, named as it is in the
 * Layers panel.
 */
export function exportTargets(payload: TracePayload, context: { selection?: readonly string[] } = {}): ExportTarget[] {
  const out: ExportTarget[] = sortedArtboards(payload.artboards).map((a) => ({ id: a.id, name: a.name, kind: 'page' as const }))
  for (const id of context.selection ?? []) {
    const o = payload.tree.objects[id]
    if (o && o.domain.type !== 'trace.layer') out.push({ id: `${ASSET_TARGET}${id}`, name: o.name, kind: 'asset' })
  }
  return out
}

export interface PreparedTarget {
  /** The artboard, or null for the whole drawing. */
  artboard: Artboard | null
  /** The trim: the artboard, or the drawing's content box. */
  trim: Rect
  /** The trim plus the bleed, when asked for. */
  bleed: Rect
  nodes: DisplayNode[]
  resolver: RecordingResolver
  scene: SceneIndex
  /** An asset's object: only it is drawn. */
  only?: string
  /**
   * The same target compiled through another resolver — a plate's. The list
   * is node for node the same shape: compiling never looks at a colour to
   * decide what to emit, only at the document.
   */
  compileWith(color: ColorResolver): DisplayNode[]
}

export interface PrepareOptions {
  palette?: Palette
  documentId?: string | null
  /** Include the artboard's bleed. */
  bleed?: boolean
  /** Leave out non-printing layers (print outputs). */
  forPrint?: boolean
  engine?: ColorEngine
  /** Draw only this object and what is in it — an asset. */
  only?: string
}

/** A display list kept to one object and what is inside it; the groups around it keep their clips and opacity. */
function onlyObject(nodes: readonly DisplayNode[], keep: (objectId: string) => boolean): DisplayNode[] {
  const out: DisplayNode[] = []
  for (const n of nodes) {
    if (keep(n.objectId)) out.push(n)
    else if (n.kind === 'layer') {
      const children = onlyObject(n.children, keep)
      if (children.length) out.push({ ...n, children })
    }
  }
  return out
}

/** The artboards an export draws: one, or all of them in export order. */
export function artboardsFor(payload: TracePayload, target: string | null | undefined): Artboard[] {
  const all = sortedArtboards(payload.artboards)
  if (!target) return all
  const one = all.find((a) => a.id === target)
  return one ? [one] : []
}

/**
 * Every target an export with `target` draws, compiled: all the artboards
 * (the whole drawing when there are none), one of them, or one object as an
 * asset — its rendered box the page, nothing else on it.
 */
export function prepareTargets(payload: TracePayload, target: string | null | undefined, options: PrepareOptions = {}): PreparedTarget[] {
  if (target?.startsWith(ASSET_TARGET)) {
    const id = target.slice(ASSET_TARGET.length)
    const entry = SceneIndex.forPayload(payload).get(id)
    if (!entry || entry.rendered.width <= 0 || entry.rendered.height <= 0) return []
    const r = entry.rendered
    const box: Artboard = { id: target, name: entry.object.name, x: r.x, y: r.y, width: r.width, height: r.height, order: 'a0', bleed: [0, 0, 0, 0] }
    return [prepareTarget(payload, box, { ...options, bleed: false, only: id })]
  }
  const boards = artboardsFor(payload, target)
  if (target && !boards.length) return []
  return (boards.length ? boards : [null]).map((a) => prepareTarget(payload, a, options))
}

/** Compile `artboard` (or, with null, the whole drawing) for export. */
export function prepareTarget(payload: TracePayload, artboard: Artboard | null, options: PrepareOptions = {}): PreparedTarget {
  const scene = SceneIndex.forPayload(payload)
  const content = scene.contentBounds('rendered')
  const trim: Rect = artboard ? { x: artboard.x, y: artboard.y, width: artboard.width, height: artboard.height } : content
  const [bt, br, bb, bl] = artboard && options.bleed ? (artboard.bleed ?? [0, 0, 0, 0]) : [0, 0, 0, 0]
  const bleed: Rect = { x: trim.x - bl, y: trim.y - bt, width: trim.width + bl + br, height: trim.height + bt + bb }
  const resolver = recordingResolver(options.engine ?? engineFor(payload.settings.color))
  const only = options.only
  // an asset: the object, and what is inside it — through the expanded tree, so a symbol's content counts
  const keep = only
    ? (objectId: string) => {
        let o: TraceObject | undefined = scene.tree.objects[objectId]
        while (o) {
          if (o.id === only) return true
          o = o.parentId ? scene.tree.objects[o.parentId] : undefined
        }
        return false
      }
    : null
  const compileWith = (color: ColorResolver) => {
    const nodes = compileScene(payload, scene, {
      cull: bleed,
      forExport: true,
      forPrint: options.forPrint,
      palette: options.palette,
      documentId: options.documentId,
      color,
      maskColor: displayResolver(resolver.engine),
    })
    return keep ? onlyObject(nodes, keep) : nodes
  }
  return { artboard, trim, bleed, nodes: compileWith(resolver), resolver, scene, compileWith, ...(only ? { only } : {}) }
}

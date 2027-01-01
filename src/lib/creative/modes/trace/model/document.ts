import { nid } from '@/lib/id'
import { createObject, firstOrder } from '../../../object/node'
import { EMPTY_TREE, childrenOf, insert, nextOrderIn } from '../../../object/tree'
import { IDENTITY, type Matrix } from '../../../object/transform'
import type { FillRule, PathGeometry } from '../geometry/path'
import { richFromPlain, type TextSpan } from '../../../services/richText'
import { BLACK } from '../../../services/color'
import { basicAppearance } from './appearance'
import {
  DEFAULT_SETTINGS,
  type Appearance,
  type Artboard,
  type GroupDomain,
  type ImageDomain,
  type InstanceDomain,
  type LayerDomain,
  type PathDomain,
  type TextDomain,
  type TraceObject,
  type TracePayload,
  type TraceTree,
} from './types'

/**
 * Building Trace documents and objects (26.1).
 *
 * Factories rather than object literals at every call site, because each of
 * these objects has invariants a literal forgets: a layer is always at the
 * top of the tree, an object always has a fractional order key among its
 * siblings, an artboard always has a bleed.
 */

/** The selection colours a new layer is given, in turn. UI aid only. */
export const LAYER_COLORS: readonly string[] = [
  '#4f7cff',
  '#e5484d',
  '#30a46c',
  '#f5a524',
  '#8e4ec6',
  '#12a594',
  '#d6409f',
  '#0090ff',
]

/** A layer — at the top, or inside another layer as a sublayer (26.7). */
export function layerObject(name: string, order: string, color: string, id?: string, parentId: string | null = null): TraceObject {
  const domain: LayerDomain = { type: 'trace.layer', color, template: false, printable: true }
  return createObject({ id, name, order, domain, parentId })
}

export function groupObject(
  name: string,
  parentId: string,
  order: string,
  transform: Matrix = IDENTITY,
  appearance: Appearance | null = null,
): TraceObject {
  const domain: GroupDomain = { type: 'trace.group', appearance }
  return createObject({ name, parentId, order, transform, domain })
}

/** An instance of a symbol (26.9), named after it unless renamed. */
export function instanceObject(name: string, parentId: string, order: string, symbolId: string, transform: Matrix = IDENTITY): TraceObject {
  const domain: InstanceDomain = { type: 'trace.instance', symbolId }
  return createObject({ name, parentId, order, transform, domain })
}

export function pathObject(input: {
  name?: string
  parentId: string
  order: string
  geometry: PathGeometry
  fillRule?: FillRule
  appearance?: Appearance
  transform?: Matrix
  id?: string
}): TraceObject {
  const domain: PathDomain = {
    type: 'trace.path',
    geometry: input.geometry,
    fillRule: input.fillRule ?? 'nonzero',
    appearance: input.appearance ?? basicAppearance(),
  }
  return createObject({
    id: input.id,
    name: input.name ?? 'Path',
    parentId: input.parentId,
    order: input.order,
    transform: input.transform ?? IDENTITY,
    domain,
  })
}

export function artboard(
  input: Partial<Artboard> & { width: number; height: number },
): Artboard {
  return {
    id: input.id ?? nid('ab'),
    name: input.name ?? 'Artboard 1',
    x: input.x ?? 0,
    y: input.y ?? 0,
    width: input.width,
    height: input.height,
    order: input.order ?? firstOrder(),
    bleed: input.bleed ?? [0, 0, 0, 0],
  }
}

/** The default page a new document opens on: a 1920×1080 screen artboard. */
export const DEFAULT_ARTBOARD = { width: 1920, height: 1080 }

/**
 * A new, empty document: one layer and one artboard.
 *
 * One layer rather than none, because the layer is where a new path lands and
 * "click to draw, nothing happens" is the first-run failure of every editor
 * that starts with an empty layer list.
 */
export function emptyPayload(layerName = 'Layer 1'): TracePayload {
  const layer = layerObject(layerName, firstOrder(), LAYER_COLORS[0])
  return {
    tree: insert(EMPTY_TREE as TraceTree, layer),
    revision: 0,
    settings: { ...DEFAULT_SETTINGS },
    artboards: [artboard({ name: 'Artboard 1', ...DEFAULT_ARTBOARD })],
  }
}

/** The layers, bottom first — the order they paint in. */
export function layersOf(tree: TraceTree): TraceObject[] {
  return childrenOf(tree, null).filter((o) => o.domain.type === 'trace.layer')
}

/** A new layer, placed above every existing one. */
export function newLayer(tree: TraceTree, name?: string): TraceObject {
  const existing = layersOf(tree)
  return layerObject(
    name ?? `Layer ${existing.length + 1}`,
    nextOrderIn(tree, null),
    LAYER_COLORS[existing.length % LAYER_COLORS.length],
  )
}

/** Artboards in their display order. */
export function sortedArtboards(artboards: readonly Artboard[]): Artboard[] {
  return [...artboards].sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : a.id < b.id ? -1 : 1))
}

/**
 * A placed image (26.12): `width × height` in its own space — its pixels at 72
 * per inch unless given — with nothing but opacity in its appearance.
 */
export function imageObject(input: {
  name?: string
  parentId: string
  order: string
  source: ImageDomain['source']
  fileName: string
  mimeType: string
  pixelWidth: number
  pixelHeight: number
  width?: number
  height?: number
  transform?: Matrix
  id?: string
}): TraceObject {
  const domain: ImageDomain = {
    type: 'trace.image',
    source: input.source,
    fileName: input.fileName,
    mimeType: input.mimeType,
    pixelWidth: input.pixelWidth,
    pixelHeight: input.pixelHeight,
    width: input.width ?? input.pixelWidth,
    height: input.height ?? input.pixelHeight,
    appearance: { items: [], opacity: 1, blend: 'normal' },
  }
  return createObject({
    id: input.id,
    name: input.name ?? (input.fileName.replace(/\.[A-Za-z0-9]+$/, '') || 'Image'),
    parentId: input.parentId,
    order: input.order,
    transform: input.transform ?? IDENTITY,
    domain,
  })
}

/** A text object (26.8): black, no stroke, like a new text frame in any editor. */
export function textObject(input: {
  name?: string
  parentId: string
  order: string
  kind: TextDomain['kind']
  content?: TextSpan[]
  text?: string
  frame?: { width: number; height: number }
  path?: TextDomain['path']
  appearance?: Appearance
  transform?: Matrix
  id?: string
}): TraceObject {
  const domain: TextDomain = {
    type: 'trace.text',
    kind: input.kind,
    content: input.content ?? richFromPlain(input.text ?? ''),
    appearance: input.appearance ?? basicAppearance(BLACK, null),
    ...(input.kind === 'area' ? { frame: input.frame ?? { width: 200, height: 100 } } : {}),
    ...(input.kind === 'path' && input.path ? { path: input.path } : {}),
  }
  return createObject({
    id: input.id,
    name: input.name ?? 'Text',
    parentId: input.parentId,
    order: input.order,
    transform: input.transform ?? IDENTITY,
    domain,
  })
}


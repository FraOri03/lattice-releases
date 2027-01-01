import type { FidelityNote } from '../../../services/exportPipeline'
import { requiresProfile } from '../../../services/color'
import { creativeImages } from '../../../services/images'
import { childrenOf } from '../../../object/tree'
import type { TracePayload } from '../model/types'
import type { DisplayNode, DrawOp, LayerOp, ResolvedPaint } from '../render/displayList'
import type { PreparedTarget } from './exportPrep'

/**
 * What survives a Trace export (26.12) — the fidelity contract #156 asks for,
 * as data: one row per feature a drawing can have, and for each format what
 * becomes of it. `docs/file-formats.md` prints this table, and a test holds
 * the two to each other; the exporters decide what to do with a feature
 * through the functions below, so what the table says is what they do.
 *
 * Every export states, before it runs, what it will change — from the same
 * census of the drawing the exporter then writes from.
 */

export type TraceExportKind = 'pdfPrint' | 'pdfScreen' | 'svg' | 'raster'

/**
 * - `native`: written as the format's own construct, editable as such;
 * - `outlined`: kept as filled outlines — the look survives, the stroke or the text does not;
 * - `flattened`: drawn as pixels at the export's stated resolution;
 * - `converted`: colours converted into the output's space, through the document's profiles;
 * - `expanded`: drawn as its content — a symbol's instances as the artwork they show;
 * - `embedded`: a linked image's pixels written into the file — the file has them, not the link;
 * - `option`: what the export's text option says (outline, live, subset);
 * - `rasterised`: a raster export is pixels, everything in it;
 * - `lost`: not in the file.
 */
export type Treatment = 'native' | 'outlined' | 'flattened' | 'converted' | 'expanded' | 'embedded' | 'option' | 'rasterised' | 'lost'

export type TraceFeature =
  | 'paths'
  | 'strokes'
  | 'alignedStrokes'
  | 'widthProfiles'
  | 'cornerDashes'
  | 'rgbColour'
  | 'cmykColour'
  | 'spotInks'
  | 'overprint'
  | 'gradients'
  | 'gradientTransparency'
  | 'conicGradients'
  | 'freeformGradients'
  | 'patterns'
  | 'opacityBlend'
  | 'clipping'
  | 'masks'
  | 'knockout'
  | 'effects'
  | 'text'
  | 'restrictedFonts'
  | 'symbols'
  | 'layers'
  | 'images'
  | 'linkedImages'
  | 'missingImages'

export type FidelityRow = { feature: TraceFeature } & Record<TraceExportKind, Treatment>

export const TRACE_FIDELITY: readonly FidelityRow[] = [
  { feature: 'paths', pdfPrint: 'native', pdfScreen: 'native', svg: 'native', raster: 'rasterised' },
  { feature: 'strokes', pdfPrint: 'native', pdfScreen: 'native', svg: 'native', raster: 'rasterised' },
  { feature: 'alignedStrokes', pdfPrint: 'outlined', pdfScreen: 'outlined', svg: 'outlined', raster: 'rasterised' },
  { feature: 'widthProfiles', pdfPrint: 'outlined', pdfScreen: 'outlined', svg: 'outlined', raster: 'rasterised' },
  { feature: 'cornerDashes', pdfPrint: 'outlined', pdfScreen: 'outlined', svg: 'outlined', raster: 'rasterised' },
  { feature: 'rgbColour', pdfPrint: 'converted', pdfScreen: 'native', svg: 'native', raster: 'native' },
  { feature: 'cmykColour', pdfPrint: 'native', pdfScreen: 'converted', svg: 'converted', raster: 'converted' },
  { feature: 'spotInks', pdfPrint: 'native', pdfScreen: 'converted', svg: 'converted', raster: 'converted' },
  { feature: 'overprint', pdfPrint: 'native', pdfScreen: 'lost', svg: 'lost', raster: 'lost' },
  { feature: 'gradients', pdfPrint: 'native', pdfScreen: 'native', svg: 'native', raster: 'rasterised' },
  { feature: 'gradientTransparency', pdfPrint: 'native', pdfScreen: 'native', svg: 'native', raster: 'rasterised' },
  { feature: 'conicGradients', pdfPrint: 'flattened', pdfScreen: 'flattened', svg: 'flattened', raster: 'rasterised' },
  { feature: 'freeformGradients', pdfPrint: 'flattened', pdfScreen: 'flattened', svg: 'flattened', raster: 'rasterised' },
  { feature: 'patterns', pdfPrint: 'native', pdfScreen: 'native', svg: 'native', raster: 'rasterised' },
  { feature: 'opacityBlend', pdfPrint: 'native', pdfScreen: 'native', svg: 'native', raster: 'rasterised' },
  { feature: 'clipping', pdfPrint: 'native', pdfScreen: 'native', svg: 'native', raster: 'rasterised' },
  { feature: 'masks', pdfPrint: 'native', pdfScreen: 'native', svg: 'native', raster: 'rasterised' },
  { feature: 'knockout', pdfPrint: 'native', pdfScreen: 'native', svg: 'flattened', raster: 'rasterised' },
  { feature: 'effects', pdfPrint: 'flattened', pdfScreen: 'flattened', svg: 'flattened', raster: 'rasterised' },
  { feature: 'text', pdfPrint: 'option', pdfScreen: 'option', svg: 'option', raster: 'rasterised' },
  { feature: 'restrictedFonts', pdfPrint: 'outlined', pdfScreen: 'outlined', svg: 'outlined', raster: 'rasterised' },
  { feature: 'symbols', pdfPrint: 'expanded', pdfScreen: 'expanded', svg: 'expanded', raster: 'rasterised' },
  { feature: 'layers', pdfPrint: 'lost', pdfScreen: 'lost', svg: 'native', raster: 'lost' },
  { feature: 'images', pdfPrint: 'converted', pdfScreen: 'native', svg: 'native', raster: 'rasterised' },
  { feature: 'linkedImages', pdfPrint: 'embedded', pdfScreen: 'embedded', svg: 'embedded', raster: 'rasterised' },
  { feature: 'missingImages', pdfPrint: 'lost', pdfScreen: 'lost', svg: 'lost', raster: 'lost' },
]

export function treatment(kind: TraceExportKind, feature: TraceFeature): Treatment {
  return TRACE_FIDELITY.find((r) => r.feature === feature)![kind]
}

/* ------------------------------------------------------------------ */
/* What decides                                                        */
/* ------------------------------------------------------------------ */

/** What kind of stroke an operation is: what a format's own stroke can draw, or not. */
export function strokeFeature(op: DrawOp): 'strokes' | 'alignedStrokes' | 'widthProfiles' | 'cornerDashes' {
  if (op.rule !== 'union') return 'alignedStrokes'
  if (op.stroke?.profile?.length) return 'widthProfiles'
  if (op.stroke?.dash.length && op.stroke.dashAlign === 'corners') return 'cornerDashes'
  return 'strokes'
}

export function paintFeature(paint: ResolvedPaint): 'solid' | 'gradients' | 'conicGradients' | 'freeformGradients' | 'patterns' | 'images' {
  if (paint.kind === 'solid') return 'solid'
  if (paint.kind === 'freeform') return 'freeformGradients'
  if (paint.kind === 'pattern') return 'patterns'
  if (paint.kind === 'image') return 'images'
  return paint.shape === 'angular' ? 'conicGradients' : 'gradients'
}

/** Does a ramp have any transparency? */
export function rampHasAlpha(ramp: Float32Array): boolean {
  for (let i = 3; i < ramp.length; i += 4) if (ramp[i] < 0.999) return true
  return false
}

/** Must a layer be drawn as pixels in this format? Its effects always; a knockout where the format has none. */
export function layerFlattened(kind: TraceExportKind, layer: LayerOp): boolean {
  if (layer.filters?.length) return true
  if ((layer.knockout || layer.backdrop) && treatment(kind, 'knockout') === 'flattened') return true
  return false
}

/** Must a draw be drawn as pixels? Its paint decides. */
export function drawFlattened(kind: TraceExportKind, op: DrawOp): boolean {
  const f = paintFeature(op.paint)
  return f !== 'solid' && treatment(kind, f as TraceFeature) === 'flattened'
}

/* ------------------------------------------------------------------ */
/* Census                                                              */
/* ------------------------------------------------------------------ */

export interface Census {
  counts: Partial<Record<TraceFeature, number>>
  /** Distinct colours per kind, for the conversion notes. */
  rgb: Set<string>
  cmyk: Set<string>
  spots: Set<string>
  textObjects: Set<string>
  restricted: Set<string>
  images: Set<string>
  linkedImages: Set<string>
  missingImages: Set<string>
}

export function emptyCensus(): Census {
  return { counts: {}, rgb: new Set(), cmyk: new Set(), spots: new Set(), textObjects: new Set(), restricted: new Set(), images: new Set(), linkedImages: new Set(), missingImages: new Set() }
}

const bump = (c: Census, f: TraceFeature, n = 1) => {
  c.counts[f] = (c.counts[f] ?? 0) + n
}

/**
 * Count what a prepared target holds, as the exporters will meet it. `fontOk`
 * answers whether a text object's faces may be embedded (`pdfFonts`'s
 * reading of each face's licence bits).
 */
export function censusOf(prep: PreparedTarget, census: Census = emptyCensus(), fontOk?: (objectId: string) => boolean): Census {
  const walk = (nodes: readonly DisplayNode[]) => {
    for (const n of nodes) {
      if (n.kind === 'layer') {
        if (n.filters?.length) bump(census, 'effects')
        if (n.mask) {
          bump(census, 'masks')
          walk(n.mask.nodes)
        }
        if (n.clip) bump(census, 'clipping')
        if (n.knockout || n.backdrop) bump(census, 'knockout')
        if (n.opacity < 1 || n.blend !== 'normal') bump(census, 'opacityBlend')
        walk(n.children)
        continue
      }
      const object = prep.scene.tree.objects[n.objectId]
      if (object?.domain.type === 'trace.image') {
        // an image is its pixels — or, when they are not here, the placeholder drawn instead
        census.images.add(n.objectId)
        if (object.domain.source.kind === 'linked') census.linkedImages.add(n.objectId)
        if (creativeImages.status(object.domain.source.blobId) !== 'ready') census.missingImages.add(n.objectId)
        if (n.opacity < 1 || n.blend !== 'normal') bump(census, 'opacityBlend')
        continue
      }
      bump(census, 'paths')
      if (n.coverage === 'stroke') bump(census, strokeFeature(n))
      if (n.opacity < 1 || n.blend !== 'normal') bump(census, 'opacityBlend')
      const pf = paintFeature(n.paint)
      if (pf === 'solid' && n.paint.kind === 'solid') {
        const source = prep.resolver.sourceOf(n.paint.color)
        if (source) {
          const key = `${source.color.space}:${source.color.components.join(',')}`
          if (source.spot) census.spots.add(source.spot.name)
          else if (source.color.space === 'cmyk') census.cmyk.add(key)
          else if (source.color.space !== 'gray' && !requiresProfile(source.color.space)) census.rgb.add(key)
          if (source.overprint) bump(census, 'overprint')
        }
      } else if (pf !== 'solid') {
        bump(census, pf)
        if (n.paint.kind === 'gradient' && pf === 'gradients' && rampHasAlpha(n.paint.ramp)) bump(census, 'gradientTransparency')
        if (n.paint.kind === 'pattern') walk(n.paint.art)
      }
      if (object?.domain.type === 'trace.text' && !census.textObjects.has(n.objectId)) {
        census.textObjects.add(n.objectId)
        if (fontOk && !fontOk(n.objectId)) census.restricted.add(n.objectId)
      }
    }
  }
  walk(prep.nodes)
  census.counts.text = census.textObjects.size
  census.counts.restrictedFonts = census.restricted.size
  census.counts.images = census.images.size - census.missingImages.size
  census.counts.linkedImages = census.linkedImages.size
  census.counts.missingImages = census.missingImages.size
  if (census.spots.size) census.counts.spotInks = census.spots.size
  if (census.cmyk.size) census.counts.cmykColour = census.cmyk.size
  if (census.rgb.size) census.counts.rgbColour = census.rgb.size
  return census
}

/** Symbols drawn in a payload, and its layers with content — what the census adds from the document itself. */
export function documentCensus(payload: TracePayload, census: Census): Census {
  const tree = payload.tree
  let instances = 0
  for (const o of Object.values(tree.objects)) if (o.domain.type === 'trace.instance') instances++
  if (instances) census.counts.symbols = instances
  const layers = childrenOf(tree, null).filter((l) => l.domain.type === 'trace.layer' && childrenOf(tree, l.id).length > 0)
  if (layers.length > 1) census.counts.layers = layers.length
  return census
}

export interface NoteOptions {
  kind: TraceExportKind
  /** The resolution flattened content is drawn at. */
  ppi?: number
  /** The text option, for formats with one. */
  text?: 'outline' | 'live' | 'subset'
  /** The CMYK profile's name, for print conversions; the RGB space's for screen. */
  profile?: string
}

/**
 * What an export with these options will change, from a census — said before
 * it runs. A feature the format keeps natively says nothing; anything else is
 * a note: lost, or kept in a lesser form (and which).
 */
export function notesFor(census: Census, options: NoteOptions): FidelityNote[] {
  const notes: FidelityNote[] = []
  const values: Record<string, string | number> = {}
  if (options.ppi) values.ppi = options.ppi
  if (options.profile) values.profile = options.profile
  for (const row of TRACE_FIDELITY) {
    const count = census.counts[row.feature] ?? 0
    if (!count) continue
    let t = row[options.kind]
    if (t === 'native' || t === 'rasterised') continue
    if (row.feature === 'text') {
      // live and subset text keep the words; only outlines change them, and live SVG needs the fonts
      if (options.text === 'subset' || (options.text === 'live' && options.kind !== 'svg')) continue
      t = options.text === 'outline' ? 'outlined' : 'option'
    }
    // a font's licence matters only to a file that embeds it: not outlines, not live SVG text naming its family
    if (row.feature === 'restrictedFonts' && (options.text === 'outline' || (options.text === 'live' && options.kind === 'svg'))) continue
    notes.push({ key: `trace.export.fidelity.${row.feature}.${t}`, severity: t === 'lost' ? 'lost' : 'degrades', count, ...(Object.keys(values).length ? { values: { ...values } } : {}) })
  }
  return notes
}

/** Notes for a set of targets: one census across them. */
export function notesForTargets(payload: TracePayload, targets: readonly PreparedTarget[], options: NoteOptions, fontOk?: (objectId: string) => boolean): FidelityNote[] {
  const census = emptyCensus()
  for (const t of targets) censusOf(t, census, fontOk)
  documentCensus(payload, census)
  return notesFor(census, options)
}

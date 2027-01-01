import { convert, type CreativeColor } from '../../../services/color'
import { linearGradient, type Gradient } from '../../../services/gradients'
import type { RasterGradientStyle } from '../../../services/gradientRamp'
import { fillTile } from '../computed/fillTiles'
import type { SourceTile } from '../computed/types'
import { gradientFill, solidFill, type FillSpec, type PatternKind } from '../model/fill'
import { isPixelLayer, type ForgeChannel, type ForgePayload, type TileMap } from '../model/types'
import { magicWand, DEFAULT_WAND } from '../raster/wand'
import { maskAt, rectShape, type MaskRegion } from '../raster/mask'
import { readRegion, writeRegion } from '../raster/region'
import { maxValue, TILE, type TilePixels } from '../raster/tiles'
import { fullSelection, normalizedSelection } from './quickMask'
import { selectionMask, sourceFor } from './selection'
import type { ForgeEditor } from './editor'

/**
 * Filling (28.6): the paint bucket, the gradient tool and the pattern fill, on
 * whatever the tools are editing — a layer's pixels, its mask, the quick mask,
 * a channel — through the selection's soft edge, at an opacity, with the layer's
 * lock on transparency honoured.
 *
 * One function does the writing (`fillWith`): it takes a *source* — the tile a
 * fill would make, from the same code a fill layer is drawn from
 * (`computed/fillTiles.ts`), so a gradient here and a gradient fill layer here
 * are the same pixels, and both are the shared ramp (`services/gradientRamp.ts`)
 * that Trace draws — and the region it covers. The bucket, the gradient and the
 * pattern are three ways of saying those two things.
 *
 * On a mask or a channel what is written is the **grey** of the fill, so a
 * gradient from black to white is a graduated mask, and a solid fill of a grey
 * is a mask of that value.
 */

export interface FillWords {
  bucket: string
  gradient: string
  pattern: string
  fill: string
  clear: string
}

export const ENGLISH_FILL_WORDS: FillWords = { bucket: 'Paint bucket', gradient: 'Gradient', pattern: 'Pattern fill', fill: 'Fill', clear: 'Clear' }

type Surface =
  | { kind: 'content'; layerId: string; map: TileMap; channels: 4; background: 0; lockAlpha: boolean }
  | { kind: 'mask'; layerId: string; map: TileMap; channels: 1; background: number; lockAlpha: false }
  | { kind: 'selection'; map: TileMap; channels: 1; background: 0; lockAlpha: false }
  | { kind: 'channel'; channelId: string; map: TileMap; channels: 1; background: 0; lockAlpha: false }

/** What a fill would write to now: the quick mask, the mask when it is the target, the layer's pixels; null when none can be written. */
function surfaceOf(editor: ForgeEditor): Surface | null {
  const p = editor.payload
  const layer = editor.activeLayer
  if (!p || !editor.canEdit || editor.transform || editor.floating) return null
  const q = editor.quickMask
  if (q) {
    if (q.source === 'selection') return { kind: 'selection', map: p.selection ?? fullSelection(p), channels: 1, background: 0, lockAlpha: false }
    const c: ForgeChannel | undefined = p.channels.find((ch) => ch.id === (q.source as { channel: string }).channel)
    return c ? { kind: 'channel', channelId: c.id, map: c.tiles, channels: 1, background: 0, lockAlpha: false } : null
  }
  if (!layer) return null
  if (editor.activeTarget() === 'mask') {
    return editor.canPaintMask() && layer.domain.mask ? { kind: 'mask', layerId: layer.id, map: layer.domain.mask.tiles, channels: 1, background: layer.domain.mask.background * maxValue(p.depth), lockAlpha: false } : null
  }
  if (!isPixelLayer(layer) || !editor.canPaint()) return null
  return { kind: 'content', layerId: layer.id, map: layer.domain.tiles, channels: 4, background: 0, lockAlpha: layer.domain.locks.alpha }
}

/** Can a fill be written now: something is editable and nothing is in the way. */
export function canFill(editor: ForgeEditor): boolean {
  return surfaceOf(editor) !== null
}

function changesBetween(before: TileMap, after: TileMap) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  const out: { key: string; before: string | null; after: string | null }[] = []
  for (const key of keys) if (before[key] !== after[key]) out.push({ key, before: before[key] ?? null, after: after[key] ?? null })
  return out
}

/** The tile a fill makes, or null for none: what a fill layer would draw there. */
export type FillSource = (tx: number, ty: number) => SourceTile

/** A fill spec as a source of tiles at full resolution. */
export function sourceOfSpec(spec: FillSpec, p: Pick<ForgePayload, 'depth' | 'canvas'>): FillSource {
  return (tx, ty) => fillTile(spec, tx, ty, 0, { depth: p.depth, canvas: p.canvas })
}

/**
 * Write `source` over `region` (the whole canvas when null) through the selection,
 * at `opacity`, to what the tools are editing: one undoable step. Returns false
 * when there is nothing to write to or nothing changed.
 */
export async function fillWith(editor: ForgeEditor, source: FillSource, region: MaskRegion | null, opacity: number, label: string): Promise<boolean> {
  const p = editor.payload
  const surface = surfaceOf(editor)
  if (!p || !surface) return false
  const canvas = { x: 0, y: 0, width: p.canvas.width, height: p.canvas.height }
  // the region, held by the selection unless the selection itself is being painted
  const selected = surface.kind === 'selection' || surface.kind === 'channel' ? null : selectionMask(editor)
  const area: MaskRegion = region ?? rectShape(0, 0, p.canvas.width, p.canvas.height, false)
  const rect = intersect(canvas, selected ? intersect(area.rect, selected.rect) : area.rect)
  if (rect.width <= 0 || rect.height <= 0) return false
  const max = maxValue(p.depth)
  const release = editor.store.holdCollection()
  try {
    if (surface.kind === 'content' || surface.kind === 'mask') {
      const layer = p.tree.objects[surface.layerId]
      if (layer) await editor.ensureLayers([layer])
    } else {
      await editor.store.ensure(Object.values(surface.map))
    }
    let map: TileMap = surface.map
    const intern = (t: TilePixels, d: 8 | 16, c: 1 | 4) => editor.store.intern(t, d, c)
    for (const { tx, ty } of tilesInRect(rect)) {
      const tileRect = { x: tx * TILE, y: ty * TILE, width: TILE, height: TILE }
      const part = intersect(rect, tileRect)
      if (part.width <= 0 || part.height <= 0) continue
      const made = source(tx, ty)
      if (!made) continue
      const old = readRegion(map, part, p.depth, surface.channels, editor.store, Math.round(surface.background))
      if (!old) return false
      const out = old
      for (let y = 0; y < part.height; y++) {
        for (let x = 0; x < part.width; x++) {
          const gx = part.x + x
          const gy = part.y + y
          let k = opacity * maskAt(area, gx, gy)
          if (selected) k *= maskAt(selected, gx, gy)
          if (k <= 0) continue
          const si = ((gy - ty * TILE) * TILE + (gx - tx * TILE)) * 4
          const u = 'uniform' in made ? made.uniform : null
          const px = 'pixels' in made ? made.pixels : null
          const sr = u ? u[0] : (px as TilePixels)[si]
          const sg = u ? u[1] : (px as TilePixels)[si + 1]
          const sb = u ? u[2] : (px as TilePixels)[si + 2]
          const sa = (u ? u[3] : (px as TilePixels)[si + 3]) / max
          if (sa <= 0) continue
          const cov = k * sa
          const o = (y * part.width + x) * surface.channels
          if (surface.channels === 1) {
            // a mask takes the grey of what is painted on it, by how much of it lands
            const grey = 0.299 * sr + 0.587 * sg + 0.114 * sb
            out[o] = Math.round(out[o] + (grey - out[o]) * cov)
            continue
          }
          const da = out[o + 3] / max
          if (surface.lockAlpha && da <= 0) continue
          const outA = surface.lockAlpha ? da : cov + da * (1 - cov)
          if (outA <= 0) continue
          for (let c = 0; c < 3; c++) {
            const sc = c === 0 ? sr : c === 1 ? sg : sb
            const dc = out[o + c]
            out[o + c] = Math.round(surface.lockAlpha ? dc + (sc - dc) * cov : (sc * cov + dc * da * (1 - cov)) / outA)
          }
          out[o + 3] = Math.round(outA * max)
        }
      }
      const written = writeRegion(map, part, out, p.depth, surface.channels, editor.store, intern, Math.round(surface.background))
      if (!written) return false
      map = written.map
    }
    if (editor.payload !== p) return false
    const changes = changesBetween(surface.map, map)
    if (!changes.length) return false
    if (surface.kind === 'selection') return editor.apply({ op: 'doc', before: { selection: p.selection }, after: { selection: normalizedSelection(p, map) } }, label)
    const target = surface.kind === 'channel' ? { kind: 'channel' as const, id: surface.channelId } : { kind: surface.kind === 'mask' ? ('mask' as const) : ('layer' as const), id: surface.layerId }
    return editor.apply({ op: 'tiles', target, changes }, label)
  } finally {
    release()
  }
}

function intersect(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) {
  const x0 = Math.max(a.x, b.x)
  const y0 = Math.max(a.y, b.y)
  const x1 = Math.min(a.x + a.width, b.x + b.width)
  const y1 = Math.min(a.y + a.height, b.y + b.height)
  return { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) }
}

function tilesInRect(r: { x: number; y: number; width: number; height: number }): { tx: number; ty: number }[] {
  const out: { tx: number; ty: number }[] = []
  for (let ty = Math.floor(r.y / TILE); ty <= Math.floor((r.y + r.height - 1) / TILE); ty++) for (let tx = Math.floor(r.x / TILE); tx <= Math.floor((r.x + r.width - 1) / TILE); tx++) out.push({ tx, ty })
  return out
}

/* ------------------------------------------------------------------ */
/* The tools                                                           */
/* ------------------------------------------------------------------ */

const hexOf = (c: CreativeColor): string => {
  const s = convert(c, 'srgb').components
  return '#' + [s[0], s[1], s[2]].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')
}

export interface BucketOptions {
  /** 0..255: how far from the clicked colour a pixel may be and still be filled. */
  tolerance: number
  /** Only the pixels connected to the click, or every pixel like it. */
  contiguous: boolean
  /** Read the picture as it shows, not the active layer alone. */
  sampleAll: boolean
  /** A soft edge to the filled region. */
  antialias: boolean
  opacity: number
  /** What it pours: the foreground, the background, or a pattern. */
  fill: 'foreground' | 'background' | { pattern: PatternKind; scale: number; angle: number }
}

export const DEFAULT_BUCKET: BucketOptions = { tolerance: DEFAULT_WAND.tolerance, contiguous: true, sampleAll: false, antialias: true, opacity: 1, fill: 'foreground' }

/** The fill spec the foreground, the background or a pattern makes. */
export function specFor(editor: ForgeEditor, fill: BucketOptions['fill']): FillSpec {
  if (typeof fill === 'string') return solidFill(hexOf(fill === 'foreground' ? editor.colors.fg : editor.colors.bg))
  return { kind: 'pattern', pattern: fill.pattern, scale: fill.scale, angle: fill.angle, color: hexOf(editor.colors.fg), color2: hexOf(editor.colors.bg), seed: 1 }
}

/**
 * The paint bucket at a document point: the pixels like the one clicked — by
 * the wand's rule, within `tolerance`, connected or not — filled with the
 * foreground, the background or a pattern, through the selection. It reads the
 * active layer, or the picture as it shows with `sampleAll`.
 */
export async function bucketFill(editor: ForgeEditor, x: number, y: number, options: BucketOptions = DEFAULT_BUCKET, words: FillWords = ENGLISH_FILL_WORDS): Promise<boolean> {
  const p = editor.payload
  if (!p || !canFill(editor)) return false
  const layers = options.sampleAll ? Object.values(p.tree.objects) : editor.activeLayer ? [editor.activeLayer] : []
  await editor.ensureLayers(layers)
  // a mask or the quick mask is read as what it is: the tool pours into the layer it is looking at, so on a mask it fills the mask's own like values
  const src = sourceFor(editor, options.sampleAll)
  if (!src) return false
  const region = magicWand(src, x, y, { tolerance: options.tolerance, contiguous: options.contiguous, antialias: options.antialias })
  if (!region.rect.width || !region.rect.height) return false
  return fillWith(editor, sourceOfSpec(specFor(editor, options.fill), p), region, options.opacity, words.bucket)
}

export interface GradientRequest {
  from: { x: number; y: number }
  to: { x: number; y: number }
  /** The gradient; the foreground to the background when absent. */
  gradient?: Gradient
  style: RasterGradientStyle
  reverse: boolean
  opacity: number
}

/** The foreground-to-background gradient: two stops, in the document's colours, mixed as every gradient is. */
export function foregroundToBackground(editor: ForgeEditor): Gradient {
  return linearGradient(
    [
      { offset: 0, color: editor.colors.fg },
      { offset: 1, color: editor.colors.bg },
    ],
    0,
  )
}

/**
 * The gradient tool: a drag from where the ramp starts to where it ends, filling
 * the selection (or the whole layer). The gradient is the Core's definition,
 * drawn by the ramp Trace draws — the same pixels as a gradient fill layer with
 * the same ends — and written to what the tools are editing.
 */
export async function gradientDrag(editor: ForgeEditor, request: GradientRequest, words: FillWords = ENGLISH_FILL_WORDS): Promise<boolean> {
  const p = editor.payload
  if (!p || !canFill(editor)) return false
  if (Math.hypot(request.to.x - request.from.x, request.to.y - request.from.y) < 1) return false
  const base = gradientFill(request.gradient ?? foregroundToBackground(editor), request.style)
  if (base.kind !== 'gradient') return false
  const spec: FillSpec = { ...base, from: { x: request.from.x / p.canvas.width, y: request.from.y / p.canvas.height }, to: { x: request.to.x / p.canvas.width, y: request.to.y / p.canvas.height }, reverse: request.reverse }
  return fillWith(editor, sourceOfSpec(spec, p), null, request.opacity, words.gradient)
}

/** Fill the selection (or the layer) with a pattern drawn in the foreground and the background. */
export async function patternFillSelection(editor: ForgeEditor, pattern: PatternKind, scale: number, angle: number, opacity: number, words: FillWords = ENGLISH_FILL_WORDS): Promise<boolean> {
  const p = editor.payload
  if (!p || !canFill(editor)) return false
  return fillWith(editor, sourceOfSpec(specFor(editor, { pattern, scale, angle }), p), null, opacity, words.pattern)
}

/** Fill the selection (or the layer) with the foreground or the background, on whatever is being edited. */
export async function fillSolid(editor: ForgeEditor, color: CreativeColor, opacity: number, label: string): Promise<boolean> {
  const p = editor.payload
  if (!p || !canFill(editor)) return false
  return fillWith(editor, sourceOfSpec(solidFill(hexOf(color)), p), null, opacity, label)
}


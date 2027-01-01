import { newLayer, orderAbove, pixelDomain } from '../model/document'
import { isPixelLayer, type ForgeLayer, type ForgePayload } from '../model/types'
import { idsIn } from '../raster/region'
import { maskAt, type MaskRegion } from '../raster/mask'
import type { PixelRect } from '../raster/tiles'
import type { Sampler } from '../brush/painter'
import type { InputSample } from '../brush/stroke'
import { heal } from '../retouch/poisson'
import { proximityOffset } from '../retouch/proximity'
import { contentAwareFill } from '../retouch/patchmatch'
import { runFill } from '../retouch/fillJob'
import { fixRedEye, redEyeMask } from '../retouch/redEye'
import { separateFrequencies } from '../retouch/frequency'
import { composeRegion } from '../retouch/write'
import { retouchSource, sampledLayers, type RetouchSource } from '../retouch/source'
import { sourcePoint, strokeMap, type Pt } from '../retouch/cloneMath'
import { beginStroke, type PaintSession } from './painting'
import { selectionMask } from './selection'
import type { ForgeEditor } from './editor'

/**
 * The retouching tools on an editor (28.7): the clone stamp, the healing
 * brush and spot healing as strokes; the patch tool, red-eye and
 * content-aware fill as operations on a region; frequency separation as a
 * layer operation.
 *
 * Every one of them can write to a separate, empty layer above the active
 * one while sampling what is below — on by default, because that is the
 * professional workflow (#165): the original is never touched, a retouch can
 * be lowered in opacity, masked or thrown away. The new layer and what was
 * written on it are one undo step. Every one respects the selection and the
 * layers' locks.
 */

export const RETOUCH_TAG = 'forge.retouch'

export interface RetouchWords {
  clone: string
  healing: string
  spot: string
  patch: string
  redEye: string
  fill: string
  frequency: string
  retouchLayer: string
  fillLayer: string
  lowFrequency: string
  highFrequency: string
}

export const ENGLISH_RETOUCH: RetouchWords = {
  clone: 'Clone stamp',
  healing: 'Healing brush',
  spot: 'Spot healing',
  patch: 'Patch',
  redEye: 'Red eye',
  fill: 'Content-aware fill',
  frequency: 'Separate frequencies',
  retouchLayer: 'Retouch',
  fillLayer: 'Fill',
  lowFrequency: 'Low frequency',
  highFrequency: 'High frequency',
}

export function isRetouchLayer(layer: ForgeLayer): boolean {
  return !!layer.metadata.tags?.includes(RETOUCH_TAG)
}

/** A new, empty retouch layer above the active one (not inserted: a write inserts it). */
function newRetouchLayer(editor: ForgeEditor, name: string): ForgeLayer {
  const { parentId, order } = editor.placeAboveActive()
  const layer = newLayer(name, pixelDomain({}), order, parentId)
  return { ...layer, metadata: { ...layer.metadata, tags: [RETOUCH_TAG] } }
}

/**
 * The layer a retouch writes to. Working on an empty layer: the active layer
 * when it is one already (empty, or a retouch layer), else a new one above
 * it. Otherwise the active layer, if it can be painted.
 */
export function retouchTarget(editor: ForgeEditor, name: string, forceNew = false): { layer: ForgeLayer; isNew: boolean } | null {
  const p = editor.payload
  const active = editor.activeLayer
  if (!p || !editor.canEdit || editor.transform || editor.floating) return null
  if (forceNew) return { layer: newRetouchLayer(editor, name), isNew: true }
  // retouching writes pixels, and never a mask: while a layer's mask is the edit target it is not that layer's pixels it would change (28.4)
  const maskTarget = !!active && editor.activeTarget(active.id) === 'mask'
  if (editor.retouch.emptyLayer) {
    if (active && !maskTarget && isPixelLayer(active) && editor.canPaint(active.id) && (isRetouchLayer(active) || !Object.keys(active.domain.tiles).length)) return { layer: active, isNew: false }
    return { layer: newRetouchLayer(editor, name), isNew: true }
  }
  if (!active || maskTarget || !isPixelLayer(active) || !editor.canPaint(active.id)) return null
  return { layer: active, isNew: false }
}

/** The picture the retouching tools sample, as it is now. */
export function pictureFor(editor: ForgeEditor): RetouchSource | null {
  const p = editor.payload
  return p ? retouchSource(p, editor.store, editor.activeLayerId, editor.retouch.sample) : null
}

function clampRect(r: PixelRect, canvas: { width: number; height: number }): PixelRect {
  const x0 = Math.max(0, Math.floor(r.x))
  const y0 = Math.max(0, Math.floor(r.y))
  const x1 = Math.min(canvas.width, Math.ceil(r.x + r.width))
  const y1 = Math.min(canvas.height, Math.ceil(r.y + r.height))
  return { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) }
}

const expand = (r: PixelRect, by: number): PixelRect => ({ x: r.x - by, y: r.y - by, width: r.width + 2 * by, height: r.height + 2 * by })

/** Load what a retouch reads and writes in some rectangles: the sampled layers' tiles there, and the target's. */
export async function prepareRetouch(editor: ForgeEditor, rects: readonly PixelRect[], target?: ForgeLayer | null): Promise<void> {
  const p = editor.payload
  if (!p) return
  const ids = new Set<string>()
  const layers = sampledLayers(p, editor.activeLayerId, editor.retouch.sample)
  if (target) layers.push(target)
  for (const layer of layers) {
    const d = layer.domain
    for (const r of rects) {
      if (d.type === 'forge.pixel') for (const id of idsIn(d.tiles, r)) ids.add(id)
      if (d.mask) for (const id of idsIn(d.mask.tiles, r)) ids.add(id)
    }
  }
  for (const id of [...ids]) if (id.charCodeAt(0) !== 99) ids.delete(id)
  await editor.store.ensure(ids)
}

/** The viewport's rectangle in document pixels, and its mirror through a clone: what a stroke here can reach. */
export function viewRects(editor: ForgeEditor, offset?: Pt | null): PixelRect[] {
  const p = editor.payload
  if (!p) return []
  const corners = [editor.toDocument({ x: 0, y: 0 }), editor.toDocument({ x: editor.viewport.width, y: 0 }), editor.toDocument({ x: 0, y: editor.viewport.height }), editor.toDocument({ x: editor.viewport.width, y: editor.viewport.height })]
  const xs = corners.map((c) => c.x)
  const ys = corners.map((c) => c.y)
  const view = clampRect({ x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }, p.canvas)
  const out = [view]
  if (offset) out.push(clampRect({ ...view, x: view.x + offset.x, y: view.y + offset.y }, p.canvas))
  return out
}

/* ------------------------------------------------------------------ */
/* Writing                                                             */
/* ------------------------------------------------------------------ */

/** Lay colours over the target by a coverage, as one step (inserting the target first when it is new). */
async function writeRetouch(editor: ForgeEditor, target: { layer: ForgeLayer; isNew: boolean }, rect: PixelRect, color: Float32Array, coverage: Float32Array, label: string): Promise<boolean> {
  const p = editor.payload
  if (!p || !isPixelLayer(target.layer)) return false
  // the selection holds every retouch in
  const sel = selectionMask(editor)
  if (sel) for (let y = 0; y < rect.height; y++) for (let x = 0; x < rect.width; x++) coverage[y * rect.width + x] *= maskAt(sel, rect.x + x, rect.y + y)
  await editor.store.ensure(new Set(idsIn(target.layer.domain.tiles, rect).filter((id) => id.charCodeAt(0) === 99)))
  const res = composeRegion({ map: target.layer.domain.tiles, depth: p.depth, linear: p.color.linearBlend, rect, color, coverage }, editor.store, (px, d, c) => editor.store.intern(px, d, c))
  if (!res || !res.changes.length) return false
  if (target.isNew) return editor.insertLayer({ ...target.layer, domain: { ...target.layer.domain, tiles: res.map } } as ForgeLayer, label)
  return editor.apply({ op: 'tiles', target: { kind: 'layer', id: target.layer.id }, changes: res.changes }, label)
}

/* ------------------------------------------------------------------ */
/* Clone stamp and healing brush                                       */
/* ------------------------------------------------------------------ */

export type StrokeStart = 'ok' | 'noSource' | 'refused'

/** A healing stroke at pen-up: the cloned colours replaced by healed ones. */
function healStroke(s: PaintSession, picture: RetouchSource, sampler: Sampler, diffusion: number, canvas: { width: number; height: number }): void {
  const reg = s.painter.region()
  if (!reg) return
  // a ring of untouched pixels around the stroke: the membrane's edge
  const rect = clampRect(expand(reg.rect, 2), canvas)
  const n = rect.width * rect.height
  const dest = picture.read(rect)
  const src = new Float32Array(dest)
  const coverage = new Float32Array(n)
  const tmp = new Float32Array(4)
  for (let y = 0; y < rect.height; y++) {
    for (let x = 0; x < rect.width; x++) {
      const q = y * rect.width + x
      const gx = rect.x + x - reg.rect.x
      const gy = rect.y + y - reg.rect.y
      if (gx >= 0 && gy >= 0 && gx < reg.rect.width && gy < reg.rect.height) coverage[q] = reg.coverage[gy * reg.rect.width + gx]
      if (sampler(rect.x + x + 0.5, rect.y + y + 0.5, tmp)) src.set(tmp, q * 4)
    }
  }
  s.painter.setColors(rect, heal({ dest, src, coverage, w: rect.width, h: rect.height, diffusion }))
}

/**
 * Begin a clone or healing stroke. The source is the clone source in use;
 * aligned, its anchor is kept for every later stroke. The caller loads what
 * the stroke can reach first ({@link prepareRetouch} with {@link viewRects}).
 */
export function beginCloneStroke(editor: ForgeEditor, first: InputSample, docPerScreen: number, kind: 'clone' | 'healing', words: RetouchWords): StrokeStart {
  const st = editor.retouch
  const p = editor.payload
  const slot = st.slots[st.slot]
  const made = slot ? strokeMap(slot, first, st.aligned) : null
  if (!made || !p) return 'noSource'
  const target = retouchTarget(editor, words.retouchLayer)
  const picture = pictureFor(editor)
  if (!target || !picture) return 'refused'
  const map = made.map
  const sampler: Sampler = (x, y, out) => {
    const q = sourcePoint(map, x, y)
    picture.sample(q.x, q.y, out)
    return out[3] > 0
  }
  const ok = beginStroke(editor, first, {
    mode: 'paint',
    docPerScreen,
    brush: kind === 'clone' ? st.clone : st.heal,
    sampler,
    newLayer: target.isNew ? target.layer : undefined,
    noSymmetry: true,
    finish: kind === 'healing' ? (s) => healStroke(s, picture, sampler, st.diffusion, p.canvas) : undefined,
  })
  if (!ok) return 'refused'
  if (st.aligned && !slot.anchor) editor.setCloneSlot({ anchor: made.slot.anchor })
  return 'ok'
}

/* ------------------------------------------------------------------ */
/* Spot healing                                                        */
/* ------------------------------------------------------------------ */

/** Synthesised content for a small spot, in place: what spot healing's content-aware mode heals from. */
function synthesiseSpot(picture: RetouchSource, rect: PixelRect, coverage: Float32Array, canvas: { width: number; height: number }): Float32Array | null {
  const extent = Math.max(rect.width, rect.height)
  const around = clampRect(expand(rect, Math.max(24, extent)), canvas)
  if (around.width * around.height > 400_000) return null
  const n = around.width * around.height
  const pixels = picture.read(around)
  const hole = new Uint8Array(n)
  const valid = new Uint8Array(n)
  for (let y = 0; y < around.height; y++) {
    for (let x = 0; x < around.width; x++) {
      const gx = around.x + x - rect.x
      const gy = around.y + y - rect.y
      const q = y * around.width + x
      const inside = gx >= 0 && gy >= 0 && gx < rect.width && gy < rect.height && coverage[gy * rect.width + gx] > 0
      if (inside) hole[q] = 1
      else if (pixels[q * 4 + 3] > 0) valid[q] = 1
    }
  }
  const filled = contentAwareFill({ width: around.width, height: around.height, pixels, hole, valid, seed: 7 }, { patch: 7 })
  const out = new Float32Array(rect.width * rect.height * 4)
  for (let y = 0; y < rect.height; y++) {
    const from = ((rect.y + y - around.y) * around.width + (rect.x - around.x)) * 4
    out.set(filled.subarray(from, from + rect.width * 4), y * rect.width * 4)
  }
  return out
}

function spotHeal(s: PaintSession, picture: RetouchSource, editor: ForgeEditor, canvas: { width: number; height: number }): void {
  const reg = s.painter.region()
  if (!reg) return
  const st = editor.retouch
  const rect = clampRect(expand(reg.rect, 6), canvas)
  const n = rect.width * rect.height
  const coverage = new Float32Array(n)
  for (let y = 0; y < rect.height; y++) {
    for (let x = 0; x < rect.width; x++) {
      const gx = rect.x + x - reg.rect.x
      const gy = rect.y + y - reg.rect.y
      if (gx >= 0 && gy >= 0 && gx < reg.rect.width && gy < reg.rect.height) coverage[y * rect.width + x] = reg.coverage[gy * reg.rect.width + gx]
    }
  }
  const dest = picture.read(rect)
  let src: Float32Array | null = st.spot === 'content' ? synthesiseSpot(picture, rect, coverage, canvas) : null
  if (!src) {
    const match = proximityOffset(picture, rect, coverage)
    src = match ? picture.read({ ...rect, x: rect.x + match.dx, y: rect.y + match.dy }) : dest
  }
  s.painter.setColors(rect, heal({ dest, src, coverage, w: rect.width, h: rect.height, diffusion: st.diffusion }))
}

/** Begin a spot-healing stroke: it shows where it will heal, and heals at pen-up from a source it finds itself. */
export function beginSpotStroke(editor: ForgeEditor, first: InputSample, docPerScreen: number, words: RetouchWords): StrokeStart {
  const p = editor.payload
  const target = retouchTarget(editor, words.retouchLayer)
  const picture = pictureFor(editor)
  if (!p || !target || !picture) return 'refused'
  // while painting: the picture under the stroke, darkened, so the spot's extent shows
  const sampler: Sampler = (x, y, out) => {
    picture.sample(x, y, out)
    out[0] *= 0.45
    out[1] *= 0.45
    out[2] *= 0.45
    return out[3] > 0
  }
  const ok = beginStroke(editor, first, {
    mode: 'paint',
    docPerScreen,
    brush: editor.retouch.heal,
    sampler,
    newLayer: target.isNew ? target.layer : undefined,
    noSymmetry: true,
    finish: (s) => spotHeal(s, picture, editor, p.canvas),
  })
  return ok ? 'ok' : 'refused'
}

/* ------------------------------------------------------------------ */
/* Patch, red eye, content-aware fill                                  */
/* ------------------------------------------------------------------ */

/**
 * The patch tool: the selection healed from where it was dragged to
 * (source), or its content healed into where it was dragged to
 * (destination). Returns false without a selection or a move.
 */
export async function patchSelection(editor: ForgeEditor, offset: Pt, words: RetouchWords): Promise<boolean> {
  const p = editor.payload
  const mask = selectionMask(editor)
  const dx = Math.round(offset.x)
  const dy = Math.round(offset.y)
  if (!p || !mask || (!dx && !dy)) return false
  const target = retouchTarget(editor, words.retouchLayer)
  if (!target) return false
  const source = editor.retouch.patchMode === 'source'
  // where the healing happens, and the shift to where its content comes from
  const shift = source ? { x: dx, y: dy } : { x: -dx, y: -dy }
  const region = source ? mask.rect : { ...mask.rect, x: mask.rect.x + dx, y: mask.rect.y + dy }
  const rect = clampRect(expand(region, 2), p.canvas)
  if (!rect.width || !rect.height) return false
  const from = { ...rect, x: rect.x + shift.x, y: rect.y + shift.y }
  await prepareRetouch(editor, [rect, from], target.isNew ? null : target.layer)
  const picture = pictureFor(editor)
  if (!picture) return false
  const dest = picture.read(rect)
  const src = picture.read(from)
  const coverage = new Float32Array(rect.width * rect.height)
  const mx = source ? 0 : dx
  const my = source ? 0 : dy
  for (let y = 0; y < rect.height; y++) for (let x = 0; x < rect.width; x++) coverage[y * rect.width + x] = maskAt(mask, rect.x + x - mx, rect.y + y - my)
  const healed = heal({ dest, src, coverage, w: rect.width, h: rect.height, diffusion: editor.retouch.diffusion })
  // the patch writes the region the selection describes, not only inside the selection where it lands
  return writeUnmasked(editor, target, rect, healed, coverage, words.patch)
}

/** As {@link writeRetouch}, for the patch tool's destination mode: the selection is the source there, not a limit. */
async function writeUnmasked(editor: ForgeEditor, target: { layer: ForgeLayer; isNew: boolean }, rect: PixelRect, color: Float32Array, coverage: Float32Array, label: string): Promise<boolean> {
  const p = editor.payload
  if (!p || !isPixelLayer(target.layer)) return false
  await editor.store.ensure(new Set(idsIn(target.layer.domain.tiles, rect).filter((id) => id.charCodeAt(0) === 99)))
  const res = composeRegion({ map: target.layer.domain.tiles, depth: p.depth, linear: p.color.linearBlend, rect, color, coverage }, editor.store, (px, d, c) => editor.store.intern(px, d, c))
  if (!res || !res.changes.length) return false
  if (target.isNew) return editor.insertLayer({ ...target.layer, domain: { ...target.layer.domain, tiles: res.map } } as ForgeLayer, label)
  return editor.apply({ op: 'tiles', target: { kind: 'layer', id: target.layer.id }, changes: res.changes }, label)
}

/** Red eye inside a rectangle (a click's square or a dragged box). False when there was no red eye in it. */
export async function fixRedEyeIn(editor: ForgeEditor, area: PixelRect, words: RetouchWords): Promise<boolean> {
  const p = editor.payload
  if (!p) return false
  const rect = clampRect(area, p.canvas)
  if (rect.width < 4 || rect.height < 4) return false
  const target = retouchTarget(editor, words.retouchLayer)
  if (!target) return false
  await prepareRetouch(editor, [rect], target.isNew ? null : target.layer)
  const picture = pictureFor(editor)
  if (!picture) return false
  const px = picture.read(rect)
  const mask = redEyeMask(px, rect.width, rect.height, { pupil: editor.retouch.pupil })
  if (!mask.some((v) => v > 0)) return false
  return writeRetouch(editor, target, rect, fixRedEye(px, mask, { darken: editor.retouch.darken }), mask, words.redEye)
}

/**
 * Content-aware fill of the selection, from the band around it. The
 * synthesis runs in a worker; `onProgress` hears how far it is, and aborting
 * `signal` stops it with nothing written.
 */
export async function contentAwareFillSelection(editor: ForgeEditor, words: RetouchWords, onProgress: (fraction: number) => void, signal: AbortSignal): Promise<boolean> {
  const p = editor.payload
  const mask: MaskRegion | null = selectionMask(editor)
  if (!p || !mask) return false
  const st = editor.retouch
  const target = st.fillOutput === 'newLayer' ? retouchTarget(editor, words.fillLayer, true) : retouchTarget(editor, words.retouchLayer)
  if (!target) return false
  const rect = clampRect(expand(mask.rect, st.fillBand + 4), p.canvas)
  await prepareRetouch(editor, [rect], target.isNew ? null : target.layer)
  const picture = pictureFor(editor)
  if (!picture || signal.aborted) return false
  const n = rect.width * rect.height
  const pixels = picture.read(rect)
  const hole = new Uint8Array(n)
  const valid = new Uint8Array(n)
  const coverage = new Float32Array(n)
  let holes = 0
  for (let y = 0; y < rect.height; y++) {
    for (let x = 0; x < rect.width; x++) {
      const q = y * rect.width + x
      const m = maskAt(mask, rect.x + x, rect.y + y)
      coverage[q] = m
      if (m > 0.02) {
        hole[q] = 1
        holes++
      } else if (pixels[q * 4 + 3] > 0) valid[q] = 1
    }
  }
  if (!holes) return false
  const filled = await runFill({ width: rect.width, height: rect.height, pixels, hole, valid, seed: 7 }, onProgress, signal)
  if (signal.aborted) return false
  return writeUnmasked(editor, target, rect, filled, coverage, words.fill)
}

/* ------------------------------------------------------------------ */
/* Frequency separation                                                */
/* ------------------------------------------------------------------ */

/**
 * Split the active layer into low and high frequency layers above it — the
 * high one in Linear Light, so the two add back up to the original. One step.
 */
export async function separateLayerFrequencies(editor: ForgeEditor, radius: number, words: RetouchWords): Promise<boolean> {
  const p = editor.payload
  const layer = editor.activeLayer
  if (!p || !layer || !isPixelLayer(layer) || !editor.canEdit || radius <= 0) return false
  await editor.ensureLayers([layer])
  const source = retouchSource(p, editor.store, layer.id, 'current')
  const { low, high } = separateFrequencies({ source, tiles: layer.domain.tiles, depth: p.depth, linear: p.color.linearBlend, radius, intern: (px, d, c) => editor.store.intern(px, d, c) })
  const lowLayer = newLayer(words.lowFrequency, pixelDomain(low), orderAbove(p.tree, layer.id, layer.parentId), layer.parentId)
  const withLow: ForgePayload['tree'] = { ...p.tree, objects: { ...p.tree.objects, [lowLayer.id]: lowLayer } }
  const highLayer = newLayer(words.highFrequency, { ...pixelDomain(high), blend: 'linear-light' }, orderAbove(withLow, lowLayer.id, layer.parentId), layer.parentId)
  return editor.insertLayers([lowLayer, highLayer], words.frequency)
}

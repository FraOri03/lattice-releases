import { convert, srgbToLinear, type CreativeColor } from '../../../services/color'
import { isPixelLayer, type ForgeLayer, type ForgePayload, type TileMap } from '../model/types'
import { maxValue, type Channels } from '../raster/tiles'
import { fullSelection, normalizedSelection } from './quickMask'
import { StrokePainter, type PaintMode, type Sampler } from '../brush/painter'
import { Finger, opFor } from '../brush/ops'
import type { PaintTool } from '../brush/tools'
import { mirrored, StrokeEngine, type Dab, type InputSample } from '../brush/stroke'
import type { BrushSettings } from '../brush/brush'
import { selectionMask } from './selection'
import type { ForgeEditor } from './editor'

/**
 * A stroke in progress (28.5), on an editor: the engine that turns samples
 * into stamps, the painter that deposits them, and the preview the GPU shows
 * meanwhile — the active layer with its touched tiles replaced by temporary
 * ones.
 *
 * Input and drawing are decoupled. Samples arrive as fast as the pointer
 * reports them (a pen at 240 Hz, coalesced events in between) and are turned
 * into stamps at once; the preview is composed once per displayed frame, by
 * the canvas calling {@link flushStroke} before it draws — so the cost of a
 * frame is the pixels stamped since the last one, never the event rate.
 *
 * Letting go writes the touched tiles once, named by their content, as one
 * undoable step; the temporary tiles are let go.
 */

export interface PaintSession {
  /** The pixel layer being painted, as it was when the stroke began. */
  layer: ForgeLayer
  /** What the stroke paints: the layer's pixels, its mask, the selection or an alpha channel in quick-mask editing (28.4). */
  surface: 'content' | 'mask' | 'selection' | 'channel'
  /** Which channel, when the surface is one. */
  channelId?: string
  /** Four channels for pixels, one for a mask. */
  channels: Channels
  /** Its tiles then — what an undo goes back to, and which preview tiles are not temporary. */
  original: TileMap
  mode: PaintMode
  engine: StrokeEngine
  painter: StrokePainter
  /** The preview's tile map: the layer's, with each touched key a temporary tile. */
  preview: Record<string, string>
  /** The last sample, for the stroke's end. */
  last: InputSample | null
  /** When the oldest stamp not yet on screen was made (for pointer-to-mark latency). */
  pendingSince: number | null
  /** Stamps laid down since the preview was last composed. */
  stale: boolean
  /** A load of tiles the stroke reached and memory did not hold, under way. */
  loading: Promise<void> | null
  /** Symmetry fixed for the stroke: changing it mid-stroke would tear it. */
  symmetry: ForgeEditor['brushes']['symmetry']
  radial: number
  /** A layer that does not exist yet: the stroke inserts it when written (retouching on an empty layer). */
  pending: ForgeLayer | null
  /** Run on the stroke before it is written: healing recolours what was cloned. */
  finish: ((s: PaintSession) => void) | null
}

export interface StrokeOptions {
  mode: PaintMode
  /** Document pixels per screen pixel, for the steadying string. */
  docPerScreen: number
  seed?: number
  /** A brush other than the painting tool's: a retouching tool's own (28.7). */
  brush?: BrushSettings
  /** Paint what this returns at each pixel instead of the brush's colour: a clone. */
  sampler?: Sampler
  /** Paint onto this new layer, inserted when the stroke is written. */
  newLayer?: ForgeLayer
  /** Run on the stroke before it is written. */
  finish?: (s: PaintSession) => void
  /** Retouching is never mirrored. */
  noSymmetry?: boolean
  /** Paint the layer's pixels even when its mask is the edit target: a retouching tool's. */
  content?: boolean
  /** Which painting tool this stroke is (28.6): its own brush, and what it does at each stamp. The brush by default, the eraser when erasing. */
  tool?: PaintTool
}

/** A stroke colour (sRGB, 0..1) in the document's working values: linear light when it blends there. */
function workingRgb(c: readonly [number, number, number], linear: boolean): [number, number, number] {
  return linear ? [srgbToLinear(c[0]), srgbToLinear(c[1]), srgbToLinear(c[2])] : [c[0], c[1], c[2]]
}

function rgb(c: CreativeColor): [number, number, number] {
  const s = convert(c, 'srgb').components
  return [s[0], s[1], s[2]]
}

/**
 * Can the active layer take a stroke now? Locked, hidden, a transform open: no;
 * and its pixels only if they are the edit target, its mask only if that is.
 */
export function canStroke(editor: ForgeEditor): boolean {
  if (editor.transform || editor.floating) return false
  // quick mask edits the selection (or a channel), whatever layer is active
  if (editor.quickMask) return editor.canEdit
  return editor.activeTarget() === 'mask' ? editor.canPaintMask() : editor.canPaint()
}

/**
 * Begin a stroke at the first sample. The layer's tiles need not be in
 * memory: the stamps for a tile that is not wait for it (`painter.missing`).
 */
export function beginStroke(editor: ForgeEditor, first: InputSample, opts: StrokeOptions): boolean {
  const p = editor.payload
  const layer = opts.newLayer ?? editor.activeLayer
  if (!p || !layer || editor.stroke) return false
  // quick mask paints the selection (or a channel); else the mask when it is the edit target; unless the tool writes pixels only
  const quick = !opts.newLayer && !opts.content ? editor.quickMask : null
  const onMask = !quick && !opts.newLayer && !opts.content && editor.activeTarget() === 'mask'
  if (!onMask && !quick && !isPixelLayer(layer)) return false
  const busy = !!editor.transform || !!editor.floating
  if (opts.newLayer ? !editor.canEdit || busy : busy || (quick ? !editor.canEdit : onMask ? !editor.canPaintMask() : !editor.canPaint())) return false
  const mask = onMask ? layer.domain.mask : null
  if (onMask && !mask) return false
  const lockAlpha = !onMask && !quick && layer.domain.locks.alpha
  // the eraser on a layer whose transparency is locked paints the background colour, as the reference editors do;
  // on a mask, a channel or the quick mask it always does — they have no transparency to erase, only more or less of themselves
  const erasing = opts.mode === 'erase' && !lockAlpha && !onMask && !quick
  const tool: PaintTool = opts.tool ?? (opts.mode === 'erase' ? 'eraser' : 'brush')
  const brush: BrushSettings = opts.brush ?? editor.brushes[tool]
  const fg = opts.mode === 'erase' ? rgb(editor.colors.bg) : rgb(editor.colors.fg)
  // blur, sharpen, dodge, burn, sponge change pixels; smudge and the mixer carry a colour along. Both are this same stroke, with a different last step.
  const op = opts.sampler ? null : opFor(tool, editor.brushes.options)
  const carries = !opts.sampler && (tool === 'smudge' || tool === 'mixer')
  // they have nothing to work on in a mask or a quick mask, and a stroke that cannot work says so rather than painting something else
  if ((op || carries) && (onMask || quick)) return false
  let surface: PaintSession['surface'] = onMask ? 'mask' : 'content'
  let map: TileMap = onMask ? (mask as NonNullable<typeof mask>).tiles : (layer.domain as { tiles: TileMap }).tiles
  let channels: Channels = onMask ? 1 : 4
  let background = onMask ? (mask as NonNullable<typeof mask>).background * maxValue(p.depth) : 0
  let channelId: string | undefined
  if (quick) {
    channels = 1
    background = 0
    if (quick.source === 'selection') {
      surface = 'selection'
      // no selection is everything selected: painting black into it takes pixels out
      map = p.selection ?? fullSelection(p)
    } else {
      const c = p.channels.find((ch) => ch.id === (quick.source as { channel: string }).channel)
      if (!c) return false
      surface = 'channel'
      channelId = c.id
      map = c.tiles
    }
  }
  const engine = new StrokeEngine(brush, { foreground: fg, background: rgb(editor.colors.bg), docPerScreen: opts.docPerScreen, seed: opts.seed ?? (Math.floor(first.time) & 0xffff) })
  const finger = carries
    ? new Finger(
        { mode: tool === 'mixer' ? 'mixer' : 'smudge', strength: editor.brushes.options.strength, wetness: editor.brushes.options.wetness, load: editor.brushes.options.load, mix: editor.brushes.options.mix, loaded: workingRgb(fg, p.color.linearBlend) },
        map,
        p.depth,
        p.color.linearBlend,
        editor.store,
      )
    : null
  const painter = new StrokePainter(editor.store, {
    map,
    depth: p.depth,
    linear: p.color.linearBlend,
    canvas: p.canvas,
    brush,
    op,
    aliased: tool === 'pencil',
    onDab: finger ? (d) => finger.onDab(d) : null,
    mode: erasing ? 'erase' : 'paint',
    blend: opts.mode === 'erase' || onMask || quick ? 'normal' : brush.blend,
    // painting the selection itself is not held back by it
    selection: quick ? null : selectionMask(editor),
    lockAlpha,
    sampler: opts.sampler ?? finger?.sampler ?? null,
    channels,
    background,
  })
  editor.stroke = {
    layer,
    surface,
    channelId,
    channels,
    original: map,
    mode: opts.mode,
    engine,
    painter,
    preview: { ...map },
    last: first,
    pendingSince: null,
    stale: false,
    loading: null,
    symmetry: opts.noSymmetry ? 'none' : editor.brushes.symmetry,
    radial: editor.brushes.radial,
    pending: opts.newLayer ?? null,
    finish: opts.finish ?? null,
  }
  deposit(editor, engine.begin(first), first.time)
  return true
}

function deposit(editor: ForgeEditor, dabs: Dab[], inputTime: number): void {
  const s = editor.stroke
  const p = editor.payload
  if (!s || !p || !dabs.length) return
  s.painter.deposit(mirrored(dabs, s.symmetry, p.canvas, s.radial))
  if (s.pendingSince === null) s.pendingSince = inputTime
  s.stale = true
  if (s.painter.waitingTiles && !s.loading) load(editor, s)
  editor.requestFrame()
}

/** Bring in the tiles the stroke reached that memory did not hold; their stamps follow. */
function load(editor: ForgeEditor, s: PaintSession): void {
  const ids = s.painter.missing
  if (!ids.length) return
  s.loading = editor.store
    .ensure(new Set(ids))
    .catch(() => {})
    .then(() => {
      s.loading = null
      if (editor.stroke !== s) return
      if (s.painter.retry()) {
        s.stale = true
        editor.requestFrame()
      }
      // a tile can be missing for good (its blob is lost): stop asking for what never comes
      const still = s.painter.missing.filter((id) => !editor.store.isMissing(id))
      if (still.length) load(editor, s)
    })
}

/** More samples, in order — a move's coalesced events. */
export function strokeTo(editor: ForgeEditor, samples: readonly InputSample[]): void {
  const s = editor.stroke
  if (!s || !samples.length) return
  s.last = samples[samples.length - 1]
  deposit(editor, s.engine.add(samples), samples[0].time)
}

/** The pen resting: an airbrush keeps depositing. */
export function restStroke(editor: ForgeEditor, time: number): void {
  const s = editor.stroke
  if (!s) return
  deposit(editor, s.engine.rest(time), time)
}

/**
 * Compose what was stamped since the last frame into temporary tiles and show
 * them. The canvas calls this once per frame, before drawing; it does not
 * announce a change (the frame being drawn is the announcement).
 */
export function flushStroke(editor: ForgeEditor): boolean {
  const s = editor.stroke
  const p = editor.payload
  if (!s || !p || !s.stale) return false
  s.stale = false
  const keys = s.painter.takeDirty()
  if (!keys.length) return false
  for (const key of keys) {
    const px = s.painter.result(key)
    if (!px) continue
    const old = s.preview[key]
    s.preview[key] = editor.store.internTemp(px, p.depth, s.channels)
    if (old && old !== s.original[key]) editor.store.dropTemp(old)
  }
  editor.setPreview(previewPayload(p, s), true)
  return true
}

function previewPayload(p: ForgePayload, s: PaintSession): ForgePayload {
  const current = s.pending ?? p.tree.objects[s.layer.id]
  if (s.surface === 'selection') return { ...p, selection: { ...s.preview } as TileMap }
  if (s.surface === 'channel') return { ...p, channels: p.channels.map((c) => (c.id === s.channelId ? { ...c, tiles: { ...s.preview } as TileMap } : c)) }
  if (s.surface === 'mask') {
    if (!current?.domain.mask) return p
    const masked = { ...current, domain: { ...current.domain, mask: { ...current.domain.mask, tiles: { ...s.preview } as TileMap } } } as ForgeLayer
    return { ...p, tree: { ...p.tree, objects: { ...p.tree.objects, [masked.id]: masked } } }
  }
  if (!current || !isPixelLayer(current)) return p
  const layer = { ...current, domain: { ...current.domain, tiles: { ...s.preview } as TileMap } } as ForgeLayer
  return { ...p, tree: { ...p.tree, objects: { ...p.tree.objects, [layer.id]: layer } } }
}

/** The frame that shows the stroke has been drawn: how long its oldest stamp waited, recorded. */
export function markPresented(editor: ForgeEditor, now: number): void {
  const s = editor.stroke
  if (!s || s.pendingSince === null || s.stale) return
  editor.recordLatency(now - s.pendingSince)
  s.pendingSince = null
}

/** Let the temporary tiles of a stroke go. */
function dropPreview(editor: ForgeEditor, s: PaintSession): void {
  for (const [key, id] of Object.entries(s.preview)) if (id !== s.original[key]) editor.store.dropTemp(id)
}

/**
 * The pen lifted: the stroke written as the touched tiles, named by their
 * content — one step. Waits for any tile the stroke reached that is still
 * loading, so nothing it covered is lost.
 */
export async function endStroke(editor: ForgeEditor, label: string): Promise<boolean> {
  const s = editor.stroke
  const p = editor.payload
  if (!s || !p) return false
  const lastDabs = s.engine.finish(s.last)
  if (lastDabs.length) s.painter.deposit(mirrored(lastDabs, s.symmetry, p.canvas, s.radial))
  for (let tries = 0; s.painter.waitingTiles && tries < 4; tries++) {
    await editor.store.ensure(new Set(s.painter.missing)).catch(() => {})
    if (editor.stroke !== s) return false
    s.painter.retry()
  }
  s.finish?.(s)
  const changes: { key: string; before: string | null; after: string | null }[] = []
  for (const key of s.painter.touched) {
    const px = s.painter.result(key)
    if (!px) continue
    const after = editor.store.intern(px, p.depth, s.channels)
    const before = s.original[key] ?? null
    if (after !== before) changes.push({ key, before, after })
  }
  dropPreview(editor, s)
  editor.stroke = null
  editor.lastStrokeEnd = s.last ? { x: s.last.x, y: s.last.y } : null
  if (!changes.length) {
    editor.setPreview(null)
    return false
  }
  if (s.pending && isPixelLayer(s.pending)) {
    // the new layer, written with what was painted on it: one step
    const tiles: Record<string, string> = { ...s.pending.domain.tiles }
    for (const c of changes) {
      if (c.after) tiles[c.key] = c.after
      else delete tiles[c.key]
    }
    const inserted = editor.insertLayer({ ...s.pending, domain: { ...s.pending.domain, tiles } } as ForgeLayer, label)
    if (!inserted) editor.setPreview(null)
    return inserted
  }
  if (s.surface === 'selection') {
    // the selection is a field of the document: the map it had, with what the stroke changed, as one step
    const next: Record<string, string> = { ...s.original }
    for (const c of changes) {
      if (c.after) next[c.key] = c.after
      else delete next[c.key]
    }
    const done = editor.apply({ op: 'doc', before: { selection: p.selection }, after: { selection: normalizedSelection(p, next) } }, label)
    if (!done) editor.setPreview(null)
    return done
  }
  const target = s.surface === 'channel' ? { kind: 'channel' as const, id: s.channelId as string } : { kind: s.surface === 'mask' ? ('mask' as const) : ('layer' as const), id: s.layer.id }
  const applied = editor.apply({ op: 'tiles', target, changes }, label)
  if (!applied) editor.setPreview(null)
  return applied
}

/** Abandon the stroke: nothing is written. */
export function cancelStroke(editor: ForgeEditor): void {
  editor.abandonStroke()
}

/** A whole stroke at once, from samples — a straight Shift-line, a test, a replay. */
export async function paintStroke(editor: ForgeEditor, samples: readonly InputSample[], opts: StrokeOptions, label: string): Promise<boolean> {
  if (!samples.length || !beginStroke(editor, samples[0], opts)) return false
  strokeTo(editor, samples.slice(1))
  return endStroke(editor, label)
}

/** Samples along a straight line, one per pixel — what Shift-click paints from the last stroke's end. */
export function lineSamples(from: { x: number; y: number }, to: InputSample): InputSample[] {
  const n = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y)))
  const out: InputSample[] = []
  for (let i = 0; i <= n; i++) out.push({ ...to, x: from.x + ((to.x - from.x) * i) / n, y: from.y + ((to.y - from.y) * i) / n, time: to.time + i * 0.01 })
  return out
}

/** The next brush size a key steps to, in the reference editors' steps: finer when small. */
export function stepSize(size: number, direction: 1 | -1): number {
  const stepFor = (s: number) => (s < 10 ? 1 : s < 100 ? 10 : s < 200 ? 25 : s < 500 ? 50 : 100)
  if (direction > 0) {
    const step = stepFor(size)
    return Math.min(5000, Math.floor(size / step) * step + step)
  }
  // going down, the step is the one of the size just below: 10 goes to 9, not to 0
  const step = stepFor(size - 0.5)
  return Math.max(1, Math.ceil(size / step) * step - step)
}

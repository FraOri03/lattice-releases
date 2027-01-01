import { useEffect, useRef, useState } from 'react'
import { pan, viewMatrix, zoomTo } from '@/lib/creative/shell/viewport'
import { applyToPoint, invert } from '@/lib/creative/object/transform'
import type { WorkMode } from '@/lib/creative/shell/workMode'
import { isMutable } from '@/lib/creative/shell/workMode'
import { creativeMemory } from '@/lib/creative/perf/memory'
import { linearToSrgb, srgb } from '@/lib/creative/services/color'
import type { ForgeEditor, SampleFrom } from '@/lib/creative/modes/forge/editor/editor'
import { ForgeRenderer, type RenderStats } from '@/lib/creative/modes/forge/render/compositor'
import { ellipseShape, feather as featherMask, maskAt, polygonShape, rectShape, type MaskRegion, type SelectionMode } from '@/lib/creative/modes/forge/raster/mask'
import { liveWire, ANCHOR_EVERY } from '@/lib/creative/modes/forge/raster/livewire'
import { applyH, invertH, multiplyH, rectToQuad, type Homography } from '@/lib/creative/modes/forge/raster/transform'
import type { Resampling } from '@/lib/creative/modes/forge/raster/resample'
import type { PixelSource } from '@/lib/creative/modes/forge/raster/pixelSource'
import { proofForRender } from '@/lib/creative/modes/forge/editor/proof'
import { clearSelected, cropTo, deselect, quickSelectAlong, selectionMask, selectShape, sourceFor, wandAt } from '@/lib/creative/modes/forge/editor/selection'
import { beginTransform, cancelTransform, commitTransform, setTransformMatrix, transformQuad } from '@/lib/creative/modes/forge/editor/transformSession'
import { beginStroke, cancelStroke, canStroke, endStroke, flushStroke, lineSamples, markPresented, paintStroke, restStroke, strokeTo } from '@/lib/creative/modes/forge/editor/painting'
import type { InputSample } from '@/lib/creative/modes/forge/brush/stroke'
import { anchorOffset, previewMap, sourcePoint } from '@/lib/creative/modes/forge/retouch/cloneMath'
import type { RetouchSource } from '@/lib/creative/modes/forge/retouch/source'
import type { ForgePayload } from '@/lib/creative/modes/forge/model/types'
import { beginCloneStroke, beginSpotStroke, fixRedEyeIn, patchSelection, pictureFor, prepareRetouch, viewRects } from '@/lib/creative/modes/forge/editor/retouching'
import { axisValue, setAdjustment, valueBelow } from '@/lib/creative/modes/forge/editor/adjusting'
import { isAdjustmentLayer, isTextLayer } from '@/lib/creative/modes/forge/model/types'
import { normalizeCurve, monotoneCurve } from '@/lib/creative/modes/forge/raster/curve'
import { adjustWords } from './ForgeAdjustPanels'
import { useCanvasWheel } from '../useCanvasWheel'
import { installForgeDevHooks, registerForgeCanvas } from './forgeDevHooks'
import type { PatternKind } from '@/lib/creative/modes/forge/model/fill'
import type { RasterGradientStyle } from '@/lib/creative/services/gradientRamp'
import type { PaintTool } from '@/lib/creative/modes/forge/brush/tools'
import { bucketFill, canFill, gradientDrag } from '@/lib/creative/modes/forge/editor/fills'
import { drawOverlay, transformHandleAt, type ClonePreview, type Gesture, type PathOverlay, type Pt } from './forgeOverlay'
import { veilTiles } from './forgeVeil'
import { EditTargetBadge, editTargetRing, vectorWords } from './ForgeMaskPanels'
import { toolName as toolNameOf } from './ForgeBrushPanels'
import { penDown, penFinish, penMove, penGeometry, penUp, type PenState } from '@/lib/creative/modes/forge/editor/vectorMask'
import { addShapeLayer } from '@/lib/creative/modes/forge/editor/vectorLayers'
import { beginTextEdit, createAreaText, createPointText, endTextEdit, rangeAt, setTextCaret, textAt, textOffsetAt } from '@/lib/creative/modes/forge/editor/textEditing'
import { onFontsChanged } from '@/lib/creative/modes/forge/computed/textEngine'
import { FORGE_SHAPE_TOOLS } from '@/lib/creative/modes/forge/install'
import { defaultShape, degenerate, shapeFromDrag, shapeGeometry, type ShapeKind } from '@/lib/creative/modes/trace/geometry/shapes'
import { vectorWords as shapeWords } from './ForgeTypePanel'
import { ForgeTextInput } from './ForgeTextInput'
import { drawTextOverlay } from './forgeTextOverlay'
import { useForgeText } from './useForgeText'

/**
 * Forge's canvas: the GPU surface (28.1), the tools that select and
 * transform (28.2), the brush and the eraser (28.5), and the retouching
 * tools (28.7).
 *
 * The picture is drawn by `ForgeRenderer` from the editor's tiles; nothing on
 * it is a DOM element (#159's one rule). Over it, a 2D canvas draws only
 * interface — the selection's ants, a tool's shape, the crop and the
 * transform box, the brush's outline. A frame is drawn when the editor
 * changes, when a tile arrives, while a stroke grows, while the renderer has
 * work left, and while ants march.
 *
 * A stroke reads every sample the pointer has — a pen's coalesced events
 * between two frames, its pressure, tilt and rotation — and the preview is
 * composed once per frame, just before it is drawn (`painting.ts`).
 */

export interface ForgeToolOptions {
  autoSelect: boolean
  sampleSize: 1 | 3 | 5
  sampleFrom: SampleFrom
  /** The options bar's selection mode; modifiers held at the press override it. */
  selectMode: SelectionMode
  marqueeShape: 'rect' | 'ellipse'
  feather: number
  antialias: boolean
  lassoKind: 'free' | 'polygon' | 'magnetic'
  wandKind: 'wand' | 'quick'
  tolerance: number
  contiguous: boolean
  sampleAll: boolean
  quickRadius: number
  interpolation: Resampling
  /** The paint bucket (28.6): what it pours, and the pattern when it is one. */
  fillWith: 'foreground' | 'background' | 'pattern'
  pattern: PatternKind
  patternScale: number
  fillOpacity: number
  /** The gradient tool (28.6). */
  gradientStyle: RasterGradientStyle
  gradientReverse: boolean
  gradientOpacity: number
}

export const DEFAULT_TOOL_OPTIONS: ForgeToolOptions = {
  autoSelect: false,
  sampleSize: 1,
  sampleFrom: 'merged',
  selectMode: 'new',
  marqueeShape: 'rect',
  feather: 0,
  antialias: true,
  lassoKind: 'free',
  wandKind: 'wand',
  tolerance: 32,
  contiguous: true,
  sampleAll: false,
  quickRadius: 12,
  interpolation: 'bicubic',
  fillWith: 'foreground',
  pattern: 'checker',
  patternScale: 32,
  fillOpacity: 1,
  gradientStyle: 'linear',
  gradientReverse: false,
  gradientOpacity: 1,
}

export interface ForgeCanvasProps {
  editor: ForgeEditor
  workMode: WorkMode
  activeTool: string
  options: ForgeToolOptions
  onStats?: (stats: RenderStats) => void
  /** Something to say near the canvas — a tool with nothing to act on. */
  onHint?: (hint: string | null) => void
  /**
   * `develop`: the photograph alone on a neutral grey, as a photo developer
   * shows it — no checkerboard, no pasteboard of the theme's colour around an
   * artboard (Photo develop, 2026-11-21).
   */
  surround?: 'develop'
}

/** The tools this canvas draws with; the rest arrive with their subphase. */
const BUILT = new Set([
  'select',
  'hand',
  'zoom',
  'eyedropper',
  'forge.marquee',
  'forge.lasso',
  'forge.wand',
  'forge.crop',
  'forge.pen',
  'transform',
  'forge.brush',
  'forge.pencil',
  'forge.mixer',
  'forge.eraser',
  'forge.blur',
  'forge.sharpen',
  'forge.smudge',
  'forge.dodge',
  'forge.burn',
  'forge.sponge',
  'forge.clone',
  'forge.heal',
  'forge.gradient',
  'forge.bucket',
  'text',
  ...FORGE_SHAPE_TOOLS.map((name) => `forge.${name}`),
])

/** The retouching tools: the clone stamp, and the healing tool's kinds (spot, healing, patch, red eye). */
const RETOUCH = new Set(['forge.clone', 'forge.heal'])

/** The painting tools, and the brush each paints with: every one is the one stroke engine (28.6). */
export const PAINT: Readonly<Record<string, PaintTool>> = {
  'forge.brush': 'brush',
  'forge.pencil': 'pencil',
  'forge.mixer': 'mixer',
  'forge.eraser': 'eraser',
  'forge.blur': 'blur',
  'forge.sharpen': 'sharpen',
  'forge.smudge': 'smudge',
  'forge.dodge': 'dodge',
  'forge.burn': 'burn',
  'forge.sponge': 'sponge',
}

/** The tools that lay colour down, and so take the Alt-click that samples it. */
const COLOUR_TOOLS: ReadonlySet<PaintTool> = new Set(['brush', 'pencil', 'mixer'])

/** The shape tools (28.11), and the kind of shape each draws. */
const SHAPES: Readonly<Record<string, ShapeKind>> = Object.fromEntries(FORGE_SHAPE_TOOLS.map((name) => [`forge.${name}`, name]))

/** Which subphase builds a tool not built yet — what the canvas says when it is chosen. */
const ARRIVES: Readonly<Record<string, string>> = {}

type Drag =
  | { kind: 'pan'; x: number; y: number }
  | { kind: 'zoom'; x: number; y: number; startScale: number; anchor: Pt }
  | { kind: 'move'; startDoc: Pt; ready: boolean; pending: Promise<boolean> }
  | { kind: 'moveSelection'; startDoc: Pt; ready: boolean; pending: Promise<boolean> }
  | { kind: 'sample'; alt: boolean }
  | { kind: 'marquee'; a: Pt; b: Pt; mode: SelectionMode; alt: boolean }
  | { kind: 'lasso'; points: Pt[]; mode: SelectionMode }
  | { kind: 'quick'; points: Pt[]; mode: SelectionMode }
  | { kind: 'crop'; a: Pt; b: Pt }
  | { kind: 'xform'; handle: number; startDoc: Pt; start: Homography; startQuad: Pt[]; mods: { ctrl: boolean; shift: boolean; alt: boolean } }
  | { kind: 'paint'; timer: ReturnType<typeof setInterval> | null }
  | { kind: 'pen' }
  | { kind: 'shape'; shape: ShapeKind; a: Pt; b: Pt; shift: boolean; alt: boolean }
  | { kind: 'textBox'; a: Pt; b: Pt }
  | { kind: 'textSelect'; id: string; anchor: number }
  | { kind: 'gradient'; a: Pt; b: Pt }
  | { kind: 'retouch'; queue: InputSample[]; begun: boolean; ended: boolean; label: string }
  | { kind: 'patch'; start: Pt; offset: Pt }
  | { kind: 'redEye'; a: Pt; b: Pt }
  | { kind: 'targetCurve'; layerId: string; channel: 'master' | 'red' | 'green' | 'blue'; x: number; y0: number; startY: number }

/** A polygonal or magnetic lasso: it lives across clicks, not one drag. */
interface Outline {
  kind: 'polygon' | 'magnetic'
  points: Pt[]
  /** The magnetic lasso's path from its last fixed point to the pointer. */
  live: Pt[]
  cursor: Pt | null
  mode: SelectionMode
  source: PixelSource | null
}

function themeColors(el: HTMLElement, surround?: 'develop'): { background: [number, number, number]; checker: [[number, number, number], [number, number, number]] } {
  const style = getComputedStyle(el)
  const parse = (value: string, fallback: [number, number, number]): [number, number, number] => {
    const m = /^#([0-9a-f]{6})$/i.exec(value.trim())
    if (!m) return fallback
    const n = parseInt(m[1], 16)
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
  }
  if (surround === 'develop') {
    // one neutral grey, in every theme: a photograph is judged against neutral, not the interface's colour
    const grey = parse(style.getPropertyValue('--develop-surround'), [0.17, 0.17, 0.18])
    return { background: grey, checker: [grey, grey] }
  }
  const background = parse(style.getPropertyValue('--bg'), [0.12, 0.12, 0.13])
  const dark = background[0] + background[1] + background[2] < 1.5
  return {
    background,
    checker: dark
      ? [
          [0.36, 0.36, 0.38],
          [0.28, 0.28, 0.3],
        ]
      : [
          [1, 1, 1],
          [0.85, 0.85, 0.86],
        ],
  }
}

/** The selection mode a press means: Shift adds, Alt subtracts, both intersect (25.3); else the bar's. */
export function modeFrom(e: { shiftKey: boolean; altKey: boolean }, fallback: SelectionMode): SelectionMode {
  if (e.shiftKey && e.altKey) return 'intersect'
  if (e.shiftKey) return 'add'
  if (e.altKey) return 'subtract'
  return fallback
}

/** How long a view may be incomplete before it says how far along it is. */
const ARRIVING_AFTER_MS = 500

export function ForgeCanvas({ editor, workMode, activeTool, options, onStats, onHint, surround }: ForgeCanvasProps) {
  const surroundRef = useRef(surround)
  surroundRef.current = surround
  const text = useForgeText()
  const hostRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const rendererRef = useRef<ForgeRenderer | null>(null)
  const [gpu, setGpu] = useState<'ok' | 'missing' | 'lost'>('ok')
  const [hint, setHint] = useState<string | null>(null)
  /** How much of the view has arrived, when it is taking a while; null when it is all there. */
  const [arriving, setArriving] = useState<number | null>(null)
  const incompleteSince = useRef<number | null>(null)
  const drag = useRef<Drag | null>(null)
  const outlineRef = useRef<Outline | null>(null)
  /** The pen's state across clicks: the subpath being drawn, and what is held (28.4). */
  const penRef = useRef<PenState | null>(null)
  const spaceHeld = useRef(false)
  const schedule = useRef<() => void>(() => {})
  const statsRef = useRef(onStats)
  statsRef.current = onStats
  const optionsRef = useRef(options)
  optionsRef.current = options
  const toolRef = useRef(activeTool)
  toolRef.current = activeTool
  /** Where the pointer is over the canvas, in document pixels: where the brush's outline is drawn. */
  const hoverRef = useRef<Pt | null>(null)
  /** The picture the clone source preview reads, kept while the document and the sample mode stay. */
  const previewPicture = useRef<{ payload: ForgePayload; key: string; picture: RetouchSource } | null>(null)
  const readOnly = !isMutable(workMode)
  const t = text

  // the renderer, for as long as the canvas is mounted
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let renderer: ForgeRenderer
    try {
      renderer = new ForgeRenderer(canvas)
    } catch {
      setGpu('missing')
      return
    }
    rendererRef.current = renderer
    const lost = () => setGpu('lost')
    renderer.onRestore = () => {
      setGpu('ok')
      schedule.current()
    }
    canvas.addEventListener('webglcontextlost', lost)
    // memory pressure (25.7): textures can all be made again, so they go first
    const off = creativeMemory.onRelief((step) => {
      if (step.actions.includes('drop-every-cache')) renderer.relieve()
    })
    return () => {
      canvas.removeEventListener('webglcontextlost', lost)
      off()
      renderer.dispose()
      if (rendererRef.current === renderer) rendererRef.current = null
    }
  }, [])

  // the surface's size is the view's
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      editor.resizeView(Math.round(width), Math.round(height))
    })
    observer.observe(host)
    return () => observer.disconnect()
  }, [editor])

  /** What the overlay shows of the gesture in progress. */
  const gesture = (): Gesture => {
    const d = drag.current
    if (d?.kind === 'marquee') return { kind: 'marquee', shape: d.alt ? 'ellipse' : optionsRef.current.marqueeShape, a: d.a, b: d.b }
    if (d?.kind === 'shape') {
      const params = shapeFromDrag(d.shape, d.a, d.b, d)
      return degenerate(params) ? null : { kind: 'shape', geometry: shapeGeometry(params) }
    }
    if (d?.kind === 'textBox') return { kind: 'marquee', shape: 'rect', a: d.a, b: d.b }
    if (d?.kind === 'redEye') return { kind: 'marquee', shape: 'rect', a: d.a, b: d.b }
    if (d?.kind === 'lasso') return { kind: 'lasso', points: d.points, closed: false }
    if (d?.kind === 'crop') return { kind: 'crop', a: d.a, b: d.b }
    if (d?.kind === 'gradient') return { kind: 'line', a: d.a, b: d.b }
    const o = outlineRef.current
    if (o) return { kind: 'lasso', points: [...o.points, ...o.live], closed: false, cursor: o.kind === 'polygon' ? o.cursor : null }
    const crop = editor.cropRect
    if (crop) return { kind: 'crop', a: { x: crop.x, y: crop.y }, b: { x: crop.x + crop.width, y: crop.y + crop.height } }
    const quad = transformQuad(editor)
    if (quad) return { kind: 'transform', quad }
    return null
  }

  /** The vector mask's path, drawn while the pen is the tool (28.4). */
  const penOverlay = (): PathOverlay | null => {
    if (toolRef.current !== 'forge.pen') return null
    const layer = editor.activeLayer
    const geometry = penGeometry(editor, layer)
    if (!layer || !geometry) return null
    const pen = penRef.current
    const mine = pen && pen.layerId === layer.id
    return { geometry, drawing: mine ? pen.drawing : null, hold: mine && pen.hold ? { subpath: pen.hold.subpath, anchor: pen.hold.anchor } : null }
  }

  /** The painting tool's outline at the pointer, and the symmetry it paints with. */
  const paintCursor = (selection: MaskRegion | null) => {
    const tool = toolRef.current
    if (RETOUCH.has(tool)) {
      // the retouching brushes: an outline, never mirrored; the patch and red eye are drawn as shapes
      const kind = tool === 'forge.clone' ? 'clone' : editor.retouch.healKind
      if (kind === 'patch' || kind === 'redEye') return null
      const brush = kind === 'clone' ? editor.retouch.clone : editor.retouch.heal
      return { at: hoverRef.current, diameter: brush.size, roundness: brush.tip.roundness, angle: brush.tip.angle, symmetry: 'none' as const, radial: 0 }
    }
    const target = PAINT[tool]
    if (!target) return null
    const brush = editor.brushes[target]
    // a selection holds a stroke off what it does not cover: said at the tip, where the person is looking (#164).
    // The quick mask and the channels paint the selection itself, so nothing is held off there
    const at = hoverRef.current
    const blocked = !!(selection && at && !editor.quickMask && maskAt(selection, Math.floor(at.x), Math.floor(at.y)) <= 0)
    return { at, diameter: brush.size, roundness: brush.tip.roundness, angle: brush.tip.angle, symmetry: editor.brushes.symmetry, radial: editor.brushes.radial, blocked }
  }

  /**
   * The clone source under the brush before a stroke (#165: "Clone source is
   * always visible"): the source's pixels where the stroke would put them,
   * clipped to the tip, and a mark at the source point.
   */
  const clonePreview = (): ClonePreview | null => {
    const tool = toolRef.current
    const st = editor.retouch
    const cloning = tool === 'forge.clone' || (tool === 'forge.heal' && st.healKind === 'healing')
    const at = hoverRef.current
    const slot = st.slots[st.slot]
    const p = editor.payload
    if (!cloning || !at || !slot?.source || !p || drag.current?.kind === 'retouch') return null
    const map = previewMap(slot, at, st.aligned)
    const m = viewMatrix(editor.viewport)
    const mark = map ? applyToPoint(m, sourcePoint(map, at.x, at.y)) : null
    if (!map || !mark) return null
    if (!st.overlay) return { data: null, size: 0, step: 1, x: 0, y: 0, opacity: 0, mark }
    const key = `${st.sample}:${editor.activeLayerId}`
    let cache = previewPicture.current
    if (!cache || cache.payload !== p || cache.key !== key) {
      const picture = pictureFor(editor)
      if (!picture) return null
      cache = { payload: p, key, picture }
      previewPicture.current = cache
    }
    const brush = tool === 'forge.clone' ? st.clone : st.heal
    const r = (brush.size * editor.viewport.scale) / 2
    const inv = invert(m)
    if (r < 2 || !inv) return { data: null, size: 0, step: 1, x: 0, y: 0, opacity: 0, mark }
    const span = Math.ceil(2 * r) + 2
    const step = Math.max(1, Math.ceil(span / 160))
    const n = Math.ceil(span / step)
    const data = new Uint8ClampedArray(n * n * 4)
    const center = applyToPoint(m, at)
    const x0 = center.x - span / 2
    const y0 = center.y - span / 2
    const tmp = new Float32Array(4)
    const linear = p.color.linearBlend
    for (let jy = 0; jy < n; jy++) {
      for (let ix = 0; ix < n; ix++) {
        const sx = x0 + (ix + 0.5) * step
        const sy = y0 + (jy + 0.5) * step
        if (Math.hypot(sx - center.x, sy - center.y) > r) continue
        const d = applyToPoint(inv, { x: sx, y: sy })
        const q = sourcePoint(map, d.x, d.y)
        cache.picture.get(Math.floor(q.x), Math.floor(q.y), tmp)
        const o = (jy * n + ix) * 4
        for (let ch = 0; ch < 3; ch++) data[o + ch] = Math.round((linear ? linearToSrgb(tmp[ch]) : tmp[ch]) * 255)
        data[o + 3] = Math.round(tmp[3] * 255)
      }
    }
    return { data, size: n, step, x: x0, y: y0, opacity: st.overlayOpacity, mark }
  }

  /** The patch tool's selection, moved with the pointer while it is dragged. */
  const patchOffset = (): Pt | null => {
    const d = drag.current
    return d?.kind === 'patch' ? d.offset : null
  }

  // a frame whenever something changed, and while the renderer has work left or ants march
  useEffect(() => {
    let raf = 0
    let dirty = false
    let last: RenderStats | undefined
    const frame = () => {
      raf = 0
      if (!dirty) return
      dirty = false
      const renderer = rendererRef.current
      // what was stamped since the last frame, composed once, just before it is drawn
      flushStroke(editor)
      const shown = editor.shown
      const host = hostRef.current
      if (!renderer || !shown || !host || renderer.lost || !editor.viewport.width) return
      const colors = themeColors(host, surroundRef.current)
      const dpr = window.devicePixelRatio || 1
      const stats = renderer.render({
        payload: shown,
        store: editor.store,
        pyramid: editor.pyramid,
        viewport: editor.viewport,
        dpr,
        pixelGrid: editor.pixelGrid,
        floating: editor.floating,
        clipWarnings: editor.clipWarnings,
        proof: proofForRender(editor.payload?.color.rgb ?? 'srgb', editor.proof),
        background: colors.background,
        checker: colors.checker,
      })
      last = stats
      statsRef.current?.(stats)
      // a large image's first view takes seconds; past the first moment it says so (25.7), in steps a person can read
      if (stats.drawn >= stats.visible) {
        incompleteSince.current = null
        setArriving(null)
      } else {
        const now = performance.now()
        incompleteSince.current ??= now
        if (now - incompleteSince.current > ARRIVING_AFTER_MS) setArriving(Math.floor((stats.drawn / stats.visible) * 10) * 10)
      }
      // the Filters panel says when what it shows is a proxy
      if (!!stats.proxy !== editor.filterProxy) {
        editor.filterProxy = !!stats.proxy
        editor.touch()
      }
      const ctx = overlayRef.current?.getContext('2d')
      const selection = editor.transform?.target === 'selection' ? null : selectionMask(editor)
      if (ctx) drawOverlay(ctx, { viewport: editor.viewport, dpr, selection, selectionKey: editor.payload?.selection, gesture: gesture(), canvas: shown.canvas, now: performance.now(), brush: paintCursor(selection), clone: clonePreview(), patchOffset: patchOffset(), veil: veilTiles(editor), path: penOverlay() })
      if (ctx && toolRef.current === 'text') drawTextOverlay(ctx, editor)
      markPresented(editor, performance.now())
      // marching ants march
      if (stats.pending || selection || outlineRef.current) request()
    }
    const request = () => {
      dirty = true
      if (!raf) raf = requestAnimationFrame(frame)
    }
    schedule.current = request
    request()
    const off = editor.subscribe(request)
    const offFrames = editor.onFrameRequest(request)
    // a text waits for its engine and its faces, and is drawn when they arrive (28.11)
    const offFonts = onFontsChanged(request)
    const renderer = rendererRef.current
    if (renderer)
      registerForgeCanvas({
        renderer,
        frame: () => {
          dirty = true
          frame()
          return last
        },
      })
    const uninstall = installForgeDevHooks(editor)
    return () => {
      off()
      offFrames()
      offFonts()
      uninstall()
      registerForgeCanvas(null)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [editor])

  // hold Space for the Hand, from any tool (25.3); hold backslash for the picture before its adjustments
  useEffect(() => {
    const typing = (e: KeyboardEvent) => !!(e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"]')
    // the backslash key, by its character code (92) whatever the layout puts it under
    const backslash = (e: KeyboardEvent) => e.key.length === 1 && e.key.charCodeAt(0) === 92
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !typing(e)) spaceHeld.current = true
      // hold backslash: the picture without its adjustments, as the reference editors' preview toggle (28.8)
      if (backslash(e) && !typing(e) && !e.repeat) editor.setBeforeAdjustments(true)
    }
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') spaceHeld.current = false
      if (backslash(e)) editor.setBeforeAdjustments(false)
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [editor])

  // a tool not built yet says so; the transform tool lifts what it will transform as it is chosen
  useEffect(() => {
    setHint(BUILT.has(activeTool) || !ARRIVES[activeTool] ? null : t.doc.notBuilt(ARRIVES[activeTool]))
    outlineRef.current = null
    if (activeTool !== 'text') endTextEdit(editor)
    // the painting panels edit the brush of the painting tool chosen last; the retouch panel, the retouching tool
    if (PAINT[activeTool]) editor.setPaintTarget(PAINT[activeTool])
    else if (!RETOUCH.has(activeTool)) hoverRef.current = null
    const retouchTool = activeTool === 'forge.clone' ? 'clone' : activeTool === 'forge.heal' ? 'heal' : null
    if (retouchTool && editor.retouch.tool !== retouchTool) editor.setRetouch({ tool: retouchTool })
    if (activeTool !== 'forge.crop' && editor.cropRect) {
      editor.cropRect = null
      editor.touch(true)
    }
    if (activeTool === 'transform' && !readOnly && !editor.transform) {
      void beginTransform(editor).then((ok) => {
        if (!ok) setHint(t.transformOptions.nothing)
      })
    }
    if (activeTool !== 'transform' && editor.transform && editor.transform.target !== 'outline') {
      // leaving the tool applies what it did, as the reference editors do
      void commitTransform(editor, t.selection.transform, optionsRef.current.interpolation)
    }
  }, [activeTool, editor, readOnly, t])

  useEffect(() => onHint?.(hint), [hint, onHint])

  // the wheel is the canvas's, never the page's: as in Trace (26.15)
  useCanvasWheel(hostRef, (w) => {
    if (w.zoom) {
      editor.setViewport(zoomTo(editor.viewport, editor.viewport.scale * Math.exp(-w.dy / 300), { x: w.x, y: w.y }))
      return
    }
    if (w.alt) {
      editor.rotateView((editor.viewport.rotation ?? 0) + (w.dy / 100) * (Math.PI / 36))
      return
    }
    editor.setViewport(pan(editor.viewport, -(w.shift ? w.dy : w.dx), -(w.shift ? 0 : w.dy)))
  })

  const local = (e: { clientX: number; clientY: number }) => {
    const rect = hostRef.current?.getBoundingClientRect()
    return { x: e.clientX - (rect?.left ?? 0), y: e.clientY - (rect?.top ?? 0) }
  }

  /** A pointer event as a stroke sample: document pixels, and what a pen reports. A mouse paints at full pressure. */
  const sampleOf = (e: PointerEvent, rect: DOMRect): InputSample => {
    const d = editor.toDocument({ x: e.clientX - rect.left, y: e.clientY - rect.top })
    return { x: d.x, y: d.y, pressure: e.pointerType === 'pen' ? e.pressure : 1, tiltX: e.tiltX || 0, tiltY: e.tiltY || 0, twist: e.twist || 0, time: e.timeStamp }
  }

  const sampleAt = (screen: Pt, toBackground: boolean) => {
    const d = editor.toDocument(screen)
    const c = editor.sample(d.x, d.y, options.sampleFrom, options.sampleSize)
    if (!c || c[3] <= 0) return
    const color = srgb(c[0], c[1], c[2])
    if (toBackground) editor.setBackground(color)
    else editor.setForeground(color)
  }

  /* ---------------------------------------------------------------- */
  /* Selection shapes                                                  */
  /* ---------------------------------------------------------------- */

  const finishShape = (shape: ReturnType<typeof rectShape>, mode: SelectionMode) => {
    const f = optionsRef.current.feather
    selectShape(editor, f > 0 ? featherMask(shape, f) : shape, mode, t.selection.select)
  }

  const closeOutline = () => {
    const o = outlineRef.current
    outlineRef.current = null
    if (!o) return
    const pts = [...o.points, ...o.live]
    if (pts.length >= 3) finishShape(polygonShape(pts, optionsRef.current.antialias), o.mode)
    editor.touch(true)
  }

  /* ---------------------------------------------------------------- */
  /* Transform handles                                                 */
  /* ---------------------------------------------------------------- */

  const screenQuad = (): Pt[] | null => {
    const quad = transformQuad(editor)
    if (!quad) return null
    const m = viewMatrix(editor.viewport)
    return quad.map((p) => applyToPoint(m, p))
  }

  const dragTransform = (d: Extract<Drag, { kind: 'xform' }>, at: Pt, shiftNow: boolean) => {
    const tr = editor.transform
    if (!tr) return
    const src = tr.sourceRect
    const dx = at.x - d.startDoc.x
    const dy = at.y - d.startDoc.y
    const q = d.startQuad.map((p) => ({ ...p }))
    let next: Homography | null = null
    if (d.handle === 8) {
      // inside: move
      next = multiplyH([1, 0, dx, 0, 1, dy, 0, 0, 1], d.start)
    } else if (d.handle === 9) {
      // outside a corner: rotate about the centre, in steps of 15° with Shift
      const cx = q.reduce((s, p) => s + p.x, 0) / 4
      const cy = q.reduce((s, p) => s + p.y, 0) / 4
      let a = Math.atan2(at.y - cy, at.x - cx) - Math.atan2(d.startDoc.y - cy, d.startDoc.x - cx)
      if (shiftNow) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12)
      const c = Math.cos(a)
      const s = Math.sin(a)
      next = multiplyH([c, -s, cx - c * cx + s * cy, s, c, cy - s * cx - c * cy, 0, 0, 1], d.start)
    } else if (d.handle < 4 && d.mods.ctrl && d.mods.shift && d.mods.alt) {
      // perspective: the corner and its horizontal neighbour, mirrored
      const pair = [1, 0, 3, 2][d.handle]
      q[d.handle] = { x: d.startQuad[d.handle].x + dx, y: d.startQuad[d.handle].y }
      q[pair] = { x: d.startQuad[pair].x - dx, y: d.startQuad[pair].y }
      next = rectToQuad(src, q)
    } else if (d.handle < 4 && d.mods.ctrl) {
      // distort: the corner goes where it is dragged
      q[d.handle] = { x: d.startQuad[d.handle].x + dx, y: d.startQuad[d.handle].y + dy }
      next = rectToQuad(src, q)
    } else if (d.handle >= 4 && d.mods.ctrl && d.mods.shift) {
      // skew: the edge slides along itself
      const i = d.handle - 4
      const j = (i + 1) % 4
      const ex = d.startQuad[j].x - d.startQuad[i].x
      const ey = d.startQuad[j].y - d.startQuad[i].y
      const len = Math.hypot(ex, ey) || 1
      const along = (dx * ex + dy * ey) / len
      q[i] = { x: d.startQuad[i].x + (ex / len) * along, y: d.startQuad[i].y + (ey / len) * along }
      q[j] = { x: d.startQuad[j].x + (ex / len) * along, y: d.startQuad[j].y + (ey / len) * along }
      next = rectToQuad(src, q)
    } else {
      // scale, in the lifted rectangle's own frame, about the opposite corner or edge
      const inv = invertH(d.start)
      if (!inv) return
      const p = applyH(inv, at.x, at.y)
      const corners = [
        { x: src.x, y: src.y },
        { x: src.x + src.width, y: src.y },
        { x: src.x + src.width, y: src.y + src.height },
        { x: src.x, y: src.y + src.height },
      ]
      let ox: number
      let oy: number
      let sx = 1
      let sy = 1
      if (d.handle < 4) {
        const opp = corners[(d.handle + 2) % 4]
        const own = corners[d.handle]
        ox = opp.x
        oy = opp.y
        sx = (p.x - ox) / (own.x - ox || 1)
        sy = (p.y - oy) / (own.y - oy || 1)
        if (shiftNow) {
          const k = Math.max(Math.abs(sx), Math.abs(sy))
          sx = Math.sign(sx || 1) * k
          sy = Math.sign(sy || 1) * k
        }
      } else {
        const i = d.handle - 4
        // edges: 0 top, 1 right, 2 bottom, 3 left
        ox = i === 3 ? src.x + src.width : src.x
        oy = i === 0 ? src.y + src.height : src.y
        if (i === 1 || i === 3) sx = (p.x - ox) / ((i === 1 ? src.x + src.width : src.x) - ox || 1)
        else sy = (p.y - oy) / ((i === 2 ? src.y + src.height : src.y) - oy || 1)
      }
      const scale: Homography = [sx, 0, ox - sx * ox, 0, sy, oy - sy * oy, 0, 0, 1]
      next = multiplyH(d.start, scale)
    }
    if (next) setTransformMatrix(editor, next)
  }

  /* ---------------------------------------------------------------- */
  /* Pointer                                                           */
  /* ---------------------------------------------------------------- */

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return
    const host = hostRef.current
    if (!host) return
    try {
      host.setPointerCapture(e.pointerId)
    } catch {
      // a pointer the browser no longer knows (it was lifted already): the gesture goes on without capture
    }
    // a click in the text being edited keeps the text's own field focused
    if (!(activeTool === 'text' && editor.textEdit)) host.focus({ preventScroll: true })
    const p = local(e)
    const at = editor.toDocument(p)
    if (e.button === 1 || spaceHeld.current || activeTool === 'hand') {
      drag.current = { kind: 'pan', x: p.x, y: p.y }
      return
    }
    if (activeTool === 'zoom') {
      if (e.altKey) {
        editor.zoomBy(-1, p)
        return
      }
      drag.current = { kind: 'zoom', x: p.x, y: p.y, startScale: editor.viewport.scale, anchor: p }
      return
    }
    if (activeTool === 'eyedropper' || (COLOUR_TOOLS.has(PAINT[activeTool]) && e.altKey && !(e.ctrlKey || e.metaKey))) {
      // Alt with the brush samples the foreground colour, as the reference editors do
      const toBackground = activeTool === 'eyedropper' && e.altKey
      drag.current = { kind: 'sample', alt: toBackground }
      sampleAt(p, toBackground)
      return
    }
    if (readOnly) return
    if (activeTool === 'text') {
      const hit = textAt(editor, at, 4 / editor.viewport.scale)
      const layer = hit ? editor.payload?.tree.objects[hit] : undefined
      if (hit && layer && isTextLayer(layer)) {
        const spec = layer.domain.text
        const offset = textOffsetAt(spec, at)
        const held = editor.textEdit?.id === hit ? editor.textEdit : null
        if (held && e.detail >= 2) {
          // a word, or with a third click the paragraph
          const range = rangeAt(spec, offset, e.detail >= 3)
          setTextCaret(editor, range.anchor, range.focus)
          return
        }
        if (held && e.shiftKey) setTextCaret(editor, held.anchor, offset)
        else if (held) setTextCaret(editor, offset)
        else beginTextEdit(editor, hit, offset)
        drag.current = { kind: 'textSelect', id: hit, anchor: editor.textEdit?.anchor ?? offset }
        return
      }
      endTextEdit(editor)
      if (editor.canEdit) drag.current = { kind: 'textBox', a: at, b: at }
      return
    }
    if (SHAPES[activeTool]) {
      if (editor.canEdit) drag.current = { kind: 'shape', shape: SHAPES[activeTool], a: at, b: at, shift: e.shiftKey, alt: e.altKey }
      return
    }
    // Curves' on-canvas adjustment (28.8): the tone under the pointer becomes a point, dragged up or down
    const targeted = editor.targetedCurves
    const curvesLayer = targeted ? editor.payload?.tree.objects[targeted.layerId] : undefined
    if (targeted && curvesLayer && isAdjustmentLayer(curvesLayer) && curvesLayer.domain.adjustment.kind === 'curves') {
      const below = valueBelow(editor, curvesLayer.id, at.x, at.y)
      if (below) {
        const linear = !!editor.payload?.color.linearBlend
        const v = targeted.channel === 'master' ? 0.2126 * below[0] + 0.7152 * below[1] + 0.0722 * below[2] : below[targeted.channel === 'red' ? 0 : targeted.channel === 'green' ? 1 : 2]
        const x = axisValue(v, linear)
        const y0 = monotoneCurve(curvesLayer.domain.adjustment[targeted.channel])(x)
        drag.current = { kind: 'targetCurve', layerId: curvesLayer.id, channel: targeted.channel, x, y0, startY: p.y }
        return
      }
    }
    if (RETOUCH.has(activeTool)) {
      const kind = activeTool === 'forge.clone' ? 'clone' : editor.retouch.healKind
      const words = t.retouch.history
      const slot = editor.retouch.slots[editor.retouch.slot]
      // Alt-click (or a click after "Set source") sets where the clone reads from
      if ((kind === 'clone' || kind === 'healing') && (e.altKey || editor.cloneArmed)) {
        editor.cloneArmed = false
        editor.setCloneSlot({ source: { x: at.x, y: at.y }, anchor: null })
        setHint(null)
        return
      }
      if (kind === 'patch') {
        const sel = selectionMask(editor)
        if (sel && maskAt(sel, Math.floor(at.x), Math.floor(at.y)) > 0) {
          drag.current = { kind: 'patch', start: at, offset: { x: 0, y: 0 } }
          return
        }
        // outside a selection the patch tool draws one, freehand, as the reference editors' does
        drag.current = { kind: 'lasso', points: [at], mode: 'new' }
        return
      }
      if (kind === 'redEye') {
        drag.current = { kind: 'redEye', a: at, b: at }
        return
      }
      if ((kind === 'clone' || kind === 'healing') && !slot?.source) {
        setHint(t.retouch.needSource)
        return
      }
      const first = sampleOf(e.nativeEvent, host.getBoundingClientRect())
      const label = kind === 'clone' ? words.clone : kind === 'healing' ? words.healing : words.spot
      const d: Extract<Drag, { kind: 'retouch' }> = { kind: 'retouch', queue: [first], begun: false, ended: false, label }
      drag.current = d
      const offset = kind === 'spot' ? null : (anchorOffset(slot?.anchor ?? null) ?? (slot?.source ? { x: slot.source.x - at.x, y: slot.source.y - at.y } : null))
      const docPerScreen = 1 / editor.viewport.scale
      // what the stroke can reach is loaded first: the view, and the view moved to the source
      void prepareRetouch(editor, viewRects(editor, offset)).then(() => {
        const res = kind === 'spot' ? beginSpotStroke(editor, d.queue[0], docPerScreen, words) : beginCloneStroke(editor, d.queue[0], docPerScreen, kind, words)
        if (res !== 'ok') {
          setHint(res === 'noSource' ? t.retouch.needSource : t.paint.cannot)
          if (drag.current === d) drag.current = null
          return
        }
        setHint(null)
        d.begun = true
        if (d.queue.length > 1) strokeTo(editor, d.queue.slice(1))
        if (d.ended) void endStroke(editor, d.label)
      })
      return
    }
    if (activeTool === 'forge.pen') {
      const layer = editor.activeLayer
      if (!layer) return
      // the pen needs a layer that can take a mask; a click on one that cannot says why
      penRef.current = penDown(editor, penRef.current, layer.id, at, { reach: 7 / editor.viewport.scale, alt: e.altKey }, vectorWords(t))
      if (penRef.current?.hold) drag.current = { kind: 'pen' }
      else if (!penRef.current) setHint(t.paint.cannot)
      editor.touch(true)
      return
    }
    if (activeTool === 'forge.bucket') {
      if (!canFill(editor)) {
        setHint(t.paint.cannot)
        return
      }
      setHint(null)
      const o = optionsRef.current
      void bucketFill(
        editor,
        at.x,
        at.y,
        { tolerance: o.tolerance, contiguous: o.contiguous, sampleAll: o.sampleAll, antialias: o.antialias, opacity: o.fillOpacity, fill: o.fillWith === 'pattern' ? { pattern: o.pattern, scale: o.patternScale, angle: 0 } : o.fillWith },
        t.paint.history,
      )
      return
    }
    if (activeTool === 'forge.gradient') {
      if (!canFill(editor)) {
        setHint(t.paint.cannot)
        return
      }
      setHint(null)
      drag.current = { kind: 'gradient', a: at, b: at }
      return
    }
    if (PAINT[activeTool]) {
      // Ctrl+Alt held as the stroke begins: the brush erases for that stroke, with the eraser's own settings
      const temporary = (e.ctrlKey || e.metaKey) && e.altKey && COLOUR_TOOLS.has(PAINT[activeTool])
      const tool: PaintTool = temporary ? 'eraser' : PAINT[activeTool]
      const mode = tool === 'eraser' ? 'erase' : 'paint'
      if (!canStroke(editor)) {
        setHint(t.paint.cannot)
        return
      }
      setHint(null)
      const rect = host.getBoundingClientRect()
      const first = sampleOf(e.nativeEvent, rect)
      const label = tool === 'eraser' ? t.paint.eraseStroke : tool === 'brush' ? t.paint.stroke : t.paint.strokeNamed(toolNameOf(t.paint, tool))
      const opts = { mode, docPerScreen: 1 / editor.viewport.scale, tool } as const
      // Shift-click: a straight line from where the last stroke ended
      if (e.shiftKey && editor.lastStrokeEnd) {
        void paintStroke(editor, lineSamples(editor.lastStrokeEnd, first), opts, label)
        return
      }
      if (!beginStroke(editor, first, opts)) return
      const brush = editor.brushes[tool]
      const timer = brush.buildUp ? setInterval(() => restStroke(editor, performance.now()), 30) : null
      drag.current = { kind: 'paint', timer }
      return
    }
    const mode = modeFrom(e, options.selectMode)
    switch (activeTool) {
      case 'select': {
        if (editor.payload?.selection) {
          // with a selection, the Move tool moves the selected pixels
          const pending = beginTransform(editor)
          const state: Drag = { kind: 'moveSelection', startDoc: at, ready: false, pending }
          drag.current = state
          void pending.then((ok) => {
            if (drag.current === state) state.ready = ok
          })
          return
        }
        if (options.autoSelect) {
          const hit = editor.layerAt(at.x, at.y)
          if (hit && hit !== editor.activeLayerId) editor.selectLayers([hit])
        }
        const pending = editor.beginMove()
        const state: Drag = { kind: 'move', startDoc: at, ready: false, pending }
        drag.current = state
        void pending.then((ok) => {
          if (drag.current === state) state.ready = ok
        })
        return
      }
      case 'forge.marquee':
        drag.current = { kind: 'marquee', a: at, b: at, mode, alt: false }
        return
      case 'forge.lasso': {
        if (options.lassoKind === 'free') {
          drag.current = { kind: 'lasso', points: [at], mode }
          return
        }
        const o = outlineRef.current
        if (!o) {
          outlineRef.current = { kind: options.lassoKind, points: [at], live: [], cursor: at, mode, source: options.lassoKind === 'magnetic' ? sourceFor(editor, options.sampleAll) : null }
          if (options.lassoKind === 'magnetic') void editor.ensureLayers(options.sampleAll ? Object.values(editor.payload?.tree.objects ?? {}) : editor.activeLayer ? [editor.activeLayer] : [])
          editor.touch(true)
          return
        }
        // a click near the first point, or a double click, closes it
        const first = o.points[0]
        const near = Math.hypot((first.x - at.x) * editor.viewport.scale, (first.y - at.y) * editor.viewport.scale) < 8
        if (near || e.detail >= 2) {
          closeOutline()
          return
        }
        o.points.push(...o.live.slice(1), at)
        o.live = []
        editor.touch(true)
        return
      }
      case 'forge.wand': {
        if (options.wandKind === 'quick') {
          drag.current = { kind: 'quick', points: [at], mode: mode === 'new' && editor.payload?.selection ? 'add' : mode }
          return
        }
        void wandAt(editor, at.x, at.y, { tolerance: options.tolerance, contiguous: options.contiguous, antialias: options.antialias, sampleAll: options.sampleAll, mode }, t.selection)
        return
      }
      case 'forge.crop':
        editor.cropRect = null
        drag.current = { kind: 'crop', a: at, b: at }
        return
      case 'transform': {
        const quad = screenQuad()
        const tr = editor.transform
        if (!quad || !tr) {
          void beginTransform(editor)
          return
        }
        const handle = transformHandleAt(quad, p)
        if (handle === null) return
        drag.current = { kind: 'xform', handle, startDoc: at, start: tr.matrix, startQuad: transformQuad(editor) ?? [], mods: { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey } }
        return
      }
    }
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const p = local(e)
    if (PAINT[activeTool] || RETOUCH.has(activeTool)) {
      hoverRef.current = editor.toDocument(p)
      const d = drag.current
      if (d?.kind === 'paint' || d?.kind === 'retouch') {
        // every sample the pointer has, not one per event: a pen reports several between two frames
        const rect = hostRef.current?.getBoundingClientRect()
        const native = e.nativeEvent
        const coalesced = typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : []
        const samples = rect ? (coalesced.length ? coalesced : [native]).map((ev) => sampleOf(ev, rect)) : []
        // a retouch stroke still loading what it reads holds its samples until it begins
        if (d.kind === 'retouch' && !d.begun) d.queue.push(...samples)
        else strokeTo(editor, samples)
        return
      }
      if (!d) {
        editor.requestFrame()
        return
      }
    }
    const o = outlineRef.current
    if (o && !drag.current) {
      const at = editor.toDocument(p)
      o.cursor = at
      if (o.kind === 'magnetic' && o.source) {
        const from = o.points[o.points.length - 1]
        const path = liveWire(o.source, from, at)
        // a long enough path fixes a point, so the search window stays small
        if (path.length > ANCHOR_EVERY) {
          const fixed = path.slice(1, Math.floor(path.length / 2))
          o.points.push(...fixed)
          o.live = liveWire(o.source, o.points[o.points.length - 1], at).slice(1)
        } else o.live = path.slice(1)
      }
      editor.touch(true)
      return
    }
    const d = drag.current
    if (!d) return
    const at = editor.toDocument(p)
    switch (d.kind) {
      case 'shape':
        d.b = at
        d.shift = e.shiftKey
        d.alt = e.altKey
        editor.touch(true)
        return
      case 'textSelect': {
        const layer = editor.payload?.tree.objects[d.id]
        if (layer && isTextLayer(layer)) setTextCaret(editor, d.anchor, textOffsetAt(layer.domain.text, at))
        return
      }
      case 'textBox':
      case 'gradient':
        d.b = at
        editor.touch(true)
        return
      case 'pen':
        penMove(editor, penRef.current, at, vectorWords(t))
        editor.touch(true)
        return
      case 'pan':
        editor.setViewport(pan(editor.viewport, p.x - d.x, p.y - d.y))
        d.x = p.x
        d.y = p.y
        return
      case 'zoom':
        editor.setViewport(zoomTo(editor.viewport, d.startScale * Math.exp((p.x - d.x) / 200), d.anchor))
        return
      case 'sample':
        sampleAt(p, d.alt)
        return
      case 'move':
      case 'moveSelection': {
        if (!d.ready) return
        let dx = at.x - d.startDoc.x
        let dy = at.y - d.startDoc.y
        if (e.shiftKey) {
          if (Math.abs(dx) > Math.abs(dy)) dy = 0
          else dx = 0
        }
        if (d.kind === 'move') editor.moveFloatTo(dx, dy)
        else setTransformMatrix(editor, [1, 0, Math.round(dx), 0, 1, Math.round(dy), 0, 0, 1])
        return
      }
      case 'marquee': {
        let b = at
        // Shift after the press keeps a square or a circle; Alt draws from the centre outwards? no: Alt picks the ellipse while held
        if (e.shiftKey && d.mode !== 'add') {
          const s = Math.max(Math.abs(at.x - d.a.x), Math.abs(at.y - d.a.y))
          b = { x: d.a.x + Math.sign(at.x - d.a.x || 1) * s, y: d.a.y + Math.sign(at.y - d.a.y || 1) * s }
        }
        d.b = b
        editor.touch(true)
        return
      }
      case 'lasso':
        d.points.push(at)
        editor.touch(true)
        return
      case 'quick':
        d.points.push(at)
        editor.touch(true)
        return
      case 'crop':
        d.b = at
        editor.touch(true)
        return
      case 'xform':
        dragTransform(d, at, e.shiftKey)
        return
      case 'patch':
        d.offset = { x: at.x - d.start.x, y: at.y - d.start.y }
        editor.touch(true)
        return
      case 'redEye':
        d.b = at
        editor.touch(true)
        return
      case 'targetCurve': {
        const layer = editor.payload?.tree.objects[d.layerId]
        if (!layer || !isAdjustmentLayer(layer) || layer.domain.adjustment.kind !== 'curves') return
        const adj = layer.domain.adjustment
        // a point at the tone, moved by the drag: two hundred screen pixels are the whole range
        const y = Math.min(1, Math.max(0, d.y0 + (d.startY - p.y) / 200))
        const pts = normalizeCurve([...adj[d.channel].filter((q) => Math.abs(q.x - d.x) > 0.01), { x: d.x, y }])
        setAdjustment(editor, d.layerId, { ...adj, [d.channel]: pts }, adjustWords(t))
        return
      }
    }
  }

  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current
    drag.current = null
    try {
      hostRef.current?.releasePointerCapture?.(e.pointerId)
    } catch {
      // never captured: nothing to release
    }
    if (!d) return
    switch (d.kind) {
      case 'paint':
        if (d.timer) clearInterval(d.timer)
        void endStroke(editor, editor.stroke?.mode === 'erase' ? t.paint.eraseStroke : t.paint.stroke)
        return
      case 'shape': {
        const params = shapeFromDrag(d.shape, d.a, d.b, d)
        // a drag of a few pixels is a click: a shape of the default size
        const click = Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y) * editor.viewport.scale < 4
        addShapeLayer(editor, click || degenerate(params) ? defaultShape(d.shape, d.a) : params, shapeWords(t))
        editor.touch()
        return
      }
      case 'textBox': {
        const w = Math.abs(d.b.x - d.a.x)
        const h = Math.abs(d.b.y - d.a.y)
        if (Math.hypot(w, h) * editor.viewport.scale < 4) createPointText(editor, d.a, shapeWords(t))
        else createAreaText(editor, { x: Math.min(d.a.x, d.b.x), y: Math.min(d.a.y, d.b.y), width: Math.max(1, w), height: Math.max(1, h) }, shapeWords(t))
        return
      }
      case 'gradient': {
        const o = optionsRef.current
        const g = d
        drag.current = null
        void gradientDrag(editor, { from: g.a, to: g.b, style: o.gradientStyle, reverse: o.gradientReverse, opacity: o.gradientOpacity }, t.paint.history).then(() => editor.touch(true))
        return
      }
      case 'pen':
        penRef.current = penUp(penRef.current)
        editor.touch(true)
        return
      case 'retouch':
        if (d.begun) void endStroke(editor, d.label)
        else d.ended = true
        return
      case 'patch':
        if (Math.hypot(d.offset.x, d.offset.y) * editor.viewport.scale >= 2) void patchSelection(editor, d.offset, t.retouch.history)
        editor.touch(true)
        return
      case 'redEye': {
        const w = Math.abs(d.b.x - d.a.x)
        const h = Math.abs(d.b.y - d.a.y)
        // a click: a square around it, a few pupils wide; a drag: the box drawn
        const side = Math.max(24, editor.retouch.heal.size * 1.5)
        const rect = w * editor.viewport.scale < 4 && h * editor.viewport.scale < 4 ? { x: d.a.x - side / 2, y: d.a.y - side / 2, width: side, height: side } : { x: Math.min(d.a.x, d.b.x), y: Math.min(d.a.y, d.b.y), width: w, height: h }
        void fixRedEyeIn(editor, rect, t.retouch.history).then((ok) => setHint(ok ? null : t.retouch.noRedEye))
        editor.touch(true)
        return
      }
      case 'zoom':
        if (Math.abs(local(e).x - d.x) < 3) editor.zoomBy(1, d.anchor)
        return
      case 'move':
        void d.pending.then((ok) => {
          if (ok) void editor.commitMove()
        })
        return
      case 'moveSelection':
        void d.pending.then((ok) => {
          if (ok) void commitTransform(editor, t.selection.transform, 'nearest')
        })
        return
      case 'marquee': {
        const w = d.b.x - d.a.x
        const h = d.b.y - d.a.y
        // a click without a drag deselects, as everywhere
        if (Math.abs(w) * editor.viewport.scale < 2 && Math.abs(h) * editor.viewport.scale < 2) {
          if (d.mode === 'new') deselect(editor, t.selection)
          return
        }
        const shape = optionsRef.current.marqueeShape === 'ellipse' ? ellipseShape(d.a.x, d.a.y, w, h, options.antialias) : rectShape(Math.round(d.a.x), Math.round(d.a.y), Math.round(w), Math.round(h), false)
        finishShape(shape, d.mode)
        return
      }
      case 'lasso':
        if (d.points.length >= 3) finishShape(polygonShape(d.points, options.antialias), d.mode)
        else if (d.mode === 'new') deselect(editor, t.selection)
        editor.touch(true)
        return
      case 'quick':
        void quickSelectAlong(editor, d.points, options.quickRadius, options.sampleAll, d.mode, t.selection)
        return
      case 'crop': {
        const x = Math.min(d.a.x, d.b.x)
        const y = Math.min(d.a.y, d.b.y)
        const w = Math.abs(d.b.x - d.a.x)
        const h = Math.abs(d.b.y - d.a.y)
        editor.cropRect = w >= 1 && h >= 1 ? { x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) } : null
        editor.touch(true)
        return
      }
      default:
        return
    }
  }

  const onDoubleClick = () => {
    if (outlineRef.current) closeOutline()
    else if (activeTool === 'forge.crop' && editor.cropRect) void cropTo(editor, editor.cropRect, t.selection).then(() => {
      editor.cropRect = null
      editor.touch(true)
    })
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    // the pen leaves the subpath open and begins another with the next click
    if ((e.key === 'Enter' || e.key === 'Escape') && activeTool === 'forge.pen' && penRef.current?.drawing !== null && penRef.current) {
      penRef.current = penFinish(penRef.current)
      editor.touch(true)
      e.preventDefault()
      return
    }
    if (e.key === 'Enter') {
      if (outlineRef.current) {
        closeOutline()
        e.preventDefault()
        return
      }
      if (editor.transform) {
        void commitTransform(editor, t.selection.transform, options.interpolation)
        e.preventDefault()
        return
      }
      if (editor.cropRect) {
        const rect = editor.cropRect
        editor.cropRect = null
        void cropTo(editor, rect, t.selection)
        e.preventDefault()
      }
      return
    }
    if (e.key === 'Escape') {
      const d = drag.current
      if (d?.kind === 'paint') {
        if (d.timer) clearInterval(d.timer)
        drag.current = null
        cancelStroke(editor)
      }
      if (d?.kind === 'retouch' || d?.kind === 'patch' || d?.kind === 'redEye') {
        drag.current = null
        if (d.kind === 'retouch' && d.begun) cancelStroke(editor)
      }
      editor.cloneArmed = false
      outlineRef.current = null
      if (editor.transform) cancelTransform(editor)
      if (editor.cropRect) editor.cropRect = null
      editor.touch(true)
      return
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && !readOnly && editor.payload?.selection) {
      e.preventDefault()
      void clearSelected(editor, t.selection)
      return
    }
    // arrows nudge with the Move tool: one pixel, ten with Shift
    if (activeTool !== 'select' || readOnly) return
    const step = e.shiftKey ? 10 : 1
    const delta = e.key === 'ArrowLeft' ? [-step, 0] : e.key === 'ArrowRight' ? [step, 0] : e.key === 'ArrowUp' ? [0, -step] : e.key === 'ArrowDown' ? [0, step] : null
    if (!delta || !editor.activeLayerId) return
    e.preventDefault()
    void editor.moveLayerBy(editor.activeLayerId, delta[0], delta[1])
  }

  const paintTarget = PAINT[activeTool]
  const retouchBrush = activeTool === 'forge.clone' ? editor.retouch.clone : activeTool === 'forge.heal' && (editor.retouch.healKind === 'spot' || editor.retouch.healKind === 'healing') ? editor.retouch.heal : null
  // a painting tool shows its outline on the overlay instead of the arrow, unless it is too small to see
  const outlineShown = !spaceHeld.current && ((!!paintTarget && editor.brushes[paintTarget].size * editor.viewport.scale >= 6) || (!!retouchBrush && retouchBrush.size * editor.viewport.scale >= 6))
  const cursor =
    outlineShown
      ? 'none'
      : spaceHeld.current || activeTool === 'hand'
      ? 'grab'
      : activeTool === 'zoom'
        ? 'zoom-in'
        : activeTool === 'select'
          ? 'move'
          : activeTool === 'text'
          ? 'text'
          : activeTool === 'eyedropper' || activeTool.startsWith('forge.')
            ? 'crosshair'
            : 'default'

  return (
    <div
      ref={hostRef}
      tabIndex={0}
      role="application"
      aria-label={editor.title}
      aria-roledescription="canvas"
      className={`relative min-h-0 flex-1 touch-none overflow-hidden bg-bg outline-none select-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset ${editTargetRing(editor) ? 'ring-2 ring-accent ring-inset' : ''}`}
      style={{ cursor }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => {
        if (!hoverRef.current) return
        hoverRef.current = null
        editor.requestFrame()
      }}
      onDoubleClick={onDoubleClick}
      onMouseDown={(e) => {
        // the press that edits a text must not take the focus from the field behind it
        if (activeTool === 'text' && editor.textEdit) e.preventDefault()
      }}
      onKeyDown={onKeyDown}
      data-testid="forge-canvas"
    >
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden />
      <canvas ref={overlayRef} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden />
      <ForgeTextInput editor={editor} readOnly={readOnly} onExit={() => hostRef.current?.focus({ preventScroll: true })} />
      <EditTargetBadge editor={editor} />
      {gpu !== 'ok' && (
        <p role="alert" className="absolute top-1/2 left-1/2 max-w-md -translate-x-1/2 -translate-y-1/2 rounded-md border border-bord bg-panel px-4 py-3 text-center text-xs leading-relaxed text-muted shadow-sm">
          {gpu === 'missing' ? t.doc.gpuMissing : t.doc.gpuLost}
        </p>
      )}
      {hint && (
        <p role="status" className="pointer-events-none absolute bottom-3 left-1/2 max-w-[90%] -translate-x-1/2 rounded-md border border-bord bg-panel px-3 py-1.5 text-center text-[11px] text-muted shadow-sm">
          {hint}
        </p>
      )}
      {editor.busy && (
        <p role="status" className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-md border border-bord bg-panel px-3 py-1.5 text-[11px] text-ink shadow-sm">
          {t.doc.working(Math.round(editor.busy.fraction * 100))}
        </p>
      )}
      {!editor.busy && arriving !== null && (
        <p role="status" className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-md border border-bord bg-panel px-3 py-1.5 text-[11px] text-muted shadow-sm">
          {t.doc.arriving(arriving)}
        </p>
      )}
      {editor.notice?.kind === 'info' && editor.notice.detail && (
        <p role="status" aria-live="polite" className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-md border border-bord bg-panel px-3 py-1.5 text-[11px] text-ink shadow-sm">
          {editor.notice.detail}
        </p>
      )}
      {editor.notice?.kind === 'positionLocked' && (
        <p role="status" className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-md border border-bord bg-panel px-3 py-1.5 text-[11px] text-muted shadow-sm">
          {t.move.locked}
        </p>
      )}
    </div>
  )
}

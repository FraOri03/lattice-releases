import { intersects, type Rect } from '../../../../object/bounds'
import { applyToPoint, compose, invert, translation, type Matrix } from '../../../../object/transform'
import { toDocument, viewMatrix, visibleRect, type Viewport } from '../../../../shell/viewport'
import { BLEND_INDEX } from '../blend'
import { flattenOps, tileOffset, tilesCovering, type DisplayNode, type DrawOp, type Filter, type LayerOp, type RGBA } from '../displayList'
import type { ImagePixels } from '../../../../services/images'
import { OutOfMemoryError } from '../../../../perf/memory'
import { FREEFORM_GRID, RAMP_SIZE } from '../paint'
import { tessellation, toleranceForScale } from '../tessellate'
import type { ProofLut } from '../proof'
import {
  ALPHA_FS,
  BLEND_FS,
  MASK_FS,
  BLUR_FS,
  TINT_FS,
  COVER_FS,
  COVER_VS,
  createProgram,
  GRADIENT_FS,
  PAINT_VS,
  PATTERN_FS,
  PROOF_FS,
  STENCIL_FS,
  STENCIL_VS,
  TEXTURE_FS,
  TEXTURE_VS,
  WARP_VS,
  type ProgramInfo,
} from './programs'

/**
 * The WebGL2 renderer of the Trace engine (26.1).
 *
 * ## Stencil, then cover
 *
 * Every fill and every stroke is drawn in two passes: its triangles go into
 * the stencil buffer — counting winding with increment/decrement for nonzero,
 * toggling for even-odd, marking a union for a stroke — and then one quad over
 * its bounds paints wherever the stencil is set, resetting it as it goes. No
 * path is ever triangulated, so self-intersecting paths, holes and both fill
 * rules are exact by construction, and a translucent stroke paints each pixel
 * once however its triangles overlap.
 *
 * Anti-aliasing is multisampling: the colour *and* the stencil are
 * multisampled, so the stencil test itself runs per sample and edges are
 * covered fractionally. Curves are flattened to a quarter of a device pixel at
 * the current zoom, so a circle at 6400% is as round as one at 100% — the
 * "shimmers at 400%" failure #145 names is a flattening tolerance chosen in
 * document units.
 *
 * ## Batching
 *
 * Two draw calls per path is 100,000 draw calls at the 25.7 target. Paths that
 * are consecutive in paint order, use the same stencil rule, and **do not
 * overlap** can share one stencil pass and one cover pass, because their
 * stencil counts cannot interfere — a map or an icon sheet, where most
 * neighbours do not overlap, collapses into a few hundred passes. Overlap is
 * judged conservatively on a coarse grid of device-space cells.
 *
 * ## The cached view
 *
 * The scene is rendered into a texture with a margin around the window. A pan
 * that stays inside the margin, with nothing in the document changed, is one
 * textured quad — no path is touched. A zoom or rotation re-renders; when the
 * last full render was slower than a frame, the cached texture is shown warped
 * to the new view and marked **stale**, and the host re-renders when the
 * gesture settles. The stale state is reported, never silent (#145: "never
 * silently degrades quality without saying so").
 *
 * ## Paint that varies, blend modes, knockout (26.5)
 *
 * A gradient or a pattern is covered one operation at a time with its own
 * program, after the batch's solid covers; the stencil pass is shared. A
 * pattern is drawn by rendering its tiles' artwork into a layer and covering
 * the shape with that layer — exact at any zoom, because it is the artwork —
 * unless more than `MAX_TILES` tiles are in view, when a tile texture at the
 * tile's on-screen size is repeated instead. A blended layer is composited by
 * a program that reads the layer and a copy of what is beneath it. An aligned
 * stroke's stencil is two-stage — the fill's winding in the low six bits, then
 * the doubled stroke marking bit 6 where the fill test passes (inside) or
 * fails (outside) — and the cover tests bit 6. A knockout group marks each
 * child's shape in bit 7 of its layer's stencil and clears the layer there,
 * to transparent or to the backdrop, before drawing the child.
 *
 * ## Context loss
 *
 * A GPU context can be lost at any time — a driver reset, a background tab on
 * a constrained device. Every GPU object here is derived from the document, so
 * loss drops them all, and restoration rebuilds them on the next frame. No
 * document state lives on the GPU.
 */

export type ViewMode = 'preview' | 'outline' | 'pixel'

export interface RenderFrame {
  /**
   * The whole drawing's display list, compiled when the renderer needs it — a
   * redraw of what changed does not (26.14).
   */
  nodes: () => readonly DisplayNode[]
  /** Drawn first: artboard paper. */
  underlay: readonly DrawOp[]
  viewport: Viewport
  dpr: number
  background: RGBA
  outlineColor: RGBA
  mode: ViewMode
  /** Changes whenever the document content changes; compared by identity. */
  contentKey: unknown
  /**
   * Since the content a cached view was drawn from — its `contentKey` — the
   * places, in document space, where the drawing may look different; `null`
   * when that is not known (26.14). With `nodesIn`, a view is brought up to
   * date by drawing those places again, not the whole view.
   */
  changesSince?: (contentKey: unknown) => readonly Rect[] | null
  /** The display list of what meets `rect`, in paint order: one place, redrawn. */
  nodesIn?: (rect: Rect) => readonly DisplayNode[]
  /**
   * Soft proofing (26.11): the proof's grid, applied as the view is put on
   * screen — so a proof costs nothing per object, and the cached view stays
   * the document's own colours.
   */
  proof?: { lut: ProofLut; gamut: boolean } | null
}

export interface RenderStats {
  drawOps: number
  stencilDraws: number
  coverPasses: number
  layers: number
  cached: boolean
  stale: boolean
  /** The cached view was brought up to date where the content changed, not drawn whole (26.14). */
  partial: boolean
  /** How many places were drawn again for it. */
  regions: number
  /**
   * The view is being drawn whole a slice at a time (26.14): what is on screen
   * is the last whole view, warped to the camera, and the host should ask for
   * another frame. `progress` says how far, from 0 to 1.
   */
  refining: boolean
  progress: number
  ms: number
}

interface Mesh {
  buffer: WebGLBuffer
  count: number
  bytes: number
  source: unknown
  used: number
}

interface Target {
  width: number
  height: number
  samples: number
  msaaFbo: WebGLFramebuffer
  color: WebGLRenderbuffer
  depthStencil: WebGLRenderbuffer
  resolveFbo: WebGLFramebuffer
  texture: WebGLTexture
}

/** A whole view under way (26.14): what it is, how far it has got, what it has cost so far. */
interface Refinement {
  cache: CacheState
  tolerance: number
  clip: Rect
  nodes: readonly DisplayNode[]
  /** The next top-level node to draw; -1 before the artboards' paper. */
  next: number
  spent: number
}

const IDENTITY_MATRIX: Matrix = [1, 0, 0, 1, 0, 0]

/** Are two cached views of the same content, look and camera — panning aside? */
function sameViewOf(a: CacheState, b: CacheState): boolean {
  return (
    a.contentKey === b.contentKey &&
    a.mode === b.mode &&
    a.scale === b.scale &&
    a.rotation === b.rotation &&
    a.dpr === b.dpr &&
    a.width === b.width &&
    a.height === b.height &&
    a.transparent === b.transparent
  )
}

interface CacheState {
  contentKey: unknown
  mode: ViewMode
  scale: number
  rotation: number
  dpr: number
  width: number
  height: number
  /** Document → cache pixels. */
  deviceMap: Matrix
  /** The point the cached view's vertices were made relative to — a redraw uses the same, so it lands on the same samples. */
  origin: { x: number; y: number }
  margin: number
  /**
   * Rendered over transparency rather than the pasteboard (26.11): while
   * proofing, so the proof applies to the artwork and the paper, and the
   * window's own background is laid under it as it is presented.
   */
  transparent: boolean
}

const OVERSCAN = 0.25
/** Changed places closer than this (device pixels) are drawn again as one. */
const MERGE_GAP = 24
/** Past this many places, their bounding box is drawn again instead. */
const MAX_REGIONS = 8
/** Past this share of the cached view, drawing it whole is cheaper than drawing what changed. */
const REDRAW_LIMIT = 0.45
/** A whole view slower than this to draw is drawn a slice at a time, over frames (26.14). */
const PROGRESSIVE_AT = 24
/** How long one frame's slice of a whole view may draw for. */
const SLICE_MS = 10
/** Top-level nodes drawn between two looks at the clock. */
const SLICE_NODES = 192
/** A first whole view of more nodes than this is drawn over frames too: its cost is not known yet. */
const PROGRESSIVE_NODES = 4000
const CELL = 32
const MAX_CELLS = 256
const MESH_BUDGET_BYTES = 192 * 1024 * 1024
/** Above this many visible tiles a pattern repeats a texture instead of redrawing its artwork. */
const MAX_TILES = 256
const PAINT_TEXTURE_BUDGET = 256

/** The stencil bits an aligned stroke and a knockout mark use; see the module comment. */
const LOW6 = 0x3f
const LOW7 = 0x7f
const STROKE_BIT = 0x40
const SHAPE_BIT = 0x80

interface PaintTexture {
  texture: WebGLTexture
  used: number
}

/** A single-sampled texture with its framebuffer: where raster effects are computed. */
interface Plain {
  width: number
  height: number
  texture: WebGLTexture
  fbo: WebGLFramebuffer
}

interface TileTexture {
  target: Target
  width: number
  height: number
  used: number
}

/** A device-space rectangle, in pixels of a target. */
interface DeviceRect {
  x: number
  y: number
  w: number
  h: number
}

function premultiply(c: RGBA, opacity: number): [number, number, number, number] {
  const a = c.a * opacity
  return [c.r * a, c.g * a, c.b * a, a]
}

/** Split a float64 into the float32 nearest it and the float32 remainder. */
function split(v: number): [number, number] {
  const hi = Math.fround(v)
  return [hi, Math.fround(v - hi)]
}

export class TraceGLRenderer {
  readonly gl: WebGL2RenderingContext
  private stencilProgram!: ProgramInfo
  private coverProgram!: ProgramInfo
  private textureProgram!: ProgramInfo
  private warpProgram!: ProgramInfo
  private proofProgram!: ProgramInfo
  /** The proof grid on the GPU, by its key. */
  private lut: { key: string; texture: WebGLTexture } | null = null
  private gradientProgram!: ProgramInfo
  private patternProgram!: ProgramInfo
  private blendProgram!: ProgramInfo
  private blurProgram!: ProgramInfo
  private alphaProgram!: ProgramInfo
  private tintProgram!: ProgramInfo
  private maskProgram!: ProgramInfo
  private plains: Plain[][] = []
  private paintTextures = new Map<object, PaintTexture>()
  private tileTextures = new Map<object, TileTexture>()
  private quadBuffer!: WebGLBuffer
  private streamBuffer!: WebGLBuffer
  private vao!: WebGLVertexArrayObject
  private meshes = new Map<string, Mesh>()
  private meshBytes = 0
  private frameNo = 0
  private main: Target | null = null
  private cacheTarget: Target | null = null
  private pixelTarget: Target | null = null
  private layers: Target[] = []
  private cache: CacheState | null = null
  private samples = 4
  private isLost = false
  /**
   * While a changed place is drawn again (26.14), the one rectangle of the
   * cached view that may be written: every bind of that view scissors to it,
   * every other target is drawn as usual. See `bind`.
   */
  private region: (DeviceRect & { fbo: WebGLFramebuffer }) | null = null
  /**
   * A whole view being drawn a slice per frame (26.14), into the cache target:
   * what it is a view of, how it is mapped, and how far it has got. While it
   * runs `cache` is null — the target is half drawn — and `stale` is shown.
   */
  private refinement: Refinement | null = null
  /** The last whole view, kept to show while the next one is drawn. */
  private stale: { plain: Plain; map: Matrix; transparent: boolean } | null = null
  private readonly onLost: (e: Event) => void
  private readonly onRestored: () => void
  /** Milliseconds the last full scene render took. */
  lastRenderMs = 0

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: true,
      premultipliedAlpha: true,
      stencil: false,
      depth: false,
      preserveDrawingBuffer: false,
    })
    if (!gl) throw new Error('WebGL2 is not available')
    this.gl = gl
    this.onLost = (e: Event) => {
      e.preventDefault()
      this.isLost = true
      this.forget()
    }
    this.onRestored = () => {
      this.isLost = false
      this.init()
    }
    canvas.addEventListener('webglcontextlost', this.onLost)
    canvas.addEventListener('webglcontextrestored', this.onRestored)
    this.init()
  }

  get lost(): boolean {
    return this.isLost || this.gl.isContextLost()
  }

  private init(): void {
    const gl = this.gl
    const posUniforms = ['u_origin', 'u_linear', 'u_offset', 'u_size']
    this.stencilProgram = createProgram(gl, STENCIL_VS, STENCIL_FS, ['a_pos'], posUniforms)
    this.coverProgram = createProgram(gl, COVER_VS, COVER_FS, ['a_pos', 'a_color'], posUniforms)
    this.textureProgram = createProgram(
      gl,
      TEXTURE_VS,
      TEXTURE_FS,
      ['a_quad'],
      ['u_rect', 'u_size', 'u_uv', 'u_tex', 'u_opacity'],
    )
    this.warpProgram = createProgram(gl, WARP_VS, TEXTURE_FS, ['a_quad'], ['u_map', 'u_size', 'u_tex', 'u_opacity'])
    this.proofProgram = createProgram(gl, WARP_VS, PROOF_FS, ['a_quad'], ['u_map', 'u_size', 'u_tex', 'u_lut', 'u_lutSize', 'u_gamut'])
    this.gradientProgram = createProgram(gl, PAINT_VS, GRADIENT_FS, ['a_pos'], [
      ...posUniforms,
      'u_toPaint',
      'u_shape',
      'u_ramp',
      'u_rampSize',
      'u_opacity',
    ])
    this.patternProgram = createProgram(gl, PAINT_VS, PATTERN_FS, ['a_pos'], [
      ...posUniforms,
      'u_toPaint',
      'u_tile',
      'u_tiling',
      'u_tex',
      'u_opacity',
    ])
    const quadUniforms = ['u_rect', 'u_size', 'u_uv']
    this.blurProgram = createProgram(gl, TEXTURE_VS, BLUR_FS, ['a_quad'], [...quadUniforms, 'u_tex', 'u_step', 'u_sigma', 'u_taps'])
    this.alphaProgram = createProgram(gl, TEXTURE_VS, ALPHA_FS, ['a_quad'], [...quadUniforms, 'u_tex', 'u_shift', 'u_complement'])
    this.tintProgram = createProgram(gl, TEXTURE_VS, TINT_FS, ['a_quad'], [...quadUniforms, 'u_tex', 'u_mask', 'u_inner', 'u_color'])
    this.maskProgram = createProgram(gl, TEXTURE_VS, MASK_FS, ['a_quad'], [...quadUniforms, 'u_tex', 'u_mask', 'u_dst', 'u_invert', 'u_clip', 'u_backdrop'])
    this.blendProgram = createProgram(gl, TEXTURE_VS, BLEND_FS, ['a_quad'], [
      'u_rect',
      'u_size',
      'u_uv',
      'u_tex',
      'u_dst',
      'u_opacity',
      'u_mode',
    ])
    this.vao = gl.createVertexArray() as WebGLVertexArrayObject
    gl.bindVertexArray(this.vao)
    this.quadBuffer = gl.createBuffer() as WebGLBuffer
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]), gl.STATIC_DRAW)
    this.streamBuffer = gl.createBuffer() as WebGLBuffer
    const maxSamples = gl.getParameter(gl.MAX_SAMPLES) as number
    this.samples = Math.max(1, Math.min(8, maxSamples || 4))
  }

  /** Drop every GPU object — on context loss, and on dispose. */
  private forget(): void {
    this.meshes.clear()
    this.meshBytes = 0
    this.main = null
    this.cacheTarget = null
    this.pixelTarget = null
    this.layers = []
    this.cache = null
    this.paintTextures.clear()
    this.tileTextures.clear()
    this.plains = []
    this.lut = null
    this.refinement = null
    this.stale = null
  }

  dispose(): void {
    const gl = this.gl
    if (!this.lost) {
      for (const m of this.meshes.values()) gl.deleteBuffer(m.buffer)
      for (const t of [this.main, this.cacheTarget, this.pixelTarget, ...this.layers]) if (t) this.deleteTarget(t)
      for (const p of this.paintTextures.values()) gl.deleteTexture(p.texture)
      for (const t of this.tileTextures.values()) this.deleteTarget(t.target)
      for (const set of this.plains) if (set) for (const pl of set) this.deletePlain(pl)
      if (this.stale) this.deletePlain(this.stale.plain)
      gl.deleteBuffer(this.quadBuffer)
      gl.deleteBuffer(this.streamBuffer)
      // it was never deleted, and every canvas mounted left one behind (26.14)
      gl.deleteVertexArray(this.vao)
      if (this.lut) gl.deleteTexture(this.lut.texture)
      for (const p of [this.stencilProgram, this.coverProgram, this.textureProgram, this.warpProgram, this.proofProgram, this.gradientProgram, this.patternProgram, this.blendProgram, this.blurProgram, this.alphaProgram, this.tintProgram, this.maskProgram]) {
        gl.deleteProgram(p.program)
      }
    }
    this.forget()
    this.canvas.removeEventListener('webglcontextlost', this.onLost)
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored)
  }

  /** The number of mesh bytes resident on the GPU. */
  get residentBytes(): number {
    return this.meshBytes
  }

  /**
   * Let go of what can be made again (26.14), when memory runs short — the
   * degradation policy's `drop-offscreen-tiles` and `drop-every-cache`. At
   * `elevated`: every mesh, paint texture and pattern tile the last frame did
   * not use, the scratch textures, and the last whole view kept to show while
   * the next is drawn (unless one is being drawn now). At `critical`: all of
   * those, and the cached view, the layer targets, the pixel preview's target
   * and the proof's grid — the next frame is drawn whole, and only the window
   * and the programs stay. Says how many of each it let go.
   */
  relieve(level: 'elevated' | 'critical'): { meshes: number; textures: number; targets: number } {
    const out = { meshes: 0, textures: 0, targets: 0 }
    if (this.lost) return out
    const gl = this.gl
    const all = level === 'critical'
    for (const [key, m] of this.meshes) {
      if (!all && m.used === this.frameNo) continue
      gl.deleteBuffer(m.buffer)
      this.meshBytes -= m.bytes
      this.meshes.delete(key)
      out.meshes++
    }
    for (const [key, t] of this.paintTextures) {
      if (!all && t.used === this.frameNo) continue
      gl.deleteTexture(t.texture)
      this.paintTextures.delete(key)
      out.textures++
    }
    for (const [key, t] of this.tileTextures) {
      if (!all && t.used === this.frameNo) continue
      this.deleteTarget(t.target)
      this.tileTextures.delete(key)
      out.targets++
    }
    for (const set of this.plains) {
      if (!set) continue
      for (const pl of set) this.deletePlain(pl)
      out.textures += set.length
    }
    this.plains = []
    // a view half drawn goes with the cached view it was being drawn into
    if (all) this.refinement = null
    if (this.stale && !this.refinement) {
      this.deletePlain(this.stale.plain)
      this.stale = null
      out.textures++
    }
    if (all) {
      for (const t of [this.cacheTarget, this.pixelTarget, ...this.layers]) {
        if (!t) continue
        this.deleteTarget(t)
        out.targets++
      }
      this.cacheTarget = null
      this.pixelTarget = null
      this.layers = []
      this.cache = null
      this.region = null
      if (this.lut) {
        gl.deleteTexture(this.lut.texture)
        this.lut = null
        out.textures++
      }
    }
    return out
  }

  /**
   * Did the GPU fail to allocate (26.14)? WebGL says so only through
   * `getError`, which waits on the GPU — so it is asked after the large
   * allocations alone: a render target, a scratch texture, a placed image.
   */
  private outOfMemory(): boolean {
    const gl = this.gl
    let oom = false
    for (let i = 0, e = gl.getError(); e !== gl.NO_ERROR && i < 16; i++, e = gl.getError()) if (e === gl.OUT_OF_MEMORY) oom = true
    return oom
  }

  /* -------------------------------------------------------------- */
  /* Targets                                                         */
  /* -------------------------------------------------------------- */

  private createTarget(width: number, height: number, samples: number, filter: number): Target {
    const gl = this.gl
    const color = gl.createRenderbuffer() as WebGLRenderbuffer
    gl.bindRenderbuffer(gl.RENDERBUFFER, color)
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, width, height)
    const depthStencil = gl.createRenderbuffer() as WebGLRenderbuffer
    gl.bindRenderbuffer(gl.RENDERBUFFER, depthStencil)
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH24_STENCIL8, width, height)
    const msaaFbo = gl.createFramebuffer() as WebGLFramebuffer
    gl.bindFramebuffer(gl.FRAMEBUFFER, msaaFbo)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, depthStencil)
    const texture = gl.createTexture() as WebGLTexture
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    const resolveFbo = gl.createFramebuffer() as WebGLFramebuffer
    gl.bindFramebuffer(gl.FRAMEBUFFER, resolveFbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    const target = { width, height, samples, msaaFbo, color, depthStencil, resolveFbo, texture }
    if (this.outOfMemory()) {
      // what was made is let go, and the frame fails as out of memory: the
      // host lets go of everything else and tries again (26.14)
      this.deleteTarget(target)
      throw new OutOfMemoryError(`the GPU could not allocate a ${width} by ${height} render target`)
    }
    return target
  }

  private deleteTarget(t: Target): void {
    const gl = this.gl
    gl.deleteFramebuffer(t.msaaFbo)
    gl.deleteFramebuffer(t.resolveFbo)
    gl.deleteRenderbuffer(t.color)
    gl.deleteRenderbuffer(t.depthStencil)
    gl.deleteTexture(t.texture)
  }

  private ensure(current: Target | null, width: number, height: number, filter: number): Target {
    if (current && current.width === width && current.height === height) return current
    if (current) this.deleteTarget(current)
    return this.createTarget(width, height, this.samples, filter)
  }

  private layerTarget(depth: number, width: number, height: number): Target {
    const existing = this.layers[depth]
    const t = this.ensure(existing ?? null, width, height, this.gl.LINEAR)
    this.layers[depth] = t
    return t
  }

  /** Resolve the multisampled colour into the target's texture — all of it, or one device rectangle (26.6). */
  private resolve(t: Target, region?: DeviceRect | null): void {
    const gl = this.gl
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, t.msaaFbo)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.resolveFbo)
    if (region) {
      // framebuffer rows run bottom-up from the device's top-down rectangle
      const y0 = t.height - (region.y + region.h)
      const y1 = t.height - region.y
      gl.blitFramebuffer(region.x, y0, region.x + region.w, y1, region.x, y0, region.x + region.w, y1, gl.COLOR_BUFFER_BIT, gl.NEAREST)
    } else gl.blitFramebuffer(0, 0, t.width, t.height, 0, 0, t.width, t.height, gl.COLOR_BUFFER_BIT, gl.NEAREST)
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null)
  }

  /* -------------------------------------------------------------- */
  /* Meshes                                                          */
  /* -------------------------------------------------------------- */

  private upload(triangles: ArrayLike<number>): { buffer: WebGLBuffer; count: number; bytes: number } {
    const gl = this.gl
    const n = triangles.length / 2
    const data = new Float32Array(n * 4)
    for (let i = 0; i < n; i++) {
      const [hx, lx] = split(triangles[i * 2])
      const [hy, ly] = split(triangles[i * 2 + 1])
      data[i * 4] = hx
      data[i * 4 + 1] = hy
      data[i * 4 + 2] = lx
      data[i * 4 + 3] = ly
    }
    const buffer = gl.createBuffer() as WebGLBuffer
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
    return { buffer, count: n, bytes: data.byteLength }
  }

  private mesh(key: string, source: unknown, build: () => ArrayLike<number>): Mesh | null {
    let m = this.meshes.get(key)
    if (m && m.source !== source) {
      this.gl.deleteBuffer(m.buffer)
      this.meshBytes -= m.bytes
      this.meshes.delete(key)
      m = undefined
    }
    if (!m) {
      const tris = build()
      if (!tris.length) return null
      const up = this.upload(tris)
      m = { ...up, source, used: this.frameNo }
      this.meshes.set(key, m)
      this.meshBytes += up.bytes
    }
    m.used = this.frameNo
    return m
  }

  /** Evict the least recently used meshes past the budget, and paint textures past theirs. */
  private evict(): void {
    this.evictTextures()
    if (this.meshBytes <= MESH_BUDGET_BYTES) return
    const byAge = [...this.meshes.entries()].sort((a, b) => a[1].used - b[1].used)
    for (const [key, m] of byAge) {
      if (this.meshBytes <= MESH_BUDGET_BYTES * 0.8) break
      if (m.used === this.frameNo) break
      this.gl.deleteBuffer(m.buffer)
      this.meshBytes -= m.bytes
      this.meshes.delete(key)
    }
  }

  private evictTextures(): void {
    const gl = this.gl
    if (this.paintTextures.size > PAINT_TEXTURE_BUDGET) {
      const byAge = [...this.paintTextures.entries()].sort((a, b) => a[1].used - b[1].used)
      for (const [key, t] of byAge.slice(0, this.paintTextures.size - PAINT_TEXTURE_BUDGET)) {
        if (t.used === this.frameNo) break
        gl.deleteTexture(t.texture)
        this.paintTextures.delete(key)
      }
    }
    for (const [key, t] of this.tileTextures) {
      if (this.frameNo - t.used > 120) {
        this.deleteTarget(t.target)
        this.tileTextures.delete(key)
      }
    }
  }

  /** A ramp (`RAMP_SIZE` × 1) or a freeform grid (`N` × `N`) as a float texture, linearly filtered. */
  private paintTexture(key: object, data: Float32Array, width: number, height: number): WebGLTexture {
    const found = this.paintTextures.get(key)
    if (found) {
      found.used = this.frameNo
      return found.texture
    }
    const gl = this.gl
    const texture = gl.createTexture() as WebGLTexture
    gl.bindTexture(gl.TEXTURE_2D, texture)
    // half floats filter linearly in every WebGL2; full floats need an extension
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.FLOAT, data)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    this.paintTextures.set(key, { texture, used: this.frameNo })
    return texture
  }

  /**
   * A placed image as a texture (26.12): premultiplied — so filtering never
   * bleeds a transparent pixel's colour — with mipmaps for when it is drawn
   * small, and halved until it fits the GPU's largest texture.
   */
  private imageTexture(image: ImagePixels): WebGLTexture {
    const found = this.paintTextures.get(image)
    if (found) {
      found.used = this.frameNo
      return found.texture
    }
    const gl = this.gl
    const max = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number
    let { width, height, data } = image
    while (width > max || height > max) {
      const w = Math.max(1, width >> 1)
      const h = Math.max(1, height >> 1)
      const half = new Uint8ClampedArray(w * h * 4)
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++)
          for (let c = 0; c < 4; c++) {
            const at = (yy: number, xx: number) => data[(Math.min(height - 1, yy) * width + Math.min(width - 1, xx)) * 4 + c]
            half[(y * w + x) * 4 + c] = (at(2 * y, 2 * x) + at(2 * y, 2 * x + 1) + at(2 * y + 1, 2 * x) + at(2 * y + 1, 2 * x + 1)) >> 2
          }
      width = w
      height = h
      data = half
    }
    const texture = gl.createTexture() as WebGLTexture
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.generateMipmap(gl.TEXTURE_2D)
    if (this.outOfMemory()) {
      gl.deleteTexture(texture)
      throw new OutOfMemoryError(`the GPU could not allocate a ${width} by ${height} image`)
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    this.paintTextures.set(image, { texture, used: this.frameNo })
    return texture
  }

  private clipMesh(op: DrawOp, tolerance: number): Mesh | null {
    const key = `clip|${op.objectId}|${op.itemId}|${tolerance.toPrecision(6)}`
    return this.mesh(key, sourceKey([op.geometry, op.world]), () => tessellation.fill(op.geometry, op.world, tolerance))
  }

  private stencilMesh(op: DrawOp, tolerance: number): Mesh | null {
    const bucketKey = tolerance.toPrecision(6)
    const key = `${op.coverage}|${op.objectId}|${op.itemId}|${bucketKey}`
    const source = op.coverage === 'fill' ? [op.geometry, op.world] : [op.geometry, op.world, op.stroke]
    return this.mesh(key, sourceKey(source), () =>
      op.coverage === 'fill'
        ? tessellation.fill(op.geometry, op.world, tolerance)
        : tessellation.stroke(op.geometry, op.world, op.stroke!, tolerance),
    )
  }

  private outlineMesh(op: DrawOp, tolerance: number): Mesh | null {
    const key = `outline|${op.objectId}|${tolerance.toPrecision(6)}`
    return this.mesh(key, sourceKey([op.geometry, op.world]), () => {
      const out: number[] = []
      for (const line of tessellation.outline(op.geometry, op.world, tolerance)) {
        const p = line.pts
        const n = p.length / 2
        const segs = line.closed ? n : n - 1
        for (let i = 0; i < segs; i++) {
          const j = (i + 1) % n
          out.push(p[i * 2], p[i * 2 + 1], p[j * 2], p[j * 2 + 1])
        }
      }
      return out
    })
  }

  /* -------------------------------------------------------------- */
  /* Drawing                                                         */
  /* -------------------------------------------------------------- */

  private setPositionUniforms(p: ProgramInfo, map: Matrix, origin: { x: number; y: number }, width: number, height: number): void {
    const gl = this.gl
    const [ox, oxl] = split(origin.x)
    const [oy, oyl] = split(origin.y)
    gl.uniform4f(p.uniforms.u_origin, ox, oy, oxl, oyl)
    gl.uniformMatrix2fv(p.uniforms.u_linear, false, [map[0], map[1], map[2], map[3]])
    const o = applyToPoint(map, origin)
    gl.uniform2f(p.uniforms.u_offset, o.x, o.y)
    gl.uniform2f(p.uniforms.u_size, width, height)
  }

  private bindPosition(p: ProgramInfo, buffer: WebGLBuffer, stride = 16): void {
    const gl = this.gl
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.enableVertexAttribArray(p.attribs.a_pos)
    gl.vertexAttribPointer(p.attribs.a_pos, 4, gl.FLOAT, false, stride, 0)
  }

  private drawList(
    nodes: readonly DisplayNode[],
    map: Matrix,
    origin: { x: number; y: number },
    target: Target,
    depth: number,
    tolerance: number,
    stats: RenderStats,
    clip: Rect,
  ): void {
    // A batch is a run of consecutive *objects* whose boxes do not overlap. Its
    // operations are drawn phase by phase — every object's first item, then
    // every object's second — which keeps each object's own paint order and
    // freely reorders across objects, exact because nothing in the batch can
    // cover anything else in it. A path's fill and stroke alternate stencil
    // rules; batching by *operation* would therefore never batch at all.
    let batch: DrawOp[][] = []
    const cells = new Map<number, Rect[]>()
    let current: DrawOp[] = []
    let currentId: string | null = null

    const flushBatch = () => {
      if (batch.length) this.drawBatch(batch, map, origin, target, depth, tolerance, stats)
      batch = []
      cells.clear()
    }

    const place = (ops: DrawOp[]) => {
      let box = deviceBox(ops[0].bounds, map)
      for (let i = 1; i < ops.length; i++) box = unionRect(box, deviceBox(ops[i].bounds, map))
      const cx0 = Math.floor(box.x / CELL)
      const cy0 = Math.floor(box.y / CELL)
      const cx1 = Math.floor((box.x + box.width) / CELL)
      const cy1 = Math.floor((box.y + box.height) / CELL)
      const count = (cx1 - cx0 + 1) * (cy1 - cy0 + 1)
      if (count > MAX_CELLS) {
        // a large object shares its batch with nothing
        flushBatch()
        batch.push(ops)
        flushBatch()
        return
      }
      let conflict = false
      for (let y = cy0; y <= cy1 && !conflict; y++) {
        for (let x = cx0; x <= cx1 && !conflict; x++) {
          const occupants = cells.get(((y & 0xffff) << 16) | (x & 0xffff))
          if (occupants) for (const r of occupants) if (overlaps(r, box)) conflict = true
        }
      }
      if (conflict) flushBatch()
      batch.push(ops)
      for (let y = cy0; y <= cy1; y++) {
        for (let x = cx0; x <= cx1; x++) {
          const k = ((y & 0xffff) << 16) | (x & 0xffff)
          const list = cells.get(k)
          if (list) list.push(box)
          else cells.set(k, [box])
        }
      }
    }

    const endObject = () => {
      if (current.length) place(current)
      current = []
      currentId = null
    }

    for (const node of nodes) {
      if (!intersects(node.bounds, clip) && !(node.bounds.width === 0 || node.bounds.height === 0)) continue
      if (node.kind === 'layer') {
        endObject()
        flushBatch()
        this.drawLayer(node, map, origin, target, depth, tolerance, stats, clip)
        continue
      }
      stats.drawOps++
      if (node.objectId !== currentId) endObject()
      currentId = node.objectId
      current.push(node)
    }
    endObject()
    flushBatch()
  }

  private drawBatch(
    batch: readonly (readonly DrawOp[])[],
    map: Matrix,
    origin: { x: number; y: number },
    target: Target,
    depth: number,
    tolerance: number,
    stats: RenderStats,
  ): void {
    const phases = Math.max(...batch.map((ops) => ops.length))
    for (let k = 0; k < phases; k++) {
      // within one phase, one stencil pass per rule
      const byRule = new Map<string, DrawOp[]>()
      for (const ops of batch) {
        const op = ops[k]
        if (!op) continue
        const key = `${op.rule}|${op.clipRule ?? ''}`
        const list = byRule.get(key)
        if (list) list.push(op)
        else byRule.set(key, [op])
      }
      for (const ops of byRule.values()) this.drawPass(ops[0].rule, ops, map, origin, target, depth, tolerance, stats)
    }
  }

  /** Put an operation's coverage into the stencil — every rule, aligned strokes included. */
  private stencilOps(
    rule: DrawOp['rule'],
    batch: readonly DrawOp[],
    map: Matrix,
    origin: { x: number; y: number },
    target: Target,
    tolerance: number,
    stats: RenderStats,
    writeMask = 0xff,
  ): DrawOp[] {
    const gl = this.gl
    gl.useProgram(this.stencilProgram.program)
    this.setPositionUniforms(this.stencilProgram, map, origin, target.width, target.height)
    gl.colorMask(false, false, false, false)
    gl.enable(gl.STENCIL_TEST)
    const drawn: DrawOp[] = []
    if (rule === 'inside' || rule === 'outside') {
      // only operations with both meshes: a clip left in the stencil without
      // its stroke would be read by the next pass
      const pairs: { op: DrawOp; clip: Mesh; stroke: Mesh }[] = []
      for (const op of batch) {
        const stroke = this.stencilMesh(op, tolerance)
        const clip = stroke ? this.clipMesh(op, tolerance) : null
        if (stroke && clip) pairs.push({ op, clip, stroke })
      }
      // 1: the fill's winding in the low six bits, by its own rule
      gl.stencilMask(LOW6)
      for (const { op, clip } of pairs) {
        this.windingOps(op.clipRule ?? 'nonzero')
        this.bindPosition(this.stencilProgram, clip.buffer)
        gl.drawArrays(gl.TRIANGLES, 0, clip.count)
        stats.stencilDraws++
      }
      // 2: the doubled stroke marks bit 6 where the fill test passes, or fails
      gl.stencilMask(STROKE_BIT)
      gl.stencilFunc(rule === 'inside' ? gl.NOTEQUAL : gl.EQUAL, STROKE_BIT, LOW6)
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE)
      for (const { op, stroke } of pairs) {
        this.bindPosition(this.stencilProgram, stroke.buffer)
        gl.drawArrays(gl.TRIANGLES, 0, stroke.count)
        stats.stencilDraws++
        drawn.push(op)
      }
      gl.stencilMask(0xff)
      return drawn
    }
    gl.stencilMask(writeMask)
    this.windingOps(rule)
    for (const op of batch) {
      const mesh = this.stencilMesh(op, tolerance)
      if (!mesh) continue
      this.bindPosition(this.stencilProgram, mesh.buffer)
      gl.drawArrays(gl.TRIANGLES, 0, mesh.count)
      stats.stencilDraws++
      drawn.push(op)
    }
    gl.stencilMask(0xff)
    return drawn
  }

  /** Stencil operations that count a rule's coverage, under whatever write mask is set. */
  private windingOps(rule: 'nonzero' | 'evenodd' | 'union'): void {
    const gl = this.gl
    if (rule === 'nonzero') {
      gl.stencilFunc(gl.ALWAYS, 0, 0xff)
      gl.stencilOpSeparate(gl.FRONT, gl.KEEP, gl.KEEP, gl.INCR_WRAP)
      gl.stencilOpSeparate(gl.BACK, gl.KEEP, gl.KEEP, gl.DECR_WRAP)
    } else if (rule === 'evenodd') {
      gl.stencilFunc(gl.ALWAYS, 0, 0xff)
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.INVERT)
    } else {
      gl.stencilFunc(gl.ALWAYS, 1, 0xff)
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE)
    }
  }

  /** The cover test for a rule: where its stencil says the operation paints; resets what it covers. */
  private coverTest(rule: DrawOp['rule']): void {
    const gl = this.gl
    gl.enable(gl.STENCIL_TEST)
    gl.stencilMask(0xff)
    if (rule === 'inside' || rule === 'outside') gl.stencilFunc(gl.EQUAL, STROKE_BIT, STROKE_BIT)
    else gl.stencilFunc(gl.NOTEQUAL, 0, 0xff)
    gl.stencilOp(gl.ZERO, gl.ZERO, gl.ZERO)
  }

  private drawPass(
    rule: DrawOp['rule'],
    batch: readonly DrawOp[],
    map: Matrix,
    origin: { x: number; y: number },
    target: Target,
    depth: number,
    tolerance: number,
    stats: RenderStats,
  ): void {
    const gl = this.gl
    const drawn = this.stencilOps(rule, batch, map, origin, target, tolerance, stats)
    gl.colorMask(true, true, true, true)
    if (!drawn.length) {
      gl.disable(gl.STENCIL_TEST)
      return
    }
    // cover pass: paint where the stencil is set, and reset it — solid
    // colours together, paint that varies one operation at a time
    const covers: number[] = []
    for (const op of drawn) if (op.paint.kind === 'solid') pushCover(covers, op, map, premultiply(op.paint.color, op.opacity))
    if (covers.length) {
      this.coverTest(rule)
      gl.useProgram(this.coverProgram.program)
      this.setPositionUniforms(this.coverProgram, map, origin, target.width, target.height)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.streamBuffer)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(covers), gl.STREAM_DRAW)
      gl.enableVertexAttribArray(this.coverProgram.attribs.a_pos)
      gl.vertexAttribPointer(this.coverProgram.attribs.a_pos, 4, gl.FLOAT, false, 32, 0)
      gl.enableVertexAttribArray(this.coverProgram.attribs.a_color)
      gl.vertexAttribPointer(this.coverProgram.attribs.a_color, 4, gl.FLOAT, false, 32, 16)
      gl.drawArrays(gl.TRIANGLES, 0, covers.length / 8)
      gl.disableVertexAttribArray(this.coverProgram.attribs.a_color)
      stats.coverPasses++
    }
    for (const op of drawn) {
      if (op.paint.kind === 'solid') continue
      this.coverPaint(rule, op, map, origin, target, depth, stats)
      stats.coverPasses++
    }
    gl.disable(gl.STENCIL_TEST)
  }

  /** One quad over an operation's bounds, positions only, for the paint programs. */
  private streamQuad(p: ProgramInfo, op: DrawOp, map: Matrix): void {
    const gl = this.gl
    const out: number[] = []
    pushCover(out, op, map, [0, 0, 0, 0])
    const quad = new Float32Array(24)
    for (let v = 0; v < 6; v++) quad.set(out.slice(v * 8, v * 8 + 4), v * 4)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.streamBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STREAM_DRAW)
    gl.enableVertexAttribArray(p.attribs.a_pos)
    gl.vertexAttribPointer(p.attribs.a_pos, 4, gl.FLOAT, false, 16, 0)
  }

  private coverPaint(
    rule: DrawOp['rule'],
    op: DrawOp,
    map: Matrix,
    origin: { x: number; y: number },
    target: Target,
    depth: number,
    stats: RenderStats,
  ): void {
    const gl = this.gl
    const paint = op.paint
    if (paint.kind === 'gradient' || paint.kind === 'freeform' || paint.kind === 'image') {
      const p = this.gradientProgram
      this.coverTest(rule)
      gl.useProgram(p.program)
      this.setPositionUniforms(p, map, origin, target.width, target.height)
      const toPaint = compose(paint.kind === 'gradient' ? paint.toFrame : paint.toUnit, translation(origin.x, origin.y))
      gl.uniformMatrix3fv(p.uniforms.u_toPaint, false, mat3(toPaint))
      gl.uniform1i(p.uniforms.u_shape, paint.kind === 'image' ? 4 : paint.kind === 'freeform' ? 3 : paint.shape === 'linear' ? 0 : paint.shape === 'radial' ? 1 : 2)
      gl.uniform1f(p.uniforms.u_rampSize, RAMP_SIZE)
      gl.uniform1f(p.uniforms.u_opacity, op.opacity)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(
        gl.TEXTURE_2D,
        paint.kind === 'gradient'
          ? this.paintTexture(paint.ramp, paint.ramp, RAMP_SIZE, 1)
          : paint.kind === 'image'
            ? this.imageTexture(paint.image)
            : this.paintTexture(paint.grid, paint.grid, FREEFORM_GRID, FREEFORM_GRID),
      )
      gl.uniform1i(p.uniforms.u_ramp, 0)
      this.streamQuad(p, op, map)
      gl.drawArrays(gl.TRIANGLES, 0, 6)
      return
    }
    if (paint.kind !== 'pattern') return
    const toPattern = invert(paint.toDocument)
    if (!toPattern) return
    const box = clampRect(deviceBox(op.bounds, map), target.width, target.height)
    if (!box) return
    const inverseMap = invert(map)
    const visibleDoc = inverseMap ? cacheClip(inverseMap, target.width, target.height) : op.bounds
    const tiles = tilesCovering(paint.pattern, toPattern, intersection(op.bounds, visibleDoc))
    const count = (tiles.c1 - tiles.c0 + 1) * (tiles.r1 - tiles.r0 + 1)
    if (count > MAX_TILES) {
      this.coverPatternTexture(rule, op, map, origin, target, depth, stats)
      return
    }
    // the tiles' artwork, drawn into a layer; then the shape, covered with it
    const layer = this.layerTarget(depth, target.width, target.height)
    this.bind(layer.msaaFbo, layer.width, layer.height)
    gl.disable(gl.STENCIL_TEST)
    gl.clearColor(0, 0, 0, 0)
    gl.clearStencil(0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT)
    const base = compose(map, paint.toDocument)
    for (let r = tiles.r0; r <= tiles.r1; r++) {
      for (let c = tiles.c0; c <= tiles.c1; c++) {
        const o = tileOffset(paint.pattern, c, r)
        const tileMap = compose(base, translation(o.x, o.y))
        const back = invert(compose(paint.toDocument, translation(o.x, o.y)))
        if (!back) continue
        const tileOrigin = applyToPoint(back, origin)
        const scale = Math.sqrt(Math.abs(tileMap[0] * tileMap[3] - tileMap[1] * tileMap[2]))
        this.drawList(paint.art, tileMap, tileOrigin, layer, depth + 1, toleranceForScale(scale), stats, EVERYWHERE)
      }
    }
    this.resolve(layer)
    this.bind(target.msaaFbo, target.width, target.height)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    this.coverTest(rule)
    this.drawRegion(layer.texture, target, box, op.opacity)
  }

  /** A pattern with too many tiles in view: its tile, rendered once at its on-screen size, repeated. */
  private coverPatternTexture(
    rule: DrawOp['rule'],
    op: DrawOp,
    map: Matrix,
    origin: { x: number; y: number },
    target: Target,
    depth: number,
    stats: RenderStats,
  ): void {
    const gl = this.gl
    const paint = op.paint
    if (paint.kind !== 'pattern') return
    const pattern = paint.pattern
    const toDevice = compose(map, paint.toDocument)
    const sx = Math.hypot(toDevice[0], toDevice[1]) * pattern.width
    const sy = Math.hypot(toDevice[2], toDevice[3]) * pattern.height
    const tw = Math.max(4, Math.min(1024, Math.ceil(sx)))
    const th = Math.max(4, Math.min(1024, Math.ceil(sy)))
    let tile = this.tileTextures.get(paint.art)
    if (!tile || tile.width !== tw || tile.height !== th) {
      if (tile) this.deleteTarget(tile.target)
      const t = this.createTarget(tw, th, this.samples, gl.LINEAR)
      gl.bindTexture(gl.TEXTURE_2D, t.texture)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT)
      this.bind(t.msaaFbo, tw, th)
      gl.disable(gl.STENCIL_TEST)
      gl.clearColor(0, 0, 0, 0)
      gl.clearStencil(0)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT)
      const tileMap: Matrix = [tw / pattern.width, 0, 0, th / pattern.height, 0, 0]
      // the neighbours too, for artwork that reaches over the tile's edge
      for (let r = -1; r <= 1; r++) {
        for (let c = -1; c <= 1; c++) {
          const o = tileOffset(pattern, c, r)
          const m = compose(tileMap, translation(o.x, o.y))
          const eye = { x: pattern.width / 2 - o.x, y: pattern.height / 2 - o.y }
          this.drawList(paint.art, m, eye, t, depth + 1, toleranceForScale(Math.min(tw / pattern.width, th / pattern.height)), stats, EVERYWHERE)
        }
      }
      this.resolve(t)
      tile = { target: t, width: tw, height: th, used: this.frameNo }
      this.tileTextures.set(paint.art, tile)
      this.bind(target.msaaFbo, target.width, target.height)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    }
    tile.used = this.frameNo
    const toPattern = invert(paint.toDocument)
    if (!toPattern) return
    const p = this.patternProgram
    this.coverTest(rule)
    gl.useProgram(p.program)
    this.setPositionUniforms(p, map, origin, target.width, target.height)
    gl.uniformMatrix3fv(p.uniforms.u_toPaint, false, mat3(compose(toPattern, translation(origin.x, origin.y))))
    gl.uniform2f(p.uniforms.u_tile, pattern.width, pattern.height)
    gl.uniform1i(p.uniforms.u_tiling, pattern.tiling === 'brick-rows' ? 1 : pattern.tiling === 'brick-columns' ? 2 : 0)
    gl.uniform1f(p.uniforms.u_opacity, op.opacity)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, tile.target.texture)
    gl.uniform1i(p.uniforms.u_tex, 0)
    this.streamQuad(p, op, map)
    gl.drawArrays(gl.TRIANGLES, 0, 6)
  }

  /**
   * Mark a node's shape — everything it covers, whatever its paint — in bit 7
   * of the target's stencil, leaving the lower bits clear.
   */
  private markShape(node: DisplayNode, map: Matrix, origin: { x: number; y: number }, target: Target, tolerance: number, stats: RenderStats): void {
    const gl = this.gl
    for (const op of flattenOps([node])) {
      // the low seven bits only: bit 7 holds what earlier operations marked
      const drawn = this.stencilOps(op.rule, [op], map, origin, target, tolerance, stats, LOW7)
      if (!drawn.length) continue
      // lift the op's coverage into bit 7, then clear the working bits
      gl.useProgram(this.coverProgram.program)
      this.setPositionUniforms(this.coverProgram, map, origin, target.width, target.height)
      gl.colorMask(false, false, false, false)
      gl.stencilMask(SHAPE_BIT)
      if (op.rule === 'inside' || op.rule === 'outside') gl.stencilFunc(gl.EQUAL, SHAPE_BIT | STROKE_BIT, STROKE_BIT)
      else gl.stencilFunc(gl.NOTEQUAL, SHAPE_BIT, LOW7)
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE)
      this.drawSolidQuad(op, map, [0, 0, 0, 0])
      gl.stencilMask(LOW7)
      gl.stencilFunc(gl.ALWAYS, 0, 0xff)
      gl.stencilOp(gl.ZERO, gl.ZERO, gl.ZERO)
      this.drawSolidQuad(op, map, [0, 0, 0, 0])
      gl.stencilMask(0xff)
      gl.colorMask(true, true, true, true)
    }
  }

  private drawSolidQuad(op: DrawOp, map: Matrix, color: [number, number, number, number]): void {
    const gl = this.gl
    const covers: number[] = []
    pushCover(covers, op, map, color)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.streamBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(covers), gl.STREAM_DRAW)
    gl.enableVertexAttribArray(this.coverProgram.attribs.a_pos)
    gl.vertexAttribPointer(this.coverProgram.attribs.a_pos, 4, gl.FLOAT, false, 32, 0)
    gl.enableVertexAttribArray(this.coverProgram.attribs.a_color)
    gl.vertexAttribPointer(this.coverProgram.attribs.a_color, 4, gl.FLOAT, false, 32, 16)
    gl.drawArrays(gl.TRIANGLES, 0, 6)
    gl.disableVertexAttribArray(this.coverProgram.attribs.a_color)
  }

  private drawLayer(
    layer: LayerOp,
    map: Matrix,
    origin: { x: number; y: number },
    parent: Target,
    depth: number,
    tolerance: number,
    stats: RenderStats,
    clip: Rect,
  ): void {
    const gl = this.gl
    stats.layers++
    const box = clampRect(deviceBox(layer.bounds, map), parent.width, parent.height)
    // a layer that shows nowhere on this target is not drawn at all
    if (!box) return
    // Everything a layer does happens inside its box (26.6): clearing and
    // resolving the whole target for each of three hundred drop shadows is
    // most of a frame. A blur reads past the box by three deviations, so a
    // layer with filters clears that much further.
    const scale = Math.sqrt(Math.abs(map[0] * map[3] - map[1] * map[2]))
    const reach = Math.max(0, ...(layer.filters ?? []).map((f) => Math.ceil(f.sigma * scale * 3) + 2))
    const work = reach ? (clampRect({ x: box.x - reach, y: box.y - reach, width: box.w + reach * 2, height: box.h + reach * 2 }, parent.width, parent.height) ?? box) : box
    // what is beneath, for a blend mode or a non-isolated knockout group
    if (layer.backdrop) this.resolve(parent, box)
    const t = this.layerTarget(depth, parent.width, parent.height)
    this.bind(t.msaaFbo, t.width, t.height)
    gl.clearColor(0, 0, 0, 0)
    gl.clearStencil(0)
    this.scissor(t, work)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT)
    gl.disable(gl.SCISSOR_TEST)
    if (layer.backdrop && box) {
      gl.disable(gl.BLEND)
      this.drawRegion(parent.texture, t, box, 1)
      gl.enable(gl.BLEND)
    }
    if (!layer.knockout) {
      this.drawList(layer.children, map, origin, t, depth + 1, tolerance, stats, clip)
    } else {
      for (const child of layer.children) {
        if (!intersects(child.bounds, clip)) continue
        // what this child covers goes back to the group's initial backdrop
        this.markShape(child, map, origin, t, tolerance, stats)
        const childBox = clampRect(deviceBox(child.bounds, map), t.width, t.height)
        if (childBox) {
          gl.enable(gl.STENCIL_TEST)
          gl.stencilMask(0xff)
          gl.stencilFunc(gl.EQUAL, SHAPE_BIT, SHAPE_BIT)
          gl.stencilOp(gl.ZERO, gl.ZERO, gl.ZERO)
          gl.disable(gl.BLEND)
          if (layer.backdrop) this.drawRegion(parent.texture, t, childBox, 1)
          else {
            gl.useProgram(this.coverProgram.program)
            this.setPositionUniforms(this.coverProgram, map, origin, t.width, t.height)
            this.drawSolidQuad(coverOf(child), map, [0, 0, 0, 0])
          }
          gl.enable(gl.BLEND)
          gl.disable(gl.STENCIL_TEST)
        }
        this.drawList([child], map, origin, t, depth + 1, tolerance, stats, clip)
      }
    }
    // a clipping path (26.7) is applied per sample, before the resolve
    if (layer.clip) this.clipLayer(layer, map, origin, t, parent, work, tolerance, stats)
    this.resolve(t, work)
    let content = t.texture
    if (layer.mask) content = this.maskLayer(layer, content, map, origin, parent, work, depth, tolerance, stats, clip)
    this.bind(parent.msaaFbo, parent.width, parent.height)
    if (layer.backdrop) {
      // the layer began as what was beneath it: it replaces that
      gl.disable(gl.BLEND)
      this.drawRegion(content, parent, box, 1)
      gl.enable(gl.BLEND)
      return
    }
    // raster effects (26.6): what goes beneath first, then the filtered layer
    if (layer.filters?.length) content = this.applyFilters(layer.filters, content, parent, box, work, map, depth, layer.opacity, stats)
    this.compositeTexture(content, parent, box, layer.opacity, layer.blend)
  }

  /**
   * A clipping path (26.7): its fill's winding goes in the layer's stencil,
   * then every sample outside it is cleared — or, for a layer that began as
   * the backdrop, given the backdrop back.
   */
  private clipLayer(layer: LayerOp, map: Matrix, origin: { x: number; y: number }, t: Target, parent: Target, work: DeviceRect, tolerance: number, stats: RenderStats): void {
    const gl = this.gl
    const c = layer.clip!
    const mesh = this.mesh(`layerclip|${layer.objectId}|${tolerance.toPrecision(6)}`, sourceKey([c.geometry, c.world]), () => tessellation.fill(c.geometry, c.world, tolerance))
    this.bind(t.msaaFbo, t.width, t.height)
    this.scissor(t, work)
    gl.stencilMask(0xff)
    gl.clearStencil(0)
    gl.clear(gl.STENCIL_BUFFER_BIT)
    gl.enable(gl.STENCIL_TEST)
    if (mesh) {
      gl.useProgram(this.stencilProgram.program)
      this.setPositionUniforms(this.stencilProgram, map, origin, t.width, t.height)
      gl.colorMask(false, false, false, false)
      this.windingOps(c.rule)
      this.bindPosition(this.stencilProgram, mesh.buffer)
      gl.drawArrays(gl.TRIANGLES, 0, mesh.count)
      stats.stencilDraws++
      gl.colorMask(true, true, true, true)
    }
    gl.stencilFunc(gl.EQUAL, 0, 0xff)
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP)
    gl.disable(gl.BLEND)
    if (layer.backdrop) this.drawRegion(parent.texture, t, work, 1)
    else {
      gl.useProgram(this.coverProgram.program)
      this.setPositionUniforms(this.coverProgram, map, origin, t.width, t.height)
      this.drawSolidQuad({ ...coverOf(layer), bounds: documentRect(work, map) }, map, [0, 0, 0, 0])
    }
    gl.clear(gl.STENCIL_BUFFER_BIT)
    gl.disable(gl.SCISSOR_TEST)
    gl.disable(gl.STENCIL_TEST)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  }

  /**
   * An opacity mask (26.7): the artwork is drawn into the next depth's
   * target, then the mask program multiplies the layer by its luminance into
   * a scratch texture of that depth, which becomes the layer's content.
   */
  private maskLayer(
    layer: LayerOp,
    content: WebGLTexture,
    map: Matrix,
    origin: { x: number; y: number },
    parent: Target,
    work: DeviceRect,
    depth: number,
    tolerance: number,
    stats: RenderStats,
    clip: Rect,
  ): WebGLTexture {
    const gl = this.gl
    const mask = layer.mask!
    const m = this.layerTarget(depth + 1, parent.width, parent.height)
    this.bind(m.msaaFbo, m.width, m.height)
    gl.clearColor(0, 0, 0, 0)
    gl.clearStencil(0)
    this.scissor(m, work)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT)
    gl.disable(gl.SCISSOR_TEST)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    this.drawList(mask.nodes, map, origin, m, depth + 2, tolerance, stats, clip)
    this.resolve(m, work)
    const out = this.plainSet(depth + 1, parent.width, parent.height)[0]
    this.into(out, work)
    const p = this.maskProgram
    this.quadProgram(p, out, work, [
      ['u_tex', content],
      ['u_mask', m.texture],
      ['u_dst', parent.texture],
    ])
    gl.uniform1i(p.uniforms.u_invert, mask.invert ? 1 : 0)
    gl.uniform1i(p.uniforms.u_clip, mask.clip ? 1 : 0)
    gl.uniform1i(p.uniforms.u_backdrop, layer.backdrop ? 1 : 0)
    this.drawQuad(p)
    stats.layers++
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    return out.texture
  }

  /** Composite a target-sized texture onto `target` over `box`, with a blend mode. */
  private compositeTexture(texture: WebGLTexture, target: Target, box: DeviceRect, opacity: number, blend: LayerOp['blend']): void {
    const gl = this.gl
    this.bind(target.msaaFbo, target.width, target.height)
    if (blend === 'normal') {
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      this.drawRegion(texture, target, box, opacity)
      return
    }
    // a blend mode reads what is beneath: a fresh copy of it, where it is read
    this.resolve(target, box)
    this.bind(target.msaaFbo, target.width, target.height)
    gl.disable(gl.BLEND)
    this.blendInto(texture, target.texture, target, box, opacity, blend)
    gl.enable(gl.BLEND)
  }

  /** The blend program: `src` composited over `dst` with a mode, written to whatever is bound. */
  private blendInto(src: WebGLTexture, dst: WebGLTexture, size: { width: number; height: number }, box: DeviceRect, opacity: number, blend: LayerOp['blend']): void {
    const gl = this.gl
    const p = this.blendProgram
    gl.useProgram(p.program)
    this.regionQuad(p, size, box)
    gl.uniform1f(p.uniforms.u_opacity, opacity)
    gl.uniform1i(p.uniforms.u_mode, BLEND_INDEX[blend])
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, src)
    gl.uniform1i(p.uniforms.u_tex, 0)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, dst)
    gl.uniform1i(p.uniforms.u_dst, 1)
    gl.drawArrays(gl.TRIANGLES, 0, 6)
    gl.disableVertexAttribArray(p.attribs.a_quad)
    gl.activeTexture(gl.TEXTURE0)
  }

  /* -------------------------------------------------------------- */
  /* Raster effects (26.6)                                          */
  /* -------------------------------------------------------------- */

  private createPlain(width: number, height: number): Plain {
    const gl = this.gl
    const texture = gl.createTexture() as WebGLTexture
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    const fbo = gl.createFramebuffer() as WebGLFramebuffer
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
    const plain = { width, height, texture, fbo }
    if (this.outOfMemory()) {
      this.deletePlain(plain)
      throw new OutOfMemoryError(`the GPU could not allocate a ${width} by ${height} texture`)
    }
    return plain
  }

  private deletePlain(p: Plain): void {
    this.gl.deleteTexture(p.texture)
    this.gl.deleteFramebuffer(p.fbo)
  }

  /** Four scratch textures of the target's size, per nesting depth. */
  private plainSet(depth: number, width: number, height: number): Plain[] {
    let set = this.plains[depth]
    if (!set || set[0].width !== width || set[0].height !== height) {
      if (set) for (const pl of set) this.deletePlain(pl)
      set = [0, 1, 2, 3].map(() => this.createPlain(width, height))
      this.plains[depth] = set
    }
    return set
  }

  /** Bind a scratch texture as the target, its working region cleared, blending off. */
  private into(p: Plain, region: DeviceRect): void {
    const gl = this.gl
    this.bind(p.fbo, p.width, p.height)
    gl.disable(gl.BLEND)
    gl.disable(gl.STENCIL_TEST)
    gl.clearColor(0, 0, 0, 0)
    this.scissor(p, region)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.disable(gl.SCISSOR_TEST)
  }

  /** Limit writes to a device rectangle of a target (rows bottom-up). */
  private scissor(t: { width: number; height: number }, r: DeviceRect): void {
    const gl = this.gl
    gl.enable(gl.SCISSOR_TEST)
    gl.scissor(r.x, t.height - (r.y + r.h), r.w, r.h)
  }

  /**
   * Bind a framebuffer to draw into, all of it — or, for the cached view while
   * a changed place is drawn again (26.14), only that place. Every bind goes
   * through here, so a layer, a mask, a pattern tile or a filter is still drawn
   * whole on its own target, and only what lands on the cached view is held in.
   */
  private bind(fbo: WebGLFramebuffer | null, width: number, height: number): void {
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.viewport(0, 0, width, height)
    const r = this.region
    if (r && fbo === r.fbo) {
      gl.enable(gl.SCISSOR_TEST)
      gl.scissor(r.x, height - (r.y + r.h), r.w, r.h)
    } else gl.disable(gl.SCISSOR_TEST)
  }

  private quadProgram(p: ProgramInfo, size: { width: number; height: number }, box: DeviceRect, textures: [string, WebGLTexture][]): void {
    const gl = this.gl
    gl.useProgram(p.program)
    this.regionQuad(p, size, box)
    textures.forEach(([name, tex], i) => {
      gl.activeTexture(gl.TEXTURE0 + i)
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.uniform1i(p.uniforms[name], i)
    })
  }

  private drawQuad(p: ProgramInfo): void {
    const gl = this.gl
    gl.drawArrays(gl.TRIANGLES, 0, 6)
    gl.disableVertexAttribArray(p.attribs.a_quad)
    gl.activeTexture(gl.TEXTURE0)
  }

  /** A separable Gaussian of `src` into `out`, through `tmp`; sigma in device pixels. */
  private blur(src: WebGLTexture, out: Plain, tmp: Plain, sigma: number, box: DeviceRect, work: DeviceRect): void {
    const p = this.blurProgram
    const gl = this.gl
    if (!(sigma > 0.25)) {
      this.into(out, work)
      this.drawRegionPlain(src, out, box)
      return
    }
    // past twenty pixels the taps spread out and linear filtering fills between them
    const stride = Math.max(1, Math.ceil(sigma / 20))
    const taps = Math.min(64, Math.ceil((3 * sigma) / stride))
    for (const [from, to, step] of [
      [src, tmp, [stride / out.width, 0]],
      [tmp.texture, out, [0, stride / out.height]],
    ] as const) {
      this.into(to, work)
      this.quadProgram(p, to, box, [['u_tex', from]])
      gl.uniform2f(p.uniforms.u_step, step[0], step[1])
      gl.uniform1f(p.uniforms.u_sigma, sigma / stride)
      gl.uniform1i(p.uniforms.u_taps, taps)
      this.drawQuad(p)
    }
  }

  private drawRegionPlain(src: WebGLTexture, to: Plain, box: DeviceRect): void {
    const p = this.textureProgram
    this.quadProgram(p, to, box, [['u_tex', src]])
    this.gl.uniform1f(p.uniforms.u_opacity, 1)
    this.drawQuad(p)
  }

  /**
   * Run a layer through its raster effects, as `render/filters.ts` does:
   * blurs replace it, shadows and outer glows are composited onto `parent`
   * beneath it, inner effects onto it. Returns the texture the layer is now in.
   */
  private applyFilters(
    filters: readonly Filter[],
    layerTexture: WebGLTexture,
    parent: Target,
    box: DeviceRect,
    work: DeviceRect,
    map: Matrix,
    depth: number,
    opacity: number,
    stats: RenderStats,
  ): WebGLTexture {
    const gl = this.gl
    const plains = this.plainSet(depth, parent.width, parent.height)
    const scale = Math.sqrt(Math.abs(map[0] * map[3] - map[1] * map[2]))
    let current = layerTexture
    let held = -1
    const free = (n: number): Plain[] => plains.filter((_, i) => i !== held).slice(0, n)
    for (const f of filters) {
      stats.layers++
      const sigma = f.sigma * scale
      if (f.kind === 'blur') {
        const [out, tmp] = free(2)
        this.blur(current, out, tmp, sigma, box, work)
        current = out.texture
        held = plains.indexOf(out)
        continue
      }
      const [a, b, c] = free(3)
      // the source: the alpha, shifted by a shadow's offset; its complement for an inner shadow
      const shift = f.kind === 'dropShadow' || f.kind === 'innerShadow' ? { x: map[0] * f.dx + map[2] * f.dy, y: map[1] * f.dx + map[3] * f.dy } : { x: 0, y: 0 }
      this.into(a, work)
      const ap = this.alphaProgram
      this.quadProgram(ap, a, box, [['u_tex', current]])
      gl.uniform2f(ap.uniforms.u_shift, shift.x / a.width, -shift.y / a.height)
      gl.uniform1i(ap.uniforms.u_complement, f.kind === 'innerShadow' ? 1 : 0)
      this.drawQuad(ap)
      this.blur(a.texture, b, c, sigma, box, work)
      // coloured, and masked by the shape for the inner ones
      this.into(a, work)
      const tp = this.tintProgram
      this.quadProgram(tp, a, box, [
        ['u_tex', b.texture],
        ['u_mask', current],
      ])
      gl.uniform1i(tp.uniforms.u_inner, f.kind === 'innerShadow' ? 1 : f.kind === 'innerGlow' ? 2 : 0)
      gl.uniform4f(tp.uniforms.u_color, f.color.r, f.color.g, f.color.b, f.color.a * f.opacity)
      this.drawQuad(tp)
      if (f.kind === 'dropShadow' || f.kind === 'outerGlow') {
        this.compositeTexture(a.texture, parent, box, opacity, f.blend)
      } else {
        // onto the layer itself: the composite goes to a fresh scratch texture
        const out = c
        this.into(out, work)
        this.blendInto(a.texture, current, out, box, 1, f.blend)
        current = out.texture
        held = plains.indexOf(out)
      }
    }
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    this.bind(parent.msaaFbo, parent.width, parent.height)
    return current
  }

  /** Bind a program's quad to a device rectangle of `target`, sampling a same-sized texture there. */
  private regionQuad(p: ProgramInfo, target: { width: number; height: number }, r: DeviceRect): void {
    const gl = this.gl
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer)
    gl.enableVertexAttribArray(p.attribs.a_quad)
    gl.vertexAttribPointer(p.attribs.a_quad, 2, gl.FLOAT, false, 0, 0)
    gl.uniform4f(p.uniforms.u_rect, r.x, r.y, r.w, r.h)
    gl.uniform2f(p.uniforms.u_size, target.width, target.height)
    // textures rendered through a framebuffer are stored bottom-up
    gl.uniform4f(p.uniforms.u_uv, r.x / target.width, 1 - r.y / target.height, (r.x + r.w) / target.width, 1 - (r.y + r.h) / target.height)
  }

  /** Draw the same rectangle of a target-sized texture onto `target`. */
  private drawRegion(texture: WebGLTexture, target: { width: number; height: number }, r: DeviceRect, opacity: number): void {
    const gl = this.gl
    const p = this.textureProgram
    gl.useProgram(p.program)
    this.regionQuad(p, target, r)
    gl.uniform1f(p.uniforms.u_opacity, opacity)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.uniform1i(p.uniforms.u_tex, 0)
    gl.drawArrays(gl.TRIANGLES, 0, 6)
    gl.disableVertexAttribArray(p.attribs.a_quad)
  }

  /** The proof's grid as a texture, uploaded once per proof. */
  private lutTexture(lut: ProofLut): WebGLTexture {
    const gl = this.gl
    if (this.lut?.key === lut.key) return this.lut.texture
    if (this.lut) gl.deleteTexture(this.lut.texture)
    const texture = gl.createTexture() as WebGLTexture
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, lut.size * lut.size, lut.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut.data)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    this.lut = { key: lut.key, texture }
    return texture
  }

  private drawWarped(texture: WebGLTexture, sourceW: number, sourceH: number, sourceToScreen: Matrix, targetW: number, targetH: number, proof?: RenderFrame['proof']): void {
    const gl = this.gl
    const p = proof ? this.proofProgram : this.warpProgram
    gl.useProgram(p.program)
    if (proof) {
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, this.lutTexture(proof.lut))
      gl.uniform1i(p.uniforms.u_lut, 1)
      gl.uniform1f(p.uniforms.u_lutSize, proof.lut.size)
      gl.uniform1i(p.uniforms.u_gamut, proof.gamut ? 1 : 0)
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer)
    gl.enableVertexAttribArray(p.attribs.a_quad)
    gl.vertexAttribPointer(p.attribs.a_quad, 2, gl.FLOAT, false, 0, 0)
    // unit quad -> source pixels -> screen pixels
    const m = compose(sourceToScreen, [sourceW, 0, 0, sourceH, 0, 0])
    gl.uniformMatrix3fv(p.uniforms.u_map, false, [m[0], m[1], 0, m[2], m[3], 0, m[4], m[5], 1])
    gl.uniform2f(p.uniforms.u_size, targetW, targetH)
    if (!proof) gl.uniform1f(p.uniforms.u_opacity, 1)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.uniform1i(p.uniforms.u_tex, 0)
    gl.drawArrays(gl.TRIANGLES, 0, 6)
    gl.disableVertexAttribArray(p.attribs.a_quad)
  }

  private drawOutlines(nodes: readonly DisplayNode[], map: Matrix, origin: { x: number; y: number }, target: Target, tolerance: number, color: RGBA, stats: RenderStats, clip: Rect): void {
    const gl = this.gl
    gl.useProgram(this.coverProgram.program)
    this.setPositionUniforms(this.coverProgram, map, origin, target.width, target.height)
    const [r, g, b, a] = premultiply(color, 1)
    gl.disableVertexAttribArray(this.coverProgram.attribs.a_color)
    gl.vertexAttrib4f(this.coverProgram.attribs.a_color, r, g, b, a)
    const seen = new Set<string>()
    const visit = (list: readonly DisplayNode[]) => {
      for (const node of list) {
        if (!intersects(node.bounds, clip)) continue
        if (node.kind === 'layer') {
          visit(node.children)
          // outline mode shows a clipping path and a mask's artwork too (26.7)
          if (node.mask) visit(node.mask.nodes)
          if (node.clip) {
            const mesh = this.outlineMesh({ ...coverOf(node), objectId: `clip:${node.objectId}`, geometry: node.clip.geometry, world: node.clip.world }, tolerance)
            if (mesh) {
              this.bindPosition(this.coverProgram, mesh.buffer)
              gl.drawArrays(gl.LINES, 0, mesh.count)
              stats.drawOps++
            }
          }
          continue
        }
        if (seen.has(node.objectId)) continue
        seen.add(node.objectId)
        const mesh = this.outlineMesh(node, tolerance)
        if (!mesh) continue
        this.bindPosition(this.coverProgram, mesh.buffer)
        gl.drawArrays(gl.LINES, 0, mesh.count)
        stats.drawOps++
      }
    }
    visit(nodes)
  }

  /* -------------------------------------------------------------- */
  /* Frame                                                           */
  /* -------------------------------------------------------------- */

  /**
   * Render a frame. `force` re-renders the cached view even when it could be
   * reused — the host calls it when a gesture settles on a stale view.
   * `blocking` draws a whole view within this call however long it takes —
   * for a measurement or a comparison; otherwise a slow one is drawn a slice
   * per frame (26.14, `refining` in the stats).
   */
  render(frame: RenderFrame, force = false, blocking = false): RenderStats {
    const stats: RenderStats = {
      drawOps: 0,
      stencilDraws: 0,
      coverPasses: 0,
      layers: 0,
      cached: false,
      stale: false,
      partial: false,
      regions: 0,
      refining: false,
      progress: 1,
      ms: 0,
    }
    if (this.lost) return stats
    const started = performance.now()
    this.frameNo++
    const gl = this.gl
    const v = frame.viewport
    const width = Math.max(1, Math.round(v.width * frame.dpr))
    const height = Math.max(1, Math.round(v.height * frame.dpr))
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width
      this.canvas.height = height
    }
    gl.bindVertexArray(this.vao)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.disable(gl.CULL_FACE)

    // document -> device pixels of the window
    const device = compose([frame.dpr, 0, 0, frame.dpr, 0, 0], viewMatrix(v))
    const rotationNow = v.rotation ?? 0

    if (frame.mode === 'pixel' && v.scale > 1) {
      this.renderPixelPreview(frame, device, width, height, stats)
      stats.ms = performance.now() - started
      return stats
    }

    const margin = Math.round(Math.max(width, height) * OVERSCAN)
    const cache = this.cache
    const transparent = !!frame.proof
    const sameLook =
      !!cache &&
      !!this.cacheTarget &&
      cache.transparent === transparent &&
      cache.contentKey === frame.contentKey &&
      cache.mode === frame.mode &&
      cache.dpr === frame.dpr &&
      cache.width === width &&
      cache.height === height
    const sameCamera = sameLook && cache!.scale === v.scale && cache!.rotation === rotationNow

    if (!force && sameCamera) {
      // a pan: is the window still inside the cached margin?
      const shift = sub2(applyToPoint(device, { x: 0, y: 0 }), applyToPoint(cache!.deviceMap, { x: 0, y: 0 }))
      if (Math.abs(shift.x + cache!.margin) <= cache!.margin && Math.abs(shift.y + cache!.margin) <= cache!.margin) {
        this.present(frame, device, width, height)
        stats.cached = true
        stats.ms = performance.now() - started
        return stats
      }
    }
    // the content changed and the view did not: what changed is drawn again,
    // where it changed (26.14) — a drag at the 25.7 target redraws a few
    // objects, not the twenty thousand in view
    const sameView =
      !!cache &&
      !!this.cacheTarget &&
      cache.transparent === transparent &&
      cache.mode === frame.mode &&
      cache.dpr === frame.dpr &&
      cache.width === width &&
      cache.height === height &&
      cache.scale === v.scale &&
      cache.rotation === rotationNow
    if (!force && sameView && cache!.contentKey !== frame.contentKey && frame.changesSince && frame.nodesIn) {
      const shift = sub2(applyToPoint(device, { x: 0, y: 0 }), applyToPoint(cache!.deviceMap, { x: 0, y: 0 }))
      if (Math.abs(shift.x + cache!.margin) <= cache!.margin && Math.abs(shift.y + cache!.margin) <= cache!.margin) {
        const changes = frame.changesSince(cache!.contentKey)
        if (changes && this.redrawChanged(frame, changes, cache!, stats)) {
          this.cache = { ...cache!, contentKey: frame.contentKey }
          this.present(frame, device, width, height)
          stats.partial = true
          stats.ms = performance.now() - started
          return stats
        }
      }
    }
    if (!force && sameLook && this.lastRenderMs > 12) {
      // too slow to redo within a frame: show the last render, warped, and say so
      this.present(frame, device, width, height)
      stats.cached = true
      stats.stale = true
      stats.ms = performance.now() - started
      return stats
    }

    // a whole view under way, of what is wanted now: one more slice of it
    const wanted: CacheState = {
      contentKey: frame.contentKey,
      mode: frame.mode,
      scale: v.scale,
      rotation: rotationNow,
      dpr: frame.dpr,
      width,
      height,
      deviceMap: IDENTITY_MATRIX,
      origin: { x: 0, y: 0 },
      margin,
      transparent,
    }
    const under = this.refinement
    if (under && !blocking && sameViewOf(under.cache, wanted)) return this.refine(frame, device, width, height, stats, started)
    // anything else starts again; what was half drawn is dropped, the view kept to show stays
    this.refinement = null

    // full render into the cache target, with a margin on every side
    const cw = width + margin * 2
    const ch = height + margin * 2
    // slow to draw whole: keep the last whole view to show, and draw this one over frames
    const progressive =
      !blocking && (this.lastRenderMs > PROGRESSIVE_AT || (this.lastRenderMs === 0 && frame.nodes().length > PROGRESSIVE_NODES))
    if (progressive && this.cache && this.cacheTarget) this.keepStale(this.cache, this.cacheTarget)
    this.cacheTarget = this.ensure(this.cacheTarget, cw, ch, gl.LINEAR)
    const target = this.cacheTarget
    const cacheMap = compose(translation(margin, margin), device)
    this.bind(target.msaaFbo, cw, ch)
    const bg = transparent ? [0, 0, 0, 0] : premultiply(frame.background, 1)
    gl.clearColor(bg[0], bg[1], bg[2], bg[3])
    gl.clearStencil(0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT)

    const origin = toDocument(v, { x: v.width / 2, y: v.height / 2 })
    const pixelsPerUnit = v.scale * frame.dpr
    const tolerance = toleranceForScale(pixelsPerUnit)
    const inv = invert(cacheMap)
    const clip = inv ? cacheClip(inv, cw, ch) : visibleRect(v)
    const drawn: CacheState = { ...wanted, deviceMap: cacheMap, origin }

    if (progressive) {
      this.cache = null
      this.refinement = { cache: drawn, tolerance, clip, nodes: frame.nodes(), next: -1, spent: 0 }
      return this.refine(frame, device, width, height, stats, started)
    }
    this.drawList(frame.underlay, cacheMap, origin, target, 0, tolerance, stats, clip)
    if (frame.mode === 'outline') {
      this.drawOutlines(frame.nodes(), cacheMap, origin, target, tolerance, frame.outlineColor, stats, clip)
    } else {
      this.drawList(frame.nodes(), cacheMap, origin, target, 0, tolerance, stats, clip)
    }
    this.resolve(target)
    this.cache = drawn
    this.present(frame, device, width, height)
    this.evict()
    stats.ms = performance.now() - started
    this.lastRenderMs = stats.ms
    return stats
  }

  /**
   * One frame's slice of a whole view (26.14): top-level nodes in paint order,
   * a batch at a time, until the slice's time is up. Until the view is whole
   * the last whole one is shown, warped to the camera; when it is, it becomes
   * the cached view, and what changed while it was drawn is brought up to date
   * by the next frame as any change is.
   */
  private refine(frame: RenderFrame, device: Matrix, width: number, height: number, stats: RenderStats, started: number): RenderStats {
    const r = this.refinement!
    const target = this.cacheTarget!
    const { cache, tolerance, clip, nodes } = r
    const until = started + SLICE_MS
    this.bind(target.msaaFbo, target.width, target.height)
    if (r.next < 0) {
      this.drawList(frame.underlay, cache.deviceMap, cache.origin, target, 0, tolerance, stats, clip)
      r.next = 0
    }
    while (r.next < nodes.length && performance.now() < until) {
      const end = Math.min(nodes.length, r.next + SLICE_NODES)
      const slice = nodes.slice(r.next, end)
      if (frame.mode === 'outline') this.drawOutlines(slice, cache.deviceMap, cache.origin, target, tolerance, frame.outlineColor, stats, clip)
      else this.drawList(slice, cache.deviceMap, cache.origin, target, 0, tolerance, stats, clip)
      r.next = end
    }
    r.spent += performance.now() - started
    if (r.next < nodes.length) {
      this.presentStale(frame, device, width, height)
      stats.refining = true
      stats.stale = true
      stats.progress = nodes.length ? r.next / nodes.length : 1
      stats.ms = performance.now() - started
      return stats
    }
    this.resolve(target)
    this.refinement = null
    this.cache = cache
    this.present(frame, device, width, height)
    this.evict()
    stats.ms = performance.now() - started
    // what the whole view cost, across its frames: whether the next one is drawn over frames too
    this.lastRenderMs = r.spent
    return stats
  }

  /** Copy the cached view, whole, to show while the next one is drawn (26.14). */
  private keepStale(cache: CacheState, target: Target): void {
    const gl = this.gl
    let stale = this.stale
    if (!stale || stale.plain.width !== target.width || stale.plain.height !== target.height) {
      if (stale) this.deletePlain(stale.plain)
      stale = { plain: this.createPlain(target.width, target.height), map: cache.deviceMap, transparent: cache.transparent }
    }
    gl.disable(gl.SCISSOR_TEST)
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.resolveFbo)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, stale.plain.fbo)
    gl.blitFramebuffer(0, 0, target.width, target.height, 0, 0, target.width, target.height, gl.COLOR_BUFFER_BIT, gl.NEAREST)
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null)
    this.stale = { plain: stale.plain, map: cache.deviceMap, transparent: cache.transparent }
  }

  /** Show the last whole view, warped to the camera, while the next is drawn. */
  private presentStale(frame: RenderFrame, device: Matrix, width: number, height: number): void {
    const gl = this.gl
    this.bind(null, width, height)
    const bg = premultiply(frame.background, 1)
    gl.clearColor(bg[0], bg[1], bg[2], bg[3])
    gl.clear(gl.COLOR_BUFFER_BIT)
    const s = this.stale
    if (!s) return
    const inv = invert(s.map)
    if (!inv) return
    const flip: Matrix = [1, 0, 0, -1, 0, s.plain.height]
    const sourceToScreen = compose(compose(device, inv), flip)
    if (!s.transparent) gl.disable(gl.BLEND)
    this.drawWarped(s.plain.texture, s.plain.width, s.plain.height, sourceToScreen, width, height, frame.proof)
    gl.enable(gl.BLEND)
  }

  /**
   * Bring the cached view up to date where the content changed (26.14). Each
   * changed place — the boxes the scene index reports, in cache pixels, merged
   * where they touch — is cleared and drawn again with everything that meets
   * it, in paint order, through the same code a whole view is drawn with; only
   * the writes to the cached view are held inside the place (`bind`), so a
   * layer, a mask or a filter still works on its own target around it. What
   * casts an effect into the place from outside it — a blur's spread, a
   * shadow's offset — is drawn too, so the effect reads what is really there.
   *
   * Returns false when the places cover so much of the view that drawing it
   * whole is cheaper; nothing has been drawn then.
   */
  private redrawChanged(frame: RenderFrame, rects: readonly Rect[], cache: CacheState, stats: RenderStats): boolean {
    const gl = this.gl
    const target = this.cacheTarget!
    const map = cache.deviceMap
    const boxes: DeviceRect[] = []
    for (const r of rects) {
      const box = clampRect(deviceBox(r, map), target.width, target.height)
      if (box) boxes.push(box)
    }
    const regions = mergeRegions(boxes)
    let area = 0
    for (const r of regions) area += r.w * r.h
    if (area > target.width * target.height * REDRAW_LIMIT) return false
    const pixelsPerUnit = cache.scale * cache.dpr
    const tolerance = toleranceForScale(pixelsPerUnit)
    const bg = cache.transparent ? [0, 0, 0, 0] : premultiply(frame.background, 1)
    for (const r of regions) {
      let clip = documentRect(r, map)
      let nodes = frame.nodesIn!(clip)
      const reach = filterReach(nodes, pixelsPerUnit)
      if (reach > 0) {
        clip = documentRect({ x: r.x - reach, y: r.y - reach, w: r.w + reach * 2, h: r.h + reach * 2 }, map)
        nodes = frame.nodesIn!(clip)
      }
      this.region = { ...r, fbo: target.msaaFbo }
      try {
        this.bind(target.msaaFbo, target.width, target.height)
        gl.clearColor(bg[0], bg[1], bg[2], bg[3])
        gl.clearStencil(0)
        gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT)
        this.drawList(frame.underlay, map, cache.origin, target, 0, tolerance, stats, clip)
        if (frame.mode === 'outline') this.drawOutlines(nodes, map, cache.origin, target, tolerance, frame.outlineColor, stats, clip)
        else this.drawList(nodes, map, cache.origin, target, 0, tolerance, stats, clip)
        this.resolve(target, r)
      } finally {
        // a place that failed to draw (out of memory, 26.14) leaves nothing scissored behind it
        this.region = null
      }
      stats.regions++
    }
    gl.disable(gl.SCISSOR_TEST)
    return true
  }

  /** Put the cached view on screen under the current camera. */
  private present(frame: RenderFrame, device: Matrix, width: number, height: number): void {
    const gl = this.gl
    const cache = this.cache
    const target = this.cacheTarget
    this.bind(null, width, height)
    const bg = premultiply(frame.background, 1)
    gl.clearColor(bg[0], bg[1], bg[2], bg[3])
    gl.clear(gl.COLOR_BUFFER_BIT)
    if (!cache || !target) return
    const inv = invert(cache.deviceMap)
    if (!inv) return
    // cache pixels -> document -> screen pixels; the texture is stored bottom-up
    const flip: Matrix = [1, 0, 0, -1, 0, target.height]
    const sourceToScreen = compose(compose(device, inv), flip)
    // a transparent cache (proofing) is laid over the background just cleared; an opaque one replaces it
    if (!cache.transparent) gl.disable(gl.BLEND)
    this.drawWarped(target.texture, target.width, target.height, sourceToScreen, width, height, frame.proof)
    gl.enable(gl.BLEND)
  }

  private renderPixelPreview(frame: RenderFrame, device: Matrix, width: number, height: number, stats: RenderStats): void {
    const gl = this.gl
    const v = frame.viewport
    const doc = visibleRect(v)
    // align to the document's pixel grid, one unit per pixel, as export does
    const x0 = Math.floor(doc.x)
    const y0 = Math.floor(doc.y)
    const w = Math.max(1, Math.min(8192, Math.ceil(doc.x + doc.width) - x0))
    const h = Math.max(1, Math.min(8192, Math.ceil(doc.y + doc.height) - y0))
    this.pixelTarget = this.ensure(this.pixelTarget, w, h, gl.NEAREST)
    const t = this.pixelTarget
    const map: Matrix = [1, 0, 0, 1, -x0, -y0]
    this.bind(t.msaaFbo, w, h)
    const bg = premultiply(frame.background, 1)
    // proofing (26.11): the artwork over transparency, the window's background laid under it
    const clear = frame.proof ? [0, 0, 0, 0] : bg
    gl.clearColor(clear[0], clear[1], clear[2], clear[3])
    gl.clearStencil(0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT)
    const origin = { x: x0 + w / 2, y: y0 + h / 2 }
    const tolerance = toleranceForScale(1)
    const clip = { x: x0, y: y0, width: w, height: h }
    this.drawList(frame.underlay, map, origin, t, 0, tolerance, stats, clip)
    this.drawList(frame.nodes(), map, origin, t, 0, tolerance, stats, clip)
    this.resolve(t)
    this.bind(null, width, height)
    gl.clearColor(bg[0], bg[1], bg[2], bg[3])
    gl.clear(gl.COLOR_BUFFER_BIT)
    const flip: Matrix = [1, 0, 0, -1, 0, h]
    const sourceToScreen = compose(compose(device, translation(x0, y0)), flip)
    if (!frame.proof) gl.disable(gl.BLEND)
    this.drawWarped(t.texture, w, h, sourceToScreen, width, height, frame.proof)
    gl.enable(gl.BLEND)
    this.cache = null
  }

  /**
   * Read the window's pixels back — for the GPU parity check against the
   * software rasteriser. Slow, synchronous and only for diagnostics.
   */
  readPixels(): { width: number; height: number; data: Uint8Array } {
    const gl = this.gl
    const width = this.canvas.width
    const height = this.canvas.height
    const data = new Uint8Array(width * height * 4)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data)
    return { width, height, data }
  }
}

const EVERYWHERE: Rect = { x: -1e15, y: -1e15, width: 2e15, height: 2e15 }

/**
 * Changed places, merged where they touch or nearly do: two boxes a few pixels
 * apart are one redraw, not two. Many scattered ones become their bounding box.
 */
function mergeRegions(boxes: readonly DeviceRect[]): DeviceRect[] {
  const join = (a: DeviceRect, b: DeviceRect): DeviceRect => {
    const x = Math.min(a.x, b.x)
    const y = Math.min(a.y, b.y)
    return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }
  }
  if (boxes.length > 64) return [boxes.reduce(join)]
  const out = [...boxes]
  for (let merged = true; merged; ) {
    merged = false
    for (let i = 0; i < out.length && !merged; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i]
        const b = out[j]
        if (a.x - MERGE_GAP <= b.x + b.w && b.x - MERGE_GAP <= a.x + a.w && a.y - MERGE_GAP <= b.y + b.h && b.y - MERGE_GAP <= a.y + a.h) {
          out[i] = join(a, b)
          out.splice(j, 1)
          merged = true
          break
        }
      }
    }
  }
  return out.length > MAX_REGIONS ? [out.reduce(join)] : out
}

/**
 * How far, in device pixels, a layer's raster effects reach past what casts
 * them — a blur's three deviations, a shadow's offset — over a display list
 * and everything nested in it (26.14).
 */
function filterReach(nodes: readonly DisplayNode[], scale: number): number {
  let reach = 0
  for (const n of nodes) {
    if (n.kind !== 'layer') continue
    for (const f of n.filters ?? []) {
      const offset = f.kind === 'dropShadow' || f.kind === 'innerShadow' ? Math.hypot(f.dx, f.dy) * scale : 0
      reach = Math.max(reach, Math.ceil(f.sigma * scale * 3) + 2 + Math.ceil(offset))
    }
    reach = Math.max(reach, filterReach(n.children, scale))
    if (n.mask) reach = Math.max(reach, filterReach(n.mask.nodes, scale))
  }
  return reach
}

/** A 2-D affine matrix as the column-major 3×3 a GLSL `mat3` uniform takes. */
function mat3(m: Matrix): number[] {
  return [m[0], m[1], 0, m[2], m[3], 0, m[4], m[5], 1]
}

function intersection(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  return { x, y, width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x), height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y) }
}

/** The document rectangle a device rectangle shows under `map`. */
function documentRect(r: DeviceRect, map: Matrix): Rect {
  return deviceBox({ x: r.x, y: r.y, width: r.w, height: r.h }, invert(map) ?? [1, 0, 0, 1, 0, 0])
}

/** A device box grown to whole pixels with one of margin, clipped to the target; null when empty. */
function clampRect(r: Rect, width: number, height: number): DeviceRect | null {
  const x0 = Math.max(0, Math.floor(r.x) - 1)
  const y0 = Math.max(0, Math.floor(r.y) - 1)
  const x1 = Math.min(width, Math.ceil(r.x + r.width) + 1)
  const y1 = Math.min(height, Math.ceil(r.y + r.height) + 1)
  if (!(x1 > x0 && y1 > y0)) return null
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/** A stand-in operation whose only use is its bounds — for a quad over a node with no draw of its own. */
function coverOf(node: DisplayNode): DrawOp {
  return {
    kind: 'draw',
    objectId: node.objectId,
    itemId: 'cover',
    coverage: 'fill',
    rule: 'nonzero',
    geometry: { subpaths: [] },
    world: [1, 0, 0, 1, 0, 0],
    paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 0 } },
    opacity: 1,
    blend: 'normal',
    bounds: node.bounds,
  }
}

function sub2(a: { x: number; y: number }, b: { x: number; y: number }): { x: number; y: number } {
  return { x: a.x - b.x, y: a.y - b.y }
}

function unionRect(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y }
}

/** Do two device boxes overlap, with a pixel of margin for antialiased edges? */
function overlaps(a: Rect, b: Rect): boolean {
  return a.x - 1 < b.x + b.width && b.x - 1 < a.x + a.width && a.y - 1 < b.y + b.height && b.y - 1 < a.y + a.height
}

function deviceBox(r: Rect, map: Matrix): Rect {
  const pts = [
    applyToPoint(map, { x: r.x, y: r.y }),
    applyToPoint(map, { x: r.x + r.width, y: r.y }),
    applyToPoint(map, { x: r.x, y: r.y + r.height }),
    applyToPoint(map, { x: r.x + r.width, y: r.y + r.height }),
  ]
  const xs = pts.map((p) => p.x)
  const ys = pts.map((p) => p.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}

/** The document rectangle a target of `w × h` pixels shows, given its inverse map. */
function cacheClip(inv: Matrix, w: number, h: number): Rect {
  const pts = [
    applyToPoint(inv, { x: 0, y: 0 }),
    applyToPoint(inv, { x: w, y: 0 }),
    applyToPoint(inv, { x: 0, y: h }),
    applyToPoint(inv, { x: w, y: h }),
  ]
  const xs = pts.map((p) => p.x)
  const ys = pts.map((p) => p.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}

/** Two triangles over an op's bounds, one device pixel larger, with the colour per vertex. */
function pushCover(out: number[], op: DrawOp, map: Matrix, color: [number, number, number, number]): void {
  const scale = Math.sqrt(Math.abs(map[0] * map[3] - map[1] * map[2])) || 1
  const pad = 1 / scale
  const x0 = op.bounds.x - pad
  const y0 = op.bounds.y - pad
  const x1 = op.bounds.x + op.bounds.width + pad
  const y1 = op.bounds.y + op.bounds.height + pad
  const corners: [number, number][] = [
    [x0, y0],
    [x1, y0],
    [x0, y1],
    [x0, y1],
    [x1, y0],
    [x1, y1],
  ]
  for (const [x, y] of corners) {
    const [hx, lx] = split(x)
    const [hy, ly] = split(y)
    out.push(hx, hy, lx, ly, color[0], color[1], color[2], color[3])
  }
}

/** A stable identity for a mesh's source values, so a mesh is rebuilt when they change. */
const SOURCE_IDS = new WeakMap<object, number>()
let nextSourceId = 1
function sourceKey(parts: readonly unknown[]): string {
  return parts
    .map((p) => {
      if (!p || typeof p !== 'object') return String(p)
      let id = SOURCE_IDS.get(p as object)
      if (!id) {
        id = nextSourceId++
        SOURCE_IDS.set(p as object, id)
      }
      return String(id)
    })
    .join(':')
}

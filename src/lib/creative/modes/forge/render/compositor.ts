import { BLEND_MODE_INDEX, type RasterBlendMode } from '../../../services/blendModes'
import { creativeMemory } from '../../../perf/memory'
import { intersects } from '../../../object/bounds'
import { viewMatrix, visibleRect, type Viewport } from '../../../shell/viewport'
import { hashString } from '../raster/hash'
import { featheredTile, featherKey } from '../raster/maskFeather'
import { levelForScale, maxLevelFor, type MipPyramid } from '../raster/mip'
import { maxValue, parseTileId, TILE, tilesAcross, uniformTileId } from '../raster/tiles'
import type { TileResolver } from '../raster/composite'
import type { TileStore } from '../raster/tileStore'
import { childrenBottomUp } from '../model/document'
import { isTiledLayer, type ForgeLayer, type ForgePayload, type LayerMask, type TileMap } from '../model/types'
import { createTarget, deleteTarget, dummyTextures, program, uploadTile, type Program, type Target, type TargetFormat, type TileTexture } from './gl'
import type { Floating } from '../editor/floating'
import { fromAffine, invertH, multiplyH, type Homography } from '../raster/transform'
import { displayTransformFor, type ProofLut } from './displayColor'
import { ADJUST_FS, ATOP_FS, BUFFER_FS, CHECKER_FS, COPY_FS, DISPLAY_FS, DISPLAY_VS, FADE_FS, GRID_FS, LAYER_FS, TILE_VS } from './shaders'
import { compileAdjustment, TABLE_SIZE, type CompiledAdjustment } from '../adjust/compile'
import type { Adjustment } from '../adjust/types'
import { filteredKey, filteredTile, hasFilters, knownResult, type FilterEnv } from '../filters/evaluate'
import { baseKey, baseTile } from '../computed/source'
import { knownStyleResult, ownKey, styleDraws, stylesKey } from '../styles/evaluate'
import { hasStyles } from '../styles/stack'

/**
 * The GPU compositor (28.1).
 *
 * The screen is drawn from **projection tiles**: the layer stack of one tile,
 * composited on the GPU into a 256 × 256 target, at the mip level the zoom
 * asks for. Each projection remembers the *signature* of what it was made
 * from — every layer's state and the id of every tile it read — and is made
 * again only when that changes. Because tile ids name immutable content, the
 * signature is exact: a brush stroke changes the ids of the tiles it touched
 * and therefore the signatures of those projections, and of no others. That
 * is the whole damage-tracking story, and it cannot miss a change or redraw
 * one that did not happen.
 *
 * Layer tiles are uploaded once per id and kept in a byte-budgeted cache, so
 * a tile shared by every frame of a pan is uploaded once. 16-bit tiles are
 * integer textures read exactly; the projections are half-float where the
 * GPU can render to it (`EXT_color_buffer_float`), 8-bit where it cannot —
 * which the status bar's renderer line says.
 *
 * Losing the GPU context loses nothing: every texture is a cache of a tile in
 * the store, so a restored context composites again from the store (#159:
 * "the document lives in tiles, not only in textures").
 */

export interface RenderInput {
  payload: ForgePayload
  store: TileStore
  pyramid: MipPyramid
  viewport: Viewport
  /** Device pixels per CSS pixel. */
  dpr: number
  pixelGrid: boolean
  /** A layer lifted for a gesture: drawn from its texture, through its matrix (`editor/floating.ts`). */
  floating?: Floating | null
  /** Show where the picture clips at black or white (28.8). */
  clipWarnings?: boolean
  /** The soft proof laid over the display (28.10): a preview of the file, never the file. `colours` shows the proof, `gamut` marks what the output cannot hold; either or both. */
  proof?: { lut: ProofLut; colours: boolean; gamut: boolean } | null
  /** The theme's canvas background and the checkerboard's two greys (sRGB 0..1). */
  background: readonly [number, number, number]
  checker: readonly [readonly [number, number, number], readonly [number, number, number]]
}

export interface RenderStats {
  /** Work is left: tiles still loading, or uploads deferred to the next frame. */
  pending: boolean
  level: number
  /** Projection tiles in view, and how many of them this frame could draw. */
  visible: number
  drawn: number
  composited: number
  uploaded: number
  ms: number
  textureBytes: number
  projectionFormat: TargetFormat
  /** A filtered layer was drawn from a proxy: its filters ran at a reduced resolution (28.9). */
  proxy?: boolean
}

/** How long a frame may spend making filtered tiles before it shows what it has and goes on next frame. */
const FILTER_MS_PER_FRAME = 12
/** The same for mip levels: a large image's first view is thousands of tiles' work. */
const MIP_MS_PER_FRAME = 8

/** One image a layer style draws, as a tile id in the store, with how it is blended. */
interface StyleId {
  id: string
  blend: Mode
  opacity: number
}

interface StyleIds {
  below: StyleId[]
  above: StyleId[]
}

interface Projection {
  target: Target
  signature: string
  lastUsed: number
}

interface Pair {
  read: Target
  write: Target
}

/** Uploads one frame may make before it shows what it has and asks for another. */
const UPLOADS_PER_FRAME = 48
const TEXTURE_BUDGET = 160 * 1024 * 1024
const PROJECTION_BUDGET = 72 * 1024 * 1024

const LAYER_UNIFORMS = ['u_dst', 'u_srcKind', 'u_srcColor', 'u_src8', 'u_src16', 'u_float', 'u_floatInv', 'u_k', 'u_mode', 'u_linear', 'u_origin', 'u_span', 'u_maskKind', 'u_maskValue', 'u_density', 'u_mask8', 'u_mask16']
const BUFFER_UNIFORMS = ['u_dst', 'u_buf', 'u_k', 'u_mode', 'u_origin', 'u_span', 'u_maskKind', 'u_maskValue', 'u_density', 'u_mask8', 'u_mask16']
const FADE_UNIFORMS = ['u_dst', 'u_after', 'u_k', 'u_maskKind', 'u_maskValue', 'u_density', 'u_mask8', 'u_mask16']
const DISPLAY_UNIFORMS = ['u_toClip', 'u_docRect', 'u_uvRect']
const ADJUST_UNIFORMS = ['u_dst', 'u_amode', 'u_table', 'u_lut', 'u_matrix', 'u_p', 'u_k', 'u_mode', 'u_linear', 'u_maskKind', 'u_maskValue', 'u_density', 'u_mask8', 'u_mask16']

/** A string that changes when an adjustment does: part of a projection's signature. Adjustments are never mutated, so it is kept by identity. */
const ADJUSTMENT_KEYS = new WeakMap<Adjustment, string>()
function adjustmentKey(adj: Adjustment): string {
  let k = ADJUSTMENT_KEYS.get(adj)
  if (!k) {
    k = hashString(JSON.stringify(adj))
    ADJUSTMENT_KEYS.set(adj, k)
  }
  return k
}

type Mode = RasterBlendMode

/** A layer's mask, resolved for one projection tile: none, a value, or a texture. */
type MaskSource = { kind: 0; value: number } | { kind: 1 | 2; texture: WebGLTexture; density: number }

export class ForgeRenderer {
  readonly gl: WebGL2RenderingContext
  private lostFlag = false
  private readonly onLost: (e: Event) => void
  private readonly onRestored: () => void
  private layerProgram!: Program
  private bufferProgram!: Program
  private fadeProgram!: Program
  private atopProgram!: Program
  private copyProgram!: Program
  private displayProgram!: Program
  private adjustProgram!: Program
  /** An adjustment's table and 3D LUT, uploaded once per adjustment. */
  private readonly adjustTextures = new Map<CompiledAdjustment, { table: WebGLTexture | null; lut: WebGLTexture | null; bytes: number }>()
  private dummy3d: WebGLTexture | null = null
  /** The soft proof's table, as a 3D texture, kept while the same table is asked for (28.10). */
  private proofTex: { key: string; texture: WebGLTexture } | null = null
  /** Filtered tiles as store ids, by what they were made from (28.9). */
  private readonly filteredIds = new Map<string, string | null>()
  /** Feathered mask tiles (28.4), as store ids, by what they are made of. */
  private readonly featheredMaskIds = new Map<string, string | null>()
  /** Computed layers' tiles (fills, smart objects) as store ids, by what they were made from (28.3). */
  private readonly computedIds = new Map<string, string | null>()
  /** What a styled tile's effects draw, as store ids, by what they were made from (28.3). */
  private readonly styleIdCache = new Map<string, StyleIds | null>()
  private filterMsLeft = 0
  private proxied = false
  private checkerProgram!: Program
  private gridProgram!: Program
  private vao: WebGLVertexArrayObject | null = null
  private quad: WebGLBuffer | null = null
  private dummies: ReturnType<typeof dummyTextures> | null = null
  private format: TargetFormat = 'rgba8'
  private readonly textures = new Map<string, TileTexture>()
  private textureBytes = 0
  private readonly projections = new Map<string, Projection>()
  private projectionBytes = 0
  private readonly pool: Pair[] = []
  private clock = 0
  private uploadsLeft = 0
  private uploaded = 0
  private notReady = false
  /** The floating layer's texture, by its source key. */
  private floatTex: { key: string; texture: WebGLTexture; bytes: number } | null = null
  /** Called when the context comes back, so the owner draws again. */
  onRestore: (() => void) | null = null

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: true, depth: false, stencil: false, preserveDrawingBuffer: false })
    if (!gl) throw new Error('WebGL2 is not available')
    this.gl = gl
    this.onLost = (e: Event) => {
      e.preventDefault()
      this.lostFlag = true
      this.forget()
    }
    this.onRestored = () => {
      this.lostFlag = false
      this.init()
      this.onRestore?.()
    }
    canvas.addEventListener('webglcontextlost', this.onLost)
    canvas.addEventListener('webglcontextrestored', this.onRestored)
    this.init()
  }

  get lost(): boolean {
    return this.lostFlag || this.gl.isContextLost()
  }

  /** Where the GPU can hold half floats, projections are half floats; the status bar says which. */
  get projectionFormat(): TargetFormat {
    return this.format
  }

  private init(): void {
    const gl = this.gl
    this.format = gl.getExtension('EXT_color_buffer_float') ? 'rgba16f' : 'rgba8'
    this.layerProgram = program(gl, TILE_VS, LAYER_FS, LAYER_UNIFORMS)
    this.bufferProgram = program(gl, TILE_VS, BUFFER_FS, BUFFER_UNIFORMS)
    this.fadeProgram = program(gl, TILE_VS, FADE_FS, FADE_UNIFORMS)
    this.atopProgram = program(gl, TILE_VS, ATOP_FS, ['u_dst', 'u_buf', 'u_mode'])
    this.copyProgram = program(gl, TILE_VS, COPY_FS, ['u_src'])
    this.displayProgram = program(gl, DISPLAY_VS, DISPLAY_FS, [...DISPLAY_UNIFORMS, 'u_tex', 'u_linear', 'u_clipWarn', 'u_xform', 'u_trc', 'u_toSrgb', 'u_proof', 'u_lut', 'u_lutN'])
    this.adjustProgram = program(gl, TILE_VS, ADJUST_FS, ADJUST_UNIFORMS)
    this.checkerProgram = program(gl, DISPLAY_VS, CHECKER_FS, [...DISPLAY_UNIFORMS, 'u_light', 'u_dark', 'u_cell'])
    this.gridProgram = program(gl, DISPLAY_VS, GRID_FS, [...DISPLAY_UNIFORMS, 'u_pxPerDoc', 'u_color'])
    this.vao = gl.createVertexArray()
    gl.bindVertexArray(this.vao)
    this.quad = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    this.dummies = dummyTextures(gl)
    const d3 = gl.createTexture()
    if (d3) {
      gl.bindTexture(gl.TEXTURE_3D, d3)
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB32F, 1, 1, 1, 0, gl.RGB, gl.FLOAT, new Float32Array(3))
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    }
    this.dummy3d = d3
  }

  /** Every GPU object is gone with the context: forget them without deleting. */
  private forget(): void {
    this.adjustTextures.clear()
    this.textures.clear()
    this.textureBytes = 0
    this.projections.clear()
    this.projectionBytes = 0
    this.pool.length = 0
    this.floatTex = null
    this.proofTex = null
    this.vao = null
    this.quad = null
    this.dummies = null
  }

  /** The proof's table as a texture: made when it changes, not each frame. */
  private proofTexture(lut: ProofLut): WebGLTexture | null {
    const gl = this.gl
    if (this.proofTex?.key === lut.key) return this.proofTex.texture
    if (this.proofTex) gl.deleteTexture(this.proofTex.texture)
    this.proofTex = null
    const texture = gl.createTexture()
    if (!texture) return null
    gl.bindTexture(gl.TEXTURE_3D, texture)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, lut.size, lut.size, lut.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut.data)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE)
    this.proofTex = { key: lut.key, texture }
    return texture
  }

  dispose(): void {
    const gl = this.gl
    if (!this.lost) {
      for (const t of this.textures.values()) gl.deleteTexture(t.texture)
      for (const p of this.projections.values()) deleteTarget(gl, p.target)
      for (const pair of this.pool) {
        deleteTarget(gl, pair.read)
        deleteTarget(gl, pair.write)
      }
      if (this.dummies) for (const t of Object.values(this.dummies)) gl.deleteTexture(t)
      if (this.dummy3d) gl.deleteTexture(this.dummy3d)
      if (this.proofTex) gl.deleteTexture(this.proofTex.texture)
      this.dropAdjustTextures()
      if (this.floatTex) gl.deleteTexture(this.floatTex.texture)
      for (const p of [this.layerProgram, this.bufferProgram, this.fadeProgram, this.atopProgram, this.copyProgram, this.displayProgram, this.checkerProgram, this.gridProgram, this.adjustProgram]) {
        if (p) gl.deleteProgram(p.program)
      }
      if (this.quad) gl.deleteBuffer(this.quad)
      if (this.vao) gl.deleteVertexArray(this.vao)
    }
    this.forget()
    this.canvas.removeEventListener('webglcontextlost', this.onLost)
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored)
  }

  /** Every adjustment's table and LUT, deleted: they are made again from the adjustment when next used. */
  private dropAdjustTextures(): void {
    const gl = this.gl
    for (const e of this.adjustTextures.values()) {
      if (e.table) gl.deleteTexture(e.table)
      if (e.lut) gl.deleteTexture(e.lut)
    }
    this.adjustTextures.clear()
  }

  /** Under memory pressure: every texture and projection can be made again, so let them go. */
  relieve(): void {
    if (this.lost) return
    const gl = this.gl
    this.dropAdjustTextures()
    if (this.proofTex) gl.deleteTexture(this.proofTex.texture)
    this.proofTex = null
    for (const t of this.textures.values()) gl.deleteTexture(t.texture)
    this.textures.clear()
    this.textureBytes = 0
    for (const p of this.projections.values()) deleteTarget(gl, p.target)
    this.projections.clear()
    this.projectionBytes = 0
  }

  get gpuBytes(): number {
    return this.textureBytes + this.projectionBytes
  }

  /* ---------------------------------------------------------------- */
  /* Tiles to textures                                                 */
  /* ---------------------------------------------------------------- */

  private texture(id: string, source: TileResolver, channels: 1 | 4): TileTexture | undefined {
    const hit = this.textures.get(id)
    if (hit) {
      hit.lastUsed = ++this.clock
      return hit
    }
    if (this.uploadsLeft <= 0) {
      this.notReady = true
      return undefined
    }
    const px = source.pixels(id)
    if (!px) {
      this.notReady = true
      return undefined
    }
    const tex = uploadTile(this.gl, TILE, px, channels)
    if (!tex) return undefined
    tex.lastUsed = ++this.clock
    this.textures.set(id, tex)
    this.textureBytes += tex.bytes
    this.uploadsLeft--
    this.uploaded++
    return tex
  }

  private trimTextures(): void {
    if (this.textureBytes <= TEXTURE_BUDGET) return
    const gl = this.gl
    const list = [...this.textures.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed)
    for (const [id, t] of list) {
      if (this.textureBytes <= TEXTURE_BUDGET * 0.8) break
      // a texture used this frame stays: it is on screen
      if (t.lastUsed >= this.frameStart) continue
      gl.deleteTexture(t.texture)
      this.textures.delete(id)
      this.textureBytes -= t.bytes
    }
  }

  private trimProjections(): void {
    if (this.projectionBytes <= PROJECTION_BUDGET) return
    const gl = this.gl
    const list = [...this.projections.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed)
    for (const [key, p] of list) {
      if (this.projectionBytes <= PROJECTION_BUDGET * 0.8) break
      if (p.lastUsed >= this.frameStart) continue
      deleteTarget(gl, p.target)
      this.projections.delete(key)
      this.projectionBytes -= p.target.bytes
    }
  }

  private frameStart = 0

  /* ---------------------------------------------------------------- */
  /* Signatures                                                        */
  /* ---------------------------------------------------------------- */

  /**
   * What a projection is made of, as a string: every layer's state and every
   * tile id it reads. `null` when a tile it needs cannot be named yet.
   */
  private signature(input: RenderInput, tx: number, ty: number, level: number): string | null {
    const { payload, pyramid } = input
    const parts: string[] = [`${payload.depth}|${payload.color.linearBlend ? 1 : 0}|${level}`]
    let ready = true
    const idAt = (map: TileMap, channels: 1 | 4, background: number | null) => {
      const id = pyramid.idAt(map, tx, ty, level, payload.depth, channels, background)
      if (id === undefined) ready = false
      return id ?? '-'
    }
    const env = this.filterEnv(input)
    const visit = (parentId: string | null) => {
      // a pixel layer with no tile here draws nothing here — and a clipping base
      // with none takes its clipped layers with it — so it is left out of this
      // tile's signature: adding or painting a layer recomposites only where it is
      let baseEmpty = false
      for (const layer of childrenBottomUp(payload.tree, parentId)) {
        const d = layer.domain
        if (!d.clip) baseEmpty = false
        else if (baseEmpty) continue
        if (layer.flags.hidden) {
          parts.push(`${layer.id}:h:${d.clip ? 1 : 0}`)
          if (!d.clip) baseEmpty = true
          continue
        }
        const floatingHere = input.floating && input.floating.layerId === layer.id
        // a layer with tiles is named by what its tile is made of here: a stored tile's id, or, filtered or computed (28.3), the stack or
        // definition and every tile in its margin; and its styles by the same, over the margin they reach
        const tiled = isTiledLayer(layer)
        let own: string | null | undefined = null
        let styled: string | null | undefined = null
        if (tiled && !d.clip && hasStyles(d.styles)) {
          styled = stylesKey(layer, tx, ty, level, env)
          if (styled === undefined) ready = false
        }
        if (tiled && !floatingHere) {
          own = ownKey(layer, tx, ty, level, env)
          if (own === undefined) ready = false
          // nothing of it here, and no effect of its reaches in: it is left out, and takes its clipped layers with it
          else if (own === null && !styled && ready) {
            if (!d.clip) baseEmpty = true
            continue
          }
        }
        let s = `${layer.id}:${d.type}:${d.blend}:${d.opacity}:${d.fill}:${d.clip ? 1 : 0}`
        const m = d.mask
        if (m && m.enabled) {
          s += `:m${m.density}:${m.background}:${idAt(m.tiles, 1, m.background)}`
          // a feathered mask is drawn from its neighbours too (28.4)
          if (m.feather > 0) {
            const fk = featherKey(m, tx, ty, level, payload.canvas, env.idAt)
            if (fk === undefined) ready = false
            else if (fk) s += `:ft${hashString(fk)}`
          }
        }
        const floating = input.floating && input.floating.layerId === layer.id ? input.floating : null
        if (tiled) s += floating ? `:f${floating.source.key}:${(floating.homography ?? floating.matrix).join(',')}` : `:${own ?? '-'}${styled ? `:${styled}` : ''}`
        if (d.type === 'forge.adjustment') s += `:a${adjustmentKey(d.adjustment)}`
        parts.push(s)
        if (d.type === 'forge.group') {
          parts.push('(')
          visit(layer.id)
          parts.push(')')
        }
      }
    }
    visit(null)
    return ready ? hashString(parts.join('/')) : null
  }

  /* ---------------------------------------------------------------- */
  /* Compositing one projection                                        */
  /* ---------------------------------------------------------------- */

  private pair(depth: number): Pair | null {
    while (this.pool.length <= depth) {
      const a = createTarget(this.gl, TILE, TILE, this.format)
      const b = createTarget(this.gl, TILE, TILE, this.format)
      if (!a || !b) return null
      this.pool.push({ read: a, write: b })
    }
    return this.pool[depth]
  }

  private clear(t: Target): void {
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.framebuffer)
    gl.viewport(0, 0, TILE, TILE)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
  }

  /** Run a tile pass that reads `pair.read` as `u_dst` and writes `pair.write`, then swap. */
  private pass(pair: Pair, p: Program, bind: (unit: { next: number }) => void): void {
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, pair.write.framebuffer)
    gl.viewport(0, 0, TILE, TILE)
    gl.useProgram(p.program)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, pair.read.texture)
    gl.uniform1i(p.u.u_dst, 0)
    bind({ next: 1 })
    gl.drawArrays(gl.TRIANGLES, 0, 6)
    const swap = pair.read
    pair.read = pair.write
    pair.write = swap
  }

  private bindTexture(unit: { next: number }, location: WebGLUniformLocation | null | undefined, texture: WebGLTexture): void {
    const gl = this.gl
    const n = unit.next++
    gl.activeTexture(gl.TEXTURE0 + n)
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.uniform1i(location ?? null, n)
  }

  private bindMask(p: Program, unit: { next: number }, mask: MaskSource): void {
    const gl = this.gl
    const d = this.dummies!
    gl.uniform1i(p.u.u_maskKind, mask.kind)
    if (mask.kind === 0) {
      gl.uniform1f(p.u.u_maskValue, mask.value)
      gl.uniform1f(p.u.u_density, 1)
      this.bindTexture(unit, p.u.u_mask8, d.unormR)
      this.bindTexture(unit, p.u.u_mask16, d.uintR)
      return
    }
    gl.uniform1f(p.u.u_density, mask.density)
    gl.uniform1f(p.u.u_maskValue, 1)
    this.bindTexture(unit, p.u.u_mask8, mask.kind === 1 ? mask.texture : d.unormR)
    this.bindTexture(unit, p.u.u_mask16, mask.kind === 2 ? mask.texture : d.uintR)
  }

  private maskSource(mask: LayerMask | null, ctx: TileCtx): MaskSource | undefined {
    if (!mask || !mask.enabled) return { kind: 0, value: 1 }
    let id = ctx.input.pyramid.idAt(mask.tiles, ctx.tx, ctx.ty, ctx.level, ctx.input.payload.depth, 1, mask.background)
    if (id === undefined) {
      this.notReady = true
      return undefined
    }
    if (mask.feather > 0) {
      const blurred = this.featheredMaskId(mask, ctx)
      if (blurred === undefined) {
        this.notReady = true
        return undefined
      }
      if (blurred !== null) id = blurred
    }
    if (!id) return { kind: 0, value: 1 - mask.density * (1 - mask.background) }
    const info = parseTileId(id)
    if (!info) return { kind: 0, value: 1 }
    if (info.uniform) return { kind: 0, value: 1 - mask.density * (1 - (info.value?.[0] ?? 0) / maxValue(info.depth)) }
    // a tile that cannot be had is drawn as absent and counted by `health`: never waited for
    if (ctx.input.store.isMissing(id)) return { kind: 0, value: 1 - mask.density * (1 - mask.background) }
    const tex = this.texture(id, ctx.input.pyramid, 1)
    if (!tex) return undefined
    return { kind: tex.kind === 'uint' ? 2 : 1, texture: tex.texture, density: mask.density }
  }

  /**
   * A feathered mask's tile as a store id: made by the code the reference
   * compositor runs, within the frame's time for it, kept as a derived tile so
   * its texture is uploaded once. Null when the tile is not feathered;
   * undefined when not made yet.
   */
  private featheredMaskId(mask: LayerMask, ctx: TileCtx): string | null | undefined {
    const { input } = ctx
    const env = this.filterEnv(input)
    const key = featherKey(mask, ctx.tx, ctx.ty, ctx.level, input.payload.canvas, env.idAt)
    if (key === undefined) return undefined
    if (key === null) return null
    if (ctx.level > 0) this.proxied = true
    const known = this.featheredMaskIds.get(key)
    if (known !== undefined && (known === null || input.store.has(known))) return known
    if (this.filterMsLeft <= 0) return undefined
    const t0 = performance.now()
    const px = featheredTile(mask, ctx.tx, ctx.ty, ctx.level, input.payload.depth, input.payload.canvas, env.resolver, env.idAt)
    this.filterMsLeft -= performance.now() - t0
    if (px === undefined) return undefined
    const id = px ? input.store.internDerived(px, input.payload.depth, 1) : null
    this.featheredMaskIds.set(key, id)
    if (this.featheredMaskIds.size > 2048) this.featheredMaskIds.delete(this.featheredMaskIds.keys().next().value as string)
    return id
  }

  private floatTexture(f: Floating): WebGLTexture | null {
    if (this.floatTex?.key === f.source.key) return this.floatTex.texture
    const gl = this.gl
    if (this.floatTex) gl.deleteTexture(this.floatTex.texture)
    this.floatTex = null
    const texture = gl.createTexture()
    if (!texture) return null
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, f.source.width, f.source.height, 0, gl.RGBA, gl.FLOAT, f.source.pixels)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    this.floatTex = { key: f.source.key, texture, bytes: f.source.width * f.source.height * 8 }
    return texture
  }

  /** A floating layer onto `pair`: its texture, read back through the gesture's matrix. */
  private drawFloating(layer: ForgeLayer, f: Floating, pair: Pair, ctx: TileCtx, k: number, mode: Mode): boolean {
    const d = layer.domain
    const texture = this.floatTexture(f)
    const inverse = invertH(f.homography ?? fromAffine(f.matrix))
    if (!texture || !inverse) return true
    const mask = this.maskSource(d.mask, ctx)
    if (!mask) return false
    // destination document → source document → the texture's 0..1, projectively
    const s = f.source
    const toUv: Homography = [1 / s.docWidth, 0, -s.origin.x / s.docWidth, 0, 1 / s.docHeight, -s.origin.y / s.docHeight, 0, 0, 1]
    const m = multiplyH(toUv, inverse)
    const gl = this.gl
    const p = this.layerProgram
    const dummies = this.dummies!
    this.pass(pair, p, (unit) => {
      gl.uniform1i(p.u.u_srcKind, 3)
      this.bindTexture(unit, p.u.u_src8, dummies.unorm)
      this.bindTexture(unit, p.u.u_src16, dummies.uint)
      this.bindTexture(unit, p.u.u_float, texture)
      // row-major homography → column-major mat3
      gl.uniformMatrix3fv(p.u.u_floatInv, false, new Float32Array([m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]))
      gl.uniform1f(p.u.u_k, k)
      gl.uniform1i(p.u.u_mode, BLEND_MODE_INDEX[mode])
      gl.uniform1i(p.u.u_linear, ctx.input.payload.color.linearBlend ? 1 : 0)
      gl.uniform2f(p.u.u_origin, ctx.tx * TILE * ctx.span, ctx.ty * TILE * ctx.span)
      gl.uniform1f(p.u.u_span, ctx.span)
      this.bindMask(p, unit, mask)
    })
    return true
  }

  private drawPixelLayer(layer: ForgeLayer, pair: Pair, ctx: TileCtx, k: number, mode: Mode): boolean {
    const d = layer.domain
    if (!isTiledLayer(layer) || k <= 0) return true
    const { input } = ctx
    if (d.type === 'forge.pixel' && input.floating && input.floating.layerId === layer.id) return this.drawFloating(layer, input.floating, pair, ctx, k, mode)
    return this.drawTileById(this.layerTileId(layer, ctx), d.mask, pair, ctx, k, mode)
  }

  /** A layer's own tile as a store id: stored, filtered (28.9), or made from a definition (28.3). Undefined when not ready. */
  private layerTileId(layer: ForgeLayer, ctx: TileCtx): string | null | undefined {
    const d = layer.domain
    const { input } = ctx
    if (hasFilters(layer)) return this.filteredId(layer, ctx)
    if (d.type === 'forge.pixel') return input.pyramid.idAt(d.tiles, ctx.tx, ctx.ty, ctx.level, input.payload.depth, 4, null)
    return this.computedId(layer, ctx)
  }

  /**
   * A fill's or a smart object's tile as a store id, made by the code the
   * reference compositor runs, within this frame's time for it, and kept as a
   * derived tile so its texture is uploaded once. A solid fill is a uniform id
   * and needs no pixels. Undefined when not made yet.
   */
  private computedId(layer: ForgeLayer, ctx: TileCtx): string | null | undefined {
    const { input } = ctx
    const env = this.filterEnv(input)
    const key = baseKey(layer, ctx.tx, ctx.ty, ctx.level, env)
    if (key === undefined) {
      this.notReady = true
      return undefined
    }
    if (key === null) return null
    const known = this.computedIds.get(key)
    if (known !== undefined && (known === null || input.store.has(known))) return known
    if (this.filterMsLeft <= 0) {
      this.notReady = true
      return undefined
    }
    const t0 = performance.now()
    const tile = baseTile(layer, ctx.tx, ctx.ty, ctx.level, env)
    this.filterMsLeft -= performance.now() - t0
    if (tile === undefined) {
      this.notReady = true
      return undefined
    }
    const depth = input.payload.depth
    const id = !tile ? null : 'uniform' in tile ? uniformTileId(depth, 4, tile.uniform) : input.store.internDerived(tile.pixels, depth, 4)
    this.computedIds.set(key, id)
    if (this.computedIds.size > 4096) this.computedIds.delete(this.computedIds.keys().next().value as string)
    return id
  }

  /**
   * The images a layer's styles draw over this tile, as store ids (28.3): made
   * by the code the reference compositor runs, within the frame's time for
   * filters and styles. Null when it draws nothing here; undefined when not made yet.
   */
  private styleIds(layer: ForgeLayer, ctx: TileCtx): StyleIds | null | undefined {
    const { input } = ctx
    const env = this.filterEnv(input)
    const key = stylesKey(layer, ctx.tx, ctx.ty, ctx.level, env)
    if (key === undefined) {
      this.notReady = true
      return undefined
    }
    if (key === null) return null
    if (ctx.level > 0) this.proxied = true
    const known = this.styleIdCache.get(key)
    if (known !== undefined && (known === null || [...known.below, ...known.above].every((e) => input.store.has(e.id)))) return known
    let draws = knownStyleResult(key)
    if (draws === undefined) {
      if (this.filterMsLeft <= 0) {
        this.notReady = true
        return undefined
      }
      const t0 = performance.now()
      draws = styleDraws(layer, ctx.tx, ctx.ty, ctx.level, env)
      this.filterMsLeft -= performance.now() - t0
      if (draws === undefined) {
        this.notReady = true
        return undefined
      }
    }
    const intern = (list: readonly { pixels: import('../raster/tiles').TilePixels; blend: Mode; opacity: number }[]): StyleId[] => {
      const out: StyleId[] = []
      for (const e of list) {
        const id = input.store.internDerived(e.pixels, input.payload.depth, 4)
        if (id) out.push({ id, blend: e.blend, opacity: e.opacity })
      }
      return out
    }
    const ids: StyleIds | null = draws ? { below: intern(draws.below), above: intern(draws.above) } : null
    this.styleIdCache.set(key, ids)
    if (this.styleIdCache.size > 2048) this.styleIdCache.delete(this.styleIdCache.keys().next().value as string)
    return ids
  }

  /** One tile by id onto `pair`, as a layer is drawn: its blend mode, `k`, and a mask when `maskDef` is one. */
  private drawTileById(id: string | null | undefined, maskDef: LayerMask | null, pair: Pair, ctx: TileCtx, k: number, mode: Mode): boolean {
    const { input } = ctx
    if (id === undefined) {
      this.notReady = true
      return false
    }
    if (!id) return true
    const info = parseTileId(id)
    if (!info) return true
    const mask = this.maskSource(maskDef, ctx)
    if (!mask) return false
    let tex: TileTexture | undefined
    if (!info.uniform) {
      // a tile that cannot be had is drawn as absent and counted by `health`. Waiting for it would hold back
      // every layer at this tile, and the frame loop would run for as long as the image is open
      if (input.store.isMissing(id)) return true
      tex = this.texture(id, input.pyramid, 4)
      if (!tex) return false
    }
    const gl = this.gl
    const p = this.layerProgram
    const dummies = this.dummies!
    this.pass(pair, p, (unit) => {
      if (info.uniform) {
        const v = info.value ?? [0, 0, 0, 0]
        const max = maxValue(info.depth)
        gl.uniform1i(p.u.u_srcKind, 0)
        gl.uniform4f(p.u.u_srcColor, v[0] / max, v[1] / max, v[2] / max, v[3] / max)
        this.bindTexture(unit, p.u.u_src8, dummies.unorm)
        this.bindTexture(unit, p.u.u_src16, dummies.uint)
      } else {
        const t = tex as TileTexture
        gl.uniform1i(p.u.u_srcKind, t.kind === 'uint' ? 2 : 1)
        this.bindTexture(unit, p.u.u_src8, t.kind === 'unorm' ? t.texture : dummies.unorm)
        this.bindTexture(unit, p.u.u_src16, t.kind === 'uint' ? t.texture : dummies.uint)
      }
      this.bindTexture(unit, p.u.u_float, dummies.unorm)
      gl.uniform1f(p.u.u_k, k)
      gl.uniform1i(p.u.u_mode, BLEND_MODE_INDEX[mode])
      gl.uniform1i(p.u.u_linear, input.payload.color.linearBlend ? 1 : 0)
      gl.uniform2f(p.u.u_origin, ctx.tx * TILE * ctx.span, ctx.ty * TILE * ctx.span)
      gl.uniform1f(p.u.u_span, ctx.span)
      this.bindMask(p, unit, mask)
    })
    return true
  }

  /**
   * A layer with tiles and the effects of its styles (28.3): those below it,
   * the layer, then those above it — each drawn as a layer is, with its own
   * blend mode and the layer's opacity times its own, and the fill opacity
   * touching the pixels and not the effects.
   */
  private drawStyledLayer(layer: ForgeLayer, pair: Pair, ctx: TileCtx, forceNormal: boolean): boolean {
    const d = layer.domain
    if (!isTiledLayer(layer)) return true
    const lo = forceNormal ? 1 : d.opacity
    let fx: StyleIds | null | undefined = null
    // a clipped layer's effects are not drawn: it shows only where its base does
    if (hasStyles(d.styles) && !d.clip) {
      fx = this.styleIds(layer, ctx)
      if (fx === undefined) return false
    }
    const fxMask = d.styles?.maskHidesEffects ? d.mask : null
    if (fx) for (const e of fx.below) if (!this.drawTileById(e.id, fxMask, pair, ctx, lo * e.opacity, e.blend)) return false
    if (!this.drawPixelLayer(layer, pair, ctx, forceNormal ? d.fill : d.opacity * d.fill, forceNormal ? 'normal' : (d.blend as Mode))) return false
    if (fx) for (const e of fx.above) if (!this.drawTileById(e.id, fxMask, pair, ctx, lo * e.opacity, e.blend)) return false
    return true
  }

  /** What the filters need to read a layer at any level: the pyramid's ids and the store's pixels. */
  private filterEnv(input: Pick<RenderInput, 'payload' | 'store' | 'pyramid'>): FilterEnv {
    const { payload, pyramid } = input
    return {
      depth: payload.depth,
      linear: payload.color.linearBlend,
      canvas: payload.canvas,
      resolver: pyramid,
      levels: true,
      gone: (id) => input.store.isMissing(id),
      idAt: (map, tx, ty, level, channels, background) => pyramid.idAt(map, tx, ty, level, payload.depth, channels, background),
    }
  }

  /**
   * A filtered layer's tile as a store id: made by the filters' own code (the
   * same the export runs), within this frame's time for it, kept as a derived
   * tile so its texture is uploaded once. Undefined when not made yet.
   */
  private filteredId(layer: ForgeLayer, ctx: TileCtx): string | null | undefined {
    const { input } = ctx
    const env = this.filterEnv(input)
    const key = filteredKey(layer, ctx.tx, ctx.ty, ctx.level, env)
    if (key === undefined) {
      this.notReady = true
      return undefined
    }
    if (key === null) return null
    if (ctx.level > 0) this.proxied = true
    const known = this.filteredIds.get(key)
    if (known !== undefined && (known === null || input.store.has(known))) return known
    let px = knownResult(key)
    if (px === undefined) {
      if (this.filterMsLeft <= 0) {
        this.notReady = true
        return undefined
      }
      const t0 = performance.now()
      px = filteredTile(layer, ctx.tx, ctx.ty, ctx.level, env)
      this.filterMsLeft -= performance.now() - t0
      if (px === undefined) {
        this.notReady = true
        return undefined
      }
    }
    const id = px ? input.store.internDerived(px, input.payload.depth, 4) : null
    this.filteredIds.set(key, id)
    if (this.filteredIds.size > 4096) this.filteredIds.delete(this.filteredIds.keys().next().value as string)
    return id
  }

  private blendBuffer(src: Target, pair: Pair, ctx: TileCtx, mode: Mode, k: number, mask: MaskSource): void {
    const gl = this.gl
    const p = this.bufferProgram
    this.pass(pair, p, (unit) => {
      this.bindTexture(unit, p.u.u_buf, src.texture)
      gl.uniform1f(p.u.u_k, k)
      gl.uniform1i(p.u.u_mode, BLEND_MODE_INDEX[mode])
      gl.uniform2f(p.u.u_origin, ctx.tx * TILE * ctx.span, ctx.ty * TILE * ctx.span)
      gl.uniform1f(p.u.u_span, ctx.span)
      this.bindMask(p, unit, mask)
    })
  }

  private copyInto(src: Target, dst: Target): void {
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst.framebuffer)
    gl.viewport(0, 0, TILE, TILE)
    gl.useProgram(this.copyProgram.program)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, src.texture)
    gl.uniform1i(this.copyProgram.u.u_src, 0)
    gl.drawArrays(gl.TRIANGLES, 0, 6)
  }

  /** One layer onto `pair`, by kind. `forceNormal` draws a clipping base alone. Returns false when not ready. */
  private drawLayer(layer: ForgeLayer, pair: Pair, ctx: TileCtx, forceNormal = false): boolean {
    const d = layer.domain
    if (isTiledLayer(layer)) return this.drawStyledLayer(layer, pair, ctx, forceNormal)
    if (d.type === 'forge.group') {
      const k = d.opacity * d.fill
      const mask = this.maskSource(d.mask, ctx)
      if (!mask) return false
      if (d.blend === 'pass-through' && !forceNormal) {
        if (k >= 1 && mask.kind === 0 && mask.value >= 1) return this.renderChildren(layer.id, pair, ctx)
        const after = this.pair(ctx.depth + 1)
        if (!after) return false
        this.copyInto(pair.read, after.read)
        if (!this.renderChildren(layer.id, after, { ...ctx, depth: ctx.depth + 1 })) return false
        const gl = this.gl
        const p = this.fadeProgram
        this.pass(pair, p, (unit) => {
          this.bindTexture(unit, p.u.u_after, after.read.texture)
          gl.uniform1f(p.u.u_k, k)
          this.bindMask(p, unit, mask)
        })
        return true
      }
      const inner = this.pair(ctx.depth + 1)
      if (!inner) return false
      this.clear(inner.read)
      if (!this.renderChildren(layer.id, inner, { ...ctx, depth: ctx.depth + 1 })) return false
      const mode: Mode = forceNormal || d.blend === 'pass-through' ? 'normal' : d.blend
      this.blendBuffer(inner.read, pair, ctx, mode, forceNormal ? d.fill : k, mask)
      return true
    }
    if (d.type === 'forge.adjustment') return this.drawAdjustment(d.adjustment, pair, ctx, forceNormal ? 'normal' : d.blend, forceNormal ? d.fill : d.opacity * d.fill, d.mask)
    return true
  }

  /** An adjustment's table and LUT as textures, made once per adjustment and kept while it is used. */
  private adjustTexturesFor(c: CompiledAdjustment): { table: WebGLTexture | null; lut: WebGLTexture | null; bytes: number } {
    const known = this.adjustTextures.get(c)
    if (known) {
      // most recently used last
      this.adjustTextures.delete(c)
      this.adjustTextures.set(c, known)
      return known
    }
    const gl = this.gl
    let table: WebGLTexture | null = null
    let lut: WebGLTexture | null = null
    let bytes = 0
    if (c.table) {
      table = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, table)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, TABLE_SIZE, 1, 0, gl.RGBA, gl.FLOAT, c.table)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
      bytes += c.table.byteLength
    }
    if (c.lut) {
      lut = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_3D, lut)
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB32F, c.lut.size, c.lut.size, c.lut.size, 0, gl.RGB, gl.FLOAT, c.lut.data)
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
      bytes += c.lut.data.byteLength
    }
    const entry = { table, lut, bytes }
    this.adjustTextures.set(c, entry)
    // a few dozen adjustments' worth; the oldest go first
    while (this.adjustTextures.size > 48) {
      const [oldest, e] = this.adjustTextures.entries().next().value as [CompiledAdjustment, { table: WebGLTexture | null; lut: WebGLTexture | null }]
      if (e.table) gl.deleteTexture(e.table)
      if (e.lut) gl.deleteTexture(e.lut)
      this.adjustTextures.delete(oldest)
    }
    return entry
  }

  /** An adjustment layer: what is below in `pair`, changed in place (28.8). */
  private drawAdjustment(adj: Adjustment, pair: Pair, ctx: TileCtx, mode: Mode, k: number, maskDef: LayerMask | null): boolean {
    if (k <= 0) return true
    const mask = this.maskSource(maskDef, ctx)
    if (!mask) return false
    const linear = ctx.input.payload.color.linearBlend
    const c = compileAdjustment(adj, linear)
    const tex = this.adjustTexturesFor(c)
    const gl = this.gl
    const p = this.adjustProgram
    const dummies = this.dummies!
    this.pass(pair, p, (unit) => {
      gl.uniform1i(p.u.u_amode, c.mode)
      this.bindTexture(unit, p.u.u_table, tex.table ?? dummies.unorm)
      const n = unit.next++
      gl.activeTexture(gl.TEXTURE0 + n)
      gl.bindTexture(gl.TEXTURE_3D, tex.lut ?? this.dummy3d)
      gl.uniform1i(p.u.u_lut ?? null, n)
      // the matrix is row-major, the uniform column-major: the shader multiplies by the row vector on the left
      gl.uniformMatrix4fv(p.u.u_matrix ?? null, false, c.matrix ?? new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]))
      gl.uniform4fv(p.u.u_p ?? null, c.params)
      gl.uniform1f(p.u.u_k, k)
      gl.uniform1i(p.u.u_mode, BLEND_MODE_INDEX[mode])
      gl.uniform1i(p.u.u_linear, linear ? 1 : 0)
      this.bindMask(p, unit, mask)
    })
    return true
  }

  private renderChildren(parentId: string | null, pair: Pair, ctx: TileCtx): boolean {
    const kids = childrenBottomUp(ctx.input.payload.tree, parentId)
    let i = 0
    while (i < kids.length) {
      const base = kids[i]
      let j = i + 1
      while (j < kids.length && kids[j].domain.clip) j++
      if (base.flags.hidden) {
        i = j
        continue
      }
      const clipped = kids.slice(i + 1, j).filter((k) => !k.flags.hidden)
      if (!clipped.length) {
        if (!this.drawLayer(base, pair, ctx)) return false
        i = j
        continue
      }
      const group = this.pair(ctx.depth + 1)
      const own = this.pair(ctx.depth + 2)
      if (!group || !own) return false
      this.clear(group.read)
      const inner = { ...ctx, depth: ctx.depth + 2 }
      if (!this.drawLayer(base, group, { ...ctx, depth: ctx.depth + 1 }, true)) return false
      for (const layer of clipped) {
        const d = layer.domain
        this.clear(own.read)
        if (isTiledLayer(layer)) {
          if (!this.drawPixelLayer(layer, own, inner, d.opacity * d.fill, 'normal')) return false
        } else if (d.type === 'forge.group') {
          if (!this.drawLayer({ ...layer, domain: { ...d, blend: 'normal' } }, own, inner)) return false
        } else {
          if (!this.drawLayer(layer, group, { ...ctx, depth: ctx.depth + 1 })) return false
          continue
        }
        const mode: Mode = d.type === 'forge.group' ? (d.blend === 'pass-through' ? 'normal' : d.blend) : d.blend
        const gl = this.gl
        const p = this.atopProgram
        this.pass(group, p, (unit) => {
          this.bindTexture(unit, p.u.u_buf, own.read.texture)
          gl.uniform1i(p.u.u_mode, BLEND_MODE_INDEX[mode])
        })
      }
      const bd = base.domain
      const mode: Mode = bd.type === 'forge.group' ? (bd.blend === 'pass-through' ? 'normal' : bd.blend) : bd.blend
      this.blendBuffer(group.read, pair, ctx, mode, bd.opacity, { kind: 0, value: 1 })
      i = j
    }
    return true
  }

  /** Composite one projection. Returns false when a tile was not ready — the old projection stays. */
  private composite(input: RenderInput, tx: number, ty: number, level: number, target: Target): boolean {
    const root = this.pair(0)
    if (!root) return false
    this.clear(root.read)
    const ctx: TileCtx = { input, tx, ty, level, span: 1 << level, depth: 0 }
    if (!this.renderChildren(null, root, ctx)) return false
    this.copyInto(root.read, target)
    return true
  }

  /**
   * Composite one level-0 tile and read it back — premultiplied floats, 0..1,
   * rows from the top. For the development parity check (`window.__forge`)
   * and nothing else: a read-back stalls the GPU.
   */
  compositeForTest(input: Pick<RenderInput, 'payload' | 'store' | 'pyramid'> & Partial<RenderInput>, tx: number, ty: number): Float32Array | null {
    if (this.lost || !this.vao) return null
    const gl = this.gl
    const target = createTarget(gl, TILE, TILE, this.format)
    if (!target) return null
    const full: RenderInput = {
      viewport: { scale: 1, x: 0, y: 0, width: 1, height: 1 },
      dpr: 1,
      pixelGrid: false,
      background: [0, 0, 0],
      checker: [
        [0, 0, 0],
        [0, 0, 0],
      ],
      ...input,
    }
    this.uploadsLeft = Number.MAX_SAFE_INTEGER
    this.filterMsLeft = Number.MAX_SAFE_INTEGER
    gl.bindVertexArray(this.vao)
    gl.disable(gl.BLEND)
    const ok = this.composite(full, tx, ty, 0, target)
    let out: Float32Array | null = null
    if (ok) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer)
      if (this.format === 'rgba16f') {
        out = new Float32Array(TILE * TILE * 4)
        gl.readPixels(0, 0, TILE, TILE, gl.RGBA, gl.FLOAT, out)
      } else {
        const bytes = new Uint8Array(TILE * TILE * 4)
        gl.readPixels(0, 0, TILE, TILE, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
        out = new Float32Array(bytes.length)
        for (let i = 0; i < bytes.length; i++) out[i] = bytes[i] / 255
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    }
    deleteTarget(gl, target)
    return out
  }

  /* ---------------------------------------------------------------- */
  /* The frame                                                         */
  /* ---------------------------------------------------------------- */

  render(input: RenderInput): RenderStats {
    input.pyramid.beginFrame(MIP_MS_PER_FRAME)
    try {
      return this.drawFrame(input)
    } finally {
      input.pyramid.endFrame()
    }
  }

  private drawFrame(input: RenderInput): RenderStats {
    const started = performance.now()
    const stats: RenderStats = { pending: false, level: 0, visible: 0, drawn: 0, composited: 0, uploaded: 0, ms: 0, textureBytes: this.textureBytes, projectionFormat: this.format }
    if (this.lost || !this.vao) return { ...stats, pending: true }
    const gl = this.gl
    const { payload, viewport, dpr } = input
    const cssW = viewport.width
    const cssH = viewport.height
    const w = Math.max(1, Math.round(cssW * dpr))
    const h = Math.max(1, Math.round(cssH * dpr))
    if (this.canvas.width !== w) this.canvas.width = w
    if (this.canvas.height !== h) this.canvas.height = h
    this.frameStart = ++this.clock
    this.uploadsLeft = UPLOADS_PER_FRAME
    this.uploaded = 0
    this.filterMsLeft = FILTER_MS_PER_FRAME
    this.proxied = false
    // a stroke's preview tiles last a frame: their textures go with them, not when the budget is full
    for (const id of input.store.takeDropped()) {
      const t = this.textures.get(id)
      if (!t) continue
      gl.deleteTexture(t.texture)
      this.textures.delete(id)
      this.textureBytes -= t.bytes
    }
    gl.bindVertexArray(this.vao)
    gl.disable(gl.BLEND)

    // the screen: background, then the canvas's transparency, then the projections
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, w, h)
    gl.clearColor(input.background[0], input.background[1], input.background[2], 1)
    gl.clear(gl.COLOR_BUFFER_BIT)
    const toClip = clipMatrix(viewport)
    const canvasRect = { x: 0, y: 0, width: payload.canvas.width, height: payload.canvas.height }
    this.drawQuad(this.checkerProgram, toClip, canvasRect, [0, 0, 1, 1], (p) => {
      gl.uniform3f(p.u.u_light, ...input.checker[0])
      gl.uniform3f(p.u.u_dark, ...input.checker[1])
      gl.uniform1f(p.u.u_cell, 8 * dpr)
    })

    const maxLevel = maxLevelFor(payload.canvas.width, payload.canvas.height)
    const level = levelForScale(viewport.scale * dpr, maxLevel)
    stats.level = level
    const span = TILE << level
    const view = visibleRect(viewport)
    const across = tilesAcross(payload.canvas.width, level)
    const down = tilesAcross(payload.canvas.height, level)
    const tx0 = Math.max(0, Math.floor(view.x / span))
    const ty0 = Math.max(0, Math.floor(view.y / span))
    const tx1 = Math.min(across - 1, Math.floor((view.x + view.width) / span))
    const ty1 = Math.min(down - 1, Math.floor((view.y + view.height) / span))
    // the centre first: when uploads run out, what is in the middle of the screen is what is ready
    const cx = (tx0 + tx1) / 2
    const cy = (ty0 + ty1) / 2
    const tiles: [number, number][] = []
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) tiles.push([tx, ty])
    tiles.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy))

    const linear = payload.color.linearBlend ? 1 : 0
    // colour on the screen (28.10): the document's space to sRGB in the present pass, and the soft proof when it is on
    const display = displayTransformFor(payload.color.rgb)
    const proofTex = input.proof ? this.proofTexture(input.proof.lut) : null
    const magnified = viewport.scale * dpr * (1 << level) >= 1
    for (const [tx, ty] of tiles) {
      const tileRect = { x: tx * span, y: ty * span, width: span, height: span }
      if (!intersects(tileRect, view)) continue
      stats.visible++
      const key = `${level}:${tx},${ty}`
      let proj = this.projections.get(key)
      this.notReady = false
      const signature = this.signature(input, tx, ty, level)
      if (signature && proj?.signature !== signature) {
        if (!proj) {
          const target = createTarget(gl, TILE, TILE, this.format)
          if (!target) {
            reportAllocationFailure(this)
            stats.pending = true
            continue
          }
          proj = { target, signature: '', lastUsed: 0 }
          this.projections.set(key, proj)
          this.projectionBytes += target.bytes
        }
        if (this.composite(input, tx, ty, level, proj.target)) {
          proj.signature = signature
          stats.composited++
        } else stats.pending = true
      }
      if (!signature || this.notReady) stats.pending = true
      if (!proj || !proj.signature) continue
      proj.lastUsed = this.clock
      // the part of the tile inside the canvas, and the matching part of its texture
      const vw = Math.min(span, payload.canvas.width - tileRect.x)
      const vh = Math.min(span, payload.canvas.height - tileRect.y)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.viewport(0, 0, w, h)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      gl.bindTexture(gl.TEXTURE_2D, proj.target.texture)
      const filter = magnified ? gl.NEAREST : gl.LINEAR
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      this.drawQuad(this.displayProgram, toClip, { x: tileRect.x, y: tileRect.y, width: vw, height: vh }, [0, 0, vw / span, vh / span], (p) => {
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, proj!.target.texture)
        gl.uniform1i(p.u.u_tex, 0)
        gl.uniform1i(p.u.u_linear, linear)
        gl.uniform1i(p.u.u_clipWarn, input.clipWarnings ? 1 : 0)
        gl.uniform1i(p.u.u_xform, display.xform ? 1 : 0)
        gl.uniform1i(p.u.u_trc, display.trc)
        gl.uniformMatrix3fv(p.u.u_toSrgb, false, display.toSrgb)
        gl.uniform1i(p.u.u_proof, proofTex && input.proof ? (input.proof.colours ? (input.proof.gamut ? 2 : 1) : input.proof.gamut ? 3 : 0) : 0)
        // a sampler3D never shares a unit with the picture's sampler2D: the table on unit 1, a dummy when there is none
        gl.activeTexture(gl.TEXTURE1)
        gl.bindTexture(gl.TEXTURE_3D, proofTex ?? this.dummy3d)
        gl.uniform1i(p.u.u_lut, 1)
        gl.uniform1f(p.u.u_lutN, input.proof?.lut.size ?? 1)
        gl.activeTexture(gl.TEXTURE0)
      })
      gl.disable(gl.BLEND)
      stats.drawn++
    }

    // the pixel grid, from 8 screen pixels per document pixel
    const pxPerDoc = viewport.scale * dpr
    if (input.pixelGrid && pxPerDoc >= 8) {
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      const visibleCanvas = intersectRect(canvasRect, view)
      this.drawQuad(this.gridProgram, toClip, visibleCanvas, [0, 0, 1, 1], (p) => {
        gl.uniform1f(p.u.u_pxPerDoc, pxPerDoc)
        gl.uniform4f(p.u.u_color, 0.5 * 0.35, 0.5 * 0.35, 0.5 * 0.35, 0.35)
      })
      gl.disable(gl.BLEND)
    }

    this.trimTextures()
    this.trimProjections()
    if (gl.getError() === gl.OUT_OF_MEMORY) {
      reportAllocationFailure(this)
      stats.pending = true
    }
    stats.uploaded = this.uploaded
    stats.textureBytes = this.textureBytes
    stats.proxy = this.proxied
    stats.ms = performance.now() - started
    return stats
  }

  private drawQuad(p: Program, toClip: Float32Array, rect: { x: number; y: number; width: number; height: number }, uv: readonly [number, number, number, number], bind: (p: Program) => void): void {
    if (rect.width <= 0 || rect.height <= 0) return
    const gl = this.gl
    gl.useProgram(p.program)
    gl.uniformMatrix3fv(p.u.u_toClip, false, toClip)
    gl.uniform4f(p.u.u_docRect, rect.x, rect.y, rect.width, rect.height)
    gl.uniform4f(p.u.u_uvRect, uv[0], uv[1], uv[2], uv[3])
    bind(p)
    gl.drawArrays(gl.TRIANGLES, 0, 6)
  }
}

interface TileCtx {
  input: RenderInput
  tx: number
  ty: number
  level: number
  span: number
  /** Nesting depth: which scratch pair this level of the stack uses. */
  depth: number
}

function intersectRect(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  const r = Math.min(a.x + a.width, b.x + b.width)
  const bt = Math.min(a.y + a.height, b.y + b.height)
  return { x, y, width: Math.max(0, r - x), height: Math.max(0, bt - y) }
}

/** Document space to clip space, as a column-major 3 × 3 for `uniformMatrix3fv`. */
export function clipMatrix(v: Viewport): Float32Array {
  const [a, b, c, d, e, f] = viewMatrix(v)
  const sx = 2 / Math.max(1, v.width)
  const sy = -2 / Math.max(1, v.height)
  // screen (y down, CSS px) → clip (y up, -1..1): x' = x·sx − 1, y' = y·sy + 1
  return new Float32Array([a * sx, b * sy, 0, c * sx, d * sy, 0, e * sx - 1, f * sy + 1, 1])
}

/** A GPU allocation failed: drop every cache the GPU holds and tell the memory policy. */
function reportAllocationFailure(r: ForgeRenderer): void {
  r.relieve()
  creativeMemory.report('critical')
}

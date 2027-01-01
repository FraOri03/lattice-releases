import { blendColor, type RasterBlendMode } from '../../../services/blendModes'
import { linearToSrgb, srgbToLinear } from '../../../services/color'
import { decodeTable, type TileResolver } from '../raster/composite'
import { maskAt, type MaskRegion } from '../raster/mask'
import { maxValue, newTilePixels, parseTileId, TILE, tileKey, type Channels, type Depth, type PixelRect, type TilePixels } from '../raster/tiles'
import type { TileMap } from '../model/types'
import type { BrushSettings } from './brush'
import type { Dab } from './stroke'
import { gaussianBlur } from '../raster/blur'
import { spongeColor, toneColor, type PaintOp } from './ops'

/**
 * Depositing a stroke onto a layer (28.5).
 *
 * The model is the reference editors': within one stroke, stamps build up in
 * a **stroke buffer** — each adds `flow` of its coverage to what is there —
 * and the stroke reaches the layer through an **opacity cap**: however many
 * stamps overlap, the stroke never covers more than the brush's opacity. So
 * a low flow lays down soft, buildable colour and a low opacity a glaze, and
 * the two read differently, as they should.
 *
 * The buffer is sparse, one float tile per document tile the stroke touches,
 * and only the pixels stamped since the last look are composed again — the
 * dirty rectangle of each dirty tile, which is what a frame uploads. The
 * stroke is blended onto the layer's own pixels in the document's working
 * space (linear light when the document blends there), never by accident in
 * display sRGB, at 8 or 16 bits.
 *
 * It respects the selection (the mask multiplies the stroke) and the layer's
 * locks: "lock transparency" keeps every pixel's alpha, so paint lands only
 * where the layer already has colour.
 *
 * A tile the stroke reaches whose pixels are not in memory (evicted, or never
 * loaded on a large image) is not skipped: the stamps for it wait, in order,
 * and are laid down when it arrives (`missing`, `retry`). A stamp's effect on
 * one tile does not depend on any other tile, so the result is the same as
 * if the tile had been there all along.
 */

const PX = TILE * TILE

interface StrokeTile {
  tx: number
  ty: number
  /** Premultiplied stroke colour and its coverage, floats, RGBA. */
  buf: Float32Array
  /** The layer's pixels before the stroke, straight, at depth (null: the tile was empty). */
  original: TilePixels | null
  /** The largest opacity factor of a stamp that touched each pixel. */
  cap: Float32Array
  /** The tile as composed so far — reused, so a frame recomposes only what changed. */
  out: TilePixels | null
  /** The tile as it was, blurred, premultiplied working-space floats: what blur and sharpen move towards (28.6). */
  blur?: Float32Array
  /** The rectangle stamped since `out` was last brought up to date (tile pixels, inclusive). */
  x0: number
  y0: number
  x1: number
  y1: number
}

export type PaintMode = 'paint' | 'erase'

/**
 * What a stroke paints at a pixel instead of the brush's colour (28.7's
 * clone): straight working-space RGBA into `out`, its alpha scaling the
 * stamp. False: nothing there to paint.
 */
export type Sampler = (x: number, y: number, out: Float32Array) => boolean

/* ------------------------------------------------------------------ */
/* A stamp's coverage                                                  */
/* ------------------------------------------------------------------ */

function smoothstep(t: number): number {
  const x = Math.min(1, Math.max(0, t))
  return x * x * (3 - 2 * x)
}

/** Value noise in 0..1 at a document point: the paper grain a textured brush reads. */
export function grain(x: number, y: number, scale: number): number {
  const fx = x / (2 * scale)
  const fy = y / (2 * scale)
  const ix = Math.floor(fx)
  const iy = Math.floor(fy)
  const h = (a: number, b: number) => {
    let n = Math.imul(a, 0x27d4eb2d) ^ Math.imul(b, 0x165667b1)
    n = Math.imul(n ^ (n >>> 15), 0x85ebca6b)
    return ((n ^ (n >>> 13)) >>> 8) / 16777216
  }
  const tx = smoothstep(fx - ix)
  const ty = smoothstep(fy - iy)
  const a = h(ix, iy) + (h(ix + 1, iy) - h(ix, iy)) * tx
  const b = h(ix, iy + 1) + (h(ix + 1, iy + 1) - h(ix, iy + 1)) * tx
  return a + (b - a) * ty
}

function weave(x: number, y: number, scale: number): number {
  const s = 4 * scale
  return 0.5 + 0.25 * Math.sin((x / s) * Math.PI) * Math.sin((y / s) * Math.PI) + 0.25 * Math.sin(((x + y) / s) * Math.PI * 0.5)
}

/**
 * A stamp's shape, ready to be asked about pixel after pixel: what depends
 * only on the stamp (its frame, its edge) is worked out once.
 *
 * The coverage at a point is 0..1: a round tip by its hardness (solid to the
 * hardness radius, then a smooth fall to the edge), an ellipse by its
 * roundness and angle, a sampled tip by its alpha; wet edges gather paint at
 * the rim; a texture and a dual tip modulate it.
 */
export function dabShape(brush: BrushSettings, dab: Dab): (px: number, py: number) => number {
  const r = dab.size / 2
  if (r <= 0) return () => 0
  const a = (-dab.angle * Math.PI) / 180
  const c = Math.cos(a) / r
  const s = Math.sin(a) / r
  const k = 1 / Math.max(1e-6, dab.roundness)
  const sample = brush.tip.kind === 'sampled' ? brush.tip.sample : undefined
  // a tiny brush: its edge is wider than a pixel, so soften by the pixel's own size
  const pixel = 1 / Math.max(r, 0.5)
  const hard = Math.min(brush.tip.hardness, 1 - pixel)
  const outer = 1 + pixel * 0.5
  const fall = Math.max(1e-6, outer - hard)
  const { wetEdges, texture, dual } = brush
  const dualScale = Math.max(0.5, dual.size / 4)
  const dualCut = (1 - dual.scatter) * 0.6
  return (px, py) => {
    const dx = px - dab.x
    const dy = py - dab.y
    const u = dx * c - dy * s
    const v = (dx * s + dy * c) * k
    let cov: number
    if (sample) {
      if (u < -1 || u > 1 || v < -1 || v > 1) return 0
      const sx = ((u + 1) / 2) * (sample.size - 1)
      const sy = ((v + 1) / 2) * (sample.size - 1)
      const ix = Math.floor(sx)
      const iy = Math.floor(sy)
      const fx = sx - ix
      const fy = sy - iy
      const at = (x: number, y: number) => (x < 0 || y < 0 || x >= sample.size || y >= sample.size ? 0 : sample.alpha[y * sample.size + x])
      cov = (at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx) * (1 - fy) + (at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx) * fy
    } else {
      const d2 = u * u + v * v
      if (d2 >= outer * outer) return 0
      const d = Math.sqrt(d2)
      cov = d <= hard ? 1 : 1 - smoothstep((d - hard) / fall)
    }
    if (cov <= 0) return 0
    if (wetEdges) cov *= 0.45 + 0.55 * smoothstep(Math.sqrt(u * u + v * v) * 1.25 - 0.25)
    if (texture.kind !== 'none') {
      const t = texture.kind === 'grain' ? grain(px, py, texture.scale) : weave(px, py, texture.scale)
      cov *= 1 - texture.depth * (1 - t)
    }
    if (dual.enabled) {
      // a second tip the first shows through: broken, dry marks
      const g = grain(px + dab.x * 0.37, py + dab.y * 0.37, dualScale)
      cov *= smoothstep((g - dualCut) * 3)
    }
    return cov
  }
}

/** The coverage of one stamp at one point (what `dabShape` answers, asked once). */
export function coverage(brush: BrushSettings, dab: Dab, px: number, py: number): number {
  return dabShape(brush, dab)(px, py)
}

/* ------------------------------------------------------------------ */
/* The painter                                                         */
/* ------------------------------------------------------------------ */

export interface PainterOptions {
  map: TileMap
  depth: Depth
  linear: boolean
  canvas: { width: number; height: number }
  brush: BrushSettings
  mode: PaintMode
  /** The stroke's blend mode onto the layer (paint only). */
  blend: RasterBlendMode
  selection: MaskRegion | null
  lockAlpha: boolean
  /** Paint what this returns instead of the stamp's colour. */
  sampler?: Sampler | null
  /**
   * What the tiles are: four channels, a layer's pixels, or one — a mask, an
   * alpha channel, the quick mask (28.4) — where the stroke paints the grey of
   * its colour, and a tile the map does not name holds `background`.
   */
  channels?: Channels
  /** For one channel: the stored value of a tile the map does not name. */
  background?: number
  /**
   * What the stroke does to the pixels instead of laying colour on them (28.6):
   * blur, sharpen, dodge, burn, sponge. The stamps still build coverage the same
   * way, and reach the layer through the same opacity cap; only the last step,
   * from the layer's pixel and a coverage to a new pixel, is different.
   */
  op?: PaintOp | null
  /** A stamp's edge is in or out, never a fraction (the pencil). */
  aliased?: boolean
  /** Called as each stamp is about to be laid: a colour carried along a stroke (smudge, the mixer) takes in what is under it. */
  onDab?: ((dab: Dab) => void) | null
}

export class StrokePainter {
  private readonly tiles = new Map<string, StrokeTile>()
  private readonly dirty = new Set<string>()
  /** Stamps held for tiles whose pixels are not here yet, by tile key, in order. */
  private readonly waiting = new Map<string, { tx: number; ty: number; dabs: Dab[] }>()
  private readonly decode: Float32Array
  private readonly max: number
  private readonly sampled = new Float32Array(4)
  /** Every pixel stamped so far, document pixels, inclusive. */
  private bx0 = Infinity
  private by0 = Infinity
  private bx1 = -Infinity
  private by1 = -Infinity

  constructor(
    private readonly resolver: TileResolver,
    readonly opts: PainterOptions,
  ) {
    this.decode = decodeTable(opts.depth, opts.linear)
    this.max = maxValue(opts.depth)
  }

  /** The keys of the tiles the stroke has touched. */
  get touched(): string[] {
    return [...this.tiles.keys()]
  }

  /** Tiles changed since the last call — what a preview recomposes. */
  takeDirty(): string[] {
    const keys = [...this.dirty]
    this.dirty.clear()
    return keys
  }

  /** The ids of the layer tiles the stroke is waiting for: what to load. */
  get missing(): string[] {
    const ids: string[] = []
    for (const key of this.waiting.keys()) {
      const id = this.opts.map[key]
      if (id) ids.push(id)
    }
    return ids
  }

  /** How many tiles still wait for their pixels. */
  get waitingTiles(): number {
    return this.waiting.size
  }

  private tile(tx: number, ty: number): StrokeTile | null {
    const key = tileKey(tx, ty)
    const known = this.tiles.get(key)
    if (known) return known
    const id = this.opts.map[key]
    let original: TilePixels | null = null
    const ch = this.opts.channels ?? 4
    if (id) {
      const info = parseTileId(id)
      if (info?.uniform) {
        original = newTilePixels(this.opts.depth, ch)
        const v = info.value ?? []
        if (ch === 1) original.fill(v[0] ?? 0)
        else for (let i = 0; i < original.length; i += 4) original.set(v, i)
      } else {
        const px = this.resolver.pixels(id)
        // a tile not here cannot be painted on without losing what it holds: its stamps wait
        if (!px) return null
        original = px.slice()
      }
    } else if (ch === 1) {
      // a one-channel map's absent tile is its background, not nothing
      original = newTilePixels(this.opts.depth, 1)
      original.fill(Math.round(this.opts.background ?? 0))
    }
    const t: StrokeTile = { tx, ty, buf: new Float32Array(PX * 4), original, cap: new Float32Array(PX), out: null, x0: TILE, y0: TILE, x1: -1, y1: -1 }
    this.tiles.set(key, t)
    return t
  }

  private bounds(dab: Dab): [number, number, number, number] {
    const r = dab.size / 2 + 1
    const { width, height } = this.opts.canvas
    return [Math.max(0, Math.floor(dab.x - r)), Math.max(0, Math.floor(dab.y - r)), Math.min(width - 1, Math.ceil(dab.x + r)), Math.min(height - 1, Math.ceil(dab.y + r))]
  }

  /** Deposit stamps into the stroke buffer. Returns the number of pixels touched. */
  deposit(dabs: readonly Dab[]): number {
    let count = 0
    for (const dab of dabs) {
      const [x0, y0, x1, y1] = this.bounds(dab)
      if (x1 < x0 || y1 < y0) continue
      this.opts.onDab?.(dab)
      let shape: ((px: number, py: number) => number) | null = null
      for (let ty = Math.floor(y0 / TILE); ty <= Math.floor(y1 / TILE); ty++) {
        for (let tx = Math.floor(x0 / TILE); tx <= Math.floor(x1 / TILE); tx++) {
          const key = tileKey(tx, ty)
          const held = this.waiting.get(key)
          if (held) {
            held.dabs.push(dab)
            continue
          }
          const t = this.tile(tx, ty)
          if (!t) {
            this.waiting.set(key, { tx, ty, dabs: [dab] })
            continue
          }
          shape ??= dabShape(this.opts.brush, dab)
          count += this.stamp(t, dab, shape, x0, y0, x1, y1)
        }
      }
    }
    return count
  }

  /** Lay down the stamps that waited for tiles that have now arrived. Returns how many tiles were freed. */
  retry(): number {
    let freed = 0
    for (const [key, held] of [...this.waiting]) {
      const t = this.tile(held.tx, held.ty)
      if (!t) continue
      this.waiting.delete(key)
      freed++
      for (const dab of held.dabs) {
        const [x0, y0, x1, y1] = this.bounds(dab)
        this.stamp(t, dab, dabShape(this.opts.brush, dab), x0, y0, x1, y1)
      }
    }
    return freed
  }

  /** One stamp onto one tile's stroke buffer, within the stamp's bounds. */
  private stamp(t: StrokeTile, dab: Dab, shape: (px: number, py: number) => number, x0: number, y0: number, x1: number, y1: number): number {
    const { brush, selection, sampler, aliased } = this.opts
    const flow = brush.flow * dab.flow
    // the stamp's colour in the working space: decoded to linear light when the document blends there
    const col = this.opts.linear ? [srgbToLinear(dab.color[0]), srgbToLinear(dab.color[1]), srgbToLinear(dab.color[2])] : [...dab.color]
    const s = this.sampled
    const ox = t.tx * TILE
    const oy = t.ty * TILE
    const ya = Math.max(y0, oy)
    const yb = Math.min(y1, oy + TILE - 1)
    const xa = Math.max(x0, ox)
    const xb = Math.min(x1, ox + TILE - 1)
    let count = 0
    const b = t.buf
    for (let y = ya; y <= yb; y++) {
      for (let x = xa; x <= xb; x++) {
        let cov = shape(x + 0.5, y + 0.5)
        if (aliased) cov = cov >= 0.5 ? 1 : 0
        let a = cov * flow
        if (a <= 0) continue
        if (selection) {
          a *= maskAt(selection, x, y)
          if (a <= 0) continue
        }
        if (sampler) {
          // a clone: the colour is the source's at this pixel, its transparency the stamp's too
          if (!sampler(x + 0.5, y + 0.5, s)) continue
          a *= s[3]
          if (a <= 0) continue
          col[0] = s[0]
          col[1] = s[1]
          col[2] = s[2]
        }
        const p = (y - oy) * TILE + (x - ox)
        const i = p * 4
        // source-over of the stamp onto the stroke, premultiplied
        const keep = 1 - a
        b[i] = b[i] * keep + col[0] * a
        b[i + 1] = b[i + 1] * keep + col[1] * a
        b[i + 2] = b[i + 2] * keep + col[2] * a
        b[i + 3] = b[i + 3] * keep + a
        if (dab.opacity > t.cap[p]) t.cap[p] = dab.opacity
        count++
      }
    }
    if (count) {
      t.x0 = Math.min(t.x0, xa - ox)
      t.y0 = Math.min(t.y0, ya - oy)
      t.x1 = Math.max(t.x1, xb - ox)
      t.y1 = Math.max(t.y1, yb - oy)
      this.dirty.add(tileKey(t.tx, t.ty))
      this.bx0 = Math.min(this.bx0, xa)
      this.by0 = Math.min(this.by0, ya)
      this.bx1 = Math.max(this.bx1, xb)
      this.by1 = Math.max(this.by1, yb)
    }
    return count
  }

  /**
   * The stroke so far as one region (28.7's healing reads it at pen-up): its
   * bounds, how much of it lands at each pixel — the coverage after the
   * opacity cap, what `result` composes by — and its straight colour.
   */
  region(): { rect: PixelRect; coverage: Float32Array; color: Float32Array } | null {
    if (this.bx1 < this.bx0) return null
    const rect = { x: this.bx0, y: this.by0, width: this.bx1 - this.bx0 + 1, height: this.by1 - this.by0 + 1 }
    const coverage = new Float32Array(rect.width * rect.height)
    const color = new Float32Array(rect.width * rect.height * 4)
    const opacity = this.opts.brush.opacity
    for (const t of this.tiles.values()) {
      const ox = t.tx * TILE
      const oy = t.ty * TILE
      const x0 = Math.max(rect.x, ox)
      const y0 = Math.max(rect.y, oy)
      const x1 = Math.min(rect.x + rect.width, ox + TILE)
      const y1 = Math.min(rect.y + rect.height, oy + TILE)
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const p = (y - oy) * TILE + (x - ox)
          const sa = t.buf[p * 4 + 3]
          if (sa <= 0) continue
          const q = (y - rect.y) * rect.width + (x - rect.x)
          coverage[q] = Math.min(1, sa) * opacity * (t.cap[p] || 1)
          color[q * 4] = t.buf[p * 4] / sa
          color[q * 4 + 1] = t.buf[p * 4 + 1] / sa
          color[q * 4 + 2] = t.buf[p * 4 + 2] / sa
          color[q * 4 + 3] = 1
        }
      }
    }
    return { rect, coverage, color }
  }

  /** Replace the stroke's colour inside a rectangle, keeping its coverage — what healing does at pen-up. */
  setColors(rect: PixelRect, color: Float32Array): void {
    for (const t of this.tiles.values()) {
      const ox = t.tx * TILE
      const oy = t.ty * TILE
      const x0 = Math.max(rect.x, ox)
      const y0 = Math.max(rect.y, oy)
      const x1 = Math.min(rect.x + rect.width, ox + TILE)
      const y1 = Math.min(rect.y + rect.height, oy + TILE)
      if (x1 <= x0 || y1 <= y0) continue
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const p = (y - oy) * TILE + (x - ox)
          const sa = t.buf[p * 4 + 3]
          if (sa <= 0) continue
          const q = ((y - rect.y) * rect.width + (x - rect.x)) * 4
          t.buf[p * 4] = color[q] * sa
          t.buf[p * 4 + 1] = color[q + 1] * sa
          t.buf[p * 4 + 2] = color[q + 2] * sa
        }
      }
      t.x0 = Math.min(t.x0, x0 - ox)
      t.y0 = Math.min(t.y0, y0 - oy)
      t.x1 = Math.max(t.x1, x1 - 1 - ox)
      t.y1 = Math.max(t.y1, y1 - 1 - oy)
      this.dirty.add(tileKey(t.tx, t.ty))
    }
  }

  /**
   * The tile as it was, blurred (28.6): the nine tiles around it read — the
   * ones that are here, the edge of the canvas and any that are not repeated —
   * so a blur does not show a seam where a tile ends, premultiplied so a
   * transparent edge does not bleed dark into what it meets. Made once per tile.
   */
  private blurredOf(t: StrokeTile, sigma: number): Float32Array {
    if (t.blur) return t.blur
    const m = Math.min(TILE, Math.ceil(sigma * 3) + 1)
    const size = TILE + 2 * m
    const { map, canvas, depth } = this.opts
    const max = this.max
    const inv = 1 / max
    const decode = this.decode
    type Src = { px: TilePixels } | { uniform: readonly number[] } | null | 'clamp'
    const sources: Src[] = []
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) {
          sources.push(t.original ? { px: t.original } : null)
          continue
        }
        const id = map[tileKey(t.tx + dx, t.ty + dy)]
        if (!id) {
          sources.push(null)
          continue
        }
        const info = parseTileId(id)
        if (info?.uniform) {
          sources.push({ uniform: info.value ?? [0, 0, 0, 0] })
          continue
        }
        const px = this.resolver.pixels(id)
        sources.push(px ? { px } : 'clamp')
      }
    }
    const region = new Float32Array(size * size * 4)
    const w = Math.max(1, canvas.width)
    const h = Math.max(1, canvas.height)
    for (let j = 0; j < size; j++) {
      const gy = Math.min(h - 1, Math.max(0, t.ty * TILE - m + j))
      const ty = Math.min(2, Math.max(0, Math.floor(gy / TILE) - t.ty + 1))
      const iy = gy - Math.floor(gy / TILE) * TILE
      for (let i = 0; i < size; i++) {
        const gx = Math.min(w - 1, Math.max(0, t.tx * TILE - m + i))
        const tx = Math.min(2, Math.max(0, Math.floor(gx / TILE) - t.tx + 1))
        const ix = gx - Math.floor(gx / TILE) * TILE
        let src: Src = sources[ty * 3 + tx]
        let sx = ix
        let sy = iy
        if (src === 'clamp') {
          // a neighbour that is not here: its edge is the centre's
          src = sources[4]
          sx = Math.min(TILE - 1, Math.max(0, ix + (tx - 1) * TILE))
          sy = Math.min(TILE - 1, Math.max(0, iy + (ty - 1) * TILE))
        }
        if (!src || src === 'clamp') continue
        const o = (j * size + i) * 4
        if ('uniform' in src) {
          const a = (src.uniform[3] ?? 0) * inv
          region[o] = decode[src.uniform[0] ?? 0] * a
          region[o + 1] = decode[src.uniform[1] ?? 0] * a
          region[o + 2] = decode[src.uniform[2] ?? 0] * a
          region[o + 3] = a
          continue
        }
        const q = (sy * TILE + sx) * 4
        const a = src.px[q + 3] * inv
        region[o] = decode[src.px[q]] * a
        region[o + 1] = decode[src.px[q + 1]] * a
        region[o + 2] = decode[src.px[q + 2]] * a
        region[o + 3] = a
      }
    }
    void depth
    const blurred = gaussianBlur(region, size, size, 4, sigma)
    const out = new Float32Array(TILE * TILE * 4)
    for (let y = 0; y < TILE; y++) out.set(blurred.subarray(((y + m) * size + m) * 4, ((y + m) * size + m + TILE) * 4), y * TILE * 4)
    t.blur = out
    return out
  }

  /**
   * A layer tile as it is with the stroke so far, for a tool that changes the
   * pixels (28.6): from the pixel the layer had and the stroke's coverage there,
   * each pixel's new value — never from a previous frame's result, as the paint
   * path does not either. Dodge, burn and sponge change colour and leave alpha
   * alone; blur moves the pixel (alpha too) towards its blurred self by the
   * coverage, sharpen moves its colour away from it.
   */
  private resultOp(t: StrokeTile, op: PaintOp): TilePixels {
    const { depth, linear, brush, lockAlpha } = this.opts
    if (!t.out) t.out = t.original ? t.original.slice() : newTilePixels(depth, 4)
    if (t.x1 < t.x0) return t.out
    const out = t.out
    const orig = t.original
    const max = this.max
    const inv = 1 / max
    const decode = this.decode
    const encode = (v: number) => Math.round(Math.min(1, Math.max(0, linear ? linearToSrgb(v) : v)) * max)
    const blurred = op.kind === 'blur' || op.kind === 'sharpen' ? this.blurredOf(t, op.sigma) : null
    for (let y = t.y0; y <= t.y1; y++) {
      for (let x = t.x0; x <= t.x1; x++) {
        const p = y * TILE + x
        const i = p * 4
        const sa = t.buf[i + 3]
        if (sa <= 0) continue
        const k = Math.min(1, sa) * brush.opacity * (t.cap[p] || 1)
        const o3 = orig ? orig[i + 3] : 0
        const da = o3 * inv
        const dr = orig ? decode[orig[i]] : 0
        const dg = orig ? decode[orig[i + 1]] : 0
        const db = orig ? decode[orig[i + 2]] : 0
        if (op.kind === 'tone' || op.kind === 'sponge') {
          // colour only, and only where there is colour to change
          if (o3 === 0) continue
          const c = op.kind === 'tone' ? toneColor(op, [dr, dg, db], k) : spongeColor(op, [dr, dg, db], k)
          out[i] = encode(c[0])
          out[i + 1] = encode(c[1])
          out[i + 2] = encode(c[2])
          out[i + 3] = o3
          continue
        }
        const b = blurred as Float32Array
        const br = b[i]
        const bg = b[i + 1]
        const bb = b[i + 2]
        const ba = b[i + 3]
        if (op.kind === 'blur') {
          if ((da <= 0 && ba <= 0) || (lockAlpha && da <= 0)) continue
          const mr = dr * da + (br - dr * da) * k
          const mg = dg * da + (bg - dg * da) * k
          const mb = db * da + (bb - db * da) * k
          const ma = da + (ba - da) * k
          if (ma <= 0) {
            out[i] = 0
            out[i + 1] = 0
            out[i + 2] = 0
            out[i + 3] = 0
            continue
          }
          out[i] = encode(mr / ma)
          out[i + 1] = encode(mg / ma)
          out[i + 2] = encode(mb / ma)
          // with transparency locked a blur moves colour and leaves every pixel's alpha where it was
          out[i + 3] = lockAlpha ? o3 : Math.round(Math.min(1, ma) * max)
          continue
        }
        // sharpen: the colour moves away from its blurred self, the alpha stays
        if (o3 === 0) continue
        const cr = ba > 0 ? br / ba : dr
        const cg = ba > 0 ? bg / ba : dg
        const cb = ba > 0 ? bb / ba : db
        const gain = op.amount * k
        out[i] = encode(dr + (dr - cr) * gain)
        out[i + 1] = encode(dg + (dg - cg) * gain)
        out[i + 2] = encode(db + (db - cb) * gain)
        out[i + 3] = o3
      }
    }
    t.x0 = TILE
    t.y0 = TILE
    t.x1 = -1
    t.y1 = -1
    return out
  }

  /**
   * A one-channel tile as it is with the stroke so far (28.4): each pixel moves
   * towards the grey of the stroke's colour by the stroke's coverage — painting
   * white reveals, black hides, a grey does half. The grey is of the colour's
   * display values, the same number a person sees in the swatch; a mask has no
   * transfer curve of its own.
   */
  private resultGrey(t: StrokeTile): TilePixels {
    const { depth, linear, brush } = this.opts
    const max = this.max
    if (!t.out) t.out = t.original ? t.original.slice() : newTilePixels(depth, 1)
    if (t.x1 < t.x0) return t.out
    const out = t.out
    const orig = t.original
    for (let y = t.y0; y <= t.y1; y++) {
      for (let x = t.x0; x <= t.x1; x++) {
        const p = y * TILE + x
        const sa = t.buf[p * 4 + 3]
        if (sa <= 0) continue
        let r = t.buf[p * 4] / sa
        let g = t.buf[p * 4 + 1] / sa
        let b = t.buf[p * 4 + 2] / sa
        if (linear) {
          r = linearToSrgb(r)
          g = linearToSrgb(g)
          b = linearToSrgb(b)
        }
        const grey = Math.min(1, Math.max(0, 0.299 * r + 0.587 * g + 0.114 * b)) * max
        const k = Math.min(1, sa) * brush.opacity * (t.cap[p] || 1)
        const was = orig ? orig[p] : 0
        out[p] = Math.round(was + (grey - was) * k)
      }
    }
    t.x0 = TILE
    t.y0 = TILE
    t.x1 = -1
    t.y1 = -1
    return out
  }

  /**
   * The layer tile as it is with the stroke so far: straight values at depth.
   * The same array, brought up to date, on every call for a tile — a caller
   * that keeps one across calls copies it.
   */
  result(key: string): TilePixels | null {
    const t = this.tiles.get(key)
    if (!t) return null
    if (this.opts.channels === 1) return this.resultGrey(t)
    if (this.opts.op) return this.resultOp(t, this.opts.op)
    const { depth, mode, blend, lockAlpha, linear, brush } = this.opts
    if (!t.out) t.out = t.original ? t.original.slice() : newTilePixels(depth, 4)
    if (t.x1 < t.x0) return t.out
    const out = t.out
    const orig = t.original
    const max = this.max
    const inv = 1 / max
    const decode = this.decode
    const encode = (v: number) => Math.round(Math.min(1, Math.max(0, linear ? linearToSrgb(v) : v)) * max)
    for (let y = t.y0; y <= t.y1; y++) {
      for (let x = t.x0; x <= t.x1; x++) {
        const p = y * TILE + x
        const i = p * 4
        const sa = t.buf[i + 3]
        if (sa <= 0) continue
        // from what the layer held, never from a previous frame's result
        const o0 = orig ? orig[i] : 0
        const o1 = orig ? orig[i + 1] : 0
        const o2 = orig ? orig[i + 2] : 0
        const o3 = orig ? orig[i + 3] : 0
        // the opacity cap: the stroke covers at most the brush's opacity (times an opacity dynamic)
        const k = Math.min(1, sa) * brush.opacity * (t.cap[p] || 1)
        const da = o3 * inv
        if (mode === 'erase') {
          out[i] = o0
          out[i + 1] = o1
          out[i + 2] = o2
          out[i + 3] = Math.round(da * (1 - k) * max)
          continue
        }
        if (lockAlpha && da <= 0) continue
        const sr = t.buf[i] / sa
        const sg = t.buf[i + 1] / sa
        const sb = t.buf[i + 2] / sa
        const dr = decode[o0]
        const dg = decode[o1]
        const db = decode[o2]
        let cr = sr
        let cg = sg
        let cb = sb
        if (blend !== 'normal' && blend !== 'dissolve' && da > 0) {
          const mixed = blendColor(blend, [dr, dg, db], [sr, sg, sb])
          cr = (1 - da) * sr + da * Math.min(1, Math.max(0, mixed[0]))
          cg = (1 - da) * sg + da * Math.min(1, Math.max(0, mixed[1]))
          cb = (1 - da) * sb + da * Math.min(1, Math.max(0, mixed[2]))
        }
        if (lockAlpha) {
          // colour changes by the coverage; alpha stays what it was
          out[i] = encode(dr + (cr - dr) * k)
          out[i + 1] = encode(dg + (cg - dg) * k)
          out[i + 2] = encode(db + (cb - db) * k)
          out[i + 3] = o3
          continue
        }
        const oa = k + da * (1 - k)
        if (oa <= 0) continue
        out[i] = encode((cr * k + dr * da * (1 - k)) / oa)
        out[i + 1] = encode((cg * k + dg * da * (1 - k)) / oa)
        out[i + 2] = encode((cb * k + db * da * (1 - k)) / oa)
        out[i + 3] = Math.round(oa * max)
      }
    }
    t.x0 = TILE
    t.y0 = TILE
    t.x1 = -1
    t.y1 = -1
    return out
  }
}

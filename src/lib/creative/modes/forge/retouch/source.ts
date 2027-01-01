import { compositeTile, decodeTable, type TileResolver } from '../raster/composite'
import { parseTileId, TILE, tileKey, type PixelRect } from '../raster/tiles'
import { stackTopDown } from '../model/document'
import { isPixelLayer, type ForgeLayer, type ForgePayload } from '../model/types'

/**
 * What a retouching tool reads (28.7): the picture in the document's working
 * space — linear light when the document blends there — as straight RGBA
 * floats, so a clone, a heal and a fill all compute where the compositor does
 * and never in display sRGB by accident.
 *
 * Three ways to sample, as the owner's frame names them:
 *
 *  - `current` — the active layer alone;
 *  - `currentAndBelow` — the active layer and every visible layer under it,
 *    composited: what retouching on an empty layer above needs, and the
 *    default, because that is the professional workflow (#165);
 *  - `all` — the picture, every visible layer.
 *
 * The picture is read as it is when the tool starts: a stroke never samples
 * its own paint.
 */

export type SampleMode = 'current' | 'currentAndBelow' | 'all'

export interface RetouchSource {
  readonly width: number
  readonly height: number
  /** Straight working-space RGBA of a pixel into `out`; transparent outside the canvas or the tiles here. */
  get(x: number, y: number, out: Float32Array): void
  /** Bilinear at a point, pixel centres at +0.5, interpolated premultiplied (no dark fringes). */
  sample(x: number, y: number, out: Float32Array): void
  /** A rectangle, straight working-space RGBA, row by row. */
  read(rect: PixelRect): Float32Array
}

/** The document as a sample mode sees it: for `currentAndBelow`, every layer above the active one hidden. */
export function samplingPayload(payload: ForgePayload, activeId: string | null, mode: SampleMode): ForgePayload {
  if (mode !== 'currentAndBelow' || !activeId || !payload.tree.objects[activeId]) return payload
  const stack = stackTopDown(payload.tree)
  const ancestors = new Set<string>()
  for (let id = payload.tree.objects[activeId].parentId; id; id = payload.tree.objects[id]?.parentId ?? null) ancestors.add(id)
  const objects = { ...payload.tree.objects }
  for (const { layer } of stack) {
    if (layer.id === activeId) break
    // above the active layer, unless it is a group that holds it
    if (ancestors.has(layer.id)) continue
    objects[layer.id] = { ...layer, flags: { ...layer.flags, hidden: true } } as ForgeLayer
  }
  return { ...payload, tree: { ...payload.tree, objects } }
}

/** The layers whose tiles a sample mode reads: what must be loaded first. */
export function sampledLayers(payload: ForgePayload, activeId: string | null, mode: SampleMode): ForgeLayer[] {
  const active = activeId ? payload.tree.objects[activeId] : undefined
  if (mode === 'current') return active ? [active] : []
  const shown = samplingPayload(payload, activeId, mode)
  return Object.values(shown.tree.objects).filter((l) => !l.flags.hidden)
}

class TiledRetouchSource implements RetouchSource {
  private readonly cache = new Map<string, Float32Array | null>()
  private readonly tmp = new Float32Array(4)

  constructor(
    readonly width: number,
    readonly height: number,
    private readonly tile: (tx: number, ty: number) => Float32Array | null,
  ) {}

  private tileAt(tx: number, ty: number): Float32Array | null {
    const key = tileKey(tx, ty)
    let t = this.cache.get(key)
    if (t === undefined) {
      t = this.tile(tx, ty)
      this.cache.set(key, t)
    }
    return t
  }

  get(x: number, y: number, out: Float32Array): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) {
      out[0] = out[1] = out[2] = out[3] = 0
      return
    }
    const tx = (x / TILE) | 0
    const ty = (y / TILE) | 0
    const t = this.tileAt(tx, ty)
    if (!t) {
      out[0] = out[1] = out[2] = out[3] = 0
      return
    }
    const i = ((y - ty * TILE) * TILE + (x - tx * TILE)) * 4
    out[0] = t[i]
    out[1] = t[i + 1]
    out[2] = t[i + 2]
    out[3] = t[i + 3]
  }

  sample(x: number, y: number, out: Float32Array): void {
    const fx = x - 0.5
    const fy = y - 0.5
    const x0 = Math.floor(fx)
    const y0 = Math.floor(fy)
    const ax = fx - x0
    const ay = fy - y0
    let r = 0
    let g = 0
    let b = 0
    let a = 0
    const t = this.tmp
    for (let k = 0; k < 4; k++) {
      const dx = k & 1
      const dy = k >> 1
      const w = (dx ? ax : 1 - ax) * (dy ? ay : 1 - ay)
      if (w <= 0) continue
      this.get(x0 + dx, y0 + dy, t)
      const pa = t[3] * w
      r += t[0] * pa
      g += t[1] * pa
      b += t[2] * pa
      a += pa
    }
    if (a > 0) {
      out[0] = r / a
      out[1] = g / a
      out[2] = b / a
    } else out[0] = out[1] = out[2] = 0
    out[3] = a
  }

  read(rect: PixelRect): Float32Array {
    const out = new Float32Array(rect.width * rect.height * 4)
    const t = this.tmp
    for (let y = 0; y < rect.height; y++) {
      for (let x = 0; x < rect.width; x++) {
        this.get(rect.x + x, rect.y + y, t)
        out.set(t, (y * rect.width + x) * 4)
      }
    }
    return out
  }
}

/** One layer's pixels decoded to the working space: what `current` reads, and the fast path below. */
function layerSource(payload: ForgePayload, resolver: TileResolver, layer: ForgeLayer | undefined): RetouchSource {
  const { width, height } = payload.canvas
  const decode = decodeTable(payload.depth, payload.color.linearBlend)
  const max = decode.length - 1
  const map = layer && isPixelLayer(layer) ? layer.domain.tiles : {}
  return new TiledRetouchSource(width, height, (tx, ty) => {
    const id = map[tileKey(tx, ty)]
    if (!id) return null
    const info = parseTileId(id)
    if (!info) return null
    const out = new Float32Array(TILE * TILE * 4)
    if (info.uniform) {
      const v = info.value ?? [0, 0, 0, 0]
      const px = [decode[v[0]] ?? 0, decode[v[1]] ?? 0, decode[v[2]] ?? 0, (v[3] ?? 0) / max]
      for (let i = 0; i < out.length; i += 4) out.set(px, i)
      return out
    }
    const px = resolver.pixels(id)
    if (!px) return null
    for (let i = 0; i < out.length; i += 4) {
      out[i] = decode[px[i]]
      out[i + 1] = decode[px[i + 1]]
      out[i + 2] = decode[px[i + 2]]
      out[i + 3] = px[i + 3] / max
    }
    return out
  })
}

/**
 * The one layer whose pixels the picture is, when it is that simple: a single
 * visible pixel layer with content, drawn plainly (normal, full opacity, no
 * mask, not clipped, in plain groups) — a photograph with an empty retouch
 * layer above it, the common case. Then the picture is that layer's pixels
 * and need not be composited.
 */
function soleLayer(shown: ForgePayload): ForgeLayer | null {
  const objects = shown.tree.objects
  const visible = (l: ForgeLayer): boolean => {
    for (let x: ForgeLayer | undefined = l; x; x = x.parentId ? objects[x.parentId] : undefined) if (x.flags.hidden) return false
    return true
  }
  let sole: ForgeLayer | null = null
  for (const l of Object.values(objects)) {
    if (!visible(l)) continue
    if (l.domain.type === 'forge.group') continue
    if (!isPixelLayer(l)) return null
    if (!Object.keys(l.domain.tiles).length) continue
    if (sole) return null
    sole = l
  }
  if (!sole || !isPixelLayer(sole)) return null
  const d = sole.domain
  if (d.blend !== 'normal' || d.opacity !== 1 || d.fill !== 1 || d.clip || (d.mask && d.mask.enabled)) return null
  for (let g = sole.parentId ? objects[sole.parentId] : undefined; g; g = g.parentId ? objects[g.parentId] : undefined) {
    const gd = g.domain
    if (gd.opacity !== 1 || (gd.blend !== 'pass-through' && gd.blend !== 'normal') || (gd.mask && gd.mask.enabled)) return null
  }
  return sole
}

/**
 * A source over the document as it is now. Its tiles are read lazily and
 * kept, so the source is a snapshot only as long as the payload it was made
 * from is — which is what a stroke holds until it ends.
 */
export function retouchSource(payload: ForgePayload, resolver: TileResolver, activeId: string | null, mode: SampleMode): RetouchSource {
  const { width, height } = payload.canvas
  if (mode === 'current') return layerSource(payload, resolver, activeId ? payload.tree.objects[activeId] : undefined)
  const shown = samplingPayload(payload, activeId, mode)
  const sole = soleLayer(shown)
  if (sole) return layerSource(payload, resolver, sole)
  return new TiledRetouchSource(width, height, (tx, ty) => {
    const { pixels } = compositeTile(shown, resolver, { tx, ty })
    // premultiplied working floats → straight
    for (let i = 0; i < pixels.length; i += 4) {
      const a = pixels[i + 3]
      if (a > 0) {
        pixels[i] /= a
        pixels[i + 1] /= a
        pixels[i + 2] /= a
      }
    }
    return pixels
  })
}

import { convert } from '../../../services/color'
import { rgbProfileOf, type RgbWorkingSpace } from '../../../services/colorManagement'
import type { RenderingIntent } from '../../../services/icc'
import { convertWith } from '../io/color'
import { isAdjustmentLayer, isFillLayer, isPixelLayer, isSmartLayer, type ForgeLayer, type ForgePayload, type TileMap } from '../model/types'
import { maxValue, parseTileId, uniformTileId, type TilePixels } from '../raster/tiles'
import type { ForgeEditor } from './editor'

/**
 * The document's colour profile, assigned or converted (28.10).
 *
 * **Two operations that look alike and are not**, as #168 asks, and the
 * dialogue says which is which before either runs:
 *
 * - **Assign** says what the numbers *mean*. No pixel changes; the picture
 *   shows differently, because the same numbers are read in another space.
 *   It is for a file that was tagged wrongly, or not at all.
 * - **Convert** keeps what the colours *look like*. Every pixel's numbers are
 *   changed, through the Core's ICC engine (`services/colorManagement.ts`, the
 *   one Trace converts with), under a rendering intent and black point
 *   compensation, so the picture looks the same in the new space — except
 *   where a colour does not exist there, which clips, and which the plan
 *   estimates beforehand.
 *
 * Neither is silent (25.6): `planProfileChange` counts what will change and
 * what it will lose, and nothing runs until the person has read it.
 */

export interface ProfileChange {
  kind: 'assign' | 'convert'
  to: RgbWorkingSpace
  intent: RenderingIntent
  bpc: boolean
}

export interface ProfilePlan {
  kind: ProfileChange['kind']
  from: RgbWorkingSpace
  to: RgbWorkingSpace
  intent: RenderingIntent
  bpc: boolean
  /** Layers whose pixels the conversion rewrites: pixel layers and smart objects' renditions. */
  layers: number
  /** Stored tiles it rewrites. */
  tiles: number
  /** Of the pixels sampled, the share that does not exist in the new space and clips; null when nothing is converted. */
  clipped: number | null
  /** Adjustment layers: their numbers are kept, and now act in the new space, so the look can change. */
  adjustments: number
  /** Fill layers: their colours are numbers in the document's space, kept as numbers. */
  fills: number
  /** Linear-light blending is switched off: the new space has no linear mode (see `linearBlendAllowed`). */
  linearOff: boolean
}

/**
 * Linear-light blending decodes through sRGB's curve, which is the curve of
 * sRGB and Display P3 and not of Adobe RGB (a power of 2.2) or ProPhoto (1.8
 * with a toe): blending there would use the wrong curve, so it is not offered,
 * rather than offered and subtly wrong. `forge.md` says so.
 */
export function linearBlendAllowed(space: RgbWorkingSpace): boolean {
  return space === 'srgb' || space === 'display-p3'
}

/** Every colour tile map a conversion rewrites: a pixel layer's tiles and a smart object's rendition. */
function colourMaps(layer: ForgeLayer): TileMap[] {
  if (isPixelLayer(layer)) return [layer.domain.tiles]
  if (isSmartLayer(layer)) return [layer.domain.smart.raster]
  return []
}

const SAMPLED_TILES = 24
const SAMPLE_STRIDE = 7

/** Estimate how much of the picture does not exist in `to`: the share of sampled pixels whose converted value leaves 0..1. */
async function clippedShare(editor: ForgeEditor, p: ForgePayload, to: RgbWorkingSpace, ids: string[]): Promise<number | null> {
  const max = maxValue(p.depth)
  let sampled = 0
  let clipped = 0
  const sample = (r: number, g: number, b: number) => {
    const c = convert({ space: p.color.rgb, components: [r / max, g / max, b / max], alpha: 1 }, to).components
    sampled++
    if (c.some((v) => v < -1e-3 || v > 1 + 1e-3)) clipped++
  }
  const content = ids.filter((id) => parseTileId(id)?.uniform === false)
  const uniform = ids.filter((id) => parseTileId(id)?.uniform === true)
  for (const id of uniform) {
    const v = parseTileId(id)?.value
    if (v && v[3] > 0) sample(v[0], v[1], v[2])
  }
  const chosen = content.filter((_, i) => i % Math.max(1, Math.ceil(content.length / SAMPLED_TILES)) === 0).slice(0, SAMPLED_TILES)
  await editor.store.ensure(chosen)
  for (const id of chosen) {
    const px = editor.store.pixels(id) as TilePixels | null
    if (!px) continue
    for (let i = 0; i < px.length; i += 4 * SAMPLE_STRIDE) if (px[i + 3] > 0) sample(px[i], px[i + 1], px[i + 2])
  }
  return sampled ? clipped / sampled : null
}

/** What a change will do, counted before anything is changed: the words the person reads first. */
export async function planProfileChange(editor: ForgeEditor, change: ProfileChange): Promise<ProfilePlan | null> {
  const p = editor.payload
  if (!p) return null
  const ids = new Set<string>()
  let layers = 0
  let adjustments = 0
  let fills = 0
  // a smart object's embedded content is a document of its own, and converts with it
  const walk = (pl: ForgePayload) => {
    for (const layer of Object.values(pl.tree.objects)) {
      const maps = colourMaps(layer)
      if (maps.length) layers++
      for (const map of maps) for (const id of Object.values(map)) ids.add(id)
      if (isAdjustmentLayer(layer)) adjustments++
      if (isFillLayer(layer)) fills++
      if (isSmartLayer(layer) && layer.domain.smart.source.kind === 'embedded') walk(layer.domain.smart.source.content)
    }
  }
  walk(p)
  const converting = change.kind === 'convert' && change.to !== p.color.rgb
  return {
    kind: change.kind,
    from: p.color.rgb,
    to: change.to,
    intent: change.intent,
    bpc: change.bpc,
    layers: converting ? layers : 0,
    tiles: converting ? ids.size : 0,
    clipped: converting ? await clippedShare(editor, p, change.to, [...ids]) : null,
    adjustments,
    fills,
    linearOff: p.color.linearBlend && !linearBlendAllowed(change.to),
  }
}

const SAVE_EARLY_BYTES = 96 * 1024 * 1024

/**
 * Assign or convert, as one undoable step. Assign changes the label and nothing
 * else; convert rewrites every colour tile, a tile at a time so a document
 * larger than the tile budget converts, and says how far it has got through
 * `editor.busy`. Returns false when there was nothing to do, the image was
 * edited while it ran (what was converted is not what is there), or a tile
 * could not be read — a tile that could not be read is not converted to nothing.
 */
export async function applyProfileChange(editor: ForgeEditor, change: ProfileChange, label: string): Promise<boolean> {
  const p = editor.payload
  if (!p || !editor.canEdit || change.to === p.color.rgb) return false
  const color = { ...p.color, rgb: change.to, linearBlend: p.color.linearBlend && linearBlendAllowed(change.to) }
  if (change.kind === 'assign') return editor.apply({ op: 'doc', before: { color: p.color }, after: { color } }, label)

  const countTiles = (pl: ForgePayload): number =>
    Object.values(pl.tree.objects).reduce((n, layer) => {
      const own = colourMaps(layer).reduce((m, map) => m + Object.keys(map).length, 0)
      return n + own + (isSmartLayer(layer) && layer.domain.smart.source.kind === 'embedded' ? countTiles(layer.domain.smart.source.content) : 0)
    }, 0)
  const total = Math.max(1, countTiles(p))
  const made = new Set<string>()
  let done = 0
  let lost = false
  let last = typeof performance !== 'undefined' ? performance.now() : 0
  const convertId = async (id: string, depth: ForgePayload['depth'], from: ReturnType<typeof rgbProfileOf>): Promise<string | null> => {
    const info = parseTileId(id)
    if (!info) return null
    if (info.uniform) {
      const px = depth === 16 ? Uint16Array.from(info.value ?? []) : Uint8ClampedArray.from(info.value ?? [])
      convertWith(px, from, change.to, change.intent, change.bpc)
      return uniformTileId(depth, 4, Array.from(px))
    }
    await editor.store.ensure([id])
    const px = editor.store.pixels(id)
    if (!px) {
      lost = true
      return null
    }
    const copy = depth === 16 ? new Uint16Array(px as Uint16Array) : new Uint8ClampedArray(px as Uint8ClampedArray)
    convertWith(copy, from, change.to, change.intent, change.bpc)
    const next = editor.store.intern(copy, depth, 4)
    if (next) made.add(next)
    done++
    if (editor.store.unsavedBytes > SAVE_EARLY_BYTES) await editor.store.persist(made, undefined, { partial: true })
    if (typeof performance !== 'undefined' && performance.now() - last > 48) {
      editor.busy = { fraction: Math.min(1, done / total) }
      editor.touch(true)
      await new Promise((resolve) => setTimeout(resolve, 0))
      last = performance.now()
    }
    return next
  }
  const convertMap = async (map: TileMap, depth: ForgePayload['depth'], from: ReturnType<typeof rgbProfileOf>): Promise<TileMap> => {
    const out: Record<string, string> = {}
    for (const [key, id] of Object.entries(map)) {
      const next = await convertId(id, depth, from)
      if (next) out[key] = next
    }
    return out
  }
  /**
   * One document converted: its pixel layers, its smart objects' renditions
   * and, recursively, the content a smart object embeds — which is a document of
   * its own, in its own space, and would otherwise be left in the old one to be
   * edited and returned into the new.
   */
  const convertPayload = async (pl: ForgePayload): Promise<ForgePayload | null> => {
    if (pl.color.rgb === change.to) return pl
    const from = rgbProfileOf(pl.color.rgb)
    const objects: Record<string, ForgeLayer> = {}
    for (const layer of Object.values(pl.tree.objects)) {
      const d = layer.domain
      if (d.type === 'forge.pixel') objects[layer.id] = { ...layer, domain: { ...d, tiles: await convertMap(d.tiles, pl.depth, from) } }
      else if (d.type === 'forge.smart') {
        let smart = { ...d.smart, raster: await convertMap(d.smart.raster, pl.depth, from) }
        if (smart.source.kind === 'embedded') {
          const content = await convertPayload(smart.source.content)
          if (!content) return null
          smart = { ...smart, source: { ...smart.source, content } }
        }
        objects[layer.id] = { ...layer, domain: { ...d, smart } }
      } else objects[layer.id] = layer
    }
    return { ...pl, color: { ...pl.color, rgb: change.to, linearBlend: pl.color.linearBlend && linearBlendAllowed(change.to) }, tree: { objects } }
  }
  const release = editor.store.holdCollection()
  try {
    const after = await convertPayload(p)
    // a tile that could not be read is not converted to nothing; and if the image was edited meanwhile, this is not it any more
    if (!after || lost || editor.payload !== p) return false
    return editor.apply({ op: 'replace', before: p, after: { ...after, color } }, label)
  } finally {
    release()
    if (editor.busy) {
      editor.busy = null
      editor.touch(true)
    }
  }
}

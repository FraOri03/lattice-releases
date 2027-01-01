import { visibleRect } from '@/lib/creative/shell/viewport'
import type { ForgeEditor } from '@/lib/creative/modes/forge/editor/editor'
import { quickMaskMap, quickMaskTile, veilInput } from '@/lib/creative/modes/forge/editor/quickMask'
import { maxValue, TILE, tileKey } from '@/lib/creative/modes/forge/raster/tiles'
import type { VeilTile } from './forgeOverlay'

/**
 * The quick mask's veil, tile by tile (28.4): what the overlay draws over the
 * picture where the selection (or the channel being edited) is less than whole.
 *
 * A tile that is one value is a flat rectangle; a painted one is an image made
 * once from its pixels and kept, named by the tile's id and the veil's look —
 * ids name immutable content, so a stroke that changes a tile is a new id and
 * a new image, and the old one simply stops being asked for.
 */

const IMAGES = new Map<string, HTMLCanvasElement | null>()
const LIMIT = 600

function rgba(color: string, alpha: number): string {
  return `rgba(${parseInt(color.slice(1, 3), 16)},${parseInt(color.slice(3, 5), 16)},${parseInt(color.slice(5, 7), 16)},${alpha})`
}

/** The veil for what is in view: null when there is none to draw. */
export function veilTiles(editor: ForgeEditor): VeilTile[] | null {
  const q = editor.quickMask
  const p = editor.shown
  if (!q || !p || typeof document === 'undefined') return null
  const map = quickMaskMap(editor)
  // no selection is everything selected: nothing is veiled. A channel with no tiles is all veil.
  if (q.source === 'selection' && !map) return null
  const tiles = map ?? {}
  const view = visibleRect(editor.viewport)
  const across = Math.ceil(p.canvas.width / TILE)
  const down = Math.ceil(p.canvas.height / TILE)
  const tx0 = Math.max(0, Math.floor(view.x / TILE))
  const ty0 = Math.max(0, Math.floor(view.y / TILE))
  const tx1 = Math.min(across - 1, Math.floor((view.x + view.width) / TILE))
  const ty1 = Math.min(down - 1, Math.floor((view.y + view.height) / TILE))
  const max = maxValue(p.depth)
  const out: VeilTile[] = []
  const wanted: string[] = []
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      const id = tiles[tileKey(tx, ty)]
      const input = veilInput(id, (i) => editor.store.pixels(i))
      if (input === undefined) {
        if (id) wanted.push(id)
        continue
      }
      const x = tx * TILE
      const y = ty * TILE
      const w = Math.min(TILE, p.canvas.width - x)
      const h = Math.min(TILE, p.canvas.height - y)
      if (input === null || 'uniform' in input) {
        const v = input === null ? 0 : input.uniform
        const a = (1 - v / max) * q.opacity
        if (a > 0) out.push({ x, y, w, h, fill: rgba(q.color, a) })
        continue
      }
      const key = `${id}|${q.color}|${q.opacity}`
      let image = IMAGES.get(key)
      if (image === undefined) {
        const data = quickMaskTile(input, p.depth, q.color, q.opacity)
        if (data) {
          image = document.createElement('canvas')
          image.width = TILE
          image.height = TILE
          const ctx = image.getContext('2d')
          if (ctx) ctx.putImageData(new ImageData(new Uint8ClampedArray(data), TILE, TILE), 0, 0)
        } else image = null
        IMAGES.set(key, image)
        if (IMAGES.size > LIMIT) IMAGES.delete(IMAGES.keys().next().value as string)
      }
      if (image) out.push({ x, y, w, h, image })
    }
  }
  // tiles the veil needs that are not here yet: asked for, and the store's arrival draws the frame
  if (wanted.length) void editor.store.ensure(wanted).catch(() => {})
  return out
}

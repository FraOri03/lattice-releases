import { uniformMap } from '../model/document'
import type { ForgePayload, TileMap } from '../model/types'
import { maxValue, parseTileId, TILE, tileKey, tilesAcross, uniformTileId, type Depth, type TilePixels } from '../raster/tiles'
import type { ForgeEditor } from './editor'

/**
 * Quick mask (28.4): the selection — or an alpha channel — edited as a picture.
 *
 * While it is on, whatever the selection leaves out is drawn under a coloured
 * veil, and the painting tools paint the selection itself: black takes pixels
 * out of it, white puts them in, a grey half-selects. Nothing is held back by
 * the selection, since it is what is being drawn. Each stroke is a step of the
 * document's history, as any change to the selection is; leaving quick mask
 * changes nothing in the document, only what the screen shows and what the
 * brush paints.
 *
 * With no selection, everything is selected: a stroke of black then makes the
 * selection that is everything but the stroke. When a stroke leaves the
 * selection everything or nothing, it is no selection, as everywhere else.
 */

export interface QuickMaskLook {
  /** The veil's colour, `#rrggbb`. */
  color: string
  /** How strongly it covers what is not selected, 0..1. */
  opacity: number
}

const KEY = 'lattice.forge.quickmask.v1'
const FALLBACK: QuickMaskLook = { color: '#ff0000', opacity: 0.5 }

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** The look this machine remembers, checked; the reference editors' red at half strength otherwise. */
export function loadQuickMaskLook(): QuickMaskLook {
  try {
    const raw = storage()?.getItem(KEY)
    if (!raw) return { ...FALLBACK }
    const v = JSON.parse(raw) as Partial<QuickMaskLook>
    return {
      color: typeof v.color === 'string' && /^#[0-9a-f]{6}$/i.test(v.color) ? v.color.toLowerCase() : FALLBACK.color,
      opacity: typeof v.opacity === 'number' && Number.isFinite(v.opacity) ? Math.min(1, Math.max(0.05, v.opacity)) : FALLBACK.opacity,
    }
  } catch {
    return { ...FALLBACK }
  }
}

function saveLook(look: QuickMaskLook): void {
  try {
    storage()?.setItem(KEY, JSON.stringify(look))
  } catch {
    // a full or refused store: the look lasts until the page closes
  }
}

/** Everything selected, as a map: one id for every tile of the canvas. */
export function fullSelection(p: ForgePayload): TileMap {
  return uniformMap(p.canvas.width, p.canvas.height, uniformTileId(p.depth, 1, [maxValue(p.depth)]))
}

/**
 * A selection map as the document keeps it: nothing selected, or everything
 * selected, is no selection (null); tiles of nothing are not named.
 */
export function normalizedSelection(p: ForgePayload, map: TileMap): TileMap | null {
  const full = uniformTileId(p.depth, 1, [maxValue(p.depth)])
  const none = uniformTileId(p.depth, 1, [0])
  const out: Record<string, string> = {}
  let any = false
  let everything = true
  const across = tilesAcross(p.canvas.width)
  const down = tilesAcross(p.canvas.height)
  for (let ty = 0; ty < down; ty++) {
    for (let tx = 0; tx < across; tx++) {
      const key = tileKey(tx, ty)
      const id = map[key]
      if (!id || id === none) {
        everything = false
        continue
      }
      out[key] = id
      any = true
      if (id !== full) everything = false
    }
  }
  return !any || everything ? null : out
}

/* ------------------------------------------------------------------ */
/* On and off                                                          */
/* ------------------------------------------------------------------ */

/** Begin editing the selection as a mask. False while a gesture is going or it already is. */
export function enterQuickMask(editor: ForgeEditor, look: QuickMaskLook = loadQuickMaskLook()): boolean {
  if (!editor.canEdit || editor.quickMask || editor.transform || editor.floating || editor.stroke) return false
  editor.quickMask = { source: 'selection', ...look }
  editor.touch()
  return true
}

/** Edit an alpha channel the same way: the veil over what the channel leaves out. */
export function editChannelAsMask(editor: ForgeEditor, channelId: string, look: QuickMaskLook = loadQuickMaskLook()): boolean {
  const p = editor.payload
  if (!p || !p.channels.some((c) => c.id === channelId) || !editor.canEdit || editor.transform || editor.floating || editor.stroke) return false
  editor.quickMask = { source: { channel: channelId }, ...look }
  editor.touch()
  return true
}

export function exitQuickMask(editor: ForgeEditor): boolean {
  if (!editor.quickMask) return false
  editor.quickMask = null
  editor.touch()
  return true
}

export function toggleQuickMask(editor: ForgeEditor): boolean {
  return editor.quickMask ? exitQuickMask(editor) : enterQuickMask(editor)
}

/** Change the veil's colour or strength. Kept on this machine: it is a preference, not the image's. */
export function setQuickMaskLook(editor: ForgeEditor, change: Partial<QuickMaskLook>): boolean {
  const q = editor.quickMask
  if (!q) return false
  const color = change.color && /^#[0-9a-f]{6}$/i.test(change.color) ? change.color.toLowerCase() : q.color
  const opacity = change.opacity !== undefined && Number.isFinite(change.opacity) ? Math.min(1, Math.max(0.05, change.opacity)) : q.opacity
  if (color === q.color && opacity === q.opacity) return false
  editor.quickMask = { ...q, color, opacity }
  saveLook({ color, opacity })
  editor.touch()
  return true
}

/* ------------------------------------------------------------------ */
/* The veil                                                            */
/* ------------------------------------------------------------------ */

/** What the editor is editing as a mask, as a tile map and the value an absent tile holds — and null when there is no veil (everything selected). */
export function quickMaskMap(editor: ForgeEditor): TileMap | null {
  const p = editor.shown
  const q = editor.quickMask
  if (!p || !q) return null
  if (q.source === 'selection') return p.selection
  const id = q.source.channel
  return p.channels.find((c) => c.id === id)?.tiles ?? null
}

/**
 * The veil over one tile, as straight RGBA for a canvas: the colour, at the
 * opacity, where the mask is less than one. Null when the whole tile is selected.
 * `tile` is what the map names for it — a value, pixels — or nothing (an absent
 * tile is not selected).
 */
export function quickMaskTile(tile: { uniform: number } | { px: TilePixels } | null, depth: Depth, color: string, opacity: number): Uint8ClampedArray | null {
  const max = maxValue(depth)
  const r = parseInt(color.slice(1, 3), 16)
  const g = parseInt(color.slice(3, 5), 16)
  const b = parseInt(color.slice(5, 7), 16)
  const out = new Uint8ClampedArray(TILE * TILE * 4)
  let any = false
  for (let i = 0; i < TILE * TILE; i++) {
    const v = tile === null ? 0 : 'uniform' in tile ? tile.uniform : tile.px[i]
    const a = Math.round((1 - v / max) * opacity * 255)
    if (a <= 0) continue
    any = true
    out[i * 4] = r
    out[i * 4 + 1] = g
    out[i * 4 + 2] = b
    out[i * 4 + 3] = a
  }
  return any ? out : null
}

/** A tile id as the veil's input, with the pixels read through `pixels`; undefined while they have not arrived. */
export function veilInput(id: string | undefined, pixels: (id: string) => TilePixels | null): { uniform: number } | { px: TilePixels } | null | undefined {
  if (!id) return null
  const info = parseTileId(id)
  if (!info) return null
  if (info.uniform) return { uniform: info.value?.[0] ?? 0 }
  const px = pixels(id)
  return px ? { px } : undefined
}

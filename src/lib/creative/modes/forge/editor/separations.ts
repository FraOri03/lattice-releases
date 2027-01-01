import { DEFAULT_DOCUMENT_COLOR, engineFor, gridAt, type ColorEngine, type RgbWorkingSpace } from '../../../services/colorManagement'
import type { RenderingIntent } from '../../../services/icc'
import { PROCESS_INKS, type Separations } from '../../../services/separations'
import { compositeLoaded } from '../raster/compositeLoaded'
import { maxValue, TILE } from '../raster/tiles'
import { displayValue } from '../render/displayColor'
import type { ForgeEditor } from './editor'

/**
 * Separations preview (28.10): the picture as the four process plates an output
 * profile would print it on, made from the flattened picture through the
 * Core's CMYK engine — the one Trace separates through (26.11), so the same
 * colour gives the same inks in both.
 *
 * It is a **preview** of the conversion, and says so: the document stays RGB.
 * Forge has no CMYK document mode (four channels of tiles are not a thing its
 * store holds), and a print file in CMYK is 28.13's export; what this answers is
 * what the picture would become, and where it would use more ink than the paper
 * takes.
 */

export interface SeparationSetup {
  profileId: string
  profileName: string
  intent: RenderingIntent
  bpc: boolean
}

/** The engine a separation runs through: the document's RGB space, and this output as its CMYK. */
export function separationEngine(rgb: RgbWorkingSpace, setup: SeparationSetup): ColorEngine {
  return engineFor({ ...DEFAULT_DOCUMENT_COLOR, mode: 'cmyk', rgb, cmyk: { id: setup.profileId, name: setup.profileName }, intent: setup.intent, bpc: setup.bpc })
}

export interface SeparationOptions {
  /** The longest side of the preview, in pixels. The picture is sampled down to it; 640 is a screen's worth for a dialogue. */
  maxSide?: number
  signal?: AbortSignal
  progress?: (fraction: number) => void
}

/**
 * The plates of the flattened picture, over paper white (a print has no
 * transparency), sampled down to a preview. Null when the output profile is not
 * here, a tile could not be read, or the work was cancelled — never a plate with
 * holes in it.
 */
export async function forgeSeparations(editor: ForgeEditor, setup: SeparationSetup, options: SeparationOptions = {}): Promise<Separations | null> {
  const p = editor.payload
  if (!p) return null
  const engine = separationEngine(p.color.rgb, setup)
  const grid = engine.srgbInkGrid(17)
  if (!grid) return null
  const { width, height } = p.canvas
  const step = Math.max(1, Math.ceil(Math.max(width, height) / (options.maxSide ?? 640)))
  const pw = Math.max(1, Math.floor(width / step))
  const ph = Math.max(1, Math.floor(height / step))
  const planes = [0, 1, 2, 3].map(() => new Float32Array(pw * ph))
  const max = maxValue(p.depth)
  const half = step >> 1
  const across = Math.ceil(width / TILE)
  const down = Math.ceil(height / TILE)
  let last = typeof performance !== 'undefined' ? performance.now() : 0
  for (let ty = 0; ty < down; ty++) {
    for (let tx = 0; tx < across; tx++) {
      if (options.signal?.aborted) return null
      const x = tx * TILE
      const y = ty * TILE
      const w = Math.min(TILE, width - x)
      const h = Math.min(TILE, height - y)
      const tile = await compositeLoaded(p, editor.store, { x, y, width: w, height: h })
      if (tile.missing) return null
      // the preview pixels whose sample point lies in this tile
      const px0 = Math.max(0, Math.ceil((x - half) / step))
      const px1 = Math.min(pw - 1, Math.floor((x + w - 1 - half) / step))
      const py0 = Math.max(0, Math.ceil((y - half) / step))
      const py1 = Math.min(ph - 1, Math.floor((y + h - 1 - half) / step))
      for (let py = py0; py <= py1; py++) {
        for (let px = px0; px <= px1; px++) {
          const sx = Math.min(width - 1, px * step + half) - x
          const sy = Math.min(height - 1, py * step + half) - y
          const o = (sy * w + sx) * 4
          const a = tile.pixels[o + 3] / max
          // over paper: a print has no transparency, and the picture's edge is not an ink
          const r = (tile.pixels[o] / max) * a + (1 - a)
          const g = (tile.pixels[o + 1] / max) * a + (1 - a)
          const b = (tile.pixels[o + 2] / max) * a + (1 - a)
          const inks = gridAt(grid, displayValue(p.color.rgb, [r, g, b]))
          const i = py * pw + px
          for (let k = 0; k < 4; k++) planes[k][i] = Math.min(1, Math.max(0, inks[k]))
        }
      }
      if (typeof performance !== 'undefined' && performance.now() - last > 48) {
        options.progress?.((ty * across + tx + 1) / (across * down))
        await new Promise((resolve) => setTimeout(resolve, 0))
        last = performance.now()
      }
    }
  }
  options.progress?.(1)
  return { width: pw, height: ph, inks: PROCESS_INKS, planes }
}

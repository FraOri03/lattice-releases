import type { ForgeEditor } from '@/lib/creative/modes/forge/editor/editor'
import type { ForgeRenderer, RenderStats } from '@/lib/creative/modes/forge/render/compositor'
import { compositeTile } from '@/lib/creative/modes/forge/raster/composite'
import { TILE } from '@/lib/creative/modes/forge/raster/tiles'

/**
 * Development-only diagnostics for the Forge engine (28.1), on
 * `window.__forge` — the counterpart of `window.__trace`, for what a unit test
 * cannot reach because it needs a real GPU:
 *
 *  - `frame()` draws one frame now, even where the page is hidden and
 *    `requestAnimationFrame` is paused, and returns the renderer's stats;
 *  - `pixel(x, y)` reads the screen's pixel at a CSS point after a frame;
 *  - `parity(tx, ty)` composites one level-0 tile on the GPU and through the
 *    reference compositor and counts the pixels that differ by more than two
 *    levels in 255 — the proof that the two spellings of the algorithm agree.
 *
 * A production build strips all of it behind `DEV`.
 */

const DEV = typeof import.meta !== 'undefined' && !!import.meta.env?.DEV

export interface ForgeCanvasHandle {
  renderer: ForgeRenderer
  /** Draw a frame now; the stats of it. */
  frame(): RenderStats | undefined
}

let handle: ForgeCanvasHandle | null = null

export function registerForgeCanvas(next: ForgeCanvasHandle | null): void {
  if (DEV) handle = next
}

export function installForgeDevHooks(editor: ForgeEditor): () => void {
  if (!DEV || typeof window === 'undefined') return () => {}
  const api = {
    editor,
    frame: () => handle?.frame(),
    pixel(x: number, y: number): number[] | null {
      const h = handle
      if (!h) return null
      h.frame()
      const gl = h.renderer.gl
      const dpr = window.devicePixelRatio || 1
      const out = new Uint8Array(4)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.readPixels(Math.round(x * dpr), gl.drawingBufferHeight - 1 - Math.round(y * dpr), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out)
      return [...out]
    },
    parity(tx = 0, ty = 0): { differing: number; maxDiff: number; pixels: number } | null {
      const h = handle
      const p = editor.shown
      if (!h || !p) return null
      const gpu = h.renderer.compositeForTest({ payload: p, store: editor.store, pyramid: editor.pyramid }, tx, ty)
      if (!gpu) return null
      const cpu = compositeTile(p, editor.store, { tx, ty }).pixels
      const w = Math.min(TILE, p.canvas.width - tx * TILE)
      const hgt = Math.min(TILE, p.canvas.height - ty * TILE)
      let differing = 0
      let maxDiff = 0
      for (let y = 0; y < hgt; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * TILE + x) * 4
          let d = 0
          for (let c = 0; c < 4; c++) d = Math.max(d, Math.abs(gpu[i + c] - cpu[i + c]))
          if (d > maxDiff) maxDiff = d
          if (d > 2 / 255) differing++
        }
      }
      return { differing, maxDiff: Math.round(maxDiff * 255 * 100) / 100, pixels: w * hgt }
    },
  }
  ;(window as unknown as { __forge?: typeof api }).__forge = api
  return () => {
    const w = window as unknown as { __forge?: typeof api }
    if (w.__forge === api) delete w.__forge
  }
}

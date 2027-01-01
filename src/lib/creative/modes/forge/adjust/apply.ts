import { blendColor, type RasterBlendMode } from '../../../services/blendModes'
import { compileAdjustment } from './compile'
import type { Adjustment } from './types'

/**
 * An adjustment layer composited (28.8), the reference spelling: what is
 * below it in its context (the whole stack, a group's own buffer, or a
 * clipping base) is changed in place — each pixel's straight colour through
 * the adjustment, blended back with the layer's mode, at its opacity × mask.
 * Transparency is never changed: an adjustment recolours what is there and
 * adds nothing where nothing is.
 */
export function drawAdjustment(
  dst: Float32Array,
  adj: Adjustment,
  linear: boolean,
  mode: RasterBlendMode,
  k: number,
  mask: Float32Array | number,
  validW: number,
  validH: number,
  stride: number,
): void {
  if (k <= 0) return
  const c = compileAdjustment(adj, linear)
  const out = new Float32Array(3)
  const uniformMask = typeof mask === 'number'
  for (let y = 0; y < validH; y++) {
    for (let x = 0; x < validW; x++) {
      const p = y * stride + x
      const t = k * (uniformMask ? (mask as number) : (mask as Float32Array)[p])
      if (t <= 0) continue
      const i = p * 4
      const a = dst[i + 3]
      if (a <= 0) continue
      const r = dst[i] / a
      const g = dst[i + 1] / a
      const b = dst[i + 2] / a
      c.apply(r, g, b, out)
      let nr = out[0]
      let ng = out[1]
      let nb = out[2]
      if (mode !== 'normal' && mode !== 'dissolve') {
        const m = blendColor(mode, [r, g, b], [nr, ng, nb])
        nr = Math.min(1, Math.max(0, m[0]))
        ng = Math.min(1, Math.max(0, m[1]))
        nb = Math.min(1, Math.max(0, m[2]))
      }
      dst[i] = (r + (nr - r) * t) * a
      dst[i + 1] = (g + (ng - g) * t) * a
      dst[i + 2] = (b + (nb - b) * t) * a
    }
  }
}

import type { BrushSettings } from './brush'
import { dabShape } from './painter'
import { StrokeEngine, type InputSample } from './stroke'

/**
 * A brush's stroke drawn small (28.5): what the Brush panel and the Brushes
 * list show. It is the engine's own stamps and the painter's own coverage —
 * a preview that could disagree with the canvas would be worse than none —
 * along an S-curve whose pressure rises and falls, so the dynamics show.
 *
 * Returns coverage, 0..1, `width × height`, row by row; the caller inks it in
 * the theme's colour. The brush is scaled to the strip: a preview shows a
 * tip's character, not its size.
 */
export function brushPreview(brush: BrushSettings, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height)
  const fit = height * 0.42
  const scale = brush.size > fit ? fit / brush.size : 1
  const b: BrushSettings = {
    ...brush,
    size: Math.max(1, brush.size * scale),
    taper: brush.taper * scale,
    smoothing: 0,
    buildUp: false,
    texture: { ...brush.texture, scale: brush.texture.scale * Math.max(scale, 0.5) },
  }
  const engine = new StrokeEngine(b, { foreground: [1, 1, 1], background: [1, 1, 1], docPerScreen: 1, seed: 7 })
  const n = 96
  const samples: InputSample[] = []
  for (let i = 0; i <= n; i++) {
    const t = i / n
    samples.push({
      x: width * (0.08 + 0.84 * t),
      y: height * (0.5 - 0.26 * Math.sin(t * Math.PI * 2)),
      pressure: Math.sin(t * Math.PI) * 0.9 + 0.1,
      tiltX: 0,
      tiltY: 0,
      twist: 0,
      time: i * 8,
    })
  }
  const dabs = [...engine.begin(samples[0]), ...engine.add(samples.slice(1)), ...engine.finish(samples[n])]
  const buf = new Float32Array(width * height)
  const cap = new Float32Array(width * height)
  for (const dab of dabs) {
    const shape = dabShape(b, dab)
    const r = dab.size / 2 + 1
    const x0 = Math.max(0, Math.floor(dab.x - r))
    const y0 = Math.max(0, Math.floor(dab.y - r))
    const x1 = Math.min(width - 1, Math.ceil(dab.x + r))
    const y1 = Math.min(height - 1, Math.ceil(dab.y + r))
    const flow = b.flow * dab.flow
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const a = shape(x + 0.5, y + 0.5) * flow
        if (a <= 0) continue
        const p = y * width + x
        buf[p] = buf[p] * (1 - a) + a
        if (dab.opacity > cap[p]) cap[p] = dab.opacity
      }
    }
  }
  for (let p = 0; p < out.length; p++) out[p] = Math.min(1, buf[p]) * b.opacity * (cap[p] || 0)
  return out
}

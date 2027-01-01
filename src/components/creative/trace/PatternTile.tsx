import { useEffect, useRef } from 'react'
import { flattenGeometry } from '@/lib/creative/modes/trace/geometry/path'
import { visibleFills, visibleStrokes } from '@/lib/creative/modes/trace/model/appearance'
import type { Paint, TracePattern } from '@/lib/creative/modes/trace/model/types'

/**
 * A pattern's tile as a swatch chip (36.24): its artwork, two tiles by two,
 * drawn into a small canvas — the swatch says what it repeats, not only that
 * it is a pattern. `colorOf` is how the document shows a paint (its color
 * management); a gradient or a nested pattern is a neutral grey, which at this
 * size is all it could be. Without a 2D context (a test's DOM) the chip is the
 * canvas, blank.
 */
export function PatternTile({ pattern, colorOf, size = 36 }: { pattern: TracePattern; colorOf: (paint: Paint) => string | null; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext?.('2d')
    if (!canvas || !ctx) return
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
    canvas.width = Math.round(size * dpr)
    canvas.height = Math.round(size * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, size, size)
    const w = Math.max(pattern.width, 1e-6)
    const h = Math.max(pattern.height, 1e-6)
    const k = size / (2 * Math.max(w, h))
    const css = (paint: Paint): string => colorOf(paint) ?? 'rgba(128,128,128,0.8)'
    for (const tx of [0, 1]) {
      for (const ty of [0, 1]) {
        for (const art of pattern.art) {
          const [a, b, c, d, e, f] = art.transform
          // the art's own transform, the tile's offset, then the chip's scale
          const m: [number, number, number, number, number, number] = [k * a, k * b, k * c, k * d, k * (e + tx * w), k * (f + ty * h)]
          const lines = flattenGeometry(art.geometry, 0.25, m)
          const path = new Path2D()
          for (const line of lines) {
            const pts = line.pts
            if (pts.length < 4) continue
            path.moveTo(pts[0], pts[1])
            for (let i = 2; i < pts.length; i += 2) path.lineTo(pts[i], pts[i + 1])
            if (line.closed) path.closePath()
          }
          for (const fill of visibleFills(art.appearance)) {
            ctx.fillStyle = css(fill.paint)
            ctx.fill(path, art.fillRule === 'evenodd' ? 'evenodd' : 'nonzero')
          }
          for (const stroke of visibleStrokes(art.appearance)) {
            ctx.strokeStyle = css(stroke.paint)
            ctx.lineWidth = Math.max(0.5, stroke.stroke.width * k)
            ctx.stroke(path)
          }
        }
      }
    }
  }, [pattern, colorOf, size])
  return <canvas ref={ref} aria-hidden className="block h-full w-full" style={{ width: '100%', height: '100%' }} />
}

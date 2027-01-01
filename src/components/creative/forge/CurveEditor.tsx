import { useEffect, useId, useRef, useState } from 'react'
import { monotoneCurve, normalizeCurve, type CurvePoint } from '@/lib/creative/modes/forge/raster/curve'

/**
 * A curve through points, edited by hand (28.5's pressure curve; 28.8's
 * Curves): the monotone interpolation the engine applies, drawn on a canvas,
 * with points to click in, drag and double-click away.
 *
 * Everything the pointer does has a keyboard and screen-reader way too — a
 * point picker and its input and output as numbers — so the curve is not a
 * mouse-only control.
 */

export interface CurveWords {
  input: string
  output: string
  point: (n: number) => string
  help: string
}

export interface CurveEditorProps {
  label: string
  points: readonly CurvePoint[]
  onChange: (points: CurvePoint[]) => void
  words: CurveWords
  /** What the numbers count to: 100 for a percentage, 255 for tone levels. */
  scale?: number
  /** The curve's colour; the theme's accent when absent. */
  color?: string
  /** A histogram to draw behind the curve (28.8), any length. */
  histogram?: ArrayLike<number> | null
  height?: number
}

const HIT = 9

export function CurveEditor({ label, points, onChange, words, scale = 100, color, histogram, height = 150 }: CurveEditorProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [selected, setSelected] = useState(0)
  const [width, setWidth] = useState(0)
  const drag = useRef<number | null>(null)
  const pts = normalizeCurve(points)
  const index = Math.min(selected, pts.length - 1)
  const id = useId()

  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const el = canvasRef.current
    const ctx = el?.getContext?.('2d')
    if (!el || !ctx || !width) return
    const dpr = window.devicePixelRatio || 1
    el.width = Math.round(width * dpr)
    el.height = Math.round(height * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const style = getComputedStyle(el)
    const ink = style.getPropertyValue('--ink').trim() || '#e8e8ea'
    const muted = style.getPropertyValue('--muted').trim() || '#8a8a90'
    const bord = style.getPropertyValue('--bord').trim() || '#3a3a3f'
    const accent = color ?? (style.getPropertyValue('--accent').trim() || '#0d99ff')
    ctx.clearRect(0, 0, width, height)
    const X = (x: number) => 0.5 + x * (width - 1)
    const Y = (y: number) => 0.5 + (1 - y) * (height - 1)
    if (histogram && histogram.length) {
      let max = 0
      for (let i = 0; i < histogram.length; i++) max = Math.max(max, histogram[i])
      if (max > 0) {
        ctx.fillStyle = muted
        ctx.globalAlpha = 0.25
        const bw = width / histogram.length
        for (let i = 0; i < histogram.length; i++) {
          const h = (histogram[i] / max) * (height - 2)
          ctx.fillRect(i * bw, height - h, Math.max(1, bw), h)
        }
        ctx.globalAlpha = 1
      }
    }
    ctx.strokeStyle = bord
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let q = 1; q < 4; q++) {
      ctx.moveTo(X(q / 4), 0)
      ctx.lineTo(X(q / 4), height)
      ctx.moveTo(0, Y(q / 4))
      ctx.lineTo(width, Y(q / 4))
    }
    ctx.stroke()
    ctx.strokeStyle = muted
    ctx.setLineDash([3, 3])
    ctx.beginPath()
    ctx.moveTo(X(0), Y(0))
    ctx.lineTo(X(1), Y(1))
    ctx.stroke()
    ctx.setLineDash([])
    const f = monotoneCurve(pts)
    ctx.strokeStyle = accent
    ctx.lineWidth = 2
    ctx.beginPath()
    for (let i = 0; i <= width; i++) {
      const x = i / width
      if (i === 0) ctx.moveTo(X(x), Y(f(x)))
      else ctx.lineTo(X(x), Y(f(x)))
    }
    ctx.stroke()
    pts.forEach((p, i) => {
      ctx.beginPath()
      ctx.arc(X(p.x), Y(p.y), i === index ? 5 : 4, 0, Math.PI * 2)
      ctx.fillStyle = i === index ? accent : ink
      ctx.fill()
      ctx.lineWidth = 1.5
      ctx.strokeStyle = i === index ? ink : accent
      ctx.stroke()
    })
  })

  const toCurve = (e: { clientX: number; clientY: number }): CurvePoint => {
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!rect) return { x: 0, y: 0 }
    return { x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)), y: Math.min(1, Math.max(0, 1 - (e.clientY - rect.top) / rect.height)) }
  }

  const hitAt = (e: { clientX: number; clientY: number }): number => {
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!rect) return -1
    let best = -1
    let bestD = HIT
    pts.forEach((p, i) => {
      const d = Math.hypot(p.x * rect.width - (e.clientX - rect.left), (1 - p.y) * rect.height - (e.clientY - rect.top))
      if (d <= bestD) {
        best = i
        bestD = d
      }
    })
    return best
  }

  /** Move point `i` to `to`, never past its neighbours, so the order of the points is the order of their inputs. */
  const moveTo = (i: number, to: CurvePoint) => {
    const next = pts.map((p) => ({ ...p }))
    const lo = i > 0 ? next[i - 1].x + 1 / scale : 0
    const hi = i < next.length - 1 ? next[i + 1].x - 1 / scale : 1
    next[i] = { x: Math.min(hi, Math.max(lo, to.x)), y: Math.min(1, Math.max(0, to.y)) }
    onChange(next)
  }

  const remove = (i: number) => {
    if (i <= 0 || i >= pts.length - 1 || pts.length <= 2) return
    onChange(pts.filter((_, k) => k !== i))
    setSelected(Math.max(0, i - 1))
  }

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // a pointer already gone: the drag still works without capture
    }
    const hit = hitAt(e)
    if (hit >= 0) {
      setSelected(hit)
      drag.current = hit
      return
    }
    const at = toCurve(e)
    const next = normalizeCurve([...pts, at])
    const i = next.findIndex((p) => Math.abs(p.x - at.x) < 1e-6)
    onChange(next)
    setSelected(Math.max(0, i))
    drag.current = Math.max(0, i)
  }

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (drag.current === null) return
    moveTo(drag.current, toCurve(e))
  }

  const onPointerUp = () => {
    drag.current = null
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = (e.shiftKey ? 10 : 1) / scale
    const p = pts[index]
    if (!p) return
    if (e.key === 'ArrowUp') moveTo(index, { x: p.x, y: p.y + step })
    else if (e.key === 'ArrowDown') moveTo(index, { x: p.x, y: p.y - step })
    else if (e.key === 'ArrowLeft') moveTo(index, { x: p.x - step, y: p.y })
    else if (e.key === 'ArrowRight') moveTo(index, { x: p.x + step, y: p.y })
    else if (e.key === 'Delete' || e.key === 'Backspace') remove(index)
    else if (e.key === 'PageDown') setSelected(Math.min(pts.length - 1, index + 1))
    else if (e.key === 'PageUp') setSelected(Math.max(0, index - 1))
    else return
    e.preventDefault()
  }

  const p = pts[index]
  const FIELD = 'h-7 w-full min-w-0 rounded-md border border-bord bg-panel2 px-1.5 text-[12px] text-ink tabular-nums outline-none focus:border-accent'
  return (
    <div className="flex flex-col gap-1.5" role="group" aria-label={label}>
      <canvas
        ref={canvasRef}
        tabIndex={0}
        aria-label={label}
        aria-describedby={id}
        className="w-full cursor-crosshair touch-none rounded-md border border-bord bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        style={{ height }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={(e) => remove(hitAt(e))}
        onKeyDown={onKeyDown}
      />
      <p id={id} className="sr-only">
        {words.help}
      </p>
      {p && (
        <div className="grid grid-cols-3 gap-2 text-[10px] text-muted">
          <select aria-label={label} value={index} onChange={(e) => setSelected(Number(e.target.value))} className={FIELD}>
            {pts.map((_, i) => (
              <option key={i} value={i} className="bg-panel text-ink">
                {words.point(i + 1)}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-1">
            <span className="sr-only">{words.input}</span>
            <input aria-label={words.input} type="number" min={0} max={scale} value={Math.round(p.x * scale)} onChange={(e) => moveTo(index, { x: Number(e.target.value) / scale, y: p.y })} className={FIELD} />
          </label>
          <label className="flex items-center gap-1">
            <span className="sr-only">{words.output}</span>
            <input aria-label={words.output} type="number" min={0} max={scale} value={Math.round(p.y * scale)} onChange={(e) => moveTo(index, { x: p.x, y: Number(e.target.value) / scale })} className={FIELD} />
          </label>
        </div>
      )}
    </div>
  )
}

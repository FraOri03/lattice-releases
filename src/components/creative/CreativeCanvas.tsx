import { useCallback, useEffect, useRef } from 'react'
import { useI18n } from '@/lib/i18n'
import { cursorCss, cursorFor } from '@/lib/creative/tools/cursors'
import { cursorChannel } from '@/lib/creative/shell/statusBar'
import {
  pan,
  resize,
  toDocument,
  viewMatrix,
  zoomTo,
  type Viewport,
} from '@/lib/creative/shell/viewport'
import type { Rect } from '@/lib/creative/object/bounds'
import { useCanvasWheel } from './useCanvasWheel'

/**
 * The shared canvas surface (25.2, 25.7).
 *
 * Pan, zoom, fit and the screen/document coordinate contract come from
 * `lib/creative/shell/viewport.ts` and are the *same arithmetic* for both
 * surface kinds. That is the acceptance criterion — "pan/zoom/fit works
 * identically for a DOM-backed and a non-DOM-backed surface, proven by two
 * stub modes" — met by there being only one implementation to be identical to.
 *
 * ## Two surfaces, one viewport
 *
 * `dom` renders its content as elements under one CSS transform.
 * `immediate` hands the same matrix to a draw callback against a real 2-D
 * context. Neither knows anything the other does not, and the viewport never
 * learns which it is driving — which is what keeps it usable by a GPU renderer
 * that has no element tree at all (25.7).
 *
 * ## The pointer readout does not go through React
 *
 * `cursorChannel.publish` writes straight to the status bar's text node. A
 * pointer move that re-rendered this component would re-render the canvas,
 * which is the trap #212 names and the one thing on this surface with a 16ms
 * budget to lose.
 */

export interface CanvasContent {
  /** Draw into a 2-D context already transformed into document space. */
  draw?(ctx: CanvasRenderingContext2D, viewport: Viewport): void
  /** Elements positioned in document space, for the DOM-backed surface. */
  dom?: React.ReactNode
  /** Document-space extent, for fit and for the scrollable area. */
  bounds: Rect
}

export function CreativeCanvas({
  surface,
  viewport,
  onViewport,
  activeTool,
  content,
  unitScale = 1,
  onPointer,
}: {
  surface: 'dom' | 'immediate'
  viewport: Viewport
  onViewport: (next: Viewport) => void
  activeTool: string
  content: CanvasContent
  /** Document units per readout unit, for the status-bar metrics. */
  unitScale?: number
  onPointer?: (event: React.PointerEvent, documentPoint: { x: number; y: number }) => void
}) {
  const t = useI18n()
  const hostRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const spaceHeld = useRef(false)
  const panning = useRef<{ x: number; y: number } | null>(null)

  // keep the viewport's idea of the surface size honest, so `fit` and
  // `visibleRect` are computed against the box that is actually on screen
  useEffect(() => {
    const host = hostRef.current
    if (!host || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      if (width !== viewport.width || height !== viewport.height) {
        onViewport(resize(viewport, width, height))
      }
    })
    observer.observe(host)
    return () => observer.disconnect()
  }, [viewport, onViewport])

  // hold space for the Hand, from any tool — registered as a shared shortcut
  // in 25.3 and implemented once, here, for every environment
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space') spaceHeld.current = true
    }
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') spaceHeld.current = false
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [])

  const redraw = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas || surface !== 'immediate') return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.max(1, Math.round(viewport.width * dpr))
    canvas.height = Math.max(1, Math.round(viewport.height * dpr))
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, viewport.width, viewport.height)
    const m = viewMatrix(viewport)
    ctx.save()
    ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5])
    content.draw?.(ctx, viewport)
    ctx.restore()
  }, [content, surface, viewport])

  useEffect(redraw, [redraw])

  // the wheel is the canvas's, never the page's (26.15)
  useCanvasWheel(hostRef, (w) => {
    if (w.zoom) {
      onViewport(zoomTo(viewport, viewport.scale * Math.exp(-w.dy / 300), { x: w.x, y: w.y }))
      return
    }
    onViewport(pan(viewport, -w.dx, -w.dy))
  })

  const documentPointOf = (event: React.PointerEvent) => {
    const host = hostRef.current
    if (!host) return { x: 0, y: 0 }
    const rect = host.getBoundingClientRect()
    return toDocument(viewport, { x: event.clientX - rect.left, y: event.clientY - rect.top })
  }

  const handDown = activeTool === 'hand' || spaceHeld.current

  return (
    <div
      ref={hostRef}
      tabIndex={0}
      role="application"
      aria-label={t.creative.shell.canvas}
      className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-bg focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      style={{ cursor: cursorFor(handDown ? 'hand' : activeTool) ? cursorCss(cursorFor(handDown ? 'hand' : activeTool)!) : 'default' }}
      onPointerDown={(event) => {
        if (handDown) {
          panning.current = { x: event.clientX, y: event.clientY }
          event.currentTarget.setPointerCapture(event.pointerId)
          return
        }
        onPointer?.(event, documentPointOf(event))
      }}
      onPointerMove={(event) => {
        if (panning.current) {
          onViewport(
            pan(viewport, event.clientX - panning.current.x, event.clientY - panning.current.y),
          )
          panning.current = { x: event.clientX, y: event.clientY }
          return
        }
        const point = documentPointOf(event)
        cursorChannel.publish({
          x: point.x * unitScale,
          y: point.y * unitScale,
          width: content.bounds.width * unitScale,
          height: content.bounds.height * unitScale,
          angle: 0,
          unitKey: 'creative.status.cursor',
        })
        onPointer?.(event, point)
      }}
      onPointerUp={(event) => {
        panning.current = null
        if (!handDown) onPointer?.(event, documentPointOf(event))
      }}
      onPointerLeave={() => cursorChannel.publish(null)}
    >
      {surface === 'immediate' ? (
        <canvas
          ref={canvasRef}
          aria-hidden
          style={{ width: viewport.width, height: viewport.height }}
        />
      ) : (
        <div
          className="absolute top-0 left-0 origin-top-left"
          style={{ transform: matrixCss(viewport) }}
        >
          {content.dom}
        </div>
      )}
    </div>
  )
}

/** The same matrix the immediate surface hands to a context, as CSS. */
function matrixCss(viewport: Viewport): string {
  const m = viewMatrix(viewport)
  return `matrix(${m[0]}, ${m[1]}, ${m[2]}, ${m[3]}, ${m[4]}, ${m[5]})`
}

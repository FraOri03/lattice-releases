import { useEffect, useRef, type RefObject } from 'react'

/**
 * The wheel over a creative canvas belongs to the canvas (26.15).
 *
 * React attaches `onWheel` as a passive listener, so a handler there cannot
 * stop what the browser does with the same event: Ctrl+wheel — and a
 * trackpad's pinch, which arrives as one — zoomed the drawing *and* the whole
 * page, every panel growing with it. A native listener that is not passive
 * takes the event first and keeps it.
 *
 * Deltas arrive in pixels, lines or pages depending on the device and the
 * browser; they are handed on in pixels.
 */
export interface CanvasWheel {
  /** The pointer, in the element's own pixels. */
  x: number
  y: number
  dx: number
  dy: number
  /** Ctrl, or ⌘ on a Mac: the zoom modifier — and what a pinch carries. */
  zoom: boolean
  alt: boolean
  shift: boolean
}

/** One line of a line-mode wheel, in pixels. */
const LINE = 16

export function canvasWheelOf(event: WheelEvent, element: HTMLElement): CanvasWheel {
  const rect = element.getBoundingClientRect()
  const unit = event.deltaMode === 1 ? LINE : event.deltaMode === 2 ? rect.height || 800 : 1
  return {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
    dx: event.deltaX * unit,
    dy: event.deltaY * unit,
    zoom: event.ctrlKey || event.metaKey,
    alt: event.altKey,
    shift: event.shiftKey,
  }
}

export function useCanvasWheel(ref: RefObject<HTMLElement | null>, onWheel: (wheel: CanvasWheel) => void): void {
  const latest = useRef(onWheel)
  latest.current = onWheel
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const listener = (event: WheelEvent) => {
      // the canvas pans and zooms itself: nothing of the page scrolls or zooms under it
      event.preventDefault()
      latest.current(canvasWheelOf(event, element))
    }
    element.addEventListener('wheel', listener, { passive: false })
    return () => element.removeEventListener('wheel', listener)
  }, [ref])
}

/**
 * Ctrl+wheel anywhere in a creative environment is never the page's zoom
 * (26.15): over the canvas it zooms the drawing, over a panel it does nothing,
 * and the interface stays the size it is. A plain wheel still scrolls a panel.
 */
export function useNoPageZoom(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const keep = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) event.preventDefault()
    }
    element.addEventListener('wheel', keep, { passive: false })
    return () => element.removeEventListener('wheel', keep)
  }, [ref])
}

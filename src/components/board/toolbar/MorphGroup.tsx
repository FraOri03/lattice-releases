import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

/**
 * The tools of the mode in force, which change when the mode does — and
 * change *in place*: the group's width runs from the old tools' to the new
 * ones' while the new tools come in, so the bar grows and shortens around its
 * fixed ends instead of jumping (the frames' bar is 608, 712, 728 and 792 px
 * wide, one component).
 *
 * It measures what it holds, so no width is written down here. The first
 * render takes its width and draws no entrance; a change of `mode` does. It
 * clips only while the width is moving — a menu opened from a tool in it must
 * not be cut off — and `data-motion="reduce"` (and the OS setting) turns the
 * movement into a change of content, which is what the stylesheet does for
 * every transition in the app.
 */
export function MorphGroup({ mode, order, children }: { mode: string; order: number; children: ReactNode }) {
  const inner = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState<number>()
  const [moving, setMoving] = useState(false)
  const seen = useRef({ mode, order })
  const changed = seen.current.mode !== mode
  const direction = order >= seen.current.order ? 1 : -1

  useLayoutEffect(() => {
    const el = inner.current
    if (!el) return
    const measure = () => setWidth(el.offsetWidth)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [mode])

  useEffect(() => {
    if (seen.current.mode === mode) return
    seen.current = { mode, order }
    setMoving(true)
    const timer = window.setTimeout(() => setMoving(false), 260)
    return () => window.clearTimeout(timer)
  }, [mode, order])

  return (
    <div className="toolbar-morph flex-none" data-moving={moving || undefined} style={{ width }}>
      <div
        key={mode}
        ref={inner}
        className={`flex w-max items-center gap-2 ${changed || moving ? 'toolbar-morph__in' : ''}`}
        style={{ ['--morph-dx' as string]: `${direction * 8}px` }}
      >
        {children}
      </div>
    </div>
  )
}

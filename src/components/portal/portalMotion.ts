import { useEffect, useState } from 'react'

/**
 * The two questions the landing page asks about its own window.
 *
 * Both are written so the page is complete without an answer: a browser with no
 * `matchMedia` counts as not asking for less motion, and `useScrolled` returns
 * `false` when there is no scroller yet.
 */

/** Whether this visitor asked for less motion, in the OS or in the app. */
export function motionIsReduced(): boolean {
  if (typeof window === 'undefined') return false
  if (document.documentElement.dataset.motion === 'reduce') return true
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
}

/**
 * Whether the page has been scrolled past `after` pixels.
 *
 * The portal scrolls *inside* its own element rather than the document —
 * `body` is `overflow: hidden` for the whole app — so this listens to the
 * element it is given, and falls back to the window for any caller that is
 * mounted somewhere the app is not.
 */
export function useScrolled(scroller: { current: HTMLElement | null }, after = 8): boolean {
  const [scrolled, setScrolled] = useState(false)

  useEffect(() => {
    const node = scroller.current
    const target: HTMLElement | Window = node ?? window
    const read = () => (node ? node.scrollTop : window.scrollY)
    const onScroll = () => setScrolled(read() > after)
    onScroll()
    target.addEventListener('scroll', onScroll, { passive: true })
    return () => target.removeEventListener('scroll', onScroll)
  }, [scroller, after])

  return scrolled
}

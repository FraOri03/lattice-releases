import { useEffect, useRef, type RefObject } from 'react'
import { topLayer } from './dismissLayer'

/**
 * Keep Tab inside a modal surface, and give focus back when it closes.
 *
 * Lattice had no such thing before 24.1. Every dialog in the app relied on
 * the browser's own tab order, which walks straight out of a `position:
 * fixed` panel and into the page behind it — so a keyboard user could reach
 * the New project button, the project cards and the navigation *while the
 * modal was open*, act on them, and never find their way back. That is worse
 * than a missing dialog: the surface underneath is inert to the mouse, and
 * fully live to the keyboard.
 *
 * Two halves, and the second is the one that gets forgotten:
 *
 * - **Tab wraps** at either end of the surface's own focusables.
 * - **Focus returns** to whatever had it when the trap engaged. Captured on
 *   open rather than passed in, because the caller usually cannot name the
 *   element — the trigger may be a menu item that has already unmounted.
 *
 * `useFocusTrap` leaves Escape alone. Dismissal belongs to
 * [`useDismissLayer`](./dismissLayer.ts) for transient surfaces and to each
 * modal's own cancel path, and a second Escape handler on the same key is how
 * one press closes two things. A modal with no cancel path of its own asks for
 * both halves with `useModal`, below.
 *
 * Modals nest — a confirmation over Share, Drive over Settings — so the traps
 * that are open are a stack and only the last one acts. Without it the lower
 * one sees focus "outside" itself and pulls Tab out of the dialog on top.
 */

/** Open modal surfaces, oldest first. */
const traps: HTMLElement[] = []

/** What the page falls back to when the control that opened a modal is gone. */
const FALLBACKS = ['#workspace-main', 'main', '[role="main"]']

/**
 * Where focus goes when a modal closes.
 *
 * The control that opened it, when it is still there. A row of a menu usually
 * is not — the menu closed as the modal opened — so the menu's own trigger is
 * asked next, and the trigger of the menu that one was in: `anchors` is
 * remembered while it can still be named. Failing all of them, the page's main
 * region: on `<body>` the next Tab starts from the top of the
 * document, which to somebody on a keyboard is being thrown out of the room.
 */
export function returnFocus(previous: Element | null, anchors: readonly Element[] = []): void {
  // under a modal the page is out of reach: the modal is as far as focus may go
  const modal = traps[traps.length - 1]
  const usable = (el: Element | null | undefined): el is HTMLElement =>
    el instanceof HTMLElement && el.isConnected && el !== document.body
  for (const el of [previous, ...anchors]) {
    if (!usable(el)) continue
    el.focus()
    if (document.activeElement === el) return
  }
  const regions = modal?.isConnected ? [modal] : FALLBACKS.map((s) => document.querySelector<HTMLElement>(s))
  for (const main of regions) {
    if (!main) continue
    if (!main.hasAttribute('tabindex')) main.tabIndex = -1
    main.focus({ preventScroll: true })
    return
  }
}

/** The triggers of the popovers `el` is in, innermost first (`AnchoredPopover` names both ends). */
export function anchorsOf(el: Element | null): Element[] {
  const id = el?.closest('[data-popover]')?.getAttribute('data-popover')
  const trigger = id ? document.querySelector(`[data-popover-anchor="${id}"]`) : null
  return trigger ? [trigger, ...anchorsOf(trigger)] : []
}

/** In a `<details>` that is closed, and not its summary: there, and out of reach. */
function folded(el: HTMLElement): boolean {
  const box = el.closest('details:not([open])')
  return !!box && !(el.tagName === 'SUMMARY' && el.parentElement === box)
}

/** Everything focusable, in document order, minus what is hidden or inert. */
export function focusables(root: HTMLElement): HTMLElement[] {
  const selector = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    'summary',
    'iframe',
    '[tabindex]:not([tabindex="-1"])',
  ].join(',')
  return [...root.querySelectorAll<HTMLElement>(selector)].filter(
    (el) => el.getAttribute('aria-hidden') !== 'true' && el.tabIndex !== -1 && !folded(el),
  )
}

export function useFocusTrap({
  open,
  surface,
  /**
   * What to focus when the trap engages. Defaults to the first focusable,
   * which is right for a form and wrong for a confirmation — hence the hook.
   */
  initial,
}: {
  open: boolean
  surface: RefObject<HTMLElement | null>
  initial?: RefObject<HTMLElement | null>
}): void {
  useEffect(() => {
    const root = surface.current
    if (!open || !root) return
    const previous = document.activeElement
    const anchors = anchorsOf(previous)
    traps.push(root)
    const isTop = () => traps[traps.length - 1] === root

    // deferred a tick: on the opening render the panel is in the document but
    // its children's refs are only just attached, and an autofocus target that
    // does not exist yet silently becomes "the first button"
    const t = window.setTimeout(() => {
      const target = initial?.current ?? focusables(root)[0]
      target?.focus()
    }, 0)

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !isTop()) return
      const stops = focusables(root)
      if (!stops.length) return
      const first = stops[0]
      const last = stops[stops.length - 1]
      const active = document.activeElement
      // wrapping is only correct while focus is inside; a stray focus outside
      // (a browser find bar, an extension) is pulled back to the near end
      if (e.shiftKey && (active === first || !root.contains(active))) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (active === last || !root.contains(active))) {
        e.preventDefault()
        first.focus()
      }
    }

    window.addEventListener('keydown', onKey, true)
    return () => {
      window.clearTimeout(t)
      window.removeEventListener('keydown', onKey, true)
      traps.splice(traps.indexOf(root), 1)
      returnFocus(previous, anchors)
    }
  }, [open, surface, initial])
}

/**
 * A modal, whole: the trap, and Escape to leave.
 *
 * Escape is listened for on the window, in the capture phase, because "Esc
 * closes it" has to hold wherever focus is — a handler on the panel's own field
 * stops working the moment focus is anywhere else, which is the one moment
 * somebody needs it. It acts for the topmost modal only, and swallows the key:
 * one press closes one thing — so a menu opened from the modal, which is a
 * dismissal layer of its own, still gets the first one. Ctrl+K is swallowed
 * too, because the palette would open *behind* the dialog; the palette itself
 * passes `onPaletteKey`, for which the same key is the way out.
 */
export function useModal({
  open,
  surface,
  initial,
  onClose,
  onPaletteKey,
}: {
  open: boolean
  surface: RefObject<HTMLElement | null>
  initial?: RefObject<HTMLElement | null>
  onClose: () => void
  onPaletteKey?: () => void
}): void {
  useFocusTrap({ open, surface, initial })
  const latest = useRef({ onClose, onPaletteKey })
  latest.current = { onClose, onPaletteKey }
  useEffect(() => {
    const root = surface.current
    if (!open || !root) return
    // a layer already open is underneath: only one opened since is on top
    const beneath = topLayer()
    const onKey = (e: KeyboardEvent) => {
      if (traps[traps.length - 1] !== root) return
      const layer = topLayer()
      const palette = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k'
      if (e.key !== 'Escape' && !palette) return
      if (!palette && layer && layer !== beneath) return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (!palette) latest.current.onClose()
      else latest.current.onPaletteKey?.()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, surface])
}

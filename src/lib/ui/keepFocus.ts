import { returnFocus } from './focusTrap'

/**
 * Focus for a control whose press moves or removes the thing it sits on.
 *
 * Starring a project takes its card out of one list and draws it in another:
 * the button that was pressed is gone, and with it the place somebody on the
 * keyboard had in the page. So the same button is found where the card went;
 * when nothing carries it any more, the one that took its place in the list is.
 *
 * `scroll` is for a key press only: a pointer is still where it clicked, and
 * the page must not jump from under it.
 */
export const MOVES_ATTR = 'data-moves'

export function keepFocus(pressed: HTMLElement, scroll: boolean): void {
  const key = pressed.getAttribute(MOVES_ATTR)
  const list = pressed.closest('ul, [role="list"]')
  const inList = () => [...(list?.querySelectorAll<HTMLElement>(`[${MOVES_ATTR}]`) ?? [])]
  const at = inList().indexOf(pressed)
  requestAnimationFrame(() => {
    const now = document.activeElement
    if (pressed.isConnected || (now && now !== document.body)) return
    const moved = [...document.querySelectorAll<HTMLElement>(`[${MOVES_ATTR}]`)].find((el) => el.getAttribute(MOVES_ATTR) === key)
    const rest = list?.isConnected ? inList() : []
    const next = moved ?? rest[Math.min(at, rest.length - 1)]
    if (next) next.focus({ preventScroll: !scroll })
    else returnFocus(null)
  })
}

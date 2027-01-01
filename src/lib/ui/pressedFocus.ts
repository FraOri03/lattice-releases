import { focusables, returnFocus } from './focusTrap'
import { MOVES_ATTR } from './keepFocus'

/** When the control is looked for again: at once, and after the animations and the files a press may wait for. */
const CHECKS = [0, 120, 400, 1000, 2500]

/** The nearest control that can be used beside one that no longer can: after it, else before it. */
function beside(el: HTMLElement): HTMLElement | null {
  for (let box = el.parentElement; box && box !== document.body; box = box.parentElement) {
    const near = focusables(box)
    const after = near.find((c) => el.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING)
    if (after ?? near.length) return after ?? near[near.length - 1]
  }
  return null
}

/**
 * Focus for every control of the app that goes away when it is pressed; `keepFocus`
 * is the same for a row that moves. Fetched after the first load.
 *
 * A close button takes its panel with it, "Hide" its notice, a project's card
 * the whole of Home. The browser then puts focus on `<body>`, and the next Tab
 * starts from the top of the document: somebody on the keyboard has lost their
 * place, and nothing on screen says so. So whatever was pressed is looked for
 * again, and when it is gone and nothing else has taken focus, focus goes to
 * the control that says it took its place (`data-moves`), or to the page's main
 * region — or to the modal, when one is open.
 *
 * A control that is switched off by its own press ("Exporting…", a mask that is
 * there now) loses focus the same way. It has it back when it can be used
 * again; one that stays off gives it to the control beside it.
 *
 * It stands aside the moment the person does anything else.
 */
export function keepPressedFocus(): () => void {
  let timers: number[] = []
  const stop = () => {
    timers.forEach((t) => window.clearTimeout(t))
    timers = []
  }
  const onClick = (e: MouseEvent) => {
    stop()
    const pressed = document.activeElement
    if (!(pressed instanceof HTMLElement) || !(e.target instanceof Node) || !pressed.contains(e.target)) return
    if (pressed === document.body) return
    const key = pressed.getAttribute(MOVES_ATTR)
    let wasOff = false
    const look = (last: boolean) => {
      if (pressed.isConnected) {
        const off = pressed.matches(':disabled')
        wasOff ||= off
        if (!wasOff || (off && !last)) return
        // Chromium leaves it on <body>; an engine that keeps it on the dead control is the same loss
        if (document.activeElement !== document.body && document.activeElement !== pressed) return stop()
        return (off ? beside(pressed) : pressed)?.focus()
      }
      const now = document.activeElement
      if (now && now !== document.body) return stop()
      const next = key && document.querySelector<HTMLElement>(`[${MOVES_ATTR}="${CSS.escape(key)}"]`)
      // the screen that follows may still be on its way: then the next look finds it
      returnFocus(next || null)
    }
    timers = CHECKS.map((ms, i) => window.setTimeout(() => look(i === CHECKS.length - 1), ms))
  }
  window.addEventListener('click', onClick, true)
  window.addEventListener('keydown', stop, true)
  window.addEventListener('pointerdown', stop, true)
  return () => {
    stop()
    window.removeEventListener('click', onClick, true)
    window.removeEventListener('keydown', stop, true)
    window.removeEventListener('pointerdown', stop, true)
  }
}

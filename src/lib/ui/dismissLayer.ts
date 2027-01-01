import { useEffect, useRef, type RefObject } from 'react'

/**
 * One dismissal contract for every transient surface: outside pointer, Escape,
 * topmost layer only.
 *
 * Before this there were five copies of the same twelve lines — the anchored
 * popovers, the call's device menu, the project switcher, the sheet's
 * find-and-replace, the toolbar overflow — plus two panels that faked it with
 * a full-screen `<div>` and two that simply had no way out but their own ×.
 * Copies drift: each one decided on its own whether the trigger counted as
 * "inside", whether Escape closed it, and what happened when another panel
 * opened on top. This is the single answer, and everything transient uses it.
 *
 * ## Why a shared stack rather than a `contains()` check
 *
 * These surfaces nest. Below the `full` viewport tier the top bar folds its
 * status cluster into the "···" menu, so the notification bell renders inside
 * the overflow popover — and both are portalled to `<body>`, where they are
 * siblings rather than ancestor and descendant. A plain `contains()` call
 * says a click in the bell's panel is "outside" the overflow menu, which
 * closes the overflow, unmounts the bell and takes with it the panel the user
 * just clicked.
 *
 * A module-level stack fixes that, and gives the conventional nested-menu
 * behaviour for free: one outside click, or one Escape, peels one layer. It is
 * shared across components on purpose — a sheet menu opened inside a portalled
 * popover has to be on the same stack as the popover, or the two argue about
 * which of them the click belonged to.
 */

/** A node, a ref to one, or nothing yet. */
export type DismissNode = HTMLElement | null | undefined | RefObject<HTMLElement | null>

function resolveNode(x: DismissNode): HTMLElement | null {
  if (!x) return null
  return 'current' in x ? x.current : x
}

/** Open surfaces, oldest first. Only the last one reacts. */
const layers: HTMLElement[] = []

/** The surface that would take the next Escape, for a modal deciding whether the key is its own. */
export const topLayer = (): HTMLElement | null => layers[layers.length - 1] ?? null

export function useDismissLayer({
  open,
  onDismiss,
  surface,
  also,
}: {
  open: boolean
  /** Called once, for the topmost layer only. */
  onDismiss: () => void
  /**
   * The layer itself. For a portalled panel this is the panel; for an inline
   * menu it is usually the wrapper that holds both the trigger and the menu,
   * which is what makes the trigger count as inside without listing it.
   */
  surface: DismissNode
  /**
   * Anything else that counts as inside — typically a trigger that lives
   * outside the surface. Excluding it matters: without it the pointer-down
   * closes the panel and the click that follows re-opens it, so the control
   * that opened the panel can never shut it.
   */
  also?: readonly DismissNode[]
}): void {
  const el = resolveNode(surface)

  /*
   * Read through a ref rather than through the effect's dependencies.
   *
   * `onDismiss` is an inline arrow at most call sites, so a new identity
   * arrives on every render of the parent — and re-running the effect would
   * pop this layer off the stack and push it back on, quietly promoting it to
   * topmost. A panel opened ABOVE this one would then lose the next Escape to
   * the panel underneath it. The stack must only change when this surface
   * actually opens or closes.
   */
  const latest = useRef({ onDismiss, also, surface })
  latest.current = { onDismiss, also, surface }

  useEffect(() => {
    /*
     * Resolved again here, because `el` is read during render and a ref is
     * still empty then.
     *
     * It does not matter for a surface that opens later — its wrapper was
     * mounted several renders ago — but a panel mounted already open (the
     * presentation pickers) has `ref.current === null` on its only render,
     * and a hook that trusted the render-time value would silently never
     * register it. By the time an effect runs the node is attached, so this
     * is where the ref is finally readable. Panels that hand over an element
     * from state still re-register through `el` in the dependencies.
     */
    const node = el ?? resolveNode(latest.current.surface)
    if (!open || !node) return
    const layer = node

    layers.push(layer)
    const isTop = () => layers[layers.length - 1] === layer
    const inside = (target: Node) =>
      layer.contains(target) || !!latest.current.also?.some((n) => resolveNode(n)?.contains(target))

    // `mousedown`, not `click`: a surface must be gone before whatever is
    // underneath it acts on the same gesture, and a click that starts inside
    // and drifts out (a text selection) is not a dismissal.
    const onDown = (e: MouseEvent) => {
      if (!isTop() || inside(e.target as Node)) return
      latest.current.onDismiss()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTop()) latest.current.onDismiss()
    }

    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      const i = layers.indexOf(layer)
      if (i !== -1) layers.splice(i, 1)
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, el])
}

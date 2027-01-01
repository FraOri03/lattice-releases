import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useDismissLayer } from '@/lib/ui/dismissLayer'

/**
 * A popover anchored to a trigger, rendered into `document.body`.
 *
 * The portal is the whole point, and it exists because of one line in
 * TopBar: the bar carries `overflow-x-auto` as a safety net so a bar that
 * outgrows its box scrolls instead of pushing the document sideways. CSS
 * does not let that stay one-dimensional — with either axis set to
 * something other than `visible`, a computed `visible` on the OTHER axis
 * becomes `auto`. So the bar is also a *vertical* scroll container, 43 px
 * tall, and every `absolute` panel anchored inside it was being clipped to
 * a ~1 px sliver: the markup was there, the state was right, nothing was on
 * screen. That is what "the notification overlay doesn't work" was.
 *
 * Fixing the symptom by deleting `overflow-x-auto` would put the bar's
 * overflow bug back. So the panels leave the bar instead: `position: fixed`
 * in a body portal is clipped by no ancestor's overflow, and the position
 * is measured from the trigger rather than inherited from it.
 *
 * Defaults to z-50 — above page content, deliberately BELOW the modal tiers
 * (settings 60, dialogs 70, confirm 80, toasts 90), which is the ordering
 * it had while it was still nested in the bar. A popover opened from INSIDE
 * one of those surfaces has to say so with `tier`, because that default puts
 * it behind its own host: portalled to `<body>` at z-50, under a settings
 * screen at z-60 with an opaque background, the panel is in the document,
 * correctly positioned, and invisible.
 *
 * A context menu opened at the pointer is the third arrangement (36.17):
 * placed whole, as a desktop places one, rather than cut to fit the room on
 * one side of the point.
 *
 * Dismissal — outside pointer, Escape, topmost layer only — belongs to
 * [`useDismissLayer`](../../lib/ui/dismissLayer.ts), which every other
 * transient surface in the app now shares. The stack it keeps is what lets
 * these popovers nest: below the `full` tier the notification bell renders
 * inside the "···" menu, and portalled they are siblings under `<body>`
 * rather than ancestor and descendant.
 */

/** Breathing room from the trigger, and from the viewport edges. */
const GAP = 6
const GUTTER = 8
/**
 * Below this much room under the trigger the panel flips above it instead.
 *
 * A number rather than "does it fit", because the panel scrolls internally
 * and therefore always "fits" — it would just fit in 40px, which is a
 * scrollbar with a hint of content behind it. Triggers near the bottom of
 * the screen (the dashboard's status bars) are the reason this exists; the
 * top bar's are nowhere near it and never flip.
 */
const MIN_ROOM = 180

/**
 * Where the panel sits in the app's stacking ladder.
 *
 * `page` is the ordering the top bar's popovers have always had. Anything
 * opened from within a modal surface needs `above-modal`, which clears
 * settings (60), dialogs (70) and confirms (80) while staying under toasts
 * (90) — a toast has to remain readable over whatever is on screen.
 */
const TIER = {
  page: 'z-50',
  'above-modal': 'z-[85]',
} as const

export type PopoverTier = keyof typeof TIER

type Side = 'below' | 'above' | 'right' | 'left'

/**
 * Where the panel goes relative to its anchor.
 *
 * `anchor` is the original behaviour: under the trigger, flipping above it
 * when the room below runs out. `side` is what a submenu needs — beside the
 * row that opened it, flipping to the other side rather than covering the
 * menu it came from. One component rather than two, because the portal, the
 * clipping escape, the dismissal and the measure-before-paint dance are the
 * same problem in both, and a second copy of them is how the app ends up
 * with two panels that disagree about what Escape does.
 *
 * `point` is a context menu's (36.17): the anchor is where the pointer was,
 * and the menu is placed whole — see `measurePoint`.
 */
export type Placement = 'anchor' | 'side' | 'point'

export interface Position {
  side: Side
  /** Whichever edge the panel is pinned by, so it grows away from the anchor. */
  top?: number
  bottom?: number
  /** Exactly one of these is set: `left` for start-aligned and side panels. */
  right?: number
  left?: number
  maxHeight: number
  /** Centre of the trigger, as a distance from the panel's own right edge. */
  arrowRight: number
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi)

/**
 * How the panel lines up with its anchor horizontally.
 *
 * `end` and `center` are the top bar's; `start` is the menus', where the
 * panel opens rightwards from the point that was clicked.
 */
export type Align = 'end' | 'center' | 'start'

/**
 * A panel beside its anchor rather than under it — the submenu case.
 *
 * Two rules, both of them about not covering what you came from: it opens to
 * the right and flips left only when the right genuinely has no room, and it
 * is top-aligned with the row rather than centred on it, because a submenu
 * whose first item is not level with its parent reads as a different list.
 *
 * `height` is the panel's own, measured; 0 before the first measurement,
 * which simply means the clamp has nothing to pull against yet and the panel
 * sits at the anchor's top — where it belongs anyway.
 */
export function measureSide(r: DOMRect, width: number, height: number): Position {
  const roomRight = window.innerWidth - r.right - GAP - GUTTER
  const flip = roomRight < width && r.left - GAP - GUTTER > roomRight
  const top = clamp(r.top, GUTTER, Math.max(GUTTER, window.innerHeight - GUTTER - height))
  return {
    side: flip ? 'left' : 'right',
    top,
    ...(flip
      ? // on a phone neither side has room: over its menu, rather than off the screen
        { right: clamp(window.innerWidth - r.left + GAP, GUTTER, Math.max(GUTTER, window.innerWidth - width - GUTTER)) }
      : { left: clamp(r.right + GAP, GUTTER, Math.max(GUTTER, window.innerWidth - width - GUTTER)) }),
    maxHeight: Math.max(120, window.innerHeight - top - GUTTER),
    arrowRight: 12,
  }
}

/** Between the pointer's hot spot and the menu's corner: the cursor never covers the first row's edge. */
const POINT_GAP = 2

/**
 * A menu at the point the pointer was (36.17), placed as a desktop places
 * one: below and to the right of the point; above it when only above has
 * room for all of it; else shifted up until it fits. Leftwards from the
 * point when the right has no room. It scrolls only when the window itself
 * is shorter than the menu.
 *
 * The anchor rule above — flip when less than `MIN_ROOM` is below, scroll
 * inside whatever is left — is right for a panel hanging from a button,
 * which must not cover it. A menu at a point covers nothing it came from,
 * and cutting one to 120 px of scrollbar is what made the workspace menu
 * unusable: anchored (wrongly) to the whole shell, it got the floor height
 * and began above the window.
 */
export function measurePoint(r: DOMRect, width: number, height: number): Position {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const h = Math.min(height, Math.max(0, vh - 2 * GUTTER))
  let side: Side = 'below'
  let top: number
  if (r.bottom + POINT_GAP + h <= vh - GUTTER) {
    top = r.bottom + POINT_GAP
  } else if (r.top - POINT_GAP - h >= GUTTER) {
    side = 'above'
    top = r.top - POINT_GAP - h
  } else {
    top = Math.max(GUTTER, vh - GUTTER - h)
  }
  let left: number
  if (r.right + POINT_GAP + width <= vw - GUTTER) left = r.right + POINT_GAP
  else if (r.left - POINT_GAP - width >= GUTTER) left = r.left - POINT_GAP - width
  else left = Math.max(GUTTER, vw - GUTTER - width)
  return { side, top, left, maxHeight: Math.max(0, vh - GUTTER - top), arrowRight: 12 }
}

/**
 * Where the panel goes, given the trigger's rect and the panel's own width.
 *
 * Exported so the geometry can be asserted without a layout engine: jsdom has
 * none, and the two questions worth pinning — does a trigger near the bottom
 * flip the panel upward, and does the arrow end up pointing at the trigger —
 * are arithmetic, not rendering.
 */
export function measure(
  anchor: HTMLElement,
  width: number,
  align: Align,
  opts: { placement?: Placement; height?: number; prefer?: 'above' } = {},
): Position {
  const r = anchor.getBoundingClientRect()
  if (opts.placement === 'side') return measureSide(r, width, opts.height ?? 0)
  if (opts.placement === 'point') return measurePoint(r, width, opts.height ?? 0)
  const roomBelow = window.innerHeight - r.bottom - GAP - GUTTER
  const roomAbove = r.top - GAP - GUTTER
  // a menu cut to a scrollbar at the foot of the window, with all the room it needs overhead
  const height = opts.height ?? 0
  const onlyAbove = height > roomBelow && height <= roomAbove
  // `prefer: 'above'` is for a trigger at the foot of its surface (a bottom toolbar):
  // over it whenever there is room, under it only when there is not
  const side: Side =
    opts.prefer === 'above' && roomAbove >= MIN_ROOM
      ? 'above'
      : onlyAbove || (roomBelow < MIN_ROOM && roomAbove > roomBelow)
        ? 'above'
        : 'below'

  // `start` pins the panel's LEFT edge to the anchor's, which is what a menu
  // wants and what a top-bar panel never did: a context menu opened at a
  // pointer has a zero-width anchor, and right-aligning to it would grow the
  // menu leftwards, away from the thing that was clicked.
  const wanted =
    align === 'center'
      ? window.innerWidth - (r.left + r.width / 2) - width / 2
      : align === 'start'
        ? window.innerWidth - r.left - width
        : window.innerWidth - r.right
  // right-aligned or centred on the trigger, but never past either edge of
  // the screen; the lower bound wins a fight with the upper one on a
  // viewport too narrow to hold the panel at all
  const right = clamp(wanted, GUTTER, Math.max(GUTTER, window.innerWidth - width - GUTTER))

  return {
    side,
    ...(side === 'below'
      ? { top: r.bottom + GAP }
      : { bottom: window.innerHeight - r.top + GAP }),
    right,
    // a panel that would run off the edge scrolls internally instead
    maxHeight: Math.max(120, side === 'below' ? roomBelow : roomAbove),
    // clamped inside the panel, so a trigger near the screen edge gets an
    // arrow at the corner rather than one hanging off the end of the box
    arrowRight: clamp(
      window.innerWidth - (r.left + r.width / 2) - right,
      12,
      Math.max(12, width - 12),
    ),
  }
}

export function AnchoredPopover({
  anchorRef,
  open,
  onClose,
  className = '',
  align = 'end',
  placement = 'anchor',
  prefer,
  arrow = false,
  tier = 'page',
  role,
  label,
  children,
}: {
  /** The trigger. Its rect positions the panel, and clicks on it are not "outside". */
  anchorRef: RefObject<HTMLElement | null>
  open: boolean
  onClose: () => void
  /** Surface styling — width, layout, anything but position. */
  className?: string
  /**
   * `end` right-aligns the panel to the trigger, which is what a panel wider
   * than its trigger wants in a top bar. `center` puts it over the trigger's
   * midline — the arrangement a small icon and a pointer need to look aimed
   * at each other.
   */
  align?: Align
  /** `side` puts the panel beside its anchor instead of under it (submenus); `point`, whole at a pointer (menus). */
  placement?: Placement
  /** Open over the trigger when there is room — for one at the foot of its surface. */
  prefer?: 'above'
  /** Draws the pointer at the trigger. Not for panels that clip their overflow. */
  arrow?: boolean
  /** `above-modal` for a popover opened from inside settings or a dialog. */
  tier?: PopoverTier
  role?: string
  label?: string
  children: ReactNode
}) {
  const [panel, setPanel] = useState<HTMLDivElement | null>(null)
  const [pos, setPos] = useState<Position | null>(null)
  const id = useId()
  const within = useRef(false)

  const reposition = useCallback(() => {
    if (anchorRef.current)
      setPos(
        measure(anchorRef.current, panel?.offsetWidth ?? 0, align, {
          placement,
          prefer,
          // the panel's whole height, not what an earlier max-height left of it:
          // a menu re-measured on scroll must still be placed for all its rows
          height: panel ? panel.scrollHeight + panel.offsetHeight - panel.clientHeight : 0,
        }),
      )
  }, [anchorRef, panel, align, placement, prefer])

  /*
   * Measured before paint, and measured against the panel itself.
   *
   * The panel therefore renders once with no position, which is what
   * `visibility` covers: `align: 'center'` and the arrow both need the
   * panel's real width, and a width is only readable from a box that is in
   * the document. Hidden rather than unmounted, because unmounting would
   * restart this on every measurement.
   */
  useLayoutEffect(() => {
    if (open) reposition()
    else setPos(null)
  }, [open, reposition])

  useEffect(() => {
    if (!open) return
    // capture: the trigger may sit inside something scrollable (the bar
    // itself is, which is the reason this component exists)
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition, true)
    return () => {
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', reposition, true)
    }
  }, [open, reposition])

  // named at both ends, so a dialog opened from a row of this panel can give
  // focus back to the trigger once the panel is gone (`anchorsOf`)
  useEffect(() => {
    if (open) anchorRef.current?.setAttribute('data-popover-anchor', id)
  }, [open, anchorRef, id])

  // the trigger is excluded so its own onClick still toggles, rather than
  // this closing first and the click re-opening it
  useDismissLayer({ open, onDismiss: onClose, surface: panel, also: [anchorRef] })

  // Closed with focus in it, by Escape or by one of its own rows, the panel gives
  // it back to its trigger, unless what closed it has put focus somewhere else.
  useLayoutEffect(() => {
    if (!open || !panel) return
    const anchor = anchorRef.current
    const track = () => (within.current = panel.contains(document.activeElement))
    panel.addEventListener('focusin', track)
    const left = (e: FocusEvent) => {
      if (e.relatedTarget) within.current = panel.contains(e.relatedTarget as Node)
    }
    panel.addEventListener('focusout', left)
    track()
    return () => {
      panel.removeEventListener('focusin', track)
      panel.removeEventListener('focusout', left)
      if (!within.current) return
      queueMicrotask(() => {
        if (panel.isConnected || (document.activeElement && document.activeElement !== document.body)) return
        anchor?.focus({ preventScroll: true })
      })
    }
  }, [open, panel, anchorRef])

  if (!open) return null

  return createPortal(
    <div
      ref={setPanel}
      data-popover={id}
      data-look="menu"
      role={role}
      aria-label={label}
      /*
       * No animation class until the panel has been measured. The direction
       * is not known before then, and swapping the class afterwards RESTARTS
       * the animation — so a panel that has to flip upward would play the
       * downward one for a frame and then run a second time. Unmeasured is
       * also invisible, so nothing is lost by waiting for the answer.
       */
      className={`fixed ${TIER[tier]} rounded-2xl border border-bord bg-panel text-ink shadow-xl ${
        pos ? (pos.side === 'above' ? 'popover-in-up' : 'popover-in') : ''
      } ${className}`}
      style={
        pos
          ? {
              top: pos.top,
              bottom: pos.bottom,
              right: pos.right,
              left: pos.left,
              maxHeight: pos.maxHeight,
            }
          : { top: 0, right: 0, visibility: 'hidden' }
      }
    >
      {arrow && pos && (
        <span aria-hidden className="popover-arrow" data-side={pos.side} style={{ right: pos.arrowRight - 4 }} />
      )}
      {children}
    </div>,
    document.body,
  )
}

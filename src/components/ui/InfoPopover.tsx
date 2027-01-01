import { useCallback, useRef, useState, type ReactNode } from 'react'
import { AnchoredPopover, type PopoverTier } from './AnchoredPopover'
import { IcInfo } from '@/components/Icons'

/**
 * The explanation, on request.
 *
 * Lattice's status surfaces earn their honesty by explaining themselves —
 * why a row is empty, why three totals of "the same" thing disagree, why the
 * free-space figure is the browser's allowance and not the disk's. That
 * reasoning is worth keeping and was worth reading exactly once, which is
 * the problem: as a paragraph under every row it was six lines of prose
 * standing between the reader and the four numbers they opened the panel
 * for, on every single visit.
 *
 * So it moves behind a pointer. The numbers are the panel; the paragraph is
 * one click away, aimed at the row it belongs to by the arrow, and gone
 * again on the next click anywhere. Nothing is lost — this is the same text,
 * addressable and dismissable — and the panel goes back to being a readout.
 *
 * `align="center"` and the arrow are the pair that makes it read as attached:
 * a right-aligned panel with no pointer, hanging off a 14px icon, looks like
 * something that merely appeared nearby.
 */
export function InfoPopover({
  label,
  text,
  title,
  tier,
  className = '',
  children,
}: {
  /** Names the subject for a screen reader — "How free space works". */
  label: string
  /** Optional visible wording. Without it the trigger is the icon alone. */
  text?: string
  /** Optional heading inside the panel. */
  title?: string
  /**
   * `above-modal` when this button lives inside settings or a dialog —
   * without it the explanation renders behind the surface that opened it.
   */
  tier?: PopoverTier
  className?: string
  children: ReactNode
}) {
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)

  // focus goes back to the trigger on close, so Escape does not strand a
  // keyboard user on a node that has just left the document
  const close = useCallback(() => {
    setOpen(false)
    anchor.current?.focus()
  }, [])

  return (
    <>
      <button
        ref={anchor}
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={text ? undefined : label}
        onClick={() => (open ? close() : setOpen(true))}
        className={`flex min-h-6 cursor-pointer items-center gap-1 rounded-md text-[10.5px] ${
          open ? 'text-accent' : 'text-muted'
        } hover:text-ink ${text ? 'px-1' : 'w-6 justify-center'} ${className}`}
      >
        <IcInfo size={12} className="flex-none" />
        {text}
      </button>

      <AnchoredPopover
        anchorRef={anchor}
        open={open}
        onClose={close}
        align="center"
        arrow
        tier={tier}
        role="dialog"
        label={label}
        className="flex w-72 max-w-[calc(100vw-1rem)] flex-col"
      >
        {/*
         * The scroll lives on the inner box, never on the panel. `overflow-y`
         * on the panel makes it a scroll container — and a scroll container
         * clips the arrow, which by construction sticks out past the edge it
         * points from. Only a very long explanation ever scrolls; the arrow is
         * on screen every time.
         */}
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {title && <p className="mb-1 text-[11px] font-semibold text-ink">{title}</p>}
          <div className="text-[10.5px] leading-relaxed text-muted">{children}</div>
        </div>
      </AnchoredPopover>
    </>
  )
}

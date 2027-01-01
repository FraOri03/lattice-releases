import { useEffect, useId, useRef, type ReactNode } from 'react'
import { useGuideCopy } from '@/lib/i18n/guideCopy'
import { useModal } from '@/lib/ui/focusTrap'

/**
 * The frame both halves of the product guide share: the first-run path and the
 * guide centre (phase 42).
 *
 * One frame rather than two because the design draws them as one — the same
 * header, the same scrolling content and the same persistent bar — and because
 * the rules that make it usable are the same rules:
 *
 *  - **A modal that behaves like one.** Focus starts on the title, Tab stays
 *    inside, and focus goes back to whatever opened it. Escape does what the
 *    header's quiet button does — it never ends the guide by accident, because
 *    the caller decides what "set it aside" means.
 *  - **Nothing moves by itself.** No auto-advance, and no animation at all: the
 *    design asks for `prefers-reduced-motion` to be respected and the simplest
 *    way to respect it is to have no motion to reduce.
 *  - **What to press next is under what was read.** The actions close the content
 *    column, and stay at its foot when a screen is taller than the window; the
 *    bar below only says where you are.
 *  - **Where you are is said in words.** The bar's left half is text; a
 *    segmented bar next to it is decoration and is hidden from assistive tech.
 */
export function GuideShell({
  eyebrow,
  title,
  lead,
  focusKey,
  headerActions,
  aside,
  footerText,
  progress,
  actions,
  onEscape,
  children,
}: {
  eyebrow: string
  title: string
  lead?: string
  /** Changes when the screen does, so focus follows the new title. */
  focusKey: string
  headerActions: ReactNode
  /** The guide centre's index. Absent on the path. */
  aside?: ReactNode
  footerText: string
  /** 0–1, drawn as segments beside the text. Absent when nothing is measured. */
  progress?: { at: number; of: number }
  /** What this screen is for, at the end of its content. Absent when the content holds it. */
  actions?: ReactNode
  onEscape: () => void
  children: ReactNode
}) {
  const g = useGuideCopy()
  const surface = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const titleId = useId()

  useModal({ open: true, surface, initial: heading, onClose: onEscape })

  // a new screen is a new title: put focus on it, so a screen reader starts
  // at the top of what changed instead of wherever the old button was
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    heading.current?.focus()
  }, [focusKey])

  return (
    <div
      ref={surface}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-guide-frame
      data-look="page"
      className="fixed inset-0 z-[70] flex flex-col bg-bg text-ink"
    >
      {/* a dialog has no banner and no main region: those are the page's, under it */}
      <div className="flex flex-none flex-wrap items-center gap-x-4 gap-y-2 border-b border-bord bg-panel px-4 py-3 md:px-8">
        <span className="text-[14px] font-semibold tracking-[0.35em] uppercase">
          {g.brand}
        </span>
        <span className="hidden text-[11px] tracking-wider text-muted uppercase sm:inline">
          {g.tag}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-2">{headerActions}</div>
      </div>

      <div className="flex min-h-0 flex-1">
        {aside}
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-6xl px-4 py-8 md:px-10">
            <p className="text-[11px] font-semibold tracking-widest text-accent uppercase">
              {eyebrow}
            </p>
            <h1
              id={titleId}
              ref={heading}
              tabIndex={-1}
              className="mt-2 text-[26px] leading-tight font-semibold outline-none md:text-[32px]"
            >
              {title}
            </h1>
            {lead && (
              <p className="mt-3 max-w-3xl text-[14px] leading-relaxed text-muted">{lead}</p>
            )}
            <div className="mt-7">{children}</div>
            {actions && (
              <div className="sticky bottom-0 mt-6 flex flex-wrap items-center gap-2 bg-bg py-4">
                {actions}
              </div>
            )}
          </div>
        </div>
      </div>

      <footer
        aria-label={g.progressLabel}
        className="flex flex-none flex-wrap items-center gap-x-4 gap-y-2 border-t border-bord bg-panel px-4 py-3 md:px-8"
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
          <p className="min-w-0 text-[12px] text-muted">{footerText}</p>
          {progress && (
            <div aria-hidden className="flex gap-1">
              {Array.from({ length: progress.of }, (_, i) => (
                <span
                  key={i}
                  className={`h-1 w-6 rounded-full ${i < progress.at ? 'bg-accent' : 'bg-bord'}`}
                />
              ))}
            </div>
          )}
        </div>
      </footer>
    </div>
  )
}

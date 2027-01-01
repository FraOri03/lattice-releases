import { useEffect, useState, type ReactNode } from 'react'

/** The length of the reveal, in ms; the closing panel stays mounted this long. */
export const REVEAL_MS = 220

/**
 * A panel that rises from the edge below it as it opens and sinks back as it
 * closes (after 43), as a video editor's timeline does — the timeline under
 * Pitch's stage. The rows of a grid grow from 0fr to 1fr, so the panel keeps
 * its own height and nothing measures it; the content is held to the bottom,
 * so its lower edge shows first. The opening starts from `@starting-style`
 * (Tailwind's `starting:`), so it needs no frame to have been drawn first; a
 * closing panel stays mounted until the motion ends, and is inert meanwhile.
 * Without motion it simply appears and goes.
 */
export function PanelReveal({ open, children }: { open: boolean; children: ReactNode }) {
  const [mounted, setMounted] = useState(open)
  useEffect(() => {
    if (open) {
      setMounted(true)
      return
    }
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const timer = window.setTimeout(() => setMounted(false), still ? 0 : REVEAL_MS)
    return () => window.clearTimeout(timer)
  }, [open])
  if (!open && !mounted) return null
  return (
    <div
      className={`grid flex-none transition-[grid-template-rows,opacity] ease-out motion-reduce:transition-none starting:grid-rows-[0fr] starting:opacity-0 ${open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}
      style={{ transitionDuration: `${REVEAL_MS}ms` }}
      inert={!open || undefined}
    >
      <div className="flex min-h-0 flex-col justify-end overflow-hidden">{children}</div>
    </div>
  )
}

import { useCallback, useEffect, useRef, useState, type ComponentType, type PointerEvent } from 'react'

/** What the rows of rings in the sidebar are made of: a ring, a bar, a figure, and the card they open. */

/** Under this much of a limit, the meter says it is running low. */
export const LOW = 0.1

/** How much is used, as a bar that fills. `null` when there is no limit to measure against. */
export function Bar({ left }: { left: number | null }) {
  const low = left !== null && left < LOW
  return (
    <span aria-hidden className="block h-1 w-full overflow-hidden rounded-full bg-panel2">
      {left !== null && (
        <span
          className={`block h-full rounded-full ${low ? 'bg-[#ff5a3c]' : 'bg-accent'}`}
          style={{ width: `${Math.max(2, (1 - Math.min(1, left)) * 100)}%` }}
        />
      )}
    </span>
  )
}

const RADIUS = 13
const LENGTH = 2 * Math.PI * RADIUS

/** One meter as a ring that fills with use, around its icon. With no limit to measure against, only the track. */
export function Ring({ left, icon: Icon }: { left: number | null; icon: ComponentType<{ size?: number; className?: string }> }) {
  const low = left !== null && left < LOW
  return (
    <span aria-hidden className="relative flex size-[30px] flex-none items-center justify-center">
      <svg viewBox="0 0 30 30" className="absolute inset-0 -rotate-90" fill="none" strokeWidth={3} strokeLinecap="round">
        <circle cx={15} cy={15} r={RADIUS} stroke="var(--bord)" />
        {left !== null && (
          <circle
            cx={15}
            cy={15}
            r={RADIUS}
            stroke={low ? '#ff5a3c' : 'var(--accent)'}
            strokeDasharray={`${Math.max(0.03, 1 - Math.min(1, left)) * LENGTH} ${LENGTH}`}
          />
        )}
      </svg>
      {/* never colour alone: running low is a mark as well */}
      {low ? <span className="text-[13px] font-extrabold text-ink">!</span> : <Icon size={12} className="text-ink" />}
    </span>
  )
}

export function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="flex-none text-muted">{label}</span>
      <span className="min-w-0 text-right font-semibold text-ink tabular-nums">{value}</span>
    </div>
  )
}

/** How long the pointer rests on the rings before the card opens, and how long it may be away before it closes. */
const OPEN_MS = 120
const CLOSE_MS = 220

/** Resting on the row opens its card; pressing keeps it open, and so does using anything in it. */
export function useMeterCard(onOpen?: () => void) {
  const [open, setOpen] = useState(false)
  /** Opened by a press, or used: the pointer leaving no longer closes it. */
  const pinned = useRef(false)
  const timer = useRef(0)
  const anchor = useRef<HTMLButtonElement>(null)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  const show = () => {
    onOpen?.()
    setOpen(true)
  }
  const close = useCallback(() => {
    window.clearTimeout(timer.current)
    pinned.current = false
    setOpen(false)
  }, [])
  const press = () => {
    window.clearTimeout(timer.current)
    if (open && pinned.current) return close()
    pinned.current = true
    if (!open) show()
  }
  const pin = () => {
    pinned.current = true
  }
  // a finger has no hover: its press alone opens the card
  const hover = {
    onPointerEnter: (e: PointerEvent) => {
      if (e.pointerType === 'touch') return
      window.clearTimeout(timer.current)
      if (!open) timer.current = window.setTimeout(show, OPEN_MS)
    },
    onPointerLeave: () => {
      window.clearTimeout(timer.current)
      if (!pinned.current) timer.current = window.setTimeout(close, CLOSE_MS)
    },
  }
  return {
    open,
    close,
    anchor,
    button: {
      type: 'button',
      'aria-haspopup': 'dialog',
      'aria-expanded': open,
      onClick: press,
      ...hover,
      className: `flex h-10 w-full cursor-pointer items-center justify-around rounded-[15px] transition-colors hover:bg-panel2/60 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none focus-visible:ring-inset ${open ? 'bg-panel2/60' : ''}`,
    },
    card: {
      ...hover,
      onPointerDown: pin,
      onFocus: pin,
      className: 'flex flex-col divide-y divide-bord px-4 text-[12.5px] leading-[1.45]',
    },
  } as const
}

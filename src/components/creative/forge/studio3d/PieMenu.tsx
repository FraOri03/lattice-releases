import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CreativeIcon } from '@/lib/creative/tools/icons'

/**
 * A radial menu at the pointer: up to eight choices around it, each in a
 * direction. Move towards one and click — or, holding the key that opened it,
 * move and let the key go — or press its number. Escape or a click in the
 * middle closes it.
 *
 * The directions are filled in a fixed order (left, right, down, up, then the
 * diagonals), so a given menu always puts a given choice in the same place —
 * which is what makes a radial menu fast: the hand learns where things are.
 */

export interface PieItem {
  id: string
  label: string
  icon?: string
  disabled?: boolean
  checked?: boolean
  hint?: string
  run(): void
}

const SLOTS = [180, 0, 90, 270, 225, 315, 135, 45]
const RADIUS = 104

export function PieMenu({ x, y, title, items, onClose, releaseKey }: { x: number; y: number; title: string; items: PieItem[]; onClose(): void; releaseKey?: string }) {
  const [hot, setHot] = useState<number | null>(null)
  const moved = useRef(false)
  const first = useRef<HTMLButtonElement>(null)
  const slots = items.slice(0, 8)
  const state = useRef({ hot, slots, onClose })
  state.current = { hot, slots, onClose }

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    first.current?.focus({ preventScroll: true })
    const nearest = (px: number, py: number) => {
      const dx = px - x
      const dy = py - y
      if (Math.hypot(dx, dy) < 26) return null
      const angle = (Math.atan2(dy, dx) * 180) / Math.PI
      let best: number | null = null
      let bestDelta = Infinity
      state.current.slots.forEach((item, index) => {
        if (item.disabled) return
        const delta = Math.abs(((angle - SLOTS[index] + 540) % 360) - 180)
        if (delta < bestDelta) {
          best = index
          bestDelta = delta
        }
      })
      return bestDelta <= 50 ? best : null
    }
    const choose = (index: number | null) => {
      const item = index === null ? undefined : state.current.slots[index]
      state.current.onClose()
      if (item && !item.disabled) requestAnimationFrame(() => item.run())
    }
    const move = (event: PointerEvent) => {
      const next = nearest(event.clientX, event.clientY)
      if (next !== null) moved.current = true
      setHot(next)
    }
    const down = (event: PointerEvent) => {
      if ((event.target as HTMLElement | null)?.closest?.('[data-pie-item]')) return
      event.preventDefault()
      event.stopPropagation()
      choose(nearest(event.clientX, event.clientY))
    }
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        state.current.onClose()
      } else if (/^[1-8]$/.test(event.key)) {
        event.preventDefault()
        event.stopPropagation()
        choose(Number(event.key) - 1)
      }
    }
    const up = (event: KeyboardEvent) => {
      if (releaseKey && event.code === releaseKey && moved.current) choose(state.current.hot)
    }
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    window.addEventListener('keyup', up, true)
    return () => {
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('keyup', up, true)
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [x, y, releaseKey])

  const left = Math.min(Math.max(x, RADIUS + 90), window.innerWidth - RADIUS - 90)
  const top = Math.min(Math.max(y, RADIUS + 30), window.innerHeight - RADIUS - 30)
  return createPortal(
    <div role="menu" aria-label={title} className="pointer-events-none fixed inset-0 z-[85]">
      <div className="absolute" style={{ left, top }}>
        <div aria-hidden className="absolute -top-3 -left-3 size-6 rounded-full border-2 border-white/70 bg-black/30" />
        {hot !== null && (
          <div
            aria-hidden
            className="absolute top-0 left-0 h-0.5 w-9 origin-left bg-accent"
            style={{ transform: `rotate(${SLOTS[hot]}deg)` }}
          />
        )}
        <div className="absolute -translate-x-1/2 text-[11px] font-semibold text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.8)]" style={{ top: -RADIUS - 34 }}>
          {title}
        </div>
        {slots.map((item, index) => {
          const angle = (SLOTS[index] * Math.PI) / 180
          const dx = Math.cos(angle) * RADIUS
          const dy = Math.sin(angle) * RADIUS * 0.82
          const align = Math.abs(dx) < 1 ? '-translate-x-1/2' : dx < 0 ? '-translate-x-full' : ''
          return (
            <button
              key={item.id}
              ref={index === 0 ? first : undefined}
              type="button"
              role="menuitemradio"
              aria-checked={!!item.checked}
              data-pie-item
              disabled={item.disabled}
              title={item.hint}
              onClick={() => {
                onClose()
                requestAnimationFrame(() => item.run())
              }}
              onPointerEnter={() => !item.disabled && setHot(index)}
              className={`pointer-events-auto absolute flex -translate-y-1/2 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs whitespace-nowrap shadow-lg ${align} ${
                hot === index ? 'border-accent bg-[var(--active-fill)] text-[var(--on-active-fill)]' : item.checked ? 'border-accent bg-panel text-accent' : 'border-bord bg-panel text-ink'
              } disabled:opacity-45 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none`}
              style={{ left: dx, top: dy }}
            >
              <span className="text-[10px] text-muted tabular-nums">{index + 1}</span>
              {item.icon && <CreativeIcon id={item.icon} size={13} />}
              <span>{item.label}</span>
            </button>
          )
        })}
      </div>
    </div>,
    document.body,
  )
}

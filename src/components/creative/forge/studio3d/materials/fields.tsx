import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { evaluateExpression } from '../fields'

/**
 * The material editor's value fields (28.16.13): the cards' 18-pixel chips
 * ("Valore · Scala", "Campo · File" in the frames) and the inspector's
 * 27-pixel parameters. A number scrubs sideways (one undo step for the whole
 * drag, shown live), takes a typed value or an expression on click or Enter,
 * and steps with the arrows; a colour opens the system picker over its chip;
 * a choice is the platform's select under the chip's face.
 *
 * Every field stops its own pointer and key events, so dragging one does not
 * drag the node it sits on and typing in one does not reach the editor's keys.
 */

export type Size = 'chip' | 'param'

const FACE: Record<Size, string> = {
  chip: 'h-[18px] rounded-[4px] border border-bord bg-panel2 text-[10px] leading-[14px] font-medium',
  param: 'h-[27px] rounded-[4px] border border-bord bg-panel2 text-[13px] leading-[18px] font-medium',
}

/** Keep a drag on a field from becoming a drag of the node or the canvas. */
const stop = { onPointerDown: (e: PointerEvent) => e.stopPropagation(), onDoubleClick: (e: { stopPropagation(): void }) => e.stopPropagation() }

export interface NumberChipProps {
  label: string
  value: number
  display: string
  onCommit(value: number): void
  onPreviewStart?(): void
  onPreview?(value: number): void
  onPreviewEnd?(commit: boolean): void
  step?: number
  min?: number
  max?: number
  disabled?: boolean
  size?: Size
  className?: string
}

export function NumberChip({ label, value, display, onCommit, onPreviewStart, onPreview, onPreviewEnd, step = 0.01, min = -Infinity, max = Infinity, disabled, size = 'chip', className = '' }: NumberChipProps) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{ x: number; start: number; moved: boolean; id: number; last: number } | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const clamp = (v: number) => Number(Math.min(max, Math.max(min, v)).toFixed(4))

  useEffect(() => {
    if (editing) input.current?.select()
  }, [editing])

  const finish = (commit: boolean) => {
    setEditing(false)
    if (!commit) return
    const next = evaluateExpression(text.replace(',', '.'))
    if (next !== null && Number.isFinite(next) && clamp(next) !== value) onCommit(clamp(next))
  }

  if (editing) {
    return (
      <input
        ref={input}
        aria-label={label}
        className={`${FACE[size]} nodrag nopan min-w-0 px-1 text-center text-ink tabular-nums outline-none focus:border-accent ${className}`}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => finish(true)}
        {...stop}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Enter') finish(true)
          else if (event.key === 'Escape') finish(false)
        }}
      />
    )
  }

  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return
    if (['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'].includes(event.key)) {
      event.preventDefault()
      event.stopPropagation()
      const direction = event.key === 'ArrowUp' || event.key === 'ArrowRight' ? 1 : -1
      onCommit(clamp(value + direction * step * (event.shiftKey ? 0.1 : 1)))
    } else if (event.key === 'Enter' || event.key === 'F2') {
      event.preventDefault()
      event.stopPropagation()
      setText(String(Number(value.toFixed(6))))
      setEditing(true)
    }
  }

  return (
    <div
      role="spinbutton"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuenow={Number(value.toFixed(6))}
      aria-valuetext={display}
      aria-disabled={disabled || undefined}
      title={label}
      className={`${FACE[size]} nodrag nopan flex min-w-0 items-center ${size === 'chip' ? 'justify-center px-1' : 'px-2'} text-ink tabular-nums select-none ${disabled ? 'opacity-60' : 'cursor-ew-resize hover:border-muted'} focus-visible:border-accent focus-visible:outline-none ${className}`}
      onKeyDownCapture={keyDown}
      onDoubleClick={(e) => e.stopPropagation()}
      onPointerDown={(event) => {
        event.stopPropagation()
        if (disabled || event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { x: event.clientX, start: value, moved: false, id: event.pointerId, last: value }
      }}
      onPointerMove={(event) => {
        const d = drag.current
        if (!d || d.id !== event.pointerId) return
        const dx = event.clientX - d.x
        if (!d.moved && Math.abs(dx) < 3) return
        if (!d.moved) {
          d.moved = true
          setDragging(true)
          onPreviewStart?.()
        }
        let next = d.start + (dx / 4) * step * (event.shiftKey ? 0.1 : 1)
        if (event.ctrlKey || event.metaKey) next = Math.round(next / (step * 10)) * step * 10
        d.last = clamp(next)
        onPreview?.(d.last)
      }}
      onPointerUp={(event) => {
        const d = drag.current
        drag.current = null
        if (!d || d.id !== event.pointerId) return
        if (!d.moved) {
          setText(String(Number(value.toFixed(6))))
          setEditing(true)
          return
        }
        setDragging(false)
        if (onPreviewEnd) onPreviewEnd(true)
        else if (d.last !== value) onCommit(d.last)
      }}
      onPointerCancel={() => {
        drag.current = null
        if (dragging) onPreviewEnd?.(false)
        setDragging(false)
      }}
    >
      <span className="truncate">{display}</span>
    </div>
  )
}

/** A colour: a swatch and its hex, the system picker under them. */
export function ColorChip({
  label,
  value,
  display,
  onCommit,
  onPreviewStart,
  onPreview,
  onPreviewEnd,
  disabled,
  size = 'chip',
  className = '',
}: {
  label: string
  value: string
  display: string
  onCommit(value: string): void
  onPreviewStart?(): void
  onPreview?(value: string): void
  onPreviewEnd?(commit: boolean): void
  disabled?: boolean
  size?: Size
  className?: string
}) {
  const ref = useRef<HTMLInputElement>(null)
  const live = useRef(false)
  const callbacks = useRef({ onCommit, onPreviewEnd })
  callbacks.current = { onCommit, onPreviewEnd }
  useEffect(() => {
    const element = ref.current
    if (!element) return
    // `change` is the picker closing on a colour: the one step the drag ends in
    const change = () => {
      if (live.current && callbacks.current.onPreviewEnd) callbacks.current.onPreviewEnd(true)
      else callbacks.current.onCommit(element.value)
      live.current = false
    }
    element.addEventListener('change', change)
    return () => element.removeEventListener('change', change)
  }, [])
  return (
    <label className={`${FACE[size]} nodrag nopan relative flex min-w-0 items-center ${size === 'chip' ? 'gap-1 pl-1 pr-1.5' : 'gap-2 px-2'} text-ink ${disabled ? 'opacity-60' : 'cursor-pointer hover:border-muted'} focus-within:border-accent ${className}`} {...stop}>
      <span aria-hidden className={`${size === 'chip' ? 'size-[10px] rounded-[2px]' : 'size-[14px] rounded-[3px]'} flex-none`} style={{ background: value }} />
      <span className="flex-1 truncate text-center tabular-nums">{display}</span>
      <input
        ref={ref}
        type="color"
        aria-label={label}
        title={label}
        disabled={disabled}
        value={value}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        onInput={(event) => {
          if (!onPreview) return
          if (!live.current) {
            live.current = true
            onPreviewStart?.()
          }
          onPreview((event.target as HTMLInputElement).value)
        }}
        onChange={() => {}}
        onKeyDown={(event) => event.stopPropagation()}
      />
    </label>
  )
}

/** A choice: the platform's select, with the chip's face. */
export function SelectChip<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  size = 'chip',
  className = '',
}: {
  label: string
  value: T
  options: { value: T; label: string; disabled?: boolean }[]
  onChange(value: T): void
  disabled?: boolean
  size?: Size
  className?: string
}) {
  const current = options.find((o) => o.value === value)?.label ?? ''
  return (
    <span className={`${FACE[size]} nodrag nopan relative flex min-w-0 items-center ${size === 'chip' ? 'justify-center px-1.5' : 'px-2'} text-ink ${disabled ? 'opacity-60' : 'hover:border-muted'} focus-within:border-accent ${className}`} {...stop}>
      <span className="truncate">{current}</span>
      <select
        aria-label={label}
        title={label}
        disabled={disabled}
        value={value}
        className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0"
        onChange={(event) => onChange(event.target.value as T)}
        onKeyDown={(event) => event.stopPropagation()}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
      </select>
    </span>
  )
}

/** A short text (an attribute's name, a UV map's): edited in place, committed on Enter or leaving. */
export function TextChip({ label, value, placeholder, onCommit, disabled, size = 'chip', className = '' }: { label: string; value: string; placeholder: string; onCommit(value: string): void; disabled?: boolean; size?: Size; className?: string }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  return (
    <input
      aria-label={label}
      title={label}
      disabled={disabled}
      value={text}
      placeholder={placeholder}
      className={`${FACE[size]} nodrag nopan min-w-0 ${size === 'chip' ? 'px-1 text-center' : 'px-2'} text-ink placeholder:text-ink outline-none focus:border-accent disabled:opacity-60 ${className}`}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => text !== value && onCommit(text)}
      {...stop}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') {
          setText(value)
          event.currentTarget.blur()
        }
      }}
    />
  )
}

/** A value that is shown, not edited here (the PBR model, a reroute's inherited kind, the curve's points). */
export function StaticChip({ children, size = 'chip', className = '', title }: { children: ReactNode; size?: Size; className?: string; title?: string }) {
  return (
    <span title={title} className={`${FACE[size]} flex min-w-0 items-center ${size === 'chip' ? 'justify-center px-1.5' : 'px-2'} text-ink ${className}`}>
      <span className="truncate">{children}</span>
    </span>
  )
}

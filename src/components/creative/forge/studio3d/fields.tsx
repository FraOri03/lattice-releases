import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'

/**
 * The studio's inputs. A number is a field you can drag sideways to change
 * (Shift for fine steps, Ctrl to snap to whole steps), click to type into —
 * and what you type may be a sum: `2*1.5`, `90/4` — or step with the arrow
 * keys. A drag is shown live and recorded as one step when it ends.
 */

const AXIS_STRIPES = ['border-l-[#e8505b]', 'border-l-[#7bc95a]', 'border-l-[#4b8df0]']

/** Evaluate + − × ÷ and brackets over numbers; anything else is not a number. */
export function evaluateExpression(text: string): number | null {
  const source = text.replace(/,/g, '.').replace(/\s+/g, '')
  if (!source || source.length > 64) return null
  let at = 0
  const peek = () => source[at]
  const number = (): number | null => {
    const match = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(source.slice(at))
    if (!match) return null
    at += match[0].length
    return Number(match[0])
  }
  const factor = (): number | null => {
    if (peek() === '-') {
      at++
      const v = factor()
      return v === null ? null : -v
    }
    if (peek() === '+') {
      at++
      return factor()
    }
    if (peek() === '(') {
      at++
      const v = expression()
      if (peek() !== ')') return null
      at++
      return v
    }
    return number()
  }
  const term = (): number | null => {
    let v = factor()
    while (v !== null && (peek() === '*' || peek() === '/')) {
      const op = source[at++]
      const r = factor()
      if (r === null) return null
      v = op === '*' ? v * r : v / r
    }
    return v
  }
  const expression = (): number | null => {
    let v = term()
    while (v !== null && (peek() === '+' || peek() === '-')) {
      const op = source[at++]
      const r = term()
      if (r === null) return null
      v = op === '+' ? v + r : v - r
    }
    return v
  }
  const value = expression()
  return value !== null && at === source.length && Number.isFinite(value) ? value : null
}

export interface NumberFieldProps {
  label: string
  value: number
  onCommit(value: number): void
  /** While dragging: show this value (no history). */
  onPreview?(value: number): void
  onDragStart?(): void
  onDragEnd?(commit: boolean): void
  step?: number
  min?: number
  max?: number
  precision?: number
  unit?: string
  integer?: boolean
  disabled?: boolean
  axis?: 0 | 1 | 2
  /** Draw the label inside the field (the default) or leave it to the caller. */
  showLabel?: boolean
  className?: string
}

export function NumberField({
  label,
  value,
  onCommit,
  onPreview,
  onDragStart,
  onDragEnd,
  step = 0.1,
  min = -Infinity,
  max = Infinity,
  precision = 3,
  unit = '',
  integer = false,
  disabled = false,
  axis,
  showLabel = true,
  className = '',
}: NumberFieldProps) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const [dragValue, setDragValue] = useState<number | null>(null)
  const drag = useRef<{ x: number; start: number; moved: boolean; id: number } | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const clampValue = (v: number) => {
    const c = Math.min(max, Math.max(min, v))
    return integer ? Math.round(c) : Number(c.toFixed(Math.max(precision, 4)))
  }
  const shown = dragValue ?? value
  const display = `${integer ? Math.round(shown) : Number(shown.toFixed(precision))}${unit}`

  useEffect(() => {
    if (editing) input.current?.select()
  }, [editing])

  const startEdit = (initial?: string) => {
    if (disabled) return
    setText(initial ?? String(integer ? Math.round(value) : Number(value.toFixed(6))))
    setEditing(true)
  }
  const finishEdit = (commit: boolean) => {
    setEditing(false)
    if (!commit) return
    const next = evaluateExpression(text)
    if (next !== null && next !== value) onCommit(clampValue(next))
  }

  const pointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || editing || event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { x: event.clientX, start: value, moved: false, id: event.pointerId }
  }
  const pointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || d.id !== event.pointerId) return
    const dx = event.clientX - d.x
    if (!d.moved && Math.abs(dx) < 3) return
    if (!d.moved) {
      d.moved = true
      onDragStart?.()
    }
    const speed = event.shiftKey ? 0.1 : 1
    let next = d.start + (dx / 4) * step * speed
    if (event.ctrlKey || event.metaKey) next = Math.round(next / (step * 10)) * step * 10
    next = clampValue(next)
    setDragValue(next)
    onPreview?.(next)
  }
  const pointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    drag.current = null
    if (!d || d.id !== event.pointerId) return
    if (!d.moved) {
      startEdit()
      return
    }
    const final = dragValue
    setDragValue(null)
    onDragEnd?.(final !== null)
    if (final !== null && !onDragEnd) onCommit(final)
  }
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return
    if (event.key === 'ArrowUp' || event.key === 'ArrowRight' || event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
      event.preventDefault()
      event.stopPropagation()
      const direction = event.key === 'ArrowUp' || event.key === 'ArrowRight' ? 1 : -1
      onCommit(clampValue(value + direction * step * (event.shiftKey ? 0.1 : 1)))
    } else if (event.key === 'Enter' || event.key === 'F2') {
      event.preventDefault()
      event.stopPropagation()
      startEdit()
    } else if (/^[0-9.\-]$/.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault()
      event.stopPropagation()
      startEdit(event.key)
    }
  }

  if (editing) {
    return (
      <input
        ref={input}
        aria-label={label}
        className={`field h-7 min-w-0 px-1.5 py-0 text-xs tabular-nums ${className}`}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => finishEdit(true)}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Enter') finishEdit(true)
          else if (event.key === 'Escape') finishEdit(false)
        }}
      />
    )
  }
  return (
    <div
      role="spinbutton"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuenow={Number(value.toFixed(6))}
      aria-valuemin={Number.isFinite(min) ? min : undefined}
      aria-valuemax={Number.isFinite(max) ? max : undefined}
      aria-valuetext={display}
      aria-disabled={disabled || undefined}
      title={label}
      onPointerDown={pointerDown}
      onPointerMove={pointerMove}
      onPointerUp={pointerUp}
      onPointerCancel={() => {
        drag.current = null
        setDragValue(null)
        onDragEnd?.(false)
      }}
      // in the capture phase: a field's arrows and digits come before the studio's shortcuts
      onKeyDownCapture={keyDown}
      className={`flex h-7 min-w-0 cursor-ew-resize items-center justify-between gap-1 rounded-md border border-bord bg-panel2 px-1.5 text-xs tabular-nums select-none hover:border-muted focus-visible:border-accent focus-visible:outline-none ${axis !== undefined ? `border-l-2 ${AXIS_STRIPES[axis]}` : ''} ${disabled ? 'cursor-default opacity-50' : ''} ${className}`}
    >
      {showLabel && <span className="truncate text-muted">{label}</span>}
      <span className="truncate text-ink">{display}</span>
    </div>
  )
}

export function Vec3Field({
  label,
  value,
  onCommit,
  onPreview,
  onDragStart,
  onDragEnd,
  step,
  unit,
  precision,
  min,
  disabled,
}: {
  label: string
  value: readonly [number, number, number]
  onCommit(value: [number, number, number]): void
  onPreview?(value: [number, number, number]): void
  onDragStart?(): void
  onDragEnd?(commit: boolean): void
  step?: number
  unit?: string
  precision?: number
  min?: number
  disabled?: boolean
}) {
  const axes = ['X', 'Y', 'Z'] as const
  return (
    <fieldset className="min-w-0" disabled={disabled}>
      <legend className="mb-1 text-[11px] text-muted">{label}</legend>
      <div className="grid grid-cols-3 gap-1">
        {axes.map((axisName, i) => (
          <NumberField
            key={axisName}
            label={`${label} ${axisName}`}
            value={value[i]}
            axis={i as 0 | 1 | 2}
            step={step}
            unit={unit}
            precision={precision}
            min={min}
            disabled={disabled}
            showLabel={false}
            onCommit={(v) => {
              const next = [...value] as [number, number, number]
              next[i] = v
              onCommit(next)
            }}
            onPreview={onPreview && ((v) => {
              const next = [...value] as [number, number, number]
              next[i] = v
              onPreview(next)
            })}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
          />
        ))}
      </div>
    </fieldset>
  )
}

/**
 * A colour: the system picker, previewed as it moves and recorded once when
 * the picker closes.
 */
export function ColorField({
  label,
  value,
  onCommit,
  onPreview,
  onDragStart,
  onDragEnd,
  disabled,
}: {
  label: string
  value: string
  onCommit(value: string): void
  onPreview?(value: string): void
  onDragStart?(): void
  onDragEnd?(commit: boolean): void
  disabled?: boolean
}) {
  const ref = useRef<HTMLInputElement>(null)
  const live = useRef(false)
  const callbacks = useRef({ onCommit, onDragEnd })
  callbacks.current = { onCommit, onDragEnd }
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const change = () => {
      if (live.current) {
        live.current = false
        callbacks.current.onDragEnd ? callbacks.current.onDragEnd(true) : callbacks.current.onCommit(element.value)
      } else {
        callbacks.current.onCommit(element.value)
      }
    }
    element.addEventListener('change', change)
    return () => element.removeEventListener('change', change)
  }, [])
  return (
    <label className="flex h-7 items-center justify-between gap-2 text-xs">
      <span className="truncate text-muted">{label}</span>
      <span className="flex items-center gap-1.5">
        <span className="font-mono text-[11px] text-muted uppercase">{value}</span>
        <input
          ref={ref}
          type="color"
          aria-label={label}
          disabled={disabled}
          value={value}
          className="h-6 w-9 cursor-pointer rounded border border-bord bg-transparent p-0"
          onInput={(event) => {
            if (!onPreview) return
            if (!live.current) {
              live.current = true
              onDragStart?.()
            }
            onPreview((event.target as HTMLInputElement).value)
          }}
          onChange={() => {}}
        />
      </span>
    </label>
  )
}

export function Toggle({ label, checked, onChange, disabled, hint }: { label: string; checked: boolean; onChange(value: boolean): void; disabled?: boolean; hint?: string }) {
  return (
    <label className={`flex min-h-7 items-center gap-2 text-xs ${disabled ? 'opacity-50' : 'cursor-pointer'}`} title={hint}>
      <input type="checkbox" className="accent-[var(--accent)]" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span className="min-w-0 flex-1">{label}</span>
    </label>
  )
}

export function SelectField<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange(value: T): void
  disabled?: boolean
}) {
  return (
    <label className="flex h-7 items-center justify-between gap-2 text-xs">
      <span className="truncate text-muted">{label}</span>
      <select className="field h-7 w-auto max-w-[60%] py-0 text-xs" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value as T)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  )
}

/** A titled group of fields, folding. */
export function Section({ title, children, defaultOpen = true, actions }: { title: string; children: ReactNode; defaultOpen?: boolean; actions?: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <section className="border-b border-bord px-3 py-2">
      <div className="flex items-center gap-1">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-w-0 flex-1 items-center gap-1 py-1 text-left text-[11px] font-semibold tracking-wide text-muted uppercase hover:text-ink">
          <span aria-hidden className={`inline-block transition-transform ${open ? 'rotate-90' : ''}`}>›</span>
          <span className="truncate">{title}</span>
        </button>
        {actions}
      </div>
      {open && <div className="mt-1 space-y-1.5">{children}</div>}
    </section>
  )
}

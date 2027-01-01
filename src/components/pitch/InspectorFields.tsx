import { useEffect, useState } from 'react'

/** The inspector's fields (43.6), shared by its type sections since 43.9. */

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-4">
      <h3 className="mb-2 text-[10.5px] font-semibold tracking-[0.08em] text-muted uppercase">{title}</h3>
      <div className="space-y-2">{children}</div>
    </section>
  )
}

export function Row({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-2">{children}</div>
}

export function Label({ text, children }: { text: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] text-muted">{text}</span>
      {children}
    </label>
  )
}

/** A number that commits on Enter or blur, so typing "1" on the way to "120" moves nothing. */
export function NumberField({ label, value, onCommit, step = 1, min, max }: { label: string; value: number; onCommit: (n: number) => void; step?: number; min?: number; max?: number }) {
  const [draft, setDraft] = useState(String(round(value)))
  useEffect(() => setDraft(String(round(value))), [value])
  const commit = () => {
    const n = Number(draft)
    if (!Number.isFinite(n)) return setDraft(String(round(value)))
    const clamped = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n))
    if (clamped !== value) onCommit(clamped)
    else setDraft(String(round(value)))
  }
  return (
    <Label text={label}>
      <input
        className="field w-full tabular-nums"
        inputMode="decimal"
        value={draft}
        step={step}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault()
            const k = (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1)
            onCommit(Math.min(max ?? Infinity, Math.max(min ?? -Infinity, round(value + k))))
          }
        }}
      />
    </Label>
  )
}

const round = (n: number) => Math.round(n * 100) / 100

/** Text that commits on blur, so each keystroke is not an undo step. */
export function TextField({ label, value, onCommit, multiline, rows = 3, placeholder }: { label: string; value: string; onCommit: (s: string) => void; multiline?: boolean; rows?: number; placeholder?: string }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const commit = () => draft !== value && onCommit(draft)
  return (
    <Label text={label}>
      {multiline ? (
        <textarea className="field w-full resize-y" rows={rows} value={draft} placeholder={placeholder} onChange={(e) => setDraft(e.target.value)} onBlur={commit} />
      ) : (
        <input className="field w-full" value={draft} placeholder={placeholder} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />
      )}
    </Label>
  )
}

export function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <Label text={label}>
      <select className="field w-full" value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </Label>
  )
}

/** A colour, or none / the theme's when `nullable`. */
export function ColorField({ label, value, onChange, nullable }: { label: string; value: string | null; onChange: (v: string | null) => void; nullable?: string }) {
  const hex = /^#[0-9a-f]{6}$/i.test(value ?? '') ? (value as string) : '#000000'
  return (
    <Label text={label}>
      <div className="flex items-center gap-2">
        <input type="color" className="h-7 w-9 flex-none cursor-pointer rounded border border-bord bg-transparent" value={hex} onChange={(e) => onChange(e.target.value)} />
        <input className="field min-w-0 flex-1 font-mono" value={value ?? ''} placeholder={nullable} onChange={(e) => onChange(e.target.value || null)} />
      </div>
    </Label>
  )
}

export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  )
}

/* ---------------- component ---------------- */

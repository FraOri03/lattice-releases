import { useEffect, useRef, useState, type InputHTMLAttributes } from 'react'

/** Files whose title has already had the focus a new one gets: once each, not at every visit. */
const greeted = new Set<string>()
/** How long after it was made a file still counts as the one just asked for. */
const JUST_NOW_MS = 10_000

/** For a file that is made here but has its name already: opening it leaves the name alone. */
export const hasItsName = (id: string) => void greeted.add(id)

type Rest = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onBlur'>

/**
 * The name of a file, where it is typed.
 *
 * A name can be emptied while it is being retyped and never saved empty: a
 * file with no name is a blank tab, a blank row and a blank card, none of which
 * can be read or asked for. So the empty field is this component's own — the
 * file keeps the name it had — and leaving it empty saves `fallback`.
 *
 * A file made a moment ago opens with its name selected: whoever pressed + can
 * type at once, and the focus is not left on the button.
 */
export function TitleInput({
  value,
  fallback,
  onSave,
  onDone,
  created,
  ...rest
}: Rest & {
  value: string
  /** What an empty name becomes. */
  fallback: string
  onSave: (title: string) => void
  /** The field was left. */
  onDone?: () => void
  /** The file, and when it was made, for the focus a new one gets. */
  created?: { id: string; at: number }
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const field = useRef<HTMLInputElement>(null)

  const id = created?.id
  const at = created?.at ?? 0
  useEffect(() => {
    if (!id || greeted.has(id)) return
    greeted.add(id)
    if (Date.now() - at > JUST_NOW_MS || field.current?.disabled) return
    field.current?.focus()
    field.current?.select()
  }, [id, at])

  return (
    <input
      {...rest}
      ref={field}
      value={draft ?? value}
      placeholder={rest.placeholder ?? fallback}
      onChange={(e) => {
        const next = e.target.value
        if (!next.trim()) return setDraft(next)
        setDraft(null)
        onSave(next)
      }}
      onBlur={() => {
        if (draft !== null || !value.trim()) {
          setDraft(null)
          if (!rest.disabled) onSave(fallback)
        }
        onDone?.()
      }}
    />
  )
}

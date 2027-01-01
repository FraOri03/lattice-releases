import { useLayoutEffect, useRef, type TextareaHTMLAttributes } from 'react'
import { stretch } from '@/lib/crdt/noteText'

/**
 * A textarea somebody else can write in too (45.1). A value that changes under
 * it puts the browser's caret at the end; here it stays by the words it was by.
 */
export function SharedTextarea({ value, onChange, ...rest }: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value'> & { value: string }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  /** What was in it, and where the caret was, when this person last touched it. */
  const last = useRef({ value, start: 0, end: 0 })

  const note = (el: HTMLTextAreaElement) => (last.current = { value: el.value, start: el.selectionStart, end: el.selectionEnd })

  useLayoutEffect(() => {
    const el = ref.current
    const was = last.current
    if (!el || was.value === value) return
    const { at, cut, put } = stretch(was.value, value)
    const moved = (caret: number) => (caret <= at ? caret : caret >= at + cut ? caret + put.length - cut : at + put.length)
    last.current = { value, start: moved(was.start), end: moved(was.end) }
    // setting it on one that is not focused would scroll the page to it in Safari
    if (document.activeElement === el) el.setSelectionRange(last.current.start, last.current.end)
  }, [value])

  return (
    <textarea
      {...rest}
      ref={ref}
      value={value}
      onSelect={(e) => {
        if (e.currentTarget.value === value) note(e.currentTarget)
      }}
      onChange={(e) => {
        note(e.currentTarget)
        onChange?.(e)
      }}
    />
  )
}

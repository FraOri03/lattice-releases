import { useId, useMemo, useState } from 'react'
import { formatLonLat, searchPlaces, type Place } from '@/lib/pitch/places'

/**
 * A city or a place by name (after 43): a combobox over the offline list in
 * `lib/pitch/places`, so a marker or a camera stop goes on Rome by typing
 * "Rom", not by looking up 12.4964, 41.9028. Arrow keys move, Enter picks.
 */
export function PlaceSearch({
  placeholder,
  label,
  empty,
  onPick,
}: {
  placeholder: string
  label: string
  /** shown when the query matches nothing */
  empty: string
  onPick: (place: Place) => void
}) {
  const id = useId()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const results = useMemo(() => searchPlaces(query), [query])
  const open = query.trim().length > 0
  const pick = (p: Place | undefined) => {
    if (!p) return
    onPick(p)
    setQuery('')
    setActive(0)
  }
  return (
    <div className="relative">
      <input
        className="field w-full"
        role="combobox"
        aria-label={label}
        aria-expanded={open && results.length > 0}
        aria-controls={`${id}-list`}
        aria-activedescendant={open && results[active] ? `${id}-${active}` : undefined}
        aria-autocomplete="list"
        placeholder={placeholder}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setActive(0)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setActive((a) => Math.min(results.length - 1, a + 1))
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setActive((a) => Math.max(0, a - 1))
          } else if (e.key === 'Enter') {
            e.preventDefault()
            pick(results[active])
          } else if (e.key === 'Escape' && query) {
            e.stopPropagation()
            setQuery('')
          }
        }}
      />
      {open && (
        <ul id={`${id}-list`} role="listbox" aria-label={label} className="absolute right-0 left-0 z-20 mt-1 max-h-64 overflow-auto rounded-lg border border-bord bg-panel py-1 shadow-lg">
          {results.map((p, k) => (
            <li
              key={`${p.name}-${p.x}`}
              id={`${id}-${k}`}
              role="option"
              aria-selected={k === active}
              className={`flex cursor-pointer items-baseline justify-between gap-2 px-2.5 py-1 text-[12px] ${k === active ? 'bg-panel2 text-ink' : 'text-ink/90'}`}
              onPointerEnter={() => setActive(k)}
              // pointer down, so the field's blur does not close the list first
              onPointerDown={(e) => {
                e.preventDefault()
                pick(p)
              }}
            >
              <span className="truncate">
                {p.name}
                {p.names.length > 1 && <span className="text-muted"> · {p.names.slice(1).join(' · ')}</span>}
              </span>
              <span className="flex-none text-[10.5px] text-muted tabular-nums">{formatLonLat(p)}</span>
            </li>
          ))}
          {!results.length && <li className="px-2.5 py-1.5 text-[11px] text-muted">{empty}</li>}
        </ul>
      )}
    </div>
  )
}

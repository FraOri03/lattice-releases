import { CARD_COLORS, type CardColor } from '@/types/model'
import { colorCopy } from '@/lib/i18n/colorMessages'
import { useLocale } from '@/lib/i18n'

/**
 * The seven colours of a card, a section or a project.
 *
 * Colour alone says neither which one this is nor which is chosen, so each has
 * its name and whether it is pressed. The target is 24 px whatever the dot
 * measures.
 */
export function ColorSwatches({
  value,
  onChange,
  dot = 20,
  paint = (c) => CARD_COLORS[c],
  className = '',
}: {
  value: CardColor
  onChange: (c: CardColor) => void
  /** The dot's diameter. */
  dot?: number
  /** What each is painted with, where the surface has its own version of the colour. */
  paint?: (c: CardColor) => string
  className?: string
}) {
  const names = colorCopy[useLocale()]
  return (
    <div role="group" aria-label={names.label} className={`flex ${className}`}>
      {(Object.keys(CARD_COLORS) as CardColor[]).map((c) => (
        <button
          key={c}
          type="button"
          aria-pressed={c === value}
          aria-label={names[c]}
          title={names[c]}
          onClick={() => onChange(c)}
          className="flex h-6 w-6 flex-none cursor-pointer items-center justify-center rounded-full"
        >
          <span
            aria-hidden
            className="rounded-full"
            style={{
              width: dot,
              height: dot,
              background: paint(c),
              boxShadow: c === value ? '0 0 0 1.5px var(--panel), 0 0 0 3px var(--ink)' : 'none',
            }}
          />
        </button>
      ))}
    </div>
  )
}

import type { Ref } from 'react'

/** The header's section button, filled with its kind's colour while it is the one shown (37.14). */
const KIND_ON = {
  doc: 'bg-[var(--kind-doc-on)] text-[var(--kind-on-text)] shadow-sm',
  sheet: 'bg-[var(--kind-sheet-on)] text-[var(--kind-on-text)] shadow-sm',
  present: 'bg-[var(--kind-present-on)] text-[var(--kind-on-text)] shadow-sm',
  code: 'bg-[var(--kind-code-on)] text-[var(--kind-on-text)] shadow-sm',
  /** Remote storage (39.2): the tool-active fill the storage frames' header draws. */
  storage: 'bg-[var(--tool-active)] text-[var(--on-tool-active)] shadow-sm',
} as const

export type SectionKind = keyof typeof KIND_ON

/**
 * One tab of the top navigation.
 *
 * Extracted from `SectionTabs` when 21.3 gave the AI cluster a live member:
 * that tab needs a ref (it anchors a popover) and lives in its own file
 * beside the panel it opens, but it must look and behave exactly like every
 * other tab in the bar. Two copies of these class names is how a toolbar
 * starts drifting one control at a time, so there is one.
 *
 * The width rules are the interesting part and they are both measured, not
 * guessed — see [`topBarFit`](../../lib/layout/topBarFit.ts):
 *
 *  - the name of the tab that is ON from `@min-[60rem]`: where you are is
 *    read, not worked out from a glyph, and one short name is what the bar
 *    can spare at any width it has room for its controls in;
 *  - every name (`labelled`) from `@min-[72rem]`, which a 1440 window has:
 *    fifteen glyphs are not something a new user can read, so the names come
 *    before the chips and the words of the controls beside them. The query asks
 *    the BAR how wide it is, not the window (audit F4).
 *  - `hideWhenTight` at `@min-[64rem]`, for controls that lead nowhere yet:
 *    below that width every pixel belongs to a live surface.
 */
export function SwitcherTab({
  icon,
  label,
  labelled = true,
  hideWhenTight,
  active,
  disabled,
  onClick,
  ariaLabel,
  title,
  ref,
  badge,
  kind,
}: {
  icon: React.ReactNode
  label: string
  /** `active`: named while it is on, an icon otherwise. false pins the tab to its icon — the AI tab. */
  labelled?: boolean | 'active'
  /** leaves the bar below 64rem, where every pixel belongs to a live surface */
  hideWhenTight?: boolean
  active: boolean
  disabled?: boolean
  onClick: () => void
  ariaLabel: string
  title: string
  ref?: Ref<HTMLButtonElement>
  /**
   * A count rendered beside the icon — running generations, today.
   *
   * A number rather than a coloured dot, because "something is happening"
   * conveyed by colour alone is exactly what `docs/accessibility.md` records
   * as a debt, and a new control must not add to it.
   */
  badge?: number
  /** A section of one kind of document (37.14): active, it is filled with the kind's colour. */
  kind?: SectionKind
}) {
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      aria-label={ariaLabel}
      title={title}
      className={`h-6 flex-none cursor-pointer items-center gap-1 rounded-full px-2 text-xs font-medium whitespace-nowrap focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 ${
        hideWhenTight ? 'hidden @min-[64rem]:flex' : 'flex'
      } ${active ? (kind ? KIND_ON[kind] : 'bg-panel text-ink shadow-sm') : 'text-muted hover:text-ink'}`}
    >
      {icon}
      {labelled && (active || labelled === true) && (
        <span className={active ? 'hidden @min-[60rem]:inline' : 'hidden @min-[72rem]:inline'}>{label}</span>
      )}
      {badge !== undefined && badge > 0 && (
        <span className="rounded-full bg-[var(--active-fill)] px-1 text-[9px] leading-4 font-semibold text-[var(--on-active-fill)]">
          {badge}
        </span>
      )}
    </button>
  )
}

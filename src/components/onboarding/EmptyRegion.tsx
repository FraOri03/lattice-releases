import type { ReactNode } from 'react'
import { useI18n } from '@/lib/i18n'
import type { EmptyCase } from '@/lib/onboarding/emptyCase'

/**
 * One empty state, in one of the three cases (23.6).
 *
 * Every empty region in the product is one of: *you have not made one yet*,
 * *the app cannot tell*, or *a filter excludes everything*. Before this they
 * were written one at a time, in English, by whoever built the surface — so the
 * first two looked alike everywhere outside the dashboard, and the third
 * usually did not exist.
 *
 * The case is shown as a label above the copy, which is what makes it
 * identifiable from the copy alone rather than from the shape of the sentence.
 * It is deliberately plain: an empty region is a moment where the product has
 * the user's full attention, and spending it on artwork rather than on the next
 * step is the failure this replaces.
 *
 * `icon` and `children` are for the surfaces that already had something worth
 * keeping — a jump list of what exists elsewhere in the project, a second
 * action. The three cases and their copy are not negotiable; the decoration is.
 */
export function EmptyRegion({
  kind,
  icon,
  title,
  body,
  teach,
  action,
  secondary,
  children,
  className = '',
}: {
  kind: EmptyCase
  icon?: ReactNode
  title: string
  body: string
  /**
   * One sentence of teaching, where teaching is cheap. An empty board is the
   * best place in the product to explain that a card references an entity —
   * one sentence, not a tutorial.
   */
  teach?: string
  action?: { label: string; onClick: () => void; icon?: ReactNode }
  secondary?: { label: string; onClick: () => void; icon?: ReactNode }
  children?: ReactNode
  className?: string
}) {
  const t = useI18n().emptyState
  return (
    <section
      // a status only when the app is reporting something it could not do:
      // "you have not made one yet" is the page, not an announcement
      role={kind === 'unknowable' ? 'status' : undefined}
      className={`flex flex-col items-center justify-center gap-2.5 px-8 text-center ${className}`}
    >
      {icon && (
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl border border-bord bg-panel2 text-muted">
          {icon}
        </span>
      )}
      <p className="text-[10px] font-semibold tracking-widest text-muted uppercase">
        {t.caseLabel[kind]}
      </p>
      <p className="text-[14px] font-semibold">{title}</p>
      <p className="max-w-sm text-[12px] leading-relaxed text-muted">{body}</p>
      {teach && (
        <p className="max-w-sm text-[11.5px] leading-relaxed text-muted italic">{teach}</p>
      )}
      {(action || secondary) && (
        <div className="flex flex-wrap justify-center gap-2">
          {action && (
            <button className="btn" onClick={action.onClick}>
              {action.icon}
              {action.label}
            </button>
          )}
          {secondary && (
            <button
              className="min-h-8 cursor-pointer rounded-lg border border-bord px-3 py-1.5 text-[12.5px] hover:border-accent"
              onClick={secondary.onClick}
            >
              {secondary.icon}
              {secondary.label}
            </button>
          )}
        </div>
      )}
      {children}
    </section>
  )
}

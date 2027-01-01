import type { SectionState } from '@/lib/dashboard/sectionState'

/**
 * The three reasons a region is empty (23.6).
 *
 * The dashboard already makes the distinction that matters and makes it well:
 * *there is nothing* versus *we cannot look*. "Shared with me" with no server
 * session says it needs one; it does not say nobody has shared anything with
 * you. That is deliberate, it is correct, and `honestSections.test.tsx` guards
 * it.
 *
 * What was missing is the other half. Three different situations sit behind an
 * empty region and, outside the dashboard, two of them looked identical:
 *
 *  - **none** — nothing here because you have not made one yet. This should be
 *    an invitation to act, and the action should perform itself in one click.
 *  - **unknowable** — nothing here because the app cannot tell. Already handled
 *    well on the dashboard; the rule is that it must never be written as
 *    absence.
 *  - **filtered** — nothing here because a filter excludes everything. This
 *    should offer to clear the filter that caused it.
 *
 * One vocabulary, applied to dashboard destinations, all six surfaces, search,
 * trash and notifications — so the case is identifiable from the copy alone,
 * which is the acceptance criterion this module exists to make testable.
 */

export type EmptyCase = 'none' | 'unknowable' | 'filtered'

/**
 * The case a dashboard `SectionState` corresponds to.
 *
 * Only the three empty-ish states map: `loading`, `error` and `offline` are
 * failures with their own copy, and `content` is not empty at all. Returning
 * `null` for those is the point — a caller must not be able to label a loading
 * skeleton "nothing here yet".
 */
export function emptyCaseOf(state: SectionState): EmptyCase | null {
  switch (state) {
    case 'empty':
      return 'none'
    case 'unavailable':
      return 'unknowable'
    case 'no-results':
      return 'filtered'
    default:
      return null
  }
}

/**
 * Whether this case owes the user an action, and which kind.
 *
 * `none` owes a way to create the thing the region is for; `filtered` owes a
 * way to clear its own cause. `unknowable` owes neither — there is nothing the
 * user can click that would make the app able to look, and offering one would
 * be the same over-promise the honest states exist to avoid.
 */
export function actionFor(kind: EmptyCase): 'create' | 'clear' | 'none' {
  if (kind === 'none') return 'create'
  if (kind === 'filtered') return 'clear'
  return 'none'
}

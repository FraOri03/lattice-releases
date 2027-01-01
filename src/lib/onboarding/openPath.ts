import type { PathStatus, StarterAnswer } from '@/types/onboarding'

/**
 * When the first-run path opens by itself (phase 42).
 *
 * Its own tiny module, apart from `guidedPath`: `OnboardingBoot` is in the entry
 * bundle and needs only this decision, while `guidedPath` carries the guide
 * catalogue and belongs to the lazy chunk that draws it. Pure, so each refusal
 * is asserted without a browser.
 */

export interface OpenPathInput {
  status: PathStatus
  starter: StarterAnswer
  tourDismissed: boolean
  /** Entities in this vault the seed did not create. */
  ownContent: number
  /** This visit arrived holding an invitation. */
  invited: boolean
}

/**
 * Whether the path opens by itself.
 *
 * It must not interrupt anybody who is not new, and each refusal is a real
 * person: the **invited** user (they were sent to somebody's project), the one
 * who **already has work** here (adopted guest vault, a second device on an
 * account that predates the path), and anybody who already **answered** another
 * part of the first run — the offer, or turning the tour off. The tour's *shown*
 * count is deliberately not asked: a surface marks itself as toured the moment it
 * mounts, and the shell mounts one for a frame before the Home screen replaces
 * it, so the count says "nothing seen" about nobody. `skipped` and `done` never
 * reopen it: "Skip for now" keeps the point, and the Guide centre is where it
 * is resumed from.
 */
export function shouldOpenPath(i: OpenPathInput): boolean {
  return (
    i.status === 'pending' &&
    !i.invited &&
    i.ownContent === 0 &&
    i.starter === 'pending' &&
    !i.tourDismissed
  )
}

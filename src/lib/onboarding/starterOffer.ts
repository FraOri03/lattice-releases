import { useStore } from '@/store/useStore'
import type { StarterState } from '@/store/onboardingStore'
import { censusOf, censusTotal, type CensusSource } from './guestVault'

/**
 * Whether to offer the starter project (23.4).
 *
 * *Offer, do not impose.* The default is to create it, declining is one click,
 * and the answer is remembered — but there are three arrivals where offering it
 * at all is wrong, and each of them is a real person:
 *
 *  - **the invited user.** They are landing in somebody else's project because
 *    somebody asked them to. A starter project on top of that is clutter with a
 *    tutorial hat on.
 *  - **the returning account.** Answered once, remembered forever, never
 *    recreated — including after the project has been deleted, which is the
 *    end condition 23.8 writes down.
 *  - **the adopted guest vault that already had work in it.** That person has
 *    been using Lattice for an hour. They do not need to be shown what a
 *    project is.
 *
 * ## What "empty" means here, and why it is not zero
 *
 * A fresh vault is not empty: it ships the seed project the app has carried
 * since before projects existed, which owns any pre-phase-6 content. That is
 * not the user's work and must not count as it — otherwise the offer would
 * never be made to anybody. So "empty" means *nothing the seed did not put
 * there*, compared against the seed's own ids rather than against a count.
 *
 * Pure, so the three refusals can be asserted without a browser.
 */

export interface StarterOfferInput {
  starter: StarterState
  /** Entities in this vault that the seed did not create. */
  ownContent: number
  /** This visitor arrived holding an invitation. */
  invited: boolean
}

export function shouldOfferStarter(i: StarterOfferInput): boolean {
  return i.starter === 'pending' && !i.invited && i.ownContent === 0
}

/** The slice `ownContentCount` reads — the census's, because it is the census. */
export type OwnContentSource = CensusSource

/**
 * How much of this vault is the user's own.
 *
 * The same question 23.3's census answers, so it is the same computation:
 * two definitions of "what has this person actually made" would eventually
 * disagree, and the disagreement would show up as a starter project offered to
 * somebody who already has work.
 */
export function ownContentCount(s: OwnContentSource): number {
  return censusTotal(censusOf(s))
}

/** The same count, of the vault this page load holds. */
export function currentOwnContent(): number {
  return ownContentCount(useStore.getState())
}

/**
 * Did this visitor arrive holding an invitation?
 *
 * Read from the URL rather than from the invitation service: the token is
 * cleared only once the invitation is settled, so its presence is the honest
 * answer to "was this person sent here by somebody" for exactly as long as that
 * remains an open question.
 */
export function arrivedByInvitation(): boolean {
  if (typeof location === 'undefined') return false
  return !!new URLSearchParams(location.hash.slice(1)).get('invite')
}

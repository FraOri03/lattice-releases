import { useEffect, useLayoutEffect, useRef } from 'react'
import { useStore } from '@/store/useStore'
import { useOptionalAccount } from '@/lib/auth/AccountProvider'
import { useOnboardingStore } from '@/store/onboardingStore'
import { onboardingTravels, pushOnboarding, syncOnboarding } from '@/lib/onboarding/onboardingSync'
import { entrySurfaceFor } from '@/lib/onboarding/entrySurface'
import { arrivedByInvitation, currentOwnContent } from '@/lib/onboarding/starterOffer'
import { shouldOpenPath } from '@/lib/onboarding/openPath'
import { useUiStore } from '@/store/useUiStore'

/**
 * What happens when Lattice opens for the second, fifth and twentieth time
 * (23.8).
 *
 * Every other issue in phase 23 adds something to the *first* session. Without
 * one place that owns the exit they compound, and a tour, a checklist, a
 * starter project, an adoption notice and a set of teaching empty states are
 * all still on screen in week three. This is that place: the record travels, it
 * is counted once per open, and a returning session lands where the work is.
 *
 * It renders nothing. It is a component rather than a hook so it can be mounted
 * beside the other first-run surfaces and read as one of them.
 */
export function OnboardingBoot() {
  const ran = useRef(false)
  const answered = useRef(false)
  // decoration only: the boot runs with or without a signed-in identity
  const account = useOptionalAccount()

  // before the first paint: what this browser remembers already says that the
  // person may be new, and the answer that settles it is a request away
  useLayoutEffect(() => {
    if (answered.current || !greets()) return
    useUiStore.getState().openGuide('wait')
    // a slow server must not hold the product: Home comes, the path may follow
    const giveUp = window.setTimeout(uncover, MAX_WAIT_MS)
    return () => {
      window.clearTimeout(giveUp)
      uncover()
    }
  }, [])

  useEffect(() => {
    // StrictMode mounts effects twice in development; a session is one open
    if (ran.current) return
    ran.current = true

    useOnboardingStore.getState().count('sessions')
    if (account) useOnboardingStore.getState().count('signedIn')
    void syncOnboarding().then(() => {
      answered.current = true
      landReturning()
      // a profile that could not be read may have been through it already (47.2)
      const unread = __DESKTOP__ && !!account && !onboardingTravels()
      if (greets() && !unread) useUiStore.getState().openGuide('path')
      else uncover()
    })

    /**
     * Push after the record changes, coalesced.
     *
     * Every first-run surface writes to this store, several of them in the
     * same click — dismissing the tour marks a surface and finishes a counter —
     * and one request per write would be a request per keystroke of the
     * onboarding. A microtask-tail debounce collapses a burst into one.
     */
    let pending = 0
    const unsubscribe = useOnboardingStore.subscribe(() => {
      window.clearTimeout(pending)
      pending = window.setTimeout(() => void pushOnboarding(), 400)
    })
    return () => {
      window.clearTimeout(pending)
      unsubscribe()
    }
    // once per open, deliberately: the effect must not re-run when the
    // account arrives a moment later
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return null
}

/**
 * Where a returning session lands (23.8 §3).
 *
 * Home summarises the workspace, which is what somebody who has never seen it
 * needs and what somebody on their twentieth visit already knows. So it is a
 * choice, it is stored per account, and it is documented — `home` stays the
 * default because a summary is a safe landing and a project is not always the
 * one you meant.
 *
 * Three conditions, all of them deliberate:
 *
 *  - **only with a bare URL.** A deep link is a request to go somewhere, and a
 *    preference must never overrule one somebody sent you.
 *  - **only for a returning session.** A first session lands on Home whatever
 *    this says: there is nothing to go back to.
 *  - **only if the project is still there.** A landing preference pointing at a
 *    deleted project would be a startup error rather than a shortcut.
 */
function landReturning(): void {
  const { landing } = useOnboardingStore.getState()
  if (landing !== 'last-project') return
  if (entrySurfaceFor(location.search, location.hash) === 'sign-in') return

  const s = useStore.getState()
  const recent = s.recentProjectIds.find((id) => s.projects[id] && !s.projects[id].deletedAt)
  if (!recent) return
  s.setActiveProject(recent)
}

/**
 * Whether the first-run path opens by itself: for somebody who is new, once
 * (phase 42).
 *
 * It is decided after the sync, not before: a second device of an account that already
 * finished or skipped the path must hear that from the server before deciding,
 * or it would greet a person who has been through it. The rule itself is
 * `shouldOpenPath`, asserted without a browser — and like the landing choice it
 * yields to a link, because an arrival carrying an invitation or a deep link is
 * a request to go somewhere, not a first visit.
 */
function greets(): boolean {
  if (entrySurfaceFor(location.search, location.hash) === 'sign-in') return false
  const o = useOnboardingStore.getState()
  return shouldOpenPath({
    status: o.pathStatus,
    starter: o.starter,
    tourDismissed: o.tourDismissed,
    ownContent: currentOwnContent(),
    invited: arrivedByInvitation(),
  })
}

/** How long a first visit waits for its account's answer before Home is shown. */
const MAX_WAIT_MS = 2500

function uncover(): void {
  const ui = useUiStore.getState()
  if (ui.guideView === 'wait') ui.closeGuide()
}

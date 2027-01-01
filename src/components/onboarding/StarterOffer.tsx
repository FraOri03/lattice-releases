import { useEffect, useMemo, useState } from 'react'
import { useI18n } from '@/lib/i18n'
import { announce } from '@/lib/a11y/announcer'
import { useStore } from '@/store/useStore'
import { useOnboardingStore } from '@/store/onboardingStore'
import { createStarterProject } from '@/lib/onboarding/starterProject'
import {
  arrivedByInvitation,
  currentOwnContent,
  shouldOfferStarter,
} from '@/lib/onboarding/starterOffer'
import { IcPlus } from '@/components/Icons'

/**
 * The offer (23.4), and the two ways it ends.
 *
 * It is an offer rather than an act because two reasonable people want opposite
 * things here: somebody new needs the product to be non-empty before they can
 * tell what it is, and somebody experienced does not want a project they did
 * not ask for. Creating it is the default, declining is one click, and the
 * answer is remembered — which is the whole of the disagreement resolved.
 *
 * Whether it is offered at all is `shouldOfferStarter`'s decision and is
 * asserted there: an invited user, a returning account and an adopted guest
 * vault with work in it are all people this must not interrupt.
 */
export function StarterOffer() {
  const t = useI18n()
  const starter = useOnboardingStore((s) => s.starter)
  const setStarter = useOnboardingStore((s) => s.setStarter)
  const count = useOnboardingStore((s) => s.count)
  const setActiveProject = useStore((s) => s.setActiveProject)
  const [busy, setBusy] = useState(false)

  /**
   * Read once, on mount. Creating the project changes the count that decides
   * whether to offer it, and a live read would make the card disappear
   * mid-click for a reason the user cannot see.
   */
  const invited = useMemo(arrivedByInvitation, [])
  const [ownContent] = useState(currentOwnContent)

  const offering = shouldOfferStarter({ starter, ownContent, invited })

  useEffect(() => {
    if (offering) announce(t.starter.offerTitle)
  }, [offering, t.starter.offerTitle])

  useStarterLifecycle()

  if (!offering) return null

  const accept = () => {
    setBusy(true)
    const { projectId } = createStarterProject(t)
    setStarter('created', projectId)
    count('starterCreated')
    announce(t.starter.created(t.starter.project.name))
    // opening it is the point: a starter project nobody looks at is clutter
    setActiveProject(projectId)
  }

  const decline = () => {
    setStarter('declined', null)
    announce(t.starter.declined)
  }

  return (
    <section aria-labelledby="starter-offer" className="dh-offer anim-rise">
      <div className="min-w-0 flex-1 basis-80">
        <h2 id="starter-offer" className="dh-h2">
          {t.starter.offerTitle}
        </h2>
        <p className="dh-note">{t.starter.offerBody}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn dh-primary" disabled={busy} onClick={accept}>
          <IcPlus size={13} aria-hidden /> {t.starter.offerAccept}
        </button>
        <button className="btn" title={t.starter.offerDeclineHint} onClick={decline}>
          {t.starter.offerDecline}
        </button>
      </div>
    </section>
  )
}

/**
 * Notice when the starter project is gone (23.4, 23.8).
 *
 * "Deletable in one action" is only half a promise: the other half is that the
 * product does not put it back. `starter` already stops the offer the moment it
 * leaves `pending`, so this changes no behaviour — what it adds is the *record*
 * that the project was created and then deleted, which is the end condition
 * 23.8 asks to be stated rather than inferred, and the counter 23.10 needs to
 * answer "is the starter project kept or deleted?".
 *
 * Trashing counts as deleting. A project in the trash is not in the workspace,
 * and waiting for the thirty-day purge to notice would answer the question two
 * months after it was asked.
 */
function useStarterLifecycle(): void {
  const starter = useOnboardingStore((s) => s.starter)
  const starterProjectId = useOnboardingStore((s) => s.starterProjectId)
  const setStarter = useOnboardingStore((s) => s.setStarter)
  const count = useOnboardingStore((s) => s.count)
  const project = useStore((s) => (starterProjectId ? s.projects[starterProjectId] : undefined))

  useEffect(() => {
    if (starter !== 'created' || !starterProjectId) return
    if (project && !project.deletedAt) return
    setStarter('deleted')
    count('starterDeleted')
  }, [starter, starterProjectId, project, setStarter, count])
}

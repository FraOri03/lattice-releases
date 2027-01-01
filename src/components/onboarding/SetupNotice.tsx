import { useI18n } from '@/lib/i18n'
import { announce } from '@/lib/a11y/announcer'
import { useStore } from '@/store/useStore'
import { useOnboardingStore } from '@/store/onboardingStore'
import { setupProgress } from '@/lib/onboarding/setupProgress'
import { useSetupItems } from '@/lib/onboarding/useSetupItems'
import { IcX } from '@/components/Icons'

/**
 * "Am I done?" in one line, at the foot of Home (23.7).
 *
 * It was the whole list, above the projects: seven services, most of them
 * decided when the app was built, between somebody new and their own work. The
 * list is Settings → Connections, which already had a row for each; what is
 * left here is the sentence that matters — nothing is missing — the count, and
 * the way there.
 *
 * It keeps the list's rules: the count is real state (`useSetupItems`), it
 * holds only what this person could act on, and the line goes away by itself
 * when nothing is outstanding or for good when it is dismissed.
 */
export function SetupNotice() {
  const t = useI18n()
  const state = useOnboardingStore((s) => s.setup)
  const setSetup = useOnboardingStore((s) => s.setSetup)
  const count = useOnboardingStore((s) => s.count)
  const openSettings = useStore((s) => s.openSettings)
  const progress = setupProgress(useSetupItems())

  if (state !== 'pending' || progress.complete) return null

  const dismiss = () => {
    setSetup('dismissed')
    count('setupFinished')
    announce(t.setup.dismissed)
  }

  return (
    <section aria-labelledby="setup-notice" className="dh-setup">
      <h2 id="setup-notice" className="font-bold">
        {t.setup.title}
      </h2>
      <p className="min-w-0 flex-1 basis-72 text-muted">{t.setup.floor}</p>
      <span className="dh-state">{t.setup.progress(progress.done, progress.total)}</span>
      <button className="btn" onClick={() => openSettings('connections')}>
        {t.setup.openSettings}
      </button>
      <button className="icon-btn" aria-label={t.setup.dismiss} title={t.setup.dismissHint} onClick={dismiss}>
        <IcX size={13} />
      </button>
    </section>
  )
}

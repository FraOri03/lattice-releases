import { useStore } from '@/store/useStore'
import { guideEn, guideIt } from './guideMessages'

/**
 * The guide's strings, for the active locale (phase 42).
 *
 * Not spread into the main catalogue, on purpose: the guide is a lazily loaded
 * chunk, and its copy — both languages — is about six kilobytes of first-load
 * JavaScript that almost nobody reads on a given visit. Imported from here it
 * travels with the chunk that uses it. `guideIt` is still typed as
 * `typeof guideEn`, so a missing Italian key is still a compile error.
 *
 * Only components inside that chunk may import this module; the one label the
 * entry bundle needs (the menu item that opens the guide) lives in the main
 * catalogue as `onboarding.openGuide`.
 */
export function useGuideCopy(): (typeof guideEn)['guide'] {
  const locale = useStore((s) => s.locale)
  return (locale === 'it' ? guideIt : guideEn).guide
}

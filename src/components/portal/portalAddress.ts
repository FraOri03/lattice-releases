import type { Locale } from '@/types/model'
import { localeOfPath } from '@/lib/i18n/localePreference'
import { APP_PATH, PRERENDER_ID } from '@/lib/nav/landing'

/** What the landing page alone needs of its addresses and its static copy. */

export const landingPath = (locale: Locale): string => `/${locale}/`

/** Going on from the page: `/it/` names the page's language and nothing after it. */
export function leaveLanding(): void {
  if (localeOfPath(location.pathname)) {
    history.replaceState(history.state, '', APP_PATH + location.search + location.hash)
  }
}

export interface LeftByPrerender {
  /** How far down the static copy was read. */
  scrollTop: number
  /** A button pressed before the app was there to answer it. */
  pressed: string | undefined
}

/** Take the static copy's place, and say what the visitor had done with it. */
export function replacePrerender(): LeftByPrerender | null {
  const copy = document.getElementById(PRERENDER_ID)
  if (!copy) return null
  const left = {
    scrollTop: copy.querySelector('[data-portal]')?.scrollTop ?? 0,
    pressed: copy.dataset.pressed,
  }
  copy.remove()
  return left
}

import { messages } from '@/lib/i18n/catalogs'
import { preferredLocale } from '@/lib/i18n/localePreference'
import type { TokenState } from './AuthService'

/**
 * What each token state is called, everywhere it is shown (22.5, 22.7).
 *
 * The sync chip, the realtime chip, the account menu and
 * `driveDiagnostics` used to describe the same condition in four different
 * sentences. A user comparing two of those surfaces could not tell whether
 * they were looking at one problem or two, and 22.7's requirement that a
 * screen reader announce a state once means there has to be one state to
 * announce. The sentences are in `connectionMessages`, in both languages.
 */

/** True when the only way forward is an explicit user action. */
export const TOKEN_ACTIONABLE: Record<TokenState, boolean> = {
  ready: false,
  /**
   * The state 22.1 exists to stop calling an error. It is what every page
   * load starts in — the token lives in memory, and a deploy forces a
   * reload — and it ends on its own.
   */
  renewing: false,
  reauth: true,
  'not-connected': true,
  'signed-out': true,
  unconfigured: false,
}

/** The sentence for a state, in the one wording every surface uses. */
export function tokenStateDetail(state: TokenState): string {
  return messages[preferredLocale()].connection.tokenStates[state]
}

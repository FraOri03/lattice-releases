/**
 * The landing page's addresses, and the static copy of it the build leaves.
 *
 * `scripts/prerender.mjs` writes the landing page as HTML at `/`, `/en/` and
 * `/it/`, so a visitor and a crawler read it before any script runs. The app is
 * still one page at the root: `/en/` and `/it/` only say which language a
 * signed-out visitor asked for, and going on to anything else goes back to `/`.
 *
 * Which language an address names is `localeOfPath`, in `lib/i18n/localePreference`.
 *
 * Everybody downloads this file with the app. What only the landing page needs
 * is in `components/portal/portalAddress.ts`, which comes with it.
 */

/** Where the workspace lives: every link into it, and the address bar while in it. */
export const APP_PATH = '/'

/** The element the static copy is in. `public/landing-boot.js` names it too. */
export const PRERENDER_ID = 'prerender'

/** Take the static copy away, for whatever shows instead of the landing page. */
export function dropPrerender(): void {
  document.getElementById(PRERENDER_ID)?.remove()
}

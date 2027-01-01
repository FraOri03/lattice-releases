/*
 * Runs before the static landing page is painted (scripts/prerender.mjs).
 *
 * The page is for somebody signed out who reads its language. Anybody else would
 * see it flash before their workspace, their sign-in or their own language, so
 * it is hidden for them and the app starts on an empty page, as it always did.
 * Who will read this same page in the other language waits for it on its own white,
 * not on the app's dark.
 *
 * A file and not an inline script: the CSP allows none. The keys are the app's:
 * `lattice-account` (AuthService), `lattice-login-skipped` (AccountProvider),
 * `lattice-locale` (localePreference); the parameters are `entrySurface`'s.
 * `src/lib/nav/landing.test.ts` runs this file against them.
 */
;(function () {
  var root = document.documentElement
  var stored = function (key) {
    try {
      return localStorage.getItem(key)
    } catch (blocked) {
      return null
    }
  }
  var language = stored('lattice-locale')
  if (language !== 'en' && language !== 'it') {
    language = /^it/i.test(navigator.language || '') ? 'it' : 'en'
  }
  var open = !!stored('lattice-account') || stored('lattice-login-skipped') === '1'
  var sentSomewhere = /[?&][pmbeds]=[^&]/.test(location.search) || /[#&](invite|program)=[^&]/.test(location.hash)
  // `/en/` and `/it/` are read in the language they name; only the root follows the reader
  var otherLanguage = !/^\/(en|it)\/?$/.test(location.pathname) && root.lang !== language

  if (open || sentSomewhere) root.setAttribute('data-landing', 'off')
  else if (otherLanguage) root.setAttribute('data-landing', 'wait')
  if (open) document.title = 'Lattice'

  // the buttons are on screen before the app is: a press is kept, and answered when it arrives
  document.addEventListener('click', function (event) {
    var button = event.target.closest && event.target.closest('#prerender [data-way-in]')
    if (!button) return
    button.closest('#prerender').setAttribute('data-pressed', button.getAttribute('data-way-in'))
    button.setAttribute('aria-busy', 'true')
  })
})()

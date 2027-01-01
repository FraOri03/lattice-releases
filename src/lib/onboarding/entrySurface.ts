/**
 * Which surface a signed-out visitor lands on (23.1).
 *
 * The portal is for somebody who does not know what Lattice is. That is the
 * right default and the wrong answer for three arrivals:
 *
 *  - **an invitation link** (`#invite=<token>`). Somebody has already told
 *    this person what Lattice is; showing them a product page instead of the
 *    sign-in they were sent to is a step backwards, and the token is only
 *    redeemable once they are signed in.
 *  - **a deep link** (`?p=…`, `?d=…`, `?s=…`). A link into a project is a
 *    request to go somewhere specific. It survives the sign-in — `useUrlHistory`
 *    restores it afterwards — so the sign-in is the only thing between the
 *    visitor and where they were going, and a marketing page in the middle of
 *    that is an interruption.
 *  - **the Windows program** (`#program=…`), which opened the browser to sign
 *    its user in (47.2).
 *
 * Pure, and separate from `navUrl` on purpose: this is not a question about
 * what the navigable state IS, only about whether the URL carries any. It
 * therefore does not validate ids, and must not — an id that no longer resolves
 * still means "somebody sent me here", which is the whole signal.
 */

export type EntrySurface = 'portal' | 'sign-in'

/**
 * Params that mean the visitor was sent somewhere. `d` and `s` are included
 * because a link to a dashboard destination or a settings panel is still a
 * link somebody wrote deliberately.
 */
const NAVIGABLE_PARAMS = ['p', 'm', 'b', 'e', 'd', 's'] as const

export function entrySurfaceFor(search: string, hash: string): EntrySurface {
  const said = new URLSearchParams(hash.replace(/^#/, ''))
  if (said.get('invite') || said.get('program')) return 'sign-in'
  const params = new URLSearchParams(search)
  for (const key of NAVIGABLE_PARAMS) {
    // present-and-empty (`?p=`) is a malformed link rather than an intent
    if (params.get(key)) return 'sign-in'
  }
  return 'portal'
}

/** The same question, asked of the current location. */
export function entrySurface(): EntrySurface {
  // whoever opened the program knows what Lattice is
  if (__DESKTOP__) return 'sign-in'
  if (typeof location === 'undefined') return 'portal'
  return entrySurfaceFor(location.search, location.hash)
}

/**
 * Google's browser key in the tab, where the player looks for it.
 *
 * Out of `worldCity` so Settings → API keys, which keeps the key for the account
 * (`lib/pitch/mapKeys`), does not carry the city renderer into its chunk.
 * An exported deck has no vault: the tab is the one place every player of it
 * — the editor's preview, an audience window, a file opened by hand — can
 * read.
 */
const storageName = 'pitch.google.maps.browserKey'

export const validBrowserKey = (key: string) => /^AIza[\w-]{35}$/.test(key)

export function cityKey(win: Window, key?: string) {
  try {
    if (key !== undefined) {
      if (key && validBrowserKey(key)) win.sessionStorage.setItem(storageName, key)
      else win.sessionStorage.removeItem(storageName)
    }
    const value = win.sessionStorage.getItem(storageName) ?? ''
    return validBrowserKey(value) ? value : ''
  } catch {
    return key && validBrowserKey(key) ? key : ''
  }
}

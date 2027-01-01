import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from '@/App'
import { AppBoundary } from '@/components/ui/ErrorBoundary'
import { registerCreativeModes } from '@/lib/creative/modes'
import { detached } from '@/lib/async/detached'
import { isLoaded, loadLocale } from '@/lib/i18n/catalogs'
import { rememberLocale } from '@/lib/i18n/localePreference'
import { useStore } from '@/store/useStore'
import { keepShellOffline } from '@/lib/net/offlineShell'
import { programFetch } from '@/desktop/net'
import { starterId, vaultHasKey, vaultKey } from '@/lib/storage/vaultScope'
import { vaultUnreadable } from '@/lib/storage/vaultStorage'

/**
 * The Creative Core registers before the first render (phase 25).
 *
 * The switcher, the URL resolver and the command palette all read the mode
 * registry, and two of those run during the very first paint — so registration
 * is a boot step rather than a lazy one. It is idempotent and costs a handful
 * of Map writes; the engines behind the entries stay lazy, which is the part
 * that actually has a size.
 */
if (__DESKTOP__) window.fetch = programFetch(window.fetch.bind(window))
registerCreativeModes()
keepShellOffline()

// what a screen reader pronounces the page with, on every surface (40.17)
function sayLanguage(): void {
  const { locale } = useStore.getState()
  if (document.documentElement.lang !== locale) document.documentElement.lang = locale
}
sayLanguage()
useStore.subscribe(sayLanguage)

// dev-only handles for debugging from the browser console. Imported here and
// not at the top: a static import is the first load in production too, whatever
// the branch around its use says (see lib/dev/debugHandles.ts).
if (import.meta.env.DEV) {
  void import('@/lib/dev/debugHandles')
    .then(({ installDebugHandles }) => installDebugHandles())
    .catch(detached('debugHandles'))
}

/** The vault is on this device and will not open (40.10): say it, and touch nothing. */
function Unreadable(): never {
  throw new Error('This browser could not open your Lattice data. Nothing was changed: reload to try again.')
}

function start(): void {
  // never a white page (36.18): whatever fails, the page says so and offers a reload
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <AppBoundary>
        {vaultUnreadable() ? <Unreadable /> : <App />}
      </AppBoundary>
    </StrictMode>,
  )
}

// a vault whose starter project was given its own id (40.4): the drawings and
// the 3D scene follow before anything on screen can ask for them
const starter = starterId()
// and the words of the language this vault keeps, when the browser's own is
// another: once here, `rememberLocale` has the next visit ask for them first
const { locale } = useStore.getState()
rememberLocale(locale)
const words = isLoaded(locale) ? null : loadLocale(locale).catch(detached('loadLocale'))
// not in a vault that is closed: a sealed record opens only under the name it was sealed with
const moved = starter && !vaultUnreadable() ? import('@/lib/storage/rekeyDocuments').then((m) => m.rekeyDocuments(vaultKey('lattice-vault-blobs'), starter)).catch(detached('rekeyDocuments')) : null
// encrypted, and its key record gone from localStorage: there is another beside the vault
const restored =
  vaultUnreadable() && !vaultHasKey()
    ? import('@/lib/storage/seal/keyRecord').then((m) => m.restoreRecord()).then((found) => (found ? new Promise<never>(() => window.location.reload()) : undefined)).catch(detached('restoreRecord'))
    : null
if (words || moved || restored) void Promise.all([words, moved, restored]).finally(start)
else start()

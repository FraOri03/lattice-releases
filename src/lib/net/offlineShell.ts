/** Register `public/sw.js`, which lets the app open with the network off (40.11). */
export function keepShellOffline(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  const register = () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then(() => navigator.serviceWorker.ready)
      .then((registration) => {
        // everything fetched before it was there to see
        const fetched = performance.getEntriesByType('resource').map((entry) => entry.name)
        registration.active?.postMessage(fetched.filter((url) => url.startsWith(`${location.origin}/`)))
      })
      // refused (private window, storage blocked): the app needs the network to open, as before
      .catch((err) => console.info('[offline] not available here', err))
  }
  // the entry waits for the vault (40.10), so `load` may have been and gone
  if (document.readyState === 'complete') register()
  else window.addEventListener('load', register, { once: true })
}

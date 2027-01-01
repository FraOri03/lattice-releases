import { useEffect, useState } from 'react'
import { OpenAiProvider } from './LanguageAiProvider.js'
import { sessionClient } from '../auth/sessionClient.js'
import { RunPodAiProvider } from './RunPodAiProvider.js'

/**
 * Ask the deployment what it runs, once, when a surface mounts (27.2.2).
 *
 * Placement is synchronous — availability renders on the first frame — so it
 * reads the deployment's runtime answer out of the providers' caches, and this
 * is what fills them. The hosted provider's cache covers the GPU half; either
 * language provider fills the one cache both relays share. Each asks only when
 * there is something to ask: with no deployment backend and no key of the
 * user's own, neither sends a request.
 *
 * Returns a revision that changes when the answers land, for the caller's
 * memo to list — the same arrangement as `useLocalHealth`, whose answer is
 * not read either, only depended on.
 */
export function useAiCapabilities(): number {
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let live = true
    void Promise.allSettled([RunPodAiProvider.capabilities(), OpenAiProvider.capabilities()]).then(() => {
      if (live) setRevision((n) => n + 1)
    })
    // Who is signed in decides whether the deployment pays (40.2).
    const unsubscribe = sessionClient.subscribe(() => setRevision((n) => n + 1))
    return () => {
      live = false
      unsubscribe()
    }
  }, [])
  return revision
}

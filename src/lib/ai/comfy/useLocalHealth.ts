import { useEffect, useState } from 'react'
import { backendPreference, localEndpoint, subscribeEndpoint, wakeEngine } from '../localSettings.js'
import {
  cachedLocalHealth,
  localHealth,
  LOCAL_HEALTH_REFRESH_MS,
  type LocalHealth,
} from './health.js'

/**
 * Keep the local ComfyUI answer fresh for as long as a surface is showing it.
 *
 * ## The gap this closes
 *
 * `resolveBackendChoice` reads {@link cachedLocalHealth} — synchronous by
 * contract, because availability has to be renderable on the first frame and
 * a render cannot await a probe. That contract is right and it leaves a
 * question open: *who fills the cache?* Until this hook existed the answer
 * was "the settings row, and nothing else". So a user with a perfectly
 * healthy ComfyUI opened the AI panel, the cache was empty, `localHealthy`
 * came back false, and the surface reported the free engine as absent —
 * unless they happened to have visited Settings in the previous 30 seconds.
 *
 * ## Why it keeps asking
 *
 * Filling the cache once is not enough either. The answer expires after
 * {@link LOCAL_HEALTH_TTL_MS}, and a panel stays open longer than that: the
 * next re-render for any unrelated reason — a job ticking, a key pasted —
 * would recompute availability from an expired cache and flip a working
 * engine to "not answering" in front of the user. So while the surface is
 * mounted the answer is refreshed just before it goes stale.
 *
 * ## Why it does not always ask
 *
 * Two requests to a machine on the user's own network are not free of
 * meaning, even when they are free of cost. They are sent only when the
 * preference could actually land on the local engine — `auto` or `local`.
 * Somebody who chose the hosted backend, or switched AI off, has said that a
 * ComfyUI is not part of this, and probing for one anyway would be the app
 * looking around their network on a question nobody asked.
 *
 * The settings row keeps its own probe rather than using this: it checks an
 * address the user is *typing*, with a force button and a "checking" state,
 * which is a different job from keeping the stored answer warm.
 *
 * In the Windows program, showing the answer is also what starts the ComfyUI of
 * the PC (47.10), except where it is only being talked about: `starts`.
 */
export function useLocalHealth(nonce = 0, { starts = true } = {}): LocalHealth | null {
  const endpoint = localEndpoint()
  // read on every render rather than stored: the panel's own "use the hosted
  // backend instead" button writes it, and this must follow that click
  const preference = backendPreference()
  const wanted = preference === 'auto' || preference === 'local'
  const [health, setHealth] = useState<LocalHealth | null>(() => cachedLocalHealth(endpoint))

  useEffect(() => {
    if (!wanted) return
    let live = true
    const ask = (force: boolean) => {
      void localHealth(endpoint, force).then((answer) => {
        if (live) setHealth(answer)
      })
    }
    // `false`: a fresh answer from another surface is the same answer
    ask(false)
    const timer = setInterval(() => ask(true), LOCAL_HEALTH_REFRESH_MS)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [endpoint, wanted])

  useEffect(() => {
    if (__DESKTOP__ && wanted && starts) void wakeEngine(endpoint)
  }, [endpoint, wanted, starts, nonce])

  /*
   * The program says when its ComfyUI comes and goes, and that is a new answer.
   */
  useEffect(() => {
    if (!__DESKTOP__ || !wanted) return
    let live = true
    const stop = subscribeEndpoint(() => {
      if (localEndpoint() === endpoint) void localHealth(endpoint, true).then((answer) => live && setHealth(answer))
    })
    return () => {
      live = false
      stop()
    }
  }, [endpoint, wanted])

  /*
   * The caller's own "ask again", separate from the interval above so that
   * bumping it neither restarts that interval nor is swallowed by the cache.
   * `nonce === 0` is the initial render, which the effect above already
   * covers — probing twice on mount would be two requests to the user's
   * machine for one answer.
   */
  useEffect(() => {
    if (!wanted || nonce === 0) return
    let live = true
    void localHealth(endpoint, true).then((answer) => {
      if (live) setHealth(answer)
    })
    return () => {
      live = false
    }
  }, [nonce, endpoint, wanted])

  return wanted ? health : null
}

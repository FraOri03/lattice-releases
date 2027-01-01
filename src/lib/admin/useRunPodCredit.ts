import { useCallback, useEffect, useRef, useState } from 'react'
import type { RunPodCreditReading } from '@/lib/infra/runpodCredit'
import { useAdminSession } from './useAdminSession'

/**
 * The RunPod credit the sidebar's row shows, for the administrator who may see
 * it and for nobody else.
 *
 * ## Who asks
 *
 * Only an administrator's browser makes the request at all. Anyone else gets
 * `hidden` without a call: the balance is the operator's account's, so the row
 * says that instead of a number, and `/api/admin` would answer a stranger with
 * its one 404 anyway. As everywhere on this route, the flag this reads decides
 * what to *draw*; the server decides what to *say*.
 *
 * ## When it asks
 *
 * Once on arriving, and again when the card is opened if what it holds is
 * older than {@link STALE_MS}. Not on a timer: a balance read every thirty
 * seconds by a tab nobody is looking at is a request to RunPod and a line in
 * the audit trail for nothing, and the figure that matters is the one on the
 * screen when somebody looks.
 *
 * A request that fails outright (offline, a 500) keeps the reading it had and
 * says so by `stale` — the sidebar must not turn a lost connection into
 * "RunPod refused the key".
 */
export type RunPodCreditView =
  | { readonly status: 'hidden' }
  | { readonly status: 'loading' }
  /** The first request did not complete: offline, or the route failed. Nothing to show yet. */
  | { readonly status: 'failed' }
  | { readonly status: 'ready'; readonly reading: RunPodCreditReading; readonly stale: boolean }

/** How old a reading may be before opening the card asks again. */
export const STALE_MS = 30_000

export function useRunPodCredit(): { view: RunPodCreditView; refresh: () => void } {
  const { isAdmin } = useAdminSession()
  const [reading, setReading] = useState<RunPodCreditReading | null>(null)
  const [stale, setStale] = useState(false)
  const [refused, setRefused] = useState(false)
  const inFlight = useRef(false)
  const last = useRef(0)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const load = useCallback(async () => {
    if (inFlight.current) return
    inFlight.current = true
    // the admin client loads only here: the dashboard is on the first load, and the
    // browser of anyone but an administrator never needs the module
    const { askAdmin } = await import('./adminClient')
    const reply = await askAdmin<RunPodCreditReading>({ action: 'runpod-credit' })
    inFlight.current = false
    if (!alive.current) return
    last.current = Date.now()
    if (reply.ok) {
      setReading(reply.data)
      setStale(false)
    } else if (reply.refused) {
      // this session is not one the route exists for after all
      setRefused(true)
    } else {
      setStale(true)
    }
  }, [])

  useEffect(() => {
    if (isAdmin) void load()
  }, [isAdmin, load])

  const refresh = useCallback(() => {
    if (isAdmin && Date.now() - last.current >= STALE_MS) void load()
  }, [isAdmin, load])

  if (!isAdmin || refused) return { view: { status: 'hidden' }, refresh }
  if (!reading) return { view: stale ? { status: 'failed' } : { status: 'loading' }, refresh }
  return { view: { status: 'ready', reading, stale }, refresh }
}

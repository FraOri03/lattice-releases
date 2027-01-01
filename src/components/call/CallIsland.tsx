import { lazy, Suspense } from 'react'
import { useCall } from './CallProvider'

/**
 * The same module the join imported (`callLive.ts`), so by the time there is
 * a room this resolves from what is already loaded: no second request, and
 * nothing that can fail to arrive in the middle of a call.
 */
const CallIslandLive = lazy(() => import('./callLive').then((m) => ({ default: m.CallIslandLive })))

/**
 * The call island's place in the shell.
 *
 * It is nothing until there is a call, so what it draws (`CallIslandLive`)
 * and the LiveKit components that body is made of load with the call and not
 * with the app.
 */
export function CallIsland() {
  const { status, room } = useCall()
  if (status !== 'connected' || !room) return null
  return (
    <Suspense fallback={null}>
      <CallIslandLive room={room} />
    </Suspense>
  )
}

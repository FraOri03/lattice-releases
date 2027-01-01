import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ComponentType,
} from 'react'
import { flushSync } from 'react-dom'
import type { Room } from 'livekit-client'
import { useAccount } from '@/lib/auth/AccountProvider'
import { toast } from '@/components/ui/Toaster'
import { announce } from '@/lib/a11y/announcer'
import {
  mediaUnavailableMessage,
  mediaUnavailableReason,
  type MediaUnavailableReason,
} from '@/lib/media/mediaClient'
import type { MediaCapabilities } from '@/lib/media/mediaPermissions'
import type { CollabRole } from '@/types/collab'
import { notices } from '@/lib/i18n/notices'

/**
 * The project call, as the rest of the app reads it.
 *
 * ## Two halves, and why
 *
 * This provider is mounted at the workspace shell, so it loads with the app.
 * It used to construct the LiveKit `Room` as it mounted, which made
 * `livekit-client` and LiveKit's React components 560 kB of everybody's first
 * load — the largest single thing in it — for a call most sessions never
 * join.
 *
 * So the half that needs LiveKit is `LiveCall.tsx`, and it is imported by the
 * first press of Join. Until then this context answers for an idle call with
 * no room, which is what it said before anybody joined anyway. From then on
 * `LiveCall` is mounted beside the children — beside, never around, so its
 * arrival remounts nothing — and what it knows is what this context says.
 * The room it holds lives as long as this provider, exactly as before.
 *
 * Nothing in this file imports LiveKit at run time: `Room` here is a type.
 */

export type CallStatus = 'idle' | 'connecting' | 'connected' | 'error'

export interface CallContextValue {
  status: CallStatus
  error: string | null
  /** null while calls are available; a reason when the control must be disabled */
  unavailable: MediaUnavailableReason
  unavailableMessage: string
  room: Room | null
  role: CollabRole | null
  capabilities: MediaCapabilities | null
  micOn: boolean
  cameraOn: boolean
  screenOn: boolean
  /** in the call, but its connection dropped and is being made again */
  reconnecting: boolean
  /** put away what `error` says, once it has been read */
  clearError: () => void
  join: () => Promise<void>
  leave: () => Promise<void>
  toggleMic: () => Promise<void>
  toggleCamera: () => Promise<void>
  toggleScreenShare: () => Promise<void>
}

const CallContext = createContext<CallContextValue | null>(null)

export function useCall(): CallContextValue {
  const ctx = useContext(CallContext)
  if (!ctx) throw new Error('useCall must be used inside <CallProvider>')
  return ctx
}

type LiveCallComponent = ComponentType<{ onValue: (value: CallContextValue) => void }>

/** There is no call to leave, mute or share into before the first join. */
const nothing = async (): Promise<void> => {}

export function CallProvider({ children }: { children: React.ReactNode }) {
  const { account } = useAccount()
  const unavailable = mediaUnavailableReason(!!account)
  const unavailableMessage = mediaUnavailableMessage(unavailable)

  /** The half that holds the room, once it has been asked for. */
  const [Live, setLive] = useState<LiveCallComponent | null>(null)
  /** What that half last said. */
  const [live, setLiveValue] = useState<CallContextValue | null>(null)
  const liveRef = useRef<CallContextValue | null>(null)
  /** Between the press and the room: the module is on its way. */
  const [loading, setLoading] = useState(false)
  const loadingRef = useRef(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  const onValue = useCallback((value: CallContextValue) => {
    liveRef.current = value
    setLiveValue(value)
  }, [])

  /**
   * The first join brings the room with it; every later one is the room's own.
   *
   * It resolves when the join has, as it did when the room was always there,
   * so a caller that awaits it finds the call connected or refused. A module
   * that does not arrive (offline, as a rule) is an error this context
   * reports like any other failed join, and the next press tries again.
   */
  const join = useCallback(async () => {
    const already = liveRef.current
    if (already) return already.join()
    if (unavailable || loadingRef.current) return
    loadingRef.current = true
    setLoading(true)
    setLoadError(null)
    try {
      const { LiveCall } = await import('./callLive')
      // Mounted now, not when React next gets to it: the join below is the
      // room's own, and it is there to call only once the room is. `LiveCall`
      // says what it is in a layout effect, which this commit includes.
      flushSync(() => setLive(() => LiveCall))
      const mounted = liveRef.current
      if (!mounted) throw new Error('the call did not mount')
      await mounted.join()
    } catch {
      setLoadError(notices().callLoadFailed)
      toast.error(notices().callJoinFailed, notices().callLoadFailed)
      announce(notices().callJoinFailed)
    } finally {
      loadingRef.current = false
      setLoading(false)
    }
  }, [unavailable])

  const value = useMemo<CallContextValue>(() => {
    if (live) {
      // the room exists and its own join has not started yet: still "connecting"
      return loading && live.status === 'idle' ? { ...live, status: 'connecting' } : live
    }
    return {
      status: loading ? 'connecting' : loadError ? 'error' : 'idle',
      error: loadError,
      unavailable,
      unavailableMessage,
      room: null,
      role: null,
      capabilities: null,
      micOn: false,
      cameraOn: false,
      screenOn: false,
      reconnecting: false,
      clearError: () => setLoadError(null),
      join,
      leave: nothing,
      toggleMic: nothing,
      toggleCamera: nothing,
      toggleScreenShare: nothing,
    }
  }, [live, loading, loadError, unavailable, unavailableMessage, join])

  return (
    <CallContext.Provider value={value}>
      {children}
      {Live && <Live onValue={onValue} />}
    </CallContext.Provider>
  )
}

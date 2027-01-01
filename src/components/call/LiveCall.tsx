import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ConnectionError, ConnectionErrorReason, DisconnectReason, Room, RoomEvent } from 'livekit-client'
import { useStore } from '@/store/useStore'
import { useAccount } from '@/lib/auth/AccountProvider'
import { announce } from '@/lib/a11y/announcer'
import { toast } from '@/components/ui/Toaster'
import {
  fetchMediaGrant,
  mediaUnavailableMessage,
  mediaUnavailableReason,
  MEDIA_RENEW_AHEAD_MS,
  type MediaGrant,
} from '@/lib/media/mediaClient'
import type { MediaCapabilities } from '@/lib/media/mediaPermissions'
import type { CollabRole } from '@/types/collab'
import type { CallContextValue, CallStatus } from './CallProvider'
import { callWords } from '@/lib/i18n/callMessages'
import { stayOpen } from '@/lib/storage/stayOpen'

/**
 * Project call session (LiveKit).
 *
 * Deliberate boundaries:
 *  - LiveKit carries ONLY audio, camera and screen share. CRDT content,
 *    presence, cursors, comments, roles and content permissions stay with
 *    Liveblocks/Yjs and are untouched by anything in here.
 *  - Presence ≠ call. Being in the project does not join the call; joining is
 *    always an explicit user action.
 *  - The microphone and the camera are OFF on join. `room.connect()` publishes
 *    nothing, so the browser never prompts for device permission until the
 *    user actually presses mic, camera or screen share.
 *  - Mounted once at the workspace shell, above the section switch, so moving
 *    between Board / Document / Sheet / Presentation / Code / Graph / Split
 *    never remounts the room or drops the call.
 *  - Not in the first load. This module is the only one that constructs a
 *    `Room`, and it is reached through `callLive.ts`, which `CallProvider`
 *    imports when somebody joins.
 */

/**
 * Why a microphone, a camera or a screen did not start, in the reader's words:
 * the browser's are English and two of them long ("Permission denied"). Nothing
 * at all for a screen: the browser says `NotAllowedError` to whoever closes its
 * picker, and changing one's mind is not an error.
 */
function whyNot(e: unknown, what: keyof ReturnType<typeof callWords>['use']): string | null {
  const c = callWords()
  const name = (e as { name?: string } | null)?.name
  if (name === 'NotAllowedError') return what === 'screen' ? null : c.notAllowed(c.use[what])
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return c.notFound(c.use[what])
  if (name === 'NotReadableError') return c.busy(c.use[what])
  return `${c.failed(c.use[what])}.`
}

/**
 * The room and everything that drives it. It draws nothing: what it knows is
 * handed to `CallProvider`, which is the context the rest of the app reads.
 *
 * It is mounted by the first press of Join and stays for the life of the
 * provider, as the room it holds always did.
 */
export function LiveCall({ onValue }: { onValue: (value: CallContextValue) => void }) {
  const projectId = useStore((s) => s.activeProjectId)
  const { account } = useAccount()
  const [room] = useState(() => new Room({ adaptiveStream: true, dynacast: true }))
  const [status, setStatus] = useState<CallStatus>('idle')
  const [error, setError] = useState<string | null>(null)
  const [role, setRole] = useState<CollabRole | null>(null)
  const [capabilities, setCapabilities] = useState<MediaCapabilities | null>(null)
  const [micOn, setMicOn] = useState(false)
  const [cameraOn, setCameraOn] = useState(false)
  const [screenOn, setScreenOn] = useState(false)
  const [reconnecting, setReconnecting] = useState(false)
  const joiningRef = useRef(false)
  /** What the project refused, when it is this side that hangs up because of it. */
  const refusedRef = useRef<string | null>(null)
  const joinRef = useRef(() => {})
  /** The grant this call is running on, kept fresh (22.8). */
  const grantRef = useRef<MediaGrant | null>(null)
  const renewTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const unavailable = mediaUnavailableReason(!!account)
  const unavailableMessage = mediaUnavailableMessage(unavailable)

  const stopRenewing = useCallback(() => {
    if (renewTimer.current) clearTimeout(renewTimer.current)
    renewTimer.current = null
  }, [])

  /** Mirror the local publication state, including changes we did not initiate
   *  (e.g. the browser's own "Stop sharing" button ending a screen share). */
  const syncLocalState = useCallback(() => {
    const lp = room.localParticipant
    setMicOn(lp.isMicrophoneEnabled)
    setCameraOn(lp.isCameraEnabled)
    setScreenOn(lp.isScreenShareEnabled)
  }, [room])

  // people talk with nobody at the keys (48.5)
  useEffect(() => (status === 'idle' || status === 'error' ? undefined : stayOpen()), [status])

  useEffect(() => {
    const onDisconnected = (reason?: DisconnectReason) => {
      setReconnecting(false)
      // a join that fails, or is given up, is said by `join`
      if (joiningRef.current) return
      stopRenewing()
      grantRef.current = null
      setStatus('idle')
      setRole(null)
      setCapabilities(null)
      setMicOn(false)
      setCameraOn(false)
      setScreenOn(false)
      // The bar goes away with the call, so an ending nobody here asked for is
      // told where it stays readable, the one LiveKit has no reason for included: it used to be "You left the project call".
      const c = callWords()
      const refused = refusedRef.current
      refusedRef.current = null
      if (refused) toast.error(c.over, refused)
      else if (reason === DisconnectReason.CLIENT_INITIATED) announce(c.left)
      else if (reason === DisconnectReason.DUPLICATE_IDENTITY) {
        toast.info(c.elsewhere, c.elsewhereWhy)
        announce(`${c.elsewhere}. ${c.elsewhereWhy}`)
      } else if (reason === DisconnectReason.PARTICIPANT_REMOVED) {
        toast.warning(c.removed)
        announce(c.removed)
      } else {
        toast.error(c.dropped, c.droppedWhy, { label: c.rejoin, run: () => joinRef.current() })
        announce(`${c.dropped}. ${c.droppedWhy}`)
      }
    }
    const onReconnecting = () => {
      setReconnecting(true)
      announce(callWords().reconnecting)
    }
    const onReconnected = () => {
      setReconnecting(false)
      announce(callWords().back)
    }
    const onLocalPublished = () => syncLocalState()
    const onLocalUnpublished = () => syncLocalState()

    room
      .on(RoomEvent.Disconnected, onDisconnected)
      .on(RoomEvent.SignalReconnecting, onReconnecting)
      .on(RoomEvent.Reconnecting, onReconnecting)
      .on(RoomEvent.Reconnected, onReconnected)
      .on(RoomEvent.LocalTrackPublished, onLocalPublished)
      .on(RoomEvent.LocalTrackUnpublished, onLocalUnpublished)
      .on(RoomEvent.TrackMuted, syncLocalState)
      .on(RoomEvent.TrackUnmuted, syncLocalState)

    return () => {
      room
        .off(RoomEvent.Disconnected, onDisconnected)
        .off(RoomEvent.SignalReconnecting, onReconnecting)
        .off(RoomEvent.Reconnecting, onReconnecting)
        .off(RoomEvent.Reconnected, onReconnected)
        .off(RoomEvent.LocalTrackPublished, onLocalPublished)
        .off(RoomEvent.LocalTrackUnpublished, onLocalUnpublished)
        .off(RoomEvent.TrackMuted, syncLocalState)
        .off(RoomEvent.TrackUnmuted, syncLocalState)
    }
  }, [room, syncLocalState, stopRenewing])

  const leave = useCallback(async () => {
    await room.disconnect()
  }, [room])

  /**
   * Keep the call's grant alive, and keep it honest (22.8).
   *
   * `api/realtime/media-token.ts` minted a two-hour token with a comment
   * saying the client re-requests when it expires. The client did no such
   * thing — `RoomEvent.Disconnected` was the only thing it handled, and
   * there was no timer, no refresh and no second call to the endpoint. A
   * call that outlived its token could not re-establish itself, and the
   * failure landed in the middle of a meeting.
   *
   * ## Why this is not a two-line timer
   *
   * The token carries a role scope minted server-side from the project
   * ACL, so it is a snapshot exactly like the Liveblocks one in 22.15. A
   * refresh that only re-signed would hand somebody whose access had just
   * been revoked another hour of it. The endpoint re-reads the ACL on
   * every call, so asking again *is* the re-authorization — and a refusal
   * ends the participation rather than being retried.
   *
   * ## What it cannot do, stated rather than implied
   *
   * `livekit-client` exposes no public way to replace the token on a live
   * room: `Room.prepareConnection(url, token)` is the only door, and it
   * primes the *next* connection. So this does not swap a token
   * mid-session — it keeps a live one ready, which is what a reconnect
   * needs, and it bounds how long a revoked participant can rejoin.
   */
  const scheduleRenew = useCallback(
    (grant: MediaGrant) => {
      stopRenewing()
      grantRef.current = grant
      /**
       * A server that did not report an expiry gets the TTL it used to
       * mint with — never NaN, which `setTimeout` treats as 1ms and would
       * turn the renewal into a spin.
       */
      const expiresAt = Number.isFinite(grant.expiresAt)
        ? grant.expiresAt
        : Date.now() + 60 * 60_000
      const due = expiresAt - MEDIA_RENEW_AHEAD_MS - Date.now()
      renewTimer.current = setTimeout(
        () => {
          renewTimer.current = null
          void renew()
        },
        Math.max(0, due),
      )
    },
    // `renew` is defined below and is stable for the life of the provider
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stopRenewing],
  )

  const renew = useCallback(async () => {
    if (room.state === 'disconnected') {
      stopRenewing()
      return
    }
    let grant: MediaGrant
    try {
      grant = await fetchMediaGrant(projectId)
    } catch (e) {
      /**
       * The message comes BEFORE the disconnection, which is the whole
       * point: a call that ends without saying why reads as a network
       * fault, and the person spends the next minute reconnecting to
       * something that will refuse them again.
       */
      const why = e instanceof Error ? e.message : callWords().accessEnded
      setError(why)
      refusedRef.current = why
      announce(callWords().ending(why))
      stopRenewing()
      await room.disconnect()
      return
    }
    // A demotion mid-call is visible immediately rather than at the next
    // join: the controls the new role cannot use disappear now.
    setRole(grant.role)
    setCapabilities(grant.capabilities)
    // Hands the SDK a live token, so a reconnection it starts on its own
    // does not fail on an expired one.
    void room.prepareConnection(grant.url, grant.token).catch(() => {
      // priming is an optimisation; a failure here is not the call ending
    })
    scheduleRenew(grant)
  }, [projectId, room, scheduleRenew, stopRenewing])

  // a call belongs to ONE project: switching project ends it rather than
  // silently keeping you in a room you can no longer see
  const previousProject = useRef(projectId)
  useEffect(() => {
    if (previousProject.current !== projectId) {
      previousProject.current = projectId
      if (room.state !== 'disconnected') void leave()
    }
  }, [projectId, room, leave])

  /**
   * Timers in a background tab are throttled to minutes, so a call left in
   * a hidden tab can sail past the renewal it had scheduled. The same
   * reason `AuthService` re-schedules on `visibilitychange`, and the same
   * fix: check on the way back (22.8).
   */
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      const grant = grantRef.current
      if (!grant || room.state === 'disconnected') return
      if (grant.expiresAt - MEDIA_RENEW_AHEAD_MS <= Date.now()) void renew()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [room, renew])

  // disconnect on unmount so a hot reload or sign-out cannot leave a live room
  useEffect(() => {
    return () => {
      stopRenewing()
      void room.disconnect()
    }
  }, [room, stopRenewing])

  const join = useCallback(async () => {
    if (unavailable || joiningRef.current || room.state !== 'disconnected') return
    joiningRef.current = true
    setStatus('connecting')
    setError(null)
    try {
      const grant = await fetchMediaGrant(projectId)
      // connect only — no tracks are published, so no device prompt yet
      await room.connect(grant.url, grant.token)
      setRole(grant.role)
      setCapabilities(grant.capabilities)
      scheduleRenew(grant)
      setStatus('connected')
      announce(callWords().joined)
    } catch (e) {
      const c = callWords()
      const fromRoom = e instanceof ConnectionError
      if (fromRoom && e.reason === ConnectionErrorReason.Cancelled) {
        // the project was changed while the call was opening
        setStatus('idle')
        return
      }
      const why = fromRoom ? c.unreachable : e instanceof Error ? e.message : c.joinFailed
      setStatus('error')
      setError(why)
      toast.error(c.joinFailedSaid, why)
      announce(c.joinFailedSaid)
    } finally {
      joiningRef.current = false
    }
  }, [projectId, room, unavailable, scheduleRenew])

  useEffect(() => {
    joinRef.current = () => void join()
  }, [join])

  const clearError = useCallback(() => setError(null), [])

  /** Do it if the role allows; true once it is done. */
  const guard = useCallback(
    async (allowed: boolean, action: () => Promise<unknown>, what: keyof ReturnType<typeof callWords>['use']) => {
      if (status !== 'connected') return false
      const c = callWords()
      if (!allowed) {
        setError(c.denied(c.use[what]))
        announce(c.denied(c.use[what]))
        return false
      }
      setError(null)
      try {
        await action()
        syncLocalState()
        return true
      } catch (e) {
        // most often: the user dismissed the browser permission prompt
        const why = whyNot(e, what)
        setError(why)
        if (why) announce(why)
        syncLocalState()
        return false
      }
    },
    [status, syncLocalState],
  )

  const toggleMic = useCallback(async () => {
    const next = !room.localParticipant.isMicrophoneEnabled
    const done = await guard(
      !!capabilities?.audio,
      () => room.localParticipant.setMicrophoneEnabled(next),
      'mic',
    )
    if (done) announce(next ? callWords().micIsOn : callWords().micIsOff)
  }, [room, capabilities, guard])

  const toggleCamera = useCallback(async () => {
    const next = !room.localParticipant.isCameraEnabled
    const done = await guard(
      !!capabilities?.video,
      () => room.localParticipant.setCameraEnabled(next),
      'camera',
    )
    if (done) announce(next ? callWords().cameraIsOn : callWords().cameraIsOff)
  }, [room, capabilities, guard])

  const toggleScreenShare = useCallback(async () => {
    const next = !room.localParticipant.isScreenShareEnabled
    const done = await guard(
      !!capabilities?.screenShare,
      () => room.localParticipant.setScreenShareEnabled(next, { audio: true }),
      'screen',
    )
    if (done) announce(next ? callWords().screenIsOn : callWords().screenIsOff)
  }, [room, capabilities, guard])

  const value = useMemo<CallContextValue>(
    () => ({
      status,
      error,
      unavailable,
      unavailableMessage,
      room: status === 'connected' ? room : null,
      role,
      capabilities,
      micOn,
      cameraOn,
      screenOn,
      reconnecting,
      clearError,
      join,
      leave,
      toggleMic,
      toggleCamera,
      toggleScreenShare,
    }),
    [
      status,
      error,
      unavailable,
      unavailableMessage,
      room,
      role,
      capabilities,
      micOn,
      cameraOn,
      screenOn,
      reconnecting,
      clearError,
      join,
      leave,
      toggleMic,
      toggleCamera,
      toggleScreenShare,
    ],
  )

  // A layout effect, so the first word is out by the time the commit that
  // mounted this returns: `CallProvider` mounts it synchronously and joins
  // through what it said, without waiting for a render nobody has scheduled.
  useLayoutEffect(() => {
    onValue(value)
  }, [value, onValue])

  return null
}

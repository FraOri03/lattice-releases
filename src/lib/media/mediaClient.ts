import { env, hasMediaCalls } from '@/lib/env'
import { authService } from '@/lib/auth/AuthService'
import { NotAuthenticatedError, sessionClient } from '@/lib/auth/sessionClient'
import { messages } from '@/lib/i18n/catalogs'
import { preferredLocale } from '@/lib/i18n/localePreference'
import type { CollabRole } from '@/types/collab'
import type { MediaCapabilities } from './mediaPermissions'

/**
 * Client half of the project-call handshake. It only ever ASKS: the role and
 * the capabilities in the answer are derived server-side from the project ACL
 * (api/realtime/media-token.ts) and are already baked into the signed token.
 * Nothing here can widen them — the UI uses `capabilities` purely to hide
 * controls the server would refuse anyway.
 */

export interface MediaGrant {
  token: string
  url: string
  room: string
  role: CollabRole
  capabilities: MediaCapabilities
  /**
   * Epoch ms after which this token can no longer be used to join (22.8).
   *
   * The server's own number, so the refresh is timed from the token rather
   * than from a constant the client would have to keep in step with
   * `api/realtime/media-token.ts`. Falls back to an hour for a server that
   * predates this field.
   */
  expiresAt: number
}

/** Refresh this long before the cliff — the shape `AuthService` uses. */
export const MEDIA_RENEW_AHEAD_MS = 5 * 60_000

/** Why calls are unavailable, in words a user can act on. */
export type MediaUnavailableReason =
  | 'not-configured'
  | 'signed-out'
  | null

export function mediaUnavailableReason(signedIn: boolean): MediaUnavailableReason {
  if (!hasMediaCalls) return 'not-configured'
  if (!signedIn) return 'signed-out'
  return null
}

export function mediaUnavailableMessage(reason: MediaUnavailableReason): string {
  return reason ? messages[preferredLocale()].connection.callUnavailable[reason] : ''
}

/**
 * Ask the server for a LiveKit grant for this project. Throws with the
 * server's own explanation (including the honest 501 when calls are not
 * configured) so the UI never invents a reason.
 */
export async function fetchMediaGrant(projectId: string): Promise<MediaGrant> {
  const res = await sessionClient
    .post(env.mediaTokenUrl, { projectId }, () => authService.getAccessToken())
    .catch((err: unknown) => {
      if (err instanceof NotAuthenticatedError) {
        throw new Error(mediaUnavailableMessage('signed-out'))
      }
      throw err
    })
  const body = (await res.json().catch(() => null)) as
    | (Partial<MediaGrant> & { error?: string })
    | null
  if (!res.ok || !body?.token) {
    throw new Error(body?.error || messages[preferredLocale()].connection.callFailed(res.status))
  }
  return {
    token: body.token,
    // the server echoes the configured URL; fall back to the build-time one
    url: body.url || env.livekitUrl,
    room: body.room ?? '',
    role: body.role as CollabRole,
    capabilities: body.capabilities as MediaCapabilities,
    // an hour, matching the server's own TTL, for a deployment still
    // running a build that predates this field (22.8)
    expiresAt: body.expiresAt ?? Date.now() + 60 * 60_000,
  }
}

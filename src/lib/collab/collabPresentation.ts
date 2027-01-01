import { useMemo } from 'react'
import { useAccount } from '@/lib/auth/AccountProvider'
import { useSyncStore } from '@/lib/sync/syncStore'
import { hasRealtimeBackend } from '@/lib/env'
import { messages, useI18n } from '@/lib/i18n'
import type { Catalog } from '@/lib/i18n'

/**
 * collabPresentation — the ONE place that decides how the collaboration
 * state is described across the whole UI (COL-1 / issue #9).
 *
 * The honest question the product must answer is: "when I see presence and a
 * Share button, what does 'collaborate' actually mean right now?" The answer
 * is derived from the active provider's real capability signals — a
 * configured realtime backend + a Google identity — not from scattered env
 * reads. Every surface (RealtimeStatusChip, TopBar presence/Share, ShareDialog)
 * pulls its wording from here so nothing can drift or over-promise.
 */

export type CollabTier = 'realtime' | 'drive' | 'local'

export interface CollabMode {
  tier: CollabTier
  /** short chip/badge word, e.g. "Live" · "Drive" · "This browser" */
  shortLabel: string
  /** who a change reaches, e.g. "everyone, live" · "same Google Drive" */
  scopeLabel: string
  /** presence-badge word next to avatars: "live" · "Drive" · "same browser" */
  presenceScope: string
  /** one-line, honest summary of what collaboration currently delivers */
  description: string
  /** true ONLY when cross-device realtime is actually available */
  isRealtime: boolean
}

export interface CollabModeInputs {
  /** VITE_REALTIME_BACKEND=liveblocks was baked into this build */
  hasRealtimeBackend: boolean
  /** an account the server knows is signed in, by Google or an e-mail code (mock accounts do not count) */
  serverSignedIn: boolean
  /** this project's Google Drive folder is connected for sync */
  driveConnected: boolean
}

/**
 * Pure tier derivation. Realtime wins only when the backend is configured AND
 * such an account is signed in (exactly the RealtimeCollaborationProvider
 * availability condition). Otherwise we degrade honestly to Drive polling, or
 * — with no Drive either — to same-browser tabs.
 */
export function deriveCollabMode(
  i: CollabModeInputs,
  words: Catalog['connection']['collabModes'] = messages.en.connection.collabModes,
): CollabMode {
  const tier: CollabTier =
    i.hasRealtimeBackend && i.serverSignedIn ? 'realtime' : i.driveConnected ? 'drive' : 'local'
  return { tier, isRealtime: tier === 'realtime', ...words[tier] }
}

/**
 * Live collaboration mode, reactive to login/logout and Drive connect/
 * disconnect (the two signals that actually change what "collaborate" means).
 */
export function useCollabMode(): CollabMode {
  const account = useAccount().account
  const provider = useSyncStore((s) => s.provider)
  const words = useI18n().connection.collabModes
  return useMemo(
    () =>
      deriveCollabMode(
        {
          hasRealtimeBackend,
          serverSignedIn: !!account && account.providers.some((p) => p === 'google' || p === 'email'),
          driveConnected: provider === 'google-drive',
        },
        words,
      ),
    [account, provider, words],
  )
}

import { useAccount } from '@/lib/auth/AccountProvider'
import { useSyncStore } from '@/lib/sync/syncStore'
import { githubProvider } from '@/lib/github/GithubCodeProvider'
import { hasAnyByokKey } from '@/lib/ai/byok'
import {
  hasAiBackend,
  hasConversionBackend,
  hasGoogleAuth,
  hasMediaCalls,
  hasRealtimeBackend,
} from '@/lib/env'
import { deriveConnections, type ServiceStatus } from './connections'

/**
 * The real state of every optional connection, read once and shared.
 *
 * Extracted from the connections panel because 23.7 adds a second reader — the
 * set-up surface — and two readers assembling the same eight inputs by hand is
 * how they end up disagreeing. That disagreement is exactly the failure the
 * set-up surface exists to remove: 23.7's requirement is that progress is
 * derived from real state and never from "the user clicked the button", and a
 * second copy of the derivation is a second place for it to stop being real.
 *
 * A hook rather than a selector because three of the inputs are subscriptions
 * (the account, the sync engine) and two are module reads that a re-render is
 * the only thing that refreshes.
 */
export function useConnections(): ServiceStatus[] {
  const { account, authKind } = useAccount()
  const provider = useSyncStore((s) => s.provider)

  return deriveConnections({
    googleSignedIn: !!account && account.providers.includes('google'),
    serverSignedIn: !!account && account.providers.some((p) => p === 'google' || p === 'email'),
    driveConnected: authKind === 'google' && provider === 'google-drive',
    githubConnected: githubProvider.isConnected(),
    hasGoogleAuth,
    hasRealtimeBackend,
    hasMediaCalls,
    hasConversionBackend,
    hasAiBackend,
    // the user's own key is a different answer from the build's backend
    hasAiKey: hasAnyByokKey(),
  })
}

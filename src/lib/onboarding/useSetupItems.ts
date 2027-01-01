import { useMemo } from 'react'
import { useCollabStore } from '@/lib/collab/collabStore'
import { currentIdentity } from '@/lib/collab/localIdentity'
import { useConnections } from '@/lib/settings/useConnections'
import { useOnboardingStore } from '@/store/onboardingStore'
import { setupItems, type SetupItem } from './setupProgress'

/** The set-up rows as they are now: Home counts them, Settings lists them. */
export function useSetupItems(): SetupItem[] {
  const connections = useConnections()
  const skipped = useOnboardingStore((s) => s.setupSkipped)
  const members = useCollabStore((s) => s.members)

  /**
   * Projects that have somebody in them who is not you. Counted from the
   * membership records rather than from "an invitation was sent", for the same
   * reason the connections are: an invitation that was never accepted is not a
   * collaborator.
   */
  const collaborators = useMemo(() => {
    const me = currentIdentity().userId
    return Object.values(members).filter((list) =>
      list.some((m) => m.userId !== me && m.status === 'active'),
    ).length
  }, [members])

  return useMemo(
    () => setupItems({ connections, skipped, collaborators }),
    [connections, skipped, collaborators],
  )
}

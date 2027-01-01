import { KindTile } from './look'
import { useState } from 'react'
import { useStore } from '@/store/useStore'
import { useI18n } from '@/lib/i18n'
import { useAccountIndex } from '@/lib/dashboard/accountIndex'
import { projectBootstrap } from '@/lib/collab/projectBootstrap'
import { toast } from '@/components/ui/Toaster'
import { IcCloudOff } from '@/components/Icons'
import type { CollabRole } from '@/types/collab'

/**
 * Projects the account has and this device has not (24.9).
 *
 * This is what the account index is *for*. Before it, a machine that had
 * never run Lattice showed nothing until content finished downloading — and
 * what downloads is the content, so there was no moment at which the surface
 * could say "here is what you own, one of these is on its way". The tree
 * arrives first; these rows are the part of it that has no local record yet.
 *
 * Each row is honest about its own state rather than pretending to be a card:
 * a name, and a mark saying it is not here. Opening one runs the same
 * `projectBootstrap` sequence the invite link and `Shared with me` use — one
 * sequence, so the error handling written once there is the error handling
 * all three get.
 *
 * The two footings read differently on purpose. A `membership` row is one the
 * server vouches for, and a copy can be fetched through the project's room.
 * An `unverified` row is one only this account's own devices have ever
 * asserted — a local-first project that was never shared — so the only thing
 * that can hand it over is a device that already holds it, and the row says
 * that instead of promising a fetch that has nowhere to go.
 *
 * The section disappears entirely when the index is unavailable, which is the
 * offline and no-database case. Not knowing what an account owns and knowing
 * it owns nothing are different claims, and only one of them is safe to make.
 */
export function NotHereYet() {
  const t = useI18n()
  const { shells, unavailable, loaded } = useAccountIndex()
  const setActiveProject = useStore((s) => s.setActiveProject)
  const [busy, setBusy] = useState<string | null>(null)

  if (!loaded || unavailable || shells.length === 0) return null

  /**
   * `role` is a shortcut, not a permission: `bootstrap` takes it only to skip
   * a round trip when the membership is already known. An `unverified` entry
   * has no role to pass — nobody has corroborated it — so it passes none and
   * lets the server answer, which is the same thing an invite link does.
   */
  const open = async (projectId: string, role: CollabRole | null) => {
    setBusy(projectId)
    const result = await projectBootstrap.bootstrap(projectId, role ?? undefined)
    setBusy(null)
    if (result.ok) setActiveProject(projectId)
    else toast.error(t.accountIndex.openFailed, t.honest.shared.failed[result.reason])
  }

  return (
    <section aria-labelledby="dash-not-here" className="mb-14">
      <h2
        id="dash-not-here"
        className="dh-h2"
      >
        {t.accountIndex.title}
      </h2>
      <p className="dh-note">{t.accountIndex.why}</p>
      <ul className="dh-rows mt-2">
        {shells.map((entry) => (
          <li
            key={entry.id}
          >
            <KindTile kind="project" />
            <button
              className="min-w-0 flex-1 cursor-pointer text-left disabled:cursor-progress"
              disabled={busy === entry.id}
              onClick={() => void open(entry.id, entry.role)}
            >
              <span className="dh-row-name">
                {entry.name || t.accountIndex.unnamed}
              </span>
              <span className="dh-row-meta">
                {busy === entry.id
                  ? t.accountIndex.fetching
                  : entry.authority === 'membership'
                    ? t.accountIndex.rowHint
                    : t.accountIndex.rowHintLocalOnly}
              </span>
            </button>
            {/* shape plus word, never colour alone (13.5 §2.7) */}
            <span className="dh-state">
              <IcCloudOff size={10} aria-hidden />
              {t.accountIndex.notLocal}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

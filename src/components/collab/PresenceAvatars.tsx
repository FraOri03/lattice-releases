import { useStore } from '@/store/useStore'
import { useI18n } from '@/lib/i18n'
import { usePeers, useRoleLookup } from '@/lib/collab/useCollab'
import { useCollabMode } from '@/lib/collab/collabPresentation'
import { AdminMark } from '@/components/collab/AdminMark'
import { IcCloud, IcInfo } from '@/components/Icons'
import { ROLE_LABEL, type CollabRole, type PresencePeer } from '@/types/collab'

/**
 * PresenceAvatars — stacked avatars of everyone active in this project,
 * shown in the top bar. Tooltip says where each person is.
 *
 * COL-1 (issue #9): when cross-device realtime is off, a scope badge marks
 * exactly what "active" means — tabs of this browser, or Drive polling — so
 * the avatars never imply live remote collaboration that isn't configured.
 * The wording comes from the central collabPresentation source of truth.
 */

function locationLabel(peer: PresencePeer): string {
  if (peer.editing) return `editing ${peer.editing.title}`
  if (peer.location.entityTitle) return `viewing ${peer.location.entityTitle}`
  return `in ${peer.location.mode} view`
}

function PeerAvatar({
  peer,
  scope,
  role,
  adminLabel,
}: {
  peer: PresencePeer
  scope: string
  role: CollabRole | undefined
  /** The mark's tooltip, built by the parent that holds the i18n table. */
  adminLabel: string
}) {
  /**
   * The editing dot and the admin badge want the same corner, so the dot
   * moves to the top when both are on. Two marks stacked on 24px is already
   * the limit; overlapping them would make neither readable.
   */
  const marked = role === 'owner' || role === 'admin'
  /**
   * The name, the place and the role, as one accessible name (22.7).
   *
   * A `title` is a tooltip: it is not reliably announced, and everything
   * that distinguished one peer from another here — the ring colour, the
   * editing dot, the admin ring — was colour or shape with no text
   * alternative. `role="img"` plus a label makes the avatar one object
   * that says who it is, which is also what makes it readable in a
   * greyscale screenshot pasted into a bug report.
   */
  const description = `${peer.name} — ${locationLabel(peer)} · ${scope}`
  return (
    <span className="-ml-1.5 flex first:ml-0">
      <AdminMark role={role} size={24} label={adminLabel}>
        <span
          role="img"
          aria-label={role ? `${description} · ${ROLE_LABEL[role]}` : description}
          className="relative flex h-6 w-6 items-center justify-center overflow-hidden rounded-full border-2 bg-panel2 text-[10px] font-bold"
          style={{ borderColor: peer.color }}
          title={description}
        >
          {peer.avatarUrl ? (
            <img src={peer.avatarUrl} alt="" className="h-full w-full object-cover" />
          ) : (
            <span style={{ color: peer.color }} aria-hidden>
              {peer.name.slice(0, 1).toUpperCase()}
            </span>
          )}
          {peer.editing && (
            <span
              className={`absolute right-0 h-1.5 w-1.5 rounded-full ${marked ? 'top-0' : 'bottom-0'}`}
              style={{ background: peer.color }}
              aria-hidden
            />
          )}
        </span>
      </AdminMark>
    </span>
  )
}

/**
 * `labelled` comes from the bar (see lib/layout/topBarFit) — the scope badge is
 * the widest, least urgent thing here, so it is the first to go when the bar
 * is tight and it comes back inside the roomy "···" panel.
 */
export function PresenceAvatars({ labelled = true }: { labelled?: boolean }) {
  const peers = usePeers()
  const mode = useCollabMode()
  const roleOf = useRoleLookup()
  const t = useI18n()
  const projectName = useStore((s) => s.projects[s.activeProjectId]?.name ?? '')
  if (!peers.length) return null
  const shown = peers.slice(0, 4)
  const extra = peers.length - shown.length
  const scopeWord =
    mode.tier === 'realtime'
      ? 'live'
      : mode.tier === 'drive'
        ? 'same Google Drive'
        : 'same browser'
  return (
    <div
      className="flex flex-none items-center gap-1.5"
      aria-label={`${peers.length} other ${peers.length === 1 ? 'person' : 'people'} active — ${mode.scopeLabel}`}
    >
      <div className="flex items-center">
        {shown.map((p) => {
          const role = roleOf(p.userId)
          return (
            <PeerAvatar
              key={p.sessionId}
              peer={p}
              scope={scopeWord}
              role={role}
              adminLabel={`${p.name} · ${role ? t.share.adminMark(t.roles[role], projectName) : ''}`}
            />
          )
        })}
        {extra > 0 && (
          <span className="-ml-1.5 flex h-6 w-6 items-center justify-center rounded-full border-2 border-bord bg-panel2 text-[9px] font-bold text-muted">
            +{extra}
          </span>
        )}
      </div>
      {!mode.isRealtime && labelled && (
        <span
          className="flex items-center gap-1 rounded-full border border-bord bg-panel2 px-1.5 py-0.5 text-[9.5px] font-medium whitespace-nowrap text-muted"
          title={mode.description}
        >
          {mode.tier === 'drive' ? <IcCloud size={11} /> : <IcInfo size={11} />}
          {mode.presenceScope}
        </span>
      )}
    </div>
  )
}

import { fieldStyle, projectLook } from '@/components/dashboard/look'
import type { ReactNode } from 'react'
import { useStore } from '@/store/useStore'
import { useLocale } from '@/lib/i18n'
import { useStorageCopy } from '@/lib/i18n/storageMessages'
import { useAdminSession } from '@/lib/admin/useAdminSession'
import { useRemoteStatus, type RemoteStatus } from '@/lib/storage/remote/remoteStatus'
import { useLocalPresence } from '@/lib/storage/remote/localPresence'
import { remoteSplit } from '@/lib/storage/remote/projectFiles'
import { useStorageView, type StoragePage } from '@/lib/storage/remote/storageView'
import { IcCloud, IcFolder, IcShield } from '@/components/Icons'
import {
  IcGlyphChevronRight,
  IcModelWeights,
  IcStorageConnections,
  IcStorageTransfers,
  IcStorageUsage,
} from '@/components/IconsStorage'
import { bucketShares } from '@/lib/infra/bucketCensus'
import { formatLimit, formatSize, percentLabel } from './format'

/**
 * The Remote storage workspace's navigation (39.2): frame 01's *Storage/
 * Sidebar*, in the place the project's sidebar holds in every other view.
 *
 * Its foot is the project's storage at a glance, read from the ledger — what
 * the quota counts, split into the assets' copies and the jobs' inputs — and
 * what this device's vault holds of the project. The administration entry is
 * there only for an administrator: a member has nothing behind it.
 */

const WORKSPACE_PAGES: readonly { page: StoragePage; icon: ReactNode }[] = [
  { page: 'files', icon: <IcFolder size={16} /> },
  { page: 'library', icon: <IcCloud size={16} /> },
  { page: 'models', icon: <IcModelWeights size={16} /> },
  { page: 'transfers', icon: <IcStorageTransfers size={16} /> },
  { page: 'usage', icon: <IcStorageUsage size={16} /> },
  { page: 'connections', icon: <IcStorageConnections size={16} /> },
]

export function StorageSidebar() {
  const c = useStorageCopy()
  const workspace = useStore((s) => s.workspaces[s.activeWorkspaceId])
  const page = useStorageView((s) => s.page)
  const go = useStorageView((s) => s.go)
  const { isAdmin } = useAdminSession()

  return (
    <nav
      data-look="page"
      aria-label={c.nav.label}
      className="dh-nav flex w-60 flex-none flex-col gap-0.5 overflow-y-auto px-3 pt-4 pb-4"
    >
      <div className="mb-3 flex min-h-12 flex-none items-center gap-3 overflow-hidden rounded-2xl bg-panel px-2.5 py-2">
        <span aria-hidden className="dh-tile size-[30px]" style={fieldStyle(projectLook('blue'))}>
          <IcCloud size={16} />
        </span>
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-[14px] leading-5 font-bold text-ink">{c.title}</span>
          {workspace && <span className="truncate text-[12px] leading-4 text-muted">{workspace.name}</span>}
        </div>
      </div>
      <SectionLabel>{c.nav.workspace}</SectionLabel>
      {WORKSPACE_PAGES.map(({ page: id, icon }) => (
        <NavItem key={id} icon={icon} label={c.nav[id]} current={page === id} onClick={() => go(id)} />
      ))}
      {isAdmin && (
        <>
          <SectionLabel>{c.nav.admin}</SectionLabel>
          <NavItem
            icon={<IcShield size={16} />}
            label={c.nav.operator}
            current={page === 'operator'}
            onClick={() => go('operator')}
            trailing={<IcGlyphChevronRight size={16} className="text-muted" />}
          />
        </>
      )}
      <div className="flex-1" />
      <StorageOverview />
      <p className="px-3.5 pt-2 text-[12px] leading-4 whitespace-pre text-muted">{c.footerMark}</p>
    </nav>
  )
}

function SectionLabel({ children }: { children: ReactNode }) {
  return <p className="dh-nav-label pt-3">{children}</p>
}

function NavItem({
  icon,
  label,
  current,
  onClick,
  trailing,
}: {
  icon: ReactNode
  label: string
  current: boolean
  onClick: () => void
  trailing?: ReactNode
}) {
  return (
    <button
      type="button"
      aria-current={current ? 'page' : undefined}
      onClick={onClick}
      className="dh-place flex-none"
    >
      <span aria-hidden className="flex size-4 flex-none items-center justify-center">
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {!current && trailing}
    </button>
  )
}

/** Frame 01's *Storage overview compact*: the project's storage, from the ledger. */
function StorageOverview() {
  const c = useStorageCopy()
  const locale = useLocale()
  const projectId = useStore((s) => s.activeProjectId)
  const assets = useStore((s) => s.assets)
  const { status } = useRemoteStatus(projectId)
  const local = useLocalPresence(projectId)

  let localBytes = 0
  for (const [id, present] of local) if (present) localBytes += assets[id]?.size ?? 0

  const ready = status.state === 'ready' ? status.answer : null
  const split = ready ? remoteSplit(ready.usage, assets, projectId) : null
  const quota = ready?.quotas.project.bytes ?? null
  // The whole bucket as the provider lists it, when it could be read: the figure
  // the card is about. The ledger beside it counts only what projects keep, so
  // against a bucket full of model weights it says 0% and means nothing.
  const bucket = ready?.bucket ?? null
  const capacity = ready?.quotas.storedBytes ?? null
  const shares = bucket && split ? bucketShares(bucket, split.total) : null
  // What a bar is drawn against: the deployment's ceiling, or the bucket itself when there is none.
  const scale = bucket ? Math.max(capacity ?? bucket.totalBytes, bucket.totalBytes) : 0
  const wide = (bytes: number) => (scale > 0 ? `${(bytes / scale) * 100}%` : '0%')
  const least = (bytes: number) => (bytes > 0 ? 2 : 0)

  return (
    <section
      aria-label={bucket ? c.card.bucketTitle : c.card.title}
      className="flex w-full flex-col flex-none gap-2 rounded-2xl bg-panel p-3.5"
    >
      <p className="text-[12px] leading-4 font-semibold text-muted">{bucket ? c.card.bucketTitle : c.card.title}</p>
      {bucket && shares ? (
        <>
          <p className="truncate text-[20px] leading-7 font-extrabold text-ink">
            {capacity !== null
              ? c.card.of(formatSize(bucket.totalBytes, locale), formatLimit(capacity, locale))
              : c.card.noQuota(formatSize(bucket.totalBytes, locale))}
          </p>
          <div aria-hidden className="flex h-2 overflow-hidden rounded-full bg-panel2" data-testid="bucket-bar">
            <div className="h-2 bg-accent" style={{ width: wide(shares.project), minWidth: least(shares.project) }} />
            <div className="h-2 bg-[var(--kind-present)]" style={{ width: wide(shares.models), minWidth: least(shares.models) }} />
            <div className="h-2 bg-muted/50" style={{ width: wide(shares.other), minWidth: least(shares.other) }} />
          </div>
          <Legend swatch="bg-accent" label={c.card.thisProject} value={formatSize(shares.project, locale)} />
          <Legend swatch="bg-[var(--kind-present)]" label={c.card.models} value={formatSize(shares.models, locale)} />
          <Legend swatch="bg-muted/50" label={c.card.everythingElse} value={formatSize(shares.other, locale)} />
          {capacity !== null && (
            <p className="text-[12px] leading-4 text-ink">
              {c.card.free(
                formatSize(Math.max(0, capacity - bucket.totalBytes), locale),
                percentLabel(bucket.totalBytes, capacity),
              )}
            </p>
          )}
          <p className="text-[12px] leading-4 text-muted">
            {c.card.projectQuota(formatSize(split?.total ?? 0, locale), quota === null ? null : formatLimit(quota, locale))}
          </p>
        </>
      ) : (
        <>
          <p className="truncate text-[20px] leading-7 font-extrabold text-ink">
            {split
              ? quota !== null
                ? c.card.of(formatSize(split.total, locale), formatLimit(quota, locale))
                : c.card.noQuota(formatSize(split.total, locale))
              : headline(status, c)}
          </p>
          <div aria-hidden className="flex h-2 overflow-hidden rounded-full bg-panel2">
            {split && quota !== null && quota > 0 && (
              <>
                <div className="h-2 bg-accent" style={{ width: `${(split.assets / quota) * 100}%` }} />
                <div className="h-2 bg-[var(--kind-present)]" style={{ width: `${(split.inputs / quota) * 100}%` }} />
              </>
            )}
          </div>
          <Legend swatch="bg-accent" label={c.card.assets} value={split ? formatSize(split.assets, locale) : '—'} />
          <Legend swatch="bg-[var(--kind-present)]" label={c.card.inputs} value={split ? formatSize(split.inputs, locale) : '—'} />
          <p className="text-[12px] leading-4 text-ink">
            {split && quota !== null
              ? c.card.free(formatSize(Math.max(0, quota - split.total), locale), percentLabel(split.total, quota))
              : status.state === 'not-configured'
                ? c.card.remoteOff
                : ''}
          </p>
          {/* the project's own figures only: said, so the ledger is not mistaken for the bucket */}
          {split && <p className="text-[12px] leading-4 text-muted">{c.card.bucketUnavailable}</p>}
        </>
      )}
      <div aria-hidden className="h-px bg-bord" />
      <p className="text-[12px] leading-4 text-muted">{c.card.local(formatSize(localBytes, locale))}</p>
      <p
        className={`text-[12px] leading-4 whitespace-pre ${
          status.state === 'ready' ? 'text-[var(--kind-sheet)]' : 'text-muted'
        }`}
      >
        {status.state === 'ready' ? `●  ${c.card.connected}` : `○  ${foot(status, c)}`}
      </p>
    </section>
  )
}

function Legend({ swatch, label, value }: { swatch: string; label: string; value: string }) {
  return (
    <div className="flex h-4 items-center gap-1.5 text-[12px] leading-4">
      <span aria-hidden className={`size-2 flex-none rounded-full ${swatch}`} />
      <span className="text-muted">{label}</span>
      <span className="flex-1" />
      <span className="text-ink">{value}</span>
    </div>
  )
}

type Copy = ReturnType<typeof useStorageCopy>

function headline(status: RemoteStatus, c: Copy): string {
  switch (status.state) {
    case 'loading':
      return '…'
    case 'not-configured':
      return c.card.notConfigured
    case 'disabled':
      return c.card.switchedOff
    case 'offline':
      return c.card.offline
    case 'signed-out':
      return c.card.signedOut
    default:
      return c.card.unread
  }
}

function foot(status: RemoteStatus, c: Copy): string {
  switch (status.state) {
    case 'not-configured':
      return c.card.vaultOnly
    case 'disabled':
      return c.card.switchedOff
    case 'offline':
      return c.card.offline
    case 'signed-out':
      return c.card.vaultOnly
    case 'loading':
      return '…'
    default:
      return c.card.unread
  }
}

import { useStore } from '@/store/useStore'
import { useUiStore } from '@/store/useUiStore'
import { useI18n, useLocale } from '@/lib/i18n'
import { useStorageCopy } from '@/lib/i18n/storageMessages'
import { useOptionalAccount } from '@/lib/auth/AccountProvider'
import { useMyRole } from '@/lib/collab/useCollab'
import { useProjectAiPolicy } from '@/lib/ai/projectPolicyClient'
import { useSyncStore } from '@/lib/sync/syncStore'
import { useRemoteStatus, type RemoteStatus } from '@/lib/storage/remote/remoteStatus'
import { IcCloud, IcDrive, IcSettings } from '@/components/Icons'
import { IcStorageConnections } from '@/components/IconsStorage'
import { Badge, Button, Card, KeyValue, Notice, PageHeading } from './ui'
import { formatWhen } from './format'

/**
 * Frame 05 — three things that are easy to confuse, kept apart: the
 * deployment's bucket (the operator's, reached through short-lived signed
 * URLs), the project's sync (the person's own Drive mirror), and the local
 * vault (the primary copy, always). Then the project's own choices about the
 * first of them.
 */
export function ConnectionsPage() {
  const c = useStorageCopy()
  const t = useI18n()
  const locale = useLocale()
  const projectId = useStore((s) => s.activeProjectId)
  const project = useStore((s) => s.projects[s.activeProjectId])
  const workspace = useStore((s) => s.workspaces[s.activeWorkspaceId])
  const openSettings = useStore((s) => s.openSettings)
  const setShareDialogOpen = useUiStore((s) => s.setShareDialogOpen)
  const sync = useSyncStore()
  const account = useOptionalAccount()
  const signedIn = !!account && account.providers.includes('google')
  const policy = useProjectAiPolicy(projectId, signedIn)
  const role = useMyRole()
  const { status, refresh } = useRemoteStatus(projectId)

  const syncBadge =
    sync.provider === 'google-drive'
      ? sync.status === 'error'
        ? { tone: 'warning' as const, label: c.connections.syncBadge.error }
        : { tone: 'success' as const, label: c.connections.syncBadge.drive }
      : { tone: 'neutral' as const, label: c.connections.syncBadge.local }

  return (
    <div className="flex flex-col gap-4">
      <PageHeading title={c.connections.title} intro={c.connections.intro} />
      <div className="flex flex-wrap items-stretch gap-5">
        <Card title={c.connections.bucket} className="min-w-[280px] flex-[1_1_480px]">
          <span aria-hidden className="text-muted">
            <IcCloud size={28} />
          </span>
          <div>
            <BucketBadge status={status} />
          </div>
          <KeyValue label={c.connections.service} value={c.connections.serviceValue} />
          <KeyValue label={c.connections.access} value={c.connections.accessValue} />
          <KeyValue label={c.connections.project} value={project?.name ?? ''} />
          <p className="text-[13px] leading-5 text-muted">{c.connections.bucketBody}</p>
          <div>
            <Button icon={<IcStorageConnections size={14} />} onClick={() => void refresh()}>
              {c.connections.verify}
            </Button>
          </div>
        </Card>
        <Card title={c.connections.sync} className="min-w-[280px] flex-[1_1_480px]">
          <span aria-hidden className="text-muted">
            <IcDrive size={28} />
          </span>
          <div>
            <Badge tone={syncBadge.tone}>{syncBadge.label}</Badge>
          </div>
          <KeyValue label={c.connections.workspace} value={workspace?.name ?? ''} />
          <KeyValue
            label={c.connections.lastSync}
            value={sync.lastSyncAt ? formatWhen(sync.lastSyncAt, locale, c.files) : c.connections.never}
          />
          <KeyValue label={c.connections.vault} value={c.connections.vaultValue} />
          <p className="text-[13px] leading-5 text-muted">{c.connections.syncBody}</p>
          <div>
            <Button icon={<IcSettings size={14} />} onClick={() => openSettings('storage')}>
              {c.connections.openSettings}
            </Button>
          </div>
        </Card>
      </div>
      <Card title={c.connections.prefs}>
        <KeyValue
          label={c.connections.remoteStorage}
          value={
            policy
              ? policy.policy.storageAllowed
                ? c.connections.remoteAllowed
                : c.connections.remoteBlocked
              : status.state === 'ready'
                ? status.answer.storageAllowed
                  ? c.connections.remoteAllowed
                  : c.connections.remoteBlocked
                : c.connections.policyUnread
          }
        />
        <KeyValue
          label={c.connections.remoteAi}
          value={
            policy
              ? policy.policy.hostedAllowed
                ? c.connections.remoteAiAllowed
                : c.connections.remoteAiBlocked
              : c.connections.policyUnread
          }
        />
        <KeyValue label={c.connections.role} value={t.roles[role]} />
        <p className="text-[13px] leading-5 text-muted">{c.connections.prefsBody}</p>
        <div>
          <Button onClick={() => setShareDialogOpen(true)}>{c.connections.manage}</Button>
        </div>
      </Card>
      <Notice title={c.connections.noticeTitle}>
        {status.state === 'ready' ? c.connections.noticeBody : c.connections.noticeLocalBody}
      </Notice>
    </div>
  )
}

function BucketBadge({ status }: { status: RemoteStatus }) {
  const c = useStorageCopy()
  switch (status.state) {
    case 'ready':
      return <Badge tone="success">{c.connections.badge.connected}</Badge>
    case 'loading':
      return <Badge tone="active">{c.connections.badge.loading}</Badge>
    case 'not-configured':
      return <Badge>{c.connections.badge.notConfigured}</Badge>
    case 'disabled':
      return <Badge tone="warning">{c.connections.badge.disabled}</Badge>
    case 'offline':
      return <Badge tone="warning">{c.connections.badge.offline}</Badge>
    case 'signed-out':
      return <Badge>{c.connections.badge.signedOut}</Badge>
    default:
      return <Badge tone="warning">{c.connections.badge.refused}</Badge>
  }
}

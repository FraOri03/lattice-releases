import { useStorageCopy } from '@/lib/i18n/storageMessages'
import type { RemoteStatus } from '@/lib/storage/remote/remoteStatus'
import { useStorageView } from '@/lib/storage/remote/storageView'
import { useStore } from '@/store/useStore'
import { IcRefresh } from '@/components/Icons'
import { IcStorageConnections } from '@/components/IconsStorage'
import { Button, EmptyState, Notice } from './ui'

/**
 * Frames 07 and 11: the bucket does not answer, and the reason says what to
 * do. Not configured is a deployment's choice — the project goes on locally,
 * and nothing is uploaded because one was configured later. Switched off is
 * the operator's. No connection is this browser's, and passes. A refusal
 * names itself.
 */
export function RemoteUnavailable({ status, onRetry }: { status: RemoteStatus; onRetry: () => void }) {
  const c = useStorageCopy()
  const go = useStorageView((s) => s.go)
  const setViewMode = useStore((s) => s.setViewMode)

  const openConnections = (
    <Button variant="primary" icon={<IcStorageConnections size={14} />} onClick={() => go('connections')}>
      {c.status.openConnections}
    </Button>
  )
  const retry = (
    <Button icon={<IcRefresh size={14} />} onClick={onRetry}>
      {c.status.retry}
    </Button>
  )

  if (status.state === 'not-configured' || status.state === 'disabled') {
    const off = status.state === 'disabled'
    return (
      <>
        <EmptyState
          title={off ? c.status.disabledTitle : c.status.notConfiguredTitle}
          body={off ? c.status.disabledBody : c.status.notConfiguredBody}
          actions={
            <>
              <Button onClick={() => setViewMode('board')}>{c.status.continueLocal}</Button>
              {openConnections}
            </>
          }
        />
        <Notice title={c.status.noAutoUploadTitle}>{c.status.noAutoUploadBody}</Notice>
      </>
    )
  }
  if (status.state === 'signed-out') {
    return (
      <EmptyState
        title={c.status.signedOutTitle}
        body={c.status.signedOutBody}
        actions={<Button onClick={() => setViewMode('board')}>{c.status.continueLocal}</Button>}
      />
    )
  }
  if (status.state === 'offline') {
    return (
      <EmptyState
        title={c.status.offlineTitle}
        body={c.status.offlineBody}
        actions={
          <>
            {retry}
            {openConnections}
          </>
        }
      />
    )
  }
  const reason = status.state === 'refused' ? (c.refusal[status.reason] ?? status.reason) : status.state === 'error' ? status.message : ''
  return (
    <EmptyState
      title={status.state === 'refused' ? c.status.refusedTitle : c.status.errorTitle}
      body={c.status.refusedBody(reason)}
      actions={retry}
    />
  )
}

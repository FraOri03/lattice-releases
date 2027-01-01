import { useMemo, useState } from 'react'
import { useStore } from '@/store/useStore'
import { useI18n, useLocale } from '@/lib/i18n'
import { useStorageCopy } from '@/lib/i18n/storageMessages'
import { useAiJobs } from '@/lib/ai/jobsStore'
import { readRemoteStatus } from '@/lib/storage/remote/remoteStatus'
import {
  cancelTransfer,
  collectResult,
  retryTransfer,
  useTransfers,
  type Transfer,
  type TransferDirection,
} from '@/lib/storage/remote/transfers'
import { useStorageView } from '@/lib/storage/remote/storageView'
import { IcDownload, IcImage, IcRefresh, IcUpload } from '@/components/Icons'
import { IcGlyphClose, IcStorageOutput } from '@/components/IconsStorage'
import { Badge, Button, Caption, Card, DataTable, FilterBadge, Meter, NameCell, Notice, PageHeading, TextCell, type Column } from './ui'
import { formatSize, percent } from './format'

/**
 * Frame 04 — what this session has moved and is moving, and the results the
 * deployment keeps for the project that are still to collect.
 *
 * A transfer's progress is the bytes the bucket acknowledged, and the stretch
 * after the last byte is the server's integrity check, shown as such. A
 * result to collect is listed from the AI queue's own record — it is not a
 * transfer this page started, so "Collect again" is the queue's, at no cost.
 */

type Filter = 'all' | 'running' | 'retry' | 'done'

/** A row: a transfer of this session, or a result the deployment keeps, not collected yet. */
type Row =
  | { readonly kind: 'transfer'; readonly id: string; readonly transfer: Transfer }
  | { readonly kind: 'pending'; readonly id: string; readonly jobId: string; readonly name: string }

const isRunning = (t: Transfer) => t.state === 'running' || t.state === 'verifying'

export function TransfersPage() {
  const c = useStorageCopy()
  const t = useI18n()
  const locale = useLocale()
  const projectId = useStore((s) => s.activeProjectId)
  const transfers = useTransfers((s) => s.transfers)
  const entries = useAiJobs((s) => s.entries)
  const selectFile = useStorageView((s) => s.selectFile)
  const go = useStorageView((s) => s.go)
  const [filter, setFilter] = useState<Filter>('all')

  const ours = transfers.filter((x) => x.projectId === projectId)
  // a result being collected this moment is the transfer's row, not a second one
  const pending = useMemo(() => {
    const collecting = new Set(
      transfers.filter((x) => x.direction === 'collect' && isRunning(x)).map((x) => x.jobId),
    )
    return entries.filter(
      (e) =>
        e.projectId === projectId &&
        (e.failure ?? e.snapshot.failure)?.reason === 'result-pending' &&
        !collecting.has(e.snapshot.jobId),
    )
  }, [entries, projectId, transfers])

  const rows: Row[] = [
    ...pending.map(
      (e): Row => ({ kind: 'pending', id: `job:${e.snapshot.jobId}`, jobId: e.snapshot.jobId, name: t.ai.actions[e.snapshot.actionId] }),
    ),
    ...ours.map((x): Row => ({ kind: 'transfer', id: x.id, transfer: x })),
  ]
  const counts = {
    all: rows.length,
    running: ours.filter(isRunning).length,
    retry: ours.filter((x) => x.state === 'failed').length + pending.length,
    done: ours.filter((x) => x.state === 'done').length,
  }
  const shown = rows.filter((r) => {
    if (filter === 'all') return true
    if (r.kind === 'pending') return filter === 'retry'
    if (filter === 'running') return isRunning(r.transfer)
    if (filter === 'retry') return r.transfer.state === 'failed'
    return r.transfer.state === 'done'
  })
  const active = ours.find(isRunning)

  const showFile = (assetId: string) => {
    selectFile(assetId)
    go('files')
  }

  const columns: Column<Row>[] = [
    {
      key: 'file',
      label: c.transfers.columns.file,
      width: 'minmax(220px, 2.25fr)',
      cell: (r) => (
        <NameCell
          icon={r.kind === 'pending' || r.transfer.direction === 'collect' ? <IcStorageOutput size={16} /> : <IcImage size={16} />}
          name={r.kind === 'pending' ? r.name : r.transfer.name}
        />
      ),
    },
    {
      key: 'direction',
      label: c.transfers.columns.direction,
      width: 'minmax(96px, 1fr)',
      cell: (r) => <TextCell>{c.transfers.directions[r.kind === 'pending' ? 'collect' : r.transfer.direction]}</TextCell>,
    },
    {
      key: 'state',
      label: c.transfers.columns.state,
      width: 'minmax(110px, 1.45fr)',
      cell: (r) => {
        if (r.kind === 'pending') return <Badge tone="warning">{c.transfers.states.pending}</Badge>
        const s = r.transfer.state
        const tone = s === 'done' ? 'success' : s === 'failed' ? 'warning' : s === 'cancelled' ? 'neutral' : 'active'
        return <Badge tone={tone}>{c.transfers.states[s]}</Badge>
      },
    },
    {
      key: 'progress',
      label: c.transfers.columns.progress,
      width: 'minmax(110px, 1.45fr)',
      cell: (r) => <TextCell>{r.kind === 'pending' ? '—' : progressOf(r.transfer, c)}</TextCell>,
    },
    {
      key: 'size',
      label: c.transfers.columns.size,
      width: 'minmax(80px, 1fr)',
      cell: (r) => <TextCell>{r.kind === 'pending' || !r.transfer.total ? '—' : formatSize(r.transfer.total, locale)}</TextCell>,
    },
    {
      key: 'action',
      label: c.transfers.columns.action,
      width: 'minmax(130px, 1.75fr)',
      cell: (r) => {
        if (r.kind === 'pending') {
          return (
            <ActionLink onClick={() => void collectResult(projectId, r.jobId, r.name)}>{c.transfers.actions.collectAgain}</ActionLink>
          )
        }
        const x = r.transfer
        if (x.state === 'running') return <ActionLink onClick={() => cancelTransfer(x.id)}>{c.transfers.actions.cancel}</ActionLink>
        if (x.state === 'verifying') return <TextCell>{c.transfers.actions.wait}</TextCell>
        if (x.state === 'failed' || x.state === 'cancelled') {
          return <ActionLink onClick={() => void retryTransfer(x.id)}>{x.direction === 'collect' ? c.transfers.actions.collectAgain : c.transfers.actions.retry}</ActionLink>
        }
        return x.assetId ? <ActionLink onClick={() => showFile(x.assetId!)}>{c.transfers.actions.showFile}</ActionLink> : null
      },
    },
  ]

  return (
    <div className="flex flex-col gap-4">
      <PageHeading title={c.transfers.title} intro={c.transfers.intro} />
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={c.transfers.title}>
        <FilterBadge pressed={filter === 'all'} onClick={() => setFilter('all')}>
          {c.transfers.filters.all(counts.all)}
        </FilterBadge>
        <FilterBadge pressed={filter === 'running'} onClick={() => setFilter('running')}>
          {c.transfers.filters.running(counts.running)}
        </FilterBadge>
        <FilterBadge pressed={filter === 'retry'} tone="warning" onClick={() => setFilter('retry')}>
          {c.transfers.filters.retry(counts.retry)}
        </FilterBadge>
        <FilterBadge pressed={filter === 'done'} onClick={() => setFilter('done')}>
          {c.transfers.filters.done(counts.done)}
        </FilterBadge>
        <span className="flex-1" />
        <Button icon={<IcRefresh size={14} />} onClick={() => void readRemoteStatus(projectId)}>
          {c.transfers.refresh}
        </Button>
      </div>
      {active && <ActiveTransfer transfer={active} />}
      <DataTable label={c.transfers.title} columns={columns} rows={shown} rowKey={(r) => r.id} empty={c.transfers.empty} />
      {pending.length > 0 && (
        <Notice tone="warning" title={c.transfers.pendingTitle}>
          {c.transfers.pendingBody}
        </Notice>
      )}
    </div>
  )
}

function ActionLink({ onClick, children }: { onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="cell-muted cursor-pointer truncate text-[13px] leading-5 text-muted underline-offset-2 hover:text-ink hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
    >
      {children}
    </button>
  )
}

type Copy = ReturnType<typeof useStorageCopy>

function progressOf(x: Transfer, c: Copy): string {
  switch (x.state) {
    case 'running':
      return x.total ? `${percent(x.sent, x.total)}%` : '…'
    case 'verifying':
      return c.transfers.progressSha
    case 'done':
      return x.direction === 'upload'
        ? c.transfers.progressVerified
        : x.direction === 'download'
          ? c.transfers.progressKept
          : c.transfers.progressCollected
    default: {
      const sentence = c.refusal[x.reason ?? 'failed'] ?? c.refusal.failed
      return sentence.charAt(0).toLocaleUpperCase() + sentence.slice(1)
    }
  }
}

const DIRECTION_ICON: Record<TransferDirection, React.ReactNode> = {
  upload: <IcUpload size={24} />,
  download: <IcDownload size={24} />,
  collect: <IcStorageOutput size={24} />,
}

/** Frame 04's *Caricamento in corso* card: the one transfer in flight, with its meter. */
function ActiveTransfer({ transfer }: { transfer: Transfer }) {
  const c = useStorageCopy()
  const locale = useLocale()
  const pct = transfer.total ? percent(transfer.sent, transfer.total) : 0
  return (
    <Card title={c.transfers.active[transfer.direction]}>
      <div className="flex flex-wrap items-center gap-3">
        <span aria-hidden className="text-muted">
          {DIRECTION_ICON[transfer.direction]}
        </span>
        <span className="min-w-0 truncate text-[13px] leading-5 font-medium text-ink">{transfer.name}</span>
        <span className="flex-1" />
        {transfer.total > 0 && (
          <span className="text-[13px] leading-5 text-muted">
            {c.transfers.line(formatSize(transfer.sent, locale), formatSize(transfer.total, locale), pct)}
          </span>
        )}
        {transfer.state === 'running' && (
          <Button icon={<IcGlyphClose size={14} />} onClick={() => cancelTransfer(transfer.id)}>
            {c.transfers.cancel}
          </Button>
        )}
      </div>
      <Meter label={c.transfers.meter[transfer.direction]} value={`${pct}%`} fraction={transfer.total ? transfer.sent / transfer.total : null} />
      <Caption>{transfer.state === 'verifying' ? c.transfers.verifying : c.transfers.verifyNote}</Caption>
    </Card>
  )
}

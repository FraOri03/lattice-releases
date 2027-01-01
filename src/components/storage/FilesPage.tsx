import { useMemo, useState, type ReactNode } from 'react'
import { useStore } from '@/store/useStore'
import { useI18n, useLocale } from '@/lib/i18n'
import { useStorageCopy } from '@/lib/i18n/storageMessages'
import { useAiJobs } from '@/lib/ai/jobsStore'
import { assetRefsOf } from '@/lib/assets/assetRefs'
import { downloadAsset } from '@/lib/assets/downloadAsset'
import { useRemoteStatus } from '@/lib/storage/remote/remoteStatus'
import { useLocalPresence } from '@/lib/storage/remote/localPresence'
import {
  filterRows,
  projectFileRows,
  type Availability,
  type FileRow,
  type FileType,
  type PendingResult,
  type PlaceFilter,
  type TypeFilter,
} from '@/lib/storage/remote/projectFiles'
import { collectResult, keepLocalCopy } from '@/lib/storage/remote/transfers'
import { useStorageView } from '@/lib/storage/remote/storageView'
import {
  IcChevronRight,
  IcCube,
  IcDownload,
  IcFile,
  IcFolder,
  IcImage,
  IcLink,
  IcMusic,
  IcUpload,
  IcVideo,
} from '@/components/Icons'
import { IcGlyphAdd, IcStorageOutput } from '@/components/IconsStorage'
import {
  Badge,
  Button,
  Caption,
  Card,
  DataTable,
  Divider,
  KeyValue,
  NameCell,
  Notice,
  PageHeading,
  SearchField,
  SelectButton,
  TextCell,
  type Column,
} from './ui'
import { formatSize, formatWhen } from './format'
import { RemoteUnavailable } from './RemoteUnavailable'
import { UploadConfirm } from './UploadConfirm'

/**
 * Frame 01 — Remote files: the project's files, where each one's bytes are,
 * and a details panel that says it and offers what can be done about it.
 *
 * Read from three places that each know one thing: the project's assets (the
 * vault's metadata), this device's vault (whether the bytes are here), and the
 * ledger (whether the bucket answers at all). Nothing here is uploaded by
 * itself: storing a copy goes through the confirmation (frame 09).
 */

const TYPE_ICON: Record<FileType, ReactNode> = {
  image: <IcImage size={16} />,
  video: <IcVideo size={16} />,
  audio: <IcMusic size={16} />,
  document: <IcFile size={16} />,
  model3d: <IcCube size={16} />,
  'ai-output': <IcStorageOutput size={16} />,
  other: <IcFile size={16} />,
}

const AVAILABILITY_TONE: Record<Availability, 'neutral' | 'success' | 'warning' | 'active'> = {
  'remote-and-local': 'success',
  'remote-only': 'neutral',
  'local-only': 'neutral',
  elsewhere: 'neutral',
  'to-collect': 'warning',
  unknown: 'neutral',
}

export function FilesPage() {
  const c = useStorageCopy()
  const t = useI18n()
  const locale = useLocale()
  const projectId = useStore((s) => s.activeProjectId)
  const project = useStore((s) => s.projects[s.activeProjectId])
  const assets = useStore((s) => s.assets)
  const entries = useAiJobs((s) => s.entries)
  const { status, refresh } = useRemoteStatus(projectId)
  const local = useLocalPresence(projectId)
  const upload = useStorageView((s) => s.upload)
  const selectedId = useStorageView((s) => s.selectedFile)
  const select = useStorageView((s) => s.selectFile)
  const openUpload = useStorageView((s) => s.openUpload)
  const [query, setQuery] = useState('')
  const [type, setType] = useState<TypeFilter>('all')
  const [place, setPlace] = useState<PlaceFilter>('all')

  const pending: PendingResult[] = useMemo(
    () =>
      entries
        .filter((e) => e.projectId === projectId && (e.failure ?? e.snapshot.failure)?.reason === 'result-pending')
        .map((e) => ({ jobId: e.snapshot.jobId, label: t.ai.actions[e.snapshot.actionId], at: e.snapshot.submittedAt })),
    [entries, projectId, t],
  )
  const rows = useMemo(() => projectFileRows(assets, projectId, local, pending), [assets, projectId, local, pending])
  const shown = useMemo(() => filterRows(rows, query, type, place), [rows, query, type, place])
  const selected = rows.find((r) => r.id === selectedId) ?? null

  if (upload) return <UploadConfirm assetId={upload.assetId} />
  if (status.state !== 'ready' && status.state !== 'loading') {
    return (
      <div className="flex flex-col gap-4">
        <PageHeading title={c.files.title} intro={c.files.introLocal} />
        <RemoteUnavailable status={status} onRetry={() => void refresh()} />
      </div>
    )
  }

  const shownBytes = shown.reduce((n, r) => n + (r.size ?? 0), 0)
  const columns: Column<FileRow>[] = [
    {
      key: 'name',
      label: c.files.columns.name,
      width: 'minmax(220px, 2.35fr)',
      cell: (r) => <NameCell icon={TYPE_ICON[r.type]} name={r.name} onSelect={() => select(r.id)} />,
    },
    { key: 'type', label: c.files.columns.type, width: 'minmax(96px, 1fr)', cell: (r) => <TextCell>{c.files.types[r.type]}</TextCell> },
    {
      key: 'size',
      label: c.files.columns.size,
      width: 'minmax(80px, 0.87fr)',
      cell: (r) => <TextCell>{r.size === null ? '—' : formatSize(r.size, locale)}</TextCell>,
    },
    {
      key: 'availability',
      label: c.files.columns.availability,
      width: 'minmax(150px, 1.9fr)',
      cell: (r) => <Badge tone={AVAILABILITY_TONE[r.availability]}>{c.files.availability[r.availability]}</Badge>,
    },
    {
      key: 'modified',
      label: c.files.columns.modified,
      width: 'minmax(110px, 1.9fr)',
      cell: (r) => <TextCell>{formatWhen(r.at, locale, c.files)}</TextCell>,
    },
  ]

  return (
    <div className="flex flex-col gap-4">
      <PageHeading
        title={c.files.title}
        intro={c.files.intro}
        action={
          <Button variant="primary" icon={<IcUpload size={14} />} onClick={() => openUpload(uploadable(selected))}>
            {c.files.upload}
          </Button>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <SearchField value={query} onChange={setQuery} placeholder={c.files.search} />
        <SelectButton<TypeFilter>
          label={c.files.columns.type}
          value={type}
          onChange={setType}
          icon={<IcGlyphAdd size={14} />}
          options={[
            { value: 'all', label: c.files.allTypes },
            ...(Object.keys(c.files.types) as FileType[]).map((k) => ({ value: k, label: c.files.types[k] })),
          ]}
        />
        <SelectButton<PlaceFilter>
          label={c.files.columns.availability}
          value={place}
          onChange={setPlace}
          icon={<IcGlyphAdd size={14} />}
          options={[
            { value: 'all', label: c.files.allPlaces },
            { value: 'remote', label: c.files.places.remote },
            { value: 'local-only', label: c.files.places['local-only'] },
            { value: 'to-collect', label: c.files.places['to-collect'] },
          ]}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3 text-[13px] leading-5 font-medium text-ink">
        <IcFolder size={16} className="flex-none" />
        <span className="truncate">{project?.name}</span>
        <IcChevronRight size={12} className="flex-none text-muted" />
        <span>{c.files.assetsFolder}</span>
        <span className="flex-1" />
        <Caption>{c.files.count(shown.length, formatSize(shownBytes, locale))}</Caption>
      </div>
      <div className="flex flex-wrap items-start gap-5">
        <div className="min-w-0 flex-[1_1_640px]">
          <DataTable
            label={c.files.title}
            columns={columns}
            rows={shown}
            rowKey={(r) => r.id}
            selected={selectedId}
            onSelect={(r) => select(r.id)}
            empty={rows.length === 0 ? c.files.empty : c.files.noMatch}
          />
        </div>
        <FileDetails row={selected} projectName={project?.name ?? ''} storageAllowed={status.state === 'ready' && status.answer.storageAllowed} />
      </div>
      <Notice title={c.files.noticeTitle}>{c.files.noticeBody}</Notice>
    </div>
  )
}

/** The asset to preselect in the confirmation: the selected row, when it is one a copy can be made of. */
const uploadable = (row: FileRow | null) => (row?.assetId && row.availability === 'local-only' ? row.assetId : null)

const shortDigest = (sha: string) => `${sha.slice(0, 8)}…${sha.slice(-8)}`

/** Frame 01's *Dettagli file* card. */
function FileDetails({ row, projectName, storageAllowed }: { row: FileRow | null; projectName: string; storageAllowed: boolean }) {
  const c = useStorageCopy()
  const locale = useLocale()
  const projectId = useStore((s) => s.activeProjectId)
  const openUpload = useStorageView((s) => s.openUpload)
  const [showRefs, setShowRefs] = useState(false)
  const asset = useStore((s) => (row?.assetId ? s.assets[row.assetId] : undefined))
  // one selector per slice: an object built in a selector is a new answer every render
  const boards = useStore((s) => s.boards)
  const docs = useStore((s) => s.docs)
  const codeDocs = useStore((s) => s.codeDocs)
  const sheetDocs = useStore((s) => s.sheetDocs)
  const presentDocs = useStore((s) => s.presentDocs)
  const assets = useStore((s) => s.assets)

  if (!row) {
    return (
      <Card title={c.details.title} className="w-full max-w-[324px] flex-none">
        <Caption>{c.details.none}</Caption>
      </Card>
    )
  }

  const verified = !!row.sha256 && !!row.remote && row.remote.sha256 === row.sha256
  const refs =
    showRefs && row.assetId
      ? assetRefsOf(row.assetId, { boards, docs, codeDocs, sheetDocs, presentDocs, assets })
      : []

  return (
    <Card title={c.details.title} className="w-full max-w-[324px] flex-none">
      <span aria-hidden className="text-muted">
        <IcImage size={32} />
      </span>
      <p className="truncate text-[13px] leading-5 font-medium text-ink" title={row.name}>
        {row.name}
      </p>
      <div>
        {row.availability === 'to-collect' ? (
          <Badge tone="warning">{c.details.pending}</Badge>
        ) : verified ? (
          <Badge tone="success">{c.details.verified}</Badge>
        ) : row.sha256 ? null : (
          <Badge>{c.details.unverified}</Badge>
        )}
      </div>
      <KeyValue label={c.details.size} value={row.size === null ? '—' : formatSize(row.size, locale)} />
      <KeyValue label={c.details.project} value={projectName} />
      <KeyValue label={c.details.copies} value={c.files.availability[row.availability]} />
      {row.sha256 && (
        <>
          <Divider />
          <Caption>{c.details.sha}</Caption>
          <p className="font-mono text-[13px] leading-5 text-ink" title={row.sha256}>
            {shortDigest(row.sha256)}
          </p>
          <Caption>{c.details.identity}</Caption>
        </>
      )}
      <div className="flex flex-col items-start gap-4">
        {row.availability === 'to-collect' && row.jobId && (
          <Button icon={<IcDownload size={14} />} onClick={() => void collectResult(projectId, row.jobId!, row.name)}>
            {c.details.collect}
          </Button>
        )}
        {row.availability === 'remote-only' && row.assetId && (
          <Button icon={<IcDownload size={14} />} onClick={() => void keepLocalCopy(row.assetId!)}>
            {c.details.keepLocal}
          </Button>
        )}
        {row.availability === 'local-only' && row.assetId && storageAllowed && (
          <Button icon={<IcUpload size={14} />} onClick={() => openUpload(row.assetId!)}>
            {c.details.storeRemote}
          </Button>
        )}
        {asset && (row.availability === 'remote-and-local' || row.availability === 'local-only' || row.availability === 'remote-only') && (
          <Button icon={<IcDownload size={14} />} onClick={() => void downloadAsset(asset)}>
            {c.details.download}
          </Button>
        )}
        {row.assetId && (
          <Button icon={<IcLink size={14} />} aria-expanded={showRefs} onClick={() => setShowRefs((v) => !v)}>
            {showRefs ? c.details.hideRefs : c.details.showRefs}
          </Button>
        )}
      </div>
      {showRefs && (
        <ul className="flex flex-col gap-1 text-[12px] leading-[18px] text-muted">
          {refs.length === 0 ? (
            <li>{c.details.noRefs}</li>
          ) : (
            refs.map((ref) => (
              <li key={`${ref.kind}:${ref.id}`} className="truncate">
                <span className="text-ink">{c.details.refKinds[ref.kind]}</span> · {ref.label}
              </li>
            ))
          )}
        </ul>
      )}
    </Card>
  )
}

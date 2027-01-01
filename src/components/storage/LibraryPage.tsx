import { useCallback, useEffect, useState } from 'react'
import { useStore } from '@/store/useStore'
import { useLocale } from '@/lib/i18n'
import { useStorageCopy } from '@/lib/i18n/storageMessages'
import { askAdmin } from '@/lib/admin/adminClient'
import { useAdminSession } from '@/lib/admin/useAdminSession'
import { entryName, type LibraryArea, type LibraryEntry, type LibraryListing, type LibraryRecord, type LibraryState } from '@/lib/infra/resourceLibrary'
import { addStored, imagesToAdd } from '@/lib/storage/addStored'
import { describeStored, listStored } from '@/lib/storage/objectTransfer'
import { useRemoteStatus } from '@/lib/storage/remote/remoteStatus'
import { StepUpGate } from '@/components/admin/StepUpGate'
import { IcCube, IcFile, IcRefresh } from '@/components/Icons'
import {
  Badge,
  Button,
  Caption,
  Card,
  DataTable,
  FilterBadge,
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
import { FilePreview, RemoveFile, mayPreview, mayRemove } from './LibraryFile'
import { LibraryUpload } from './LibraryUpload'
import { IntakeForm, IntakeList, useIntakes } from './ModelIntake'
import type { IntakeView } from '@/lib/infra/modelIntake'

/**
 * The resource library (41.2, #856): what the bucket holds, beside what the
 * records say it should. A member reads their project's part; an
 * administrator may read the whole bucket, models included, and add a model to
 * the registry from it (41.4). An image a Pod filed is added to the project here
 * (41.9). A file is removed only by somebody shown what uses it (41.12).
 */

type Scope = 'project' | 'bucket'

const STATE_TONE: Record<LibraryState, 'success' | 'neutral' | 'warning'> = {
  registered: 'success',
  unregistered: 'neutral',
  missing: 'warning',
}

async function readScope(scope: Scope, projectId: string): Promise<LibraryListing | string> {
  if (scope === 'bucket') {
    const reply = await askAdmin<LibraryListing>({ action: 'library-list' })
    return reply.ok ? reply.data : reply.refused ? '' : reply.error
  }
  try {
    return await listStored(projectId)
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

export function LibraryPage() {
  return (
    <StepUpGate>
      <Library />
    </StepUpGate>
  )
}

function Library() {
  const c = useStorageCopy()
  const locale = useLocale()
  const projectId = useStore((s) => s.activeProjectId)
  const { isAdmin } = useAdminSession()
  const { status, refresh } = useRemoteStatus(projectId)
  const [chosen, setScope] = useState<Scope>('project')
  const scope: Scope = isAdmin ? chosen : 'project'
  const [answer, setAnswer] = useState<{ readonly of: string; readonly listing: LibraryListing | null; readonly error: string } | null>(null)
  const [query, setQuery] = useState('')
  const [state, setState] = useState<'all' | LibraryState>('all')
  const [area, setArea] = useState<'all' | LibraryArea>('all')
  const [selectedKey, select] = useState<string | null>(null)
  const ready = status.state === 'ready'
  const of = `${scope}:${projectId}`

  const read = useCallback(
    async (stillWanted: () => boolean) => {
      const got = await readScope(scope, projectId)
      if (!stillWanted()) return
      const id = `${scope}:${projectId}`
      setAnswer(typeof got === 'string' ? { of: id, listing: null, error: got || ' ' } : { of: id, listing: got, error: '' })
    },
    [scope, projectId],
  )

  useEffect(() => {
    if (!ready) return
    let wanted = true
    void read(() => wanted)
    return () => {
      wanted = false
    }
  }, [ready, read])

  const intakes = useIntakes(ready && scope === 'bucket', () => void read(() => true))
  const [importing, setImporting] = useState(false)

  if (status.state !== 'ready' && status.state !== 'loading') {
    return (
      <div className="flex flex-col gap-4">
        <PageHeading title={c.library.title} intro={c.library.intro} />
        <RemoteUnavailable status={status} onRetry={() => void refresh()} />
      </div>
    )
  }

  // An answer to another question, the last project's say, is never shown as this one's.
  const current = answer?.of === of ? answer : null
  const entries = current?.listing?.entries ?? []
  const q = query.trim().toLocaleLowerCase()
  const shown = entries.filter(
    (e) =>
      (state === 'all' || e.state === state) &&
      (scope === 'project' || area === 'all' || e.area === area) &&
      (!q || `${entryName(e)} ${e.key} ${e.record?.labels.join(' ') ?? ''}`.toLocaleLowerCase().includes(q)),
  )
  const selected = entries.find((e) => e.key === selectedKey) ?? null

  const columns: Column<LibraryEntry>[] = [
    {
      key: 'name',
      label: c.library.columns.name,
      width: 'minmax(220px, 2.6fr)',
      cell: (e) => (
        <NameCell icon={e.area === 'models' || e.area === 'library' ? <IcCube size={16} /> : <IcFile size={16} />} name={entryName(e)} onSelect={() => select(e.key)} />
      ),
    },
    { key: 'area', label: c.library.columns.area, width: 'minmax(90px, 1fr)', cell: (e) => <TextCell>{c.library.areas[e.area]}</TextCell> },
    { key: 'size', label: c.library.columns.size, width: 'minmax(80px, 1fr)', cell: (e) => <TextCell>{formatSize(e.size, locale)}</TextCell> },
    {
      key: 'state',
      label: c.library.columns.state,
      width: 'minmax(120px, 1.4fr)',
      cell: (e) => <Badge tone={STATE_TONE[e.state]}>{c.library.states[e.state]}</Badge>,
    },
    {
      key: 'modified',
      label: c.library.columns.modified,
      width: 'minmax(110px, 1.4fr)',
      cell: (e) => <TextCell>{e.modifiedAt === null ? '—' : formatWhen(e.modifiedAt, locale, c.files)}</TextCell>,
    },
  ]

  const replaceRecord = (record: LibraryRecord) =>
    setAnswer((was) =>
      was?.listing
        ? { ...was, listing: { ...was.listing, entries: was.listing.entries.map((e) => (e.key === record.key ? { ...e, record } : e)) } }
        : was,
    )

  return (
    <div className="flex flex-col gap-4">
      <PageHeading
        title={c.library.title}
        intro={c.library.intro}
        action={
          <Button icon={<IcRefresh size={14} />} onClick={() => void read(() => true)}>
            {c.library.retry}
          </Button>
        }
      />
      {isAdmin && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={c.library.title}>
          <FilterBadge pressed={scope === 'project'} onClick={() => setScope('project')}>
            {c.library.scopeProject}
          </FilterBadge>
          <FilterBadge pressed={scope === 'bucket'} onClick={() => setScope('bucket')}>
            {c.library.scopeBucket}
          </FilterBadge>
          {scope === 'bucket' && !importing && <Button onClick={() => setImporting(true)}>{c.intake.import}</Button>}
        </div>
      )}
      {scope === 'bucket' && importing && (
        <Card title={c.intake.import}>
          <IntakeForm
            onDone={(view) => {
              setImporting(false)
              if (view) intakes.started(view)
            }}
          />
        </Card>
      )}
      {scope === 'bucket' && <LibraryUpload onDone={() => void read(() => true)} />}
      {scope === 'bucket' && <IntakeList {...intakes} />}
      {scope === 'project' && <PodImages projectId={projectId} entries={entries} />}
      <div className="flex flex-wrap items-center gap-2">
        <SearchField value={query} onChange={setQuery} placeholder={c.library.search} />
        <SelectButton<'all' | LibraryState>
          label={c.library.columns.state}
          value={state}
          onChange={setState}
          options={[
            { value: 'all', label: c.library.allStates },
            ...(Object.keys(c.library.states) as LibraryState[]).map((v) => ({ value: v, label: c.library.states[v] })),
          ]}
        />
        {scope === 'bucket' && (
          <SelectButton<'all' | LibraryArea>
            label={c.library.columns.area}
            value={area}
            onChange={setArea}
            options={[
              { value: 'all', label: c.library.allAreas },
              ...(Object.keys(c.library.areas) as LibraryArea[]).map((v) => ({ value: v, label: c.library.areas[v] })),
            ]}
          />
        )}
        <span className="flex-1" />
        {current?.listing && <Caption>{c.library.count(shown.length, formatSize(shown.reduce((n, e) => n + e.size, 0), locale))}</Caption>}
      </div>
      {current?.error && (
        <Notice tone="warning" title={c.library.failed}>
          {current.error.trim()}
        </Notice>
      )}
      {current?.listing?.truncated && <Caption>{c.library.truncated}</Caption>}
      <div className="flex flex-wrap items-start gap-5" aria-busy={!current}>
        <div className="min-w-0 flex-[1_1_640px]">
          <DataTable
            label={c.library.title}
            columns={columns}
            rows={shown}
            rowKey={(e) => e.key}
            selected={selectedKey}
            onSelect={(e) => select(e.key)}
            empty={!current ? c.loading : entries.length === 0 ? c.library.empty : c.library.noMatch}
          />
        </div>
        <EntryDetails
          key={selected?.key ?? ''}
          entry={selected}
          member={scope === 'project'}
          onSaved={replaceRecord}
          onRemoved={() => {
            select(null)
            void read(() => true)
          }}
          onAdopt={scope === 'bucket' ? intakes.started : undefined}
        />
      </div>
    </div>
  )
}

/** What the bucket holds for the project and the project does not show yet (41.9). */
function PodImages({ projectId, entries }: { projectId: string; entries: readonly LibraryEntry[] }) {
  const c = useStorageCopy()
  const assets = useStore((s) => s.assets)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const waiting = imagesToAdd(entries, projectId, assets)

  const add = async () => {
    setBusy(true)
    setError('')
    try {
      for (const entry of waiting) await addStored(projectId, entry)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
    setBusy(false)
  }

  return (
    <div className="flex flex-col gap-2">
      <Caption>
        {c.library.projectId} <code className="font-mono select-all">{projectId}</code>
      </Caption>
      {waiting.length > 0 && (
        <Notice title={c.library.toAdd(waiting.length)}>
          {waiting.slice(0, 5).map(entryName).join(', ')}
          {waiting.length > 5 && '…'}
          <div className="mt-2">
            <Button variant="primary" disabled={busy} onClick={() => void add()}>
              {busy ? c.library.adding : c.library.add}
            </Button>
          </div>
        </Notice>
      )}
      {error && (
        <p role="alert" className="text-[12px] text-[var(--kind-present)]">
          {error}
        </p>
      )}
    </div>
  )
}

function EntryDetails({
  entry,
  member,
  onSaved,
  onRemoved,
  onAdopt,
}: {
  entry: LibraryEntry | null
  /** Looked at as a member of its project, rather than as the bucket's operator. */
  member: boolean
  onRemoved: () => void
  onSaved: (record: LibraryRecord) => void
  /** Given only where a model may be added. */
  onAdopt?: (view: IntakeView) => void
}) {
  const [adopting, setAdopting] = useState(false)
  const c = useStorageCopy()
  const locale = useLocale()
  const [editing, setEditing] = useState(false)
  if (!entry) {
    return (
      <Card title={c.library.details} className="w-full max-w-[324px] flex-none">
        <Caption>{c.library.none}</Caption>
      </Card>
    )
  }
  const describable = entry.state !== 'missing' && (entry.area === 'library' || entry.area === 'models' || entry.state === 'registered')
  return (
    <Card title={c.library.details} className="w-full max-w-[324px] flex-none">
      <p className="text-[13px] leading-5 font-medium break-words text-ink">{entryName(entry)}</p>
      <div className="flex flex-col gap-1">
        <div>
          <Badge tone={STATE_TONE[entry.state]}>{c.library.states[entry.state]}</Badge>
        </div>
        <Caption>{c.library.stateBody[entry.state]}</Caption>
      </div>
      <KeyValue label={c.library.columns.size} value={formatSize(entry.size, locale)} />
      {entry.model && (
        <>
          <KeyValue label={c.library.model} value={entry.model.ref} />
          <KeyValue label={c.library.modelState} value={c.models.statuses[entry.model.status]} />
          <KeyValue label={c.library.usedBy} value={entry.model.usedBy.join(', ') || c.library.unused} />
          <KeyValue label={c.library.baked} value={entry.model.baked ? c.library.yes : c.library.no} />
        </>
      )}
      {adopting && onAdopt ? (
        <IntakeForm
          fileKey={entry.key}
          onDone={(view) => {
            setAdopting(false)
            if (view) onAdopt(view)
          }}
        />
      ) : editing ? (
        <RecordForm
          entry={entry}
          onDone={(record) => {
            setEditing(false)
            if (record) onSaved(record)
          }}
        />
      ) : (
        <>
          {entry.record?.kind && <KeyValue label={c.library.fields.kind} value={entry.record.kind} />}
          {entry.record?.licence && <KeyValue label={c.library.fields.licence} value={entry.record.licence} />}
          {entry.record && entry.record.labels.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {entry.record.labels.map((label) => (
                <Badge key={label}>{label}</Badge>
              ))}
            </div>
          )}
          {entry.record?.notes && <p className="text-[13px] leading-5 whitespace-pre-wrap break-words text-muted">{entry.record.notes}</p>}
          {describable && (
            <div>
              <Button onClick={() => setEditing(true)}>{c.library.edit}</Button>
            </div>
          )}
          {onAdopt && entry.area === 'library' && entry.state === 'unregistered' && entry.key.endsWith('.safetensors') && (
            <div>
              <Button onClick={() => setAdopting(true)}>{c.intake.adopt}</Button>
            </div>
          )}
          {mayPreview(entry, member) && <FilePreview entry={entry} />}
          {mayRemove(entry, member) && <RemoveFile entry={entry} onRemoved={onRemoved} />}
        </>
      )}
      <Caption>{c.library.key}</Caption>
      <p className="font-mono text-[11px] leading-4 break-all text-ink">{entry.key}</p>
    </Card>
  )
}

function RecordForm({ entry, onDone }: { entry: LibraryEntry; onDone: (record: LibraryRecord | null) => void }) {
  const c = useStorageCopy()
  const was = entry.record
  const [form, setForm] = useState({
    name: was?.name ?? '',
    labels: was?.labels.join(', ') ?? '',
    kind: was?.kind ?? '',
    licence: was?.licence ?? '',
    notes: was?.notes ?? '',
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const save = async () => {
    const record: LibraryRecord = {
      ...form,
      key: entry.key,
      labels: form.labels.split(',').map((l) => l.trim()).filter(Boolean),
    }
    setBusy(true)
    setError('')
    if (entry.projectId) {
      try {
        onDone((await describeStored(entry.projectId, record)).record)
        return
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    } else {
      const reply = await askAdmin<{ record: LibraryRecord }>({ action: 'library-describe', ...record })
      if (reply.ok) {
        onDone(reply.data.record)
        return
      }
      setError(reply.refused ? c.operator.notAdmin : reply.error)
    }
    setBusy(false)
  }

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      {(['name', 'labels', 'kind', 'licence', 'notes'] as const).map((field) => (
        <label key={field} className="flex flex-col gap-1 text-[12px] leading-[18px] text-muted">
          {c.library.fields[field]}
          {field === 'notes' ? (
            <textarea className="field min-h-20" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          ) : (
            <input className="field" value={form[field]} onChange={(e) => setForm({ ...form, [field]: e.target.value })} />
          )}
        </label>
      ))}
      {error && (
        <p role="alert" className="text-[12px] text-[var(--kind-present)]">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button variant="primary" type="submit" disabled={busy}>
          {c.library.save}
        </Button>
        <Button onClick={() => onDone(null)}>{c.library.cancel}</Button>
      </div>
    </form>
  )
}

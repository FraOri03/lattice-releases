import { useMemo, useState } from 'react'
import { useI18n, useLocale } from '@/lib/i18n'
import { useStorageCopy } from '@/lib/i18n/storageMessages'
import { ACTION_WORKFLOWS, revisionRef } from '@/lib/ai/registrySeed'
import type { AiActionId } from '@/lib/ai/actions'
import type { ModelKind, ModelRevision, ModelRevisionStatus } from '@/lib/infra/modelRegistry'
import { useStorageView } from '@/lib/storage/remote/storageView'
import { useWorkerModels } from '@/lib/storage/remote/workerModels'
import { IcActivity, IcExternal, IcRefresh } from '@/components/Icons'
import { IcGlyphAdd, IcModelWeights } from '@/components/IconsStorage'
import {
  Badge,
  Button,
  Caption,
  Card,
  DataTable,
  Divider,
  EmptyState,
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
import { formatSize } from './format'

/**
 * Frames 02, 08 and 12 — the model registry, a revision in full, and the
 * lifecycle a revision goes through.
 *
 * The rows are the seeded revisions this deployment's worker actually runs
 * (`workerModels.ts`). `REGISTRY_SEED` is what every deployment's registry
 * starts from, and what the browser already reads to answer "may I sell
 * this?" (27.3.6), but a deployment with no worker runs none of it: there the
 * page says so instead of listing it. A revision imported later lives only in
 * the deployment's tables, which only an administrator may list — the
 * operator's registry card says how many there are. So this page never claims
 * more than it has: its count is the seed's revisions the worker runs.
 */

type Scope = 'registry' | 'cache' | 'deps'
type KindFilter = 'all' | ModelKind
type StatusFilter = 'all' | ModelRevisionStatus

const STATUS_TONE: Record<ModelRevisionStatus, 'neutral' | 'success' | 'warning'> = {
  candidate: 'warning',
  approved: 'success',
  deprecated: 'neutral',
  revoked: 'warning',
}

/** A workflow's name is the action it runs, where one does — here and in the admin console's registry (39.3). */
export function useRevisionName(): (r: ModelRevision) => string {
  const t = useI18n()
  return useMemo(() => {
    const byWorkflow = new Map<string, AiActionId>()
    for (const [action, ref] of Object.entries(ACTION_WORKFLOWS)) {
      if (ref && !byWorkflow.has(revisionRef(ref))) byWorkflow.set(revisionRef(ref), action as AiActionId)
    }
    return (r: ModelRevision) => {
      const action = r.kind === 'workflow' ? byWorkflow.get(revisionRef(r)) : undefined
      return action ? t.ai.actions[action] : r.displayName
    }
  }, [t])
}

export function ModelsPage() {
  const c = useStorageCopy()
  const model = useStorageView((s) => s.model)
  const { models: worker, refresh } = useWorkerModels()

  if (worker.state === 'ready' && worker.revisions.length > 0) {
    return model ? <ModelDetail refKey={model} registry={worker.revisions} /> : <ModelRegistry registry={worker.revisions} />
  }
  // Nothing to list until the deployment has answered, and nothing at all when its worker runs no model.
  return (
    <div className="flex flex-col gap-4">
      <PageHeading title={c.models.title} intro={c.models.intro} />
      {worker.state === 'ready' && (
        <EmptyState icon={<IcModelWeights size={40} />} title={c.models.noneTitle} body={c.models.noneBody} />
      )}
      {worker.state === 'offline' && (
        <EmptyState
          title={c.status.offlineTitle}
          body={c.models.offlineBody}
          actions={
            <Button icon={<IcRefresh size={14} />} onClick={() => void refresh()}>
              {c.status.retry}
            </Button>
          }
        />
      )}
    </div>
  )
}

function ModelRegistry({ registry }: { registry: readonly ModelRevision[] }) {
  const c = useStorageCopy()
  const locale = useLocale()
  const name = useRevisionName()
  const openModel = useStorageView((s) => s.openModel)
  const [scope, setScope] = useState<Scope>('registry')
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<KindFilter>('all')
  const [status, setStatus] = useState<StatusFilter>('all')

  const models = registry.filter((r) => r.kind !== 'workflow')
  const workflows = registry.filter((r) => r.kind === 'workflow')
  const approved = (rs: readonly ModelRevision[]) => rs.filter((r) => r.status === 'approved').length

  const q = query.trim().toLocaleLowerCase()
  const shown = registry.filter(
    (r) =>
      (kind === 'all' || r.kind === kind) &&
      (status === 'all' || r.status === status) &&
      (!q || `${name(r)} ${r.registryId} ${r.revision}`.toLocaleLowerCase().includes(q)),
  )

  const columns: Column<ModelRevision>[] = [
    {
      key: 'name',
      label: c.models.columns.name,
      width: 'minmax(220px, 2.6fr)',
      cell: (r) => (
        <NameCell
          icon={r.kind === 'workflow' ? <IcActivity size={16} /> : <IcModelWeights size={16} />}
          name={name(r)}
          onSelect={() => openModel(revisionRef(r))}
        />
      ),
    },
    { key: 'kind', label: c.models.columns.kind, width: 'minmax(96px, 1.4fr)', cell: (r) => <TextCell>{c.models.kinds[r.kind]}</TextCell> },
    { key: 'revision', label: c.models.columns.revision, width: 'minmax(72px, 1fr)', cell: (r) => <TextCell>{r.revision}</TextCell> },
    {
      key: 'licence',
      label: c.models.columns.licence,
      width: 'minmax(140px, 2.2fr)',
      cell: (r) => <TextCell>{r.kind === 'workflow' ? c.models.inherits : r.licence.id}</TextCell>,
    },
    {
      key: 'status',
      label: c.models.columns.status,
      width: 'minmax(110px, 2fr)',
      cell: (r) => <Badge tone={STATUS_TONE[r.status]}>{c.models.statuses[r.status]}</Badge>,
    },
    {
      key: 'size',
      label: c.models.columns.size,
      width: 'minmax(90px, 1.6fr)',
      cell: (r) => <TextCell>{r.kind === 'workflow' ? c.models.manifest : formatSize(r.sizeBytes, locale)}</TextCell>,
    },
  ]

  return (
    <div className="flex flex-col gap-4">
      <PageHeading title={c.models.title} intro={c.models.intro} />
      <div className="flex flex-wrap items-center gap-2">
        <SearchField value={query} onChange={setQuery} placeholder={c.models.search} />
        <SelectButton<KindFilter>
          label={c.models.columns.kind}
          value={kind}
          onChange={setKind}
          icon={<IcGlyphAdd size={14} />}
          options={[
            { value: 'all', label: c.models.allKinds },
            ...(Object.keys(c.models.kinds) as ModelKind[]).map((k) => ({ value: k, label: c.models.kinds[k] })),
          ]}
        />
        <SelectButton<StatusFilter>
          label={c.models.columns.status}
          value={status}
          onChange={setStatus}
          icon={<IcGlyphAdd size={14} />}
          options={[
            { value: 'all', label: c.models.allStatuses },
            ...(Object.keys(c.models.statuses) as ModelRevisionStatus[]).map((k) => ({ value: k, label: c.models.statuses[k] })),
          ]}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={c.models.title}>
        <FilterBadge pressed={scope === 'registry'} onClick={() => setScope('registry')}>
          {c.models.scopes.registry(registry.length)}
        </FilterBadge>
        <FilterBadge pressed={scope === 'cache'} onClick={() => setScope('cache')}>
          {c.models.scopes.cache}
        </FilterBadge>
        <FilterBadge pressed={scope === 'deps'} onClick={() => setScope('deps')}>
          {c.models.scopes.deps}
        </FilterBadge>
        <span className="flex-1" />
        <Caption>{c.models.summary(approved(models), approved(workflows))}</Caption>
      </div>
      {scope === 'registry' && (
        <DataTable
          label={c.models.title}
          columns={columns}
          rows={shown}
          rowKey={revisionRef}
          onSelect={(r) => openModel(revisionRef(r))}
          empty={c.models.noMatch}
        />
      )}
      {scope === 'cache' && (
        <Card>
          <p className="text-[13px] leading-5 text-muted">{c.models.cacheBody}</p>
        </Card>
      )}
      {scope === 'deps' && <Dependencies registry={registry} />}
      <Notice title={c.models.noticeTitle}>{c.models.noticeBody}</Notice>
    </div>
  )
}

/** The "Dependencies" scope: each workflow and the exact revisions it loads. */
function Dependencies({ registry }: { registry: readonly ModelRevision[] }) {
  const c = useStorageCopy()
  const name = useRevisionName()
  const openModel = useStorageView((s) => s.openModel)
  const byRef = new Map(registry.map((r) => [revisionRef(r), r]))
  const columns: Column<ModelRevision>[] = [
    {
      key: 'workflow',
      label: c.models.depsColumns.workflow,
      width: 'minmax(200px, 1fr)',
      cell: (r) => <NameCell icon={<IcActivity size={16} />} name={name(r)} onSelect={() => openModel(revisionRef(r))} />,
    },
    {
      key: 'loads',
      label: c.models.depsColumns.loads,
      width: 'minmax(260px, 2fr)',
      cell: (r) => (
        <TextCell>
          {(r.loads ?? []).map((ref) => {
            const m = byRef.get(revisionRef(ref))
            return m ? `${name(m)} @${ref.revision}` : revisionRef(ref)
          }).join(' · ')}
        </TextCell>
      ),
    },
  ]
  return (
    <DataTable
      label={c.models.scopes.deps}
      columns={columns}
      rows={registry.filter((r) => r.kind === 'workflow')}
      rowKey={revisionRef}
    />
  )
}

/** "huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/…" → "stabilityai / stable-diffusion-xl-base-1.0". */
function originOf(url: string): string {
  if (url.startsWith('repository:')) return url.slice('repository:'.length)
  try {
    const parts = new URL(url).pathname.split('/').filter(Boolean)
    return parts.slice(0, 2).join(' / ')
  } catch {
    return url
  }
}

/** Frame 08: the workflow's models on the left, the revision in full on the right; frame 12 beneath. */
function ModelDetail({ refKey, registry }: { refKey: string; registry: readonly ModelRevision[] }) {
  const c = useStorageCopy()
  const locale = useLocale()
  const name = useRevisionName()
  const openModel = useStorageView((s) => s.openModel)
  const [checked, setChecked] = useState<number | null>(null)
  const byRef = new Map(registry.map((r) => [revisionRef(r), r]))
  const revision = byRef.get(refKey)

  if (!revision) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeading title={c.models.title} intro={c.models.detailIntro} />
        <Notice tone="warning" title={c.models.noMatch}>
          {refKey}
        </Notice>
        <div>
          <Button onClick={() => openModel(null)}>{c.models.back}</Button>
        </div>
      </div>
    )
  }

  // the workflow this revision is reviewed in: itself, or the first that loads it
  const workflow =
    revision.kind === 'workflow'
      ? revision
      : registry.find((w) => w.kind === 'workflow' && w.loads?.some((l) => revisionRef(l) === refKey))
  const loaded = (workflow?.loads ?? []).map((l) => byRef.get(revisionRef(l))).filter((r): r is ModelRevision => !!r)
  // a revision the worker does not run cannot run either
  const unrunnable = (workflow?.loads ?? []).filter((l) => byRef.get(revisionRef(l))?.status !== 'approved').length
  const format = revision.fileName
    ? revision.fileName.split('.').pop()!.replace(/^./, (ch) => ch.toUpperCase())
    : revision.kind === 'workflow'
      ? c.models.manifest
      : '—'

  return (
    <div className="flex flex-col gap-4">
      <PageHeading
        title={c.models.title}
        intro={c.models.detailIntro}
        action={<Button onClick={() => openModel(null)}>{c.models.back}</Button>}
      />
      <div className="flex flex-wrap items-start gap-5">
        <Card title={c.models.workflowModels} className="min-w-[280px] flex-[1_1_480px]">
          {workflow && (
            <div>
              <FilterBadge pressed={refKey === revisionRef(workflow)} onClick={() => openModel(revisionRef(workflow))}>
                {name(workflow)}
              </FilterBadge>
            </div>
          )}
          {loaded.map((m, i) => (
            <div key={revisionRef(m)} className="flex flex-col gap-4">
              {i > 0 && <Divider />}
              <button
                type="button"
                onClick={() => openModel(revisionRef(m))}
                className={`flex cursor-pointer flex-col gap-4 text-left focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
                  refKey === revisionRef(m) ? 'text-accent' : 'text-ink'
                }`}
              >
                <span className="text-[13px] leading-5 font-medium">{name(m)}</span>
                <span className="text-[13px] leading-5 text-muted">
                  {c.models.revisionLine(c.models.kinds[m.kind], m.revision, c.models.statuses[m.status].toLocaleLowerCase())}
                </span>
              </button>
            </div>
          ))}
          <Divider />
          <p className="text-[13px] leading-5 font-medium text-ink">{c.models.verifiedDeps}</p>
          <p className="text-[13px] leading-5 text-muted">{c.models.exactRevisions}</p>
          <p className="text-[13px] leading-5 text-muted">{c.models.retired}</p>
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={() => setChecked(unrunnable)}>
              {c.models.verifyDeps}
            </Button>
            {checked !== null && (
              <span role="status" className={`text-[13px] ${checked === 0 ? 'text-[var(--kind-sheet)]' : 'text-[var(--kind-present)]'}`}>
                {checked === 0 ? c.models.depsOk : c.models.depsBad(checked)}
              </span>
            )}
          </div>
        </Card>
        <section className="flex min-w-[300px] flex-[1_1_560px] flex-col gap-4 rounded-xl border border-bord bg-panel p-6 lg:max-w-[700px]">
          <h2 className="text-[26px] leading-[34px] font-semibold text-ink">{name(revision)}</h2>
          <div className="flex flex-wrap gap-2">
            <Badge tone="active">{c.models.revision(revision.revision)}</Badge>
            <Badge tone={STATUS_TONE[revision.status]}>{c.models.statuses[revision.status]}</Badge>
            <Badge>{c.models.kinds[revision.kind]}</Badge>
          </div>
          <KeyValue label={c.files.columns.size} value={formatSize(revision.sizeBytes, locale)} />
          <KeyValue label={c.models.format} value={format} />
          <KeyValue label={c.models.scope} value={revision.projectId ? c.models.scopeProject : c.models.scopeDeployment} />
          <KeyValue
            label={c.models.availability}
            value={revision.fileName ? c.models.baked : revision.objectKey ? c.models.inBucket : c.models.notMirrored}
          />
          <Divider />
          <p className="text-[13px] leading-5 font-medium text-ink">{c.models.integrity}</p>
          <Caption>{c.details.sha}</Caption>
          <p className="font-mono text-[11px] leading-4 break-all text-ink">{revision.sha256}</p>
          <p className="text-[13px] leading-5 text-muted">{c.models.source(originOf(revision.sourceUrl))}</p>
          <Divider />
          <p className="text-[13px] leading-5 font-medium text-ink">{c.models.licence}</p>
          <p className="text-[13px] leading-5 text-ink">{revision.licence.id}</p>
          <div>
            <Badge tone={revision.licence.commercialUse === 'allowed' ? 'success' : 'warning'}>
              {c.models.commercial[revision.licence.commercialUse]}
            </Badge>
          </div>
          {revision.licence.restrictionsTravel && <p className="text-[13px] leading-5 text-muted">{c.models.travels}</p>}
          {revision.licence.attributionRequired && <p className="text-[13px] leading-5 text-muted">{c.models.attribution}</p>}
          <div className="flex flex-wrap gap-2">
            <a
              href={revision.licence.url}
              target="_blank"
              rel="noreferrer noopener"
              className="flex h-[34px] items-center gap-2 rounded-md border border-bord bg-panel2 px-3 text-[13px] font-medium text-ink hover:bg-panel focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
            >
              <IcExternal size={14} />
              {c.models.openLicence}
            </a>
            {workflow && workflow !== revision && (
              <Button onClick={() => openModel(revisionRef(workflow))}>{c.models.showDeps}</Button>
            )}
          </div>
        </section>
      </div>
      <RevisionLifecycle />
    </div>
  )
}

/** Frame 12: the four states and who may move a revision between them. */
function RevisionLifecycle() {
  const c = useStorageCopy()
  const order: ModelRevisionStatus[] = ['candidate', 'approved', 'deprecated', 'revoked']
  return (
    <section className="flex max-w-[760px] flex-col gap-4 rounded-xl border border-bord bg-panel p-6">
      <h2 className="text-[26px] leading-[34px] font-semibold text-ink">{c.models.lifecycleTitle}</h2>
      {order.map((s) => (
        <div key={s} className="flex flex-col gap-2">
          <div>
            <Badge tone={STATUS_TONE[s]}>{c.models.lifecycle[s][0]}</Badge>
          </div>
          <p className="text-[13px] leading-5 text-muted">{c.models.lifecycle[s][1]}</p>
        </div>
      ))}
      <Divider />
      <Caption>{c.models.lifecycleNote}</Caption>
    </section>
  )
}

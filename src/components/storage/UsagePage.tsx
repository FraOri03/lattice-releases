import { useMemo, useState } from 'react'
import { useStore } from '@/store/useStore'
import { useLocale } from '@/lib/i18n'
import { useStorageCopy } from '@/lib/i18n/storageMessages'
import { GC_GRACE_MS, MODEL_REVOKED_GRACE_MS, TMP_RETENTION_MS } from '@/lib/infra/storageRetention'
import { useRemoteStatus } from '@/lib/storage/remote/remoteStatus'
import { useLocalPresence } from '@/lib/storage/remote/localPresence'
import { holdsCopy, projectFileRows, recoverableLocalCopies, remoteSplit } from '@/lib/storage/remote/projectFiles'
import { IcShield } from '@/components/Icons'
import { IcStorageClearCache } from '@/components/IconsStorage'
import { Button, Caption, Card, KeyValue, Meter, Metric, Notice, PageHeading } from './ui'
import { bucketShares } from '@/lib/infra/bucketCensus'
import { formatLimit, formatSize, formatTime, percentLabel } from './format'

/**
 * Frame 03 — where the project's data is kept, by whom it is counted, how long
 * each kind stays, and what this device could let go of.
 *
 * Every figure has its source: the ledger for what the bucket holds and the
 * caller's downloads, the vault for what this device holds, the asset records
 * for which copies exist. The retention rules are 27.4.3's constants, not
 * prose about them. Nothing here deletes: the bucket's cleanup is the
 * operator's, through a plan, and freeing this device's copies is listed but
 * not yet offered (see `reviewNote`).
 */

const DAY = 24 * 60 * 60 * 1000
const days = (ms: number) => Math.max(1, Math.round(ms / DAY))

export function UsagePage() {
  const c = useStorageCopy()
  const locale = useLocale()
  const projectId = useStore((s) => s.activeProjectId)
  const assets = useStore((s) => s.assets)
  const { status } = useRemoteStatus(projectId)
  const local = useLocalPresence(projectId)
  const [criteria, setCriteria] = useState(false)
  const [review, setReview] = useState(false)

  const rows = useMemo(() => projectFileRows(assets, projectId, local), [assets, projectId, local])
  const recoverable = recoverableLocalCopies(rows)
  let localBytes = 0
  for (const [id, present] of local) if (present) localBytes += assets[id]?.size ?? 0
  const copies = Object.values(assets).filter((a) => a.projectId === projectId && !a.deletedAt && holdsCopy(a)).length

  const ready = status.state === 'ready' ? status : null
  const split = ready ? remoteSplit(ready.answer.usage, assets, projectId) : null
  const quota = ready?.answer.quotas.project.bytes ?? null
  const egressDays = ready ? days(ready.answer.quotas.egressBytes.windowMs) : 30
  const accountEgress = ready?.answer.quotas.accountEgressBytes ?? null
  // The whole bucket, as the provider lists it: what the ledger above cannot see.
  const bucket = ready?.answer.bucket ?? null
  const capacity = ready?.answer.quotas.storedBytes ?? null
  const shares = bucket && split ? bucketShares(bucket, split.total) : null
  const rest = (bytes: number) => (bucket && bucket.totalBytes > 0 ? bytes / bucket.totalBytes : null)
  const area = (bytes: number) =>
    bucket ? c.usage.bucketShare(formatSize(bytes, locale), percentLabel(bytes, bucket.totalBytes)) : '—'

  return (
    <div className="flex flex-col gap-4">
      <PageHeading title={c.usage.title} intro={c.usage.intro} />
      <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4">
        <Metric
          label={c.usage.bucket}
          value={bucket ? formatSize(bucket.totalBytes, locale) : '—'}
          detail={
            !ready
              ? c.card.unread
              : !bucket
                ? c.usage.bucketUnknown
                : capacity !== null
                  ? c.usage.bucketDetail(formatLimit(capacity, locale), percentLabel(bucket.totalBytes, capacity))
                  : c.usage.bucketNoCapacity
          }
        />
        <Metric
          label={c.usage.remote}
          value={split ? formatSize(split.total, locale) : '—'}
          detail={!ready ? c.card.unread : quota !== null ? c.usage.remoteDetail(formatLimit(quota, locale)) : c.usage.remoteNoQuota}
        />
        <Metric label={c.usage.vault} value={formatSize(localBytes, locale)} detail={c.usage.vaultDetail} />
        <Metric
          label={c.usage.downloads}
          value={ready ? formatSize(ready.answer.accountEgressUsed, locale) : '—'}
          detail={
            !ready
              ? c.card.unread
              : accountEgress !== null
                ? c.usage.downloadsDetail(formatLimit(accountEgress, locale), egressDays)
                : c.usage.downloadsNoLimit(egressDays)
          }
        />
        <Metric label={c.usage.referenced} value={String(copies)} detail={c.usage.referencedDetail} />
      </div>
      {ready && (
        <Card title={c.usage.bucketCard}>
          {bucket && shares ? (
            <>
              {/* shares of the bucket, so the rows add up to it; the project's is the ledger's, the rest the listing's */}
              <Meter label={c.usage.areaThisProject} value={area(shares.project)} fraction={rest(shares.project)} />
              <Meter
                label={c.usage.areaModels}
                value={area(bucket.byArea.models)}
                fraction={rest(bucket.byArea.models)}
                tone="warning"
              />
              <Meter
                label={c.usage.areaOtherProjects}
                value={area(Math.max(0, bucket.byArea.project - shares.project))}
                fraction={rest(Math.max(0, bucket.byArea.project - shares.project))}
              />
              <Meter label={c.usage.areaLibrary} value={area(bucket.byArea.library)} fraction={rest(bucket.byArea.library)} />
              <Meter label={c.usage.areaStaging} value={area(bucket.byArea.staging)} fraction={rest(bucket.byArea.staging)} />
              <Meter label={c.usage.areaOther} value={area(bucket.byArea.other)} fraction={rest(bucket.byArea.other)} />
              <Caption>{c.usage.bucketRead(formatSize(bucket.totalBytes, locale), formatTime(bucket.measuredAt, locale))}</Caption>
              {bucket.truncated && <Caption>{c.usage.bucketPartial}</Caption>}
              <Caption>{c.usage.bucketNote}</Caption>
            </>
          ) : (
            <Caption>{c.usage.bucketMissing}</Caption>
          )}
        </Card>
      )}
      <div className="flex flex-wrap items-start gap-5">
        <Card title={c.usage.split} className="min-w-[280px] flex-[1_1_480px]">
          <Meter
            label={c.usage.splitAssets}
            value={split ? formatSize(split.assets, locale) : '—'}
            fraction={split && split.total > 0 ? split.assets / split.total : null}
          />
          <Meter
            label={c.usage.splitInputs}
            value={split ? formatSize(split.inputs, locale) : '—'}
            fraction={split && split.total > 0 ? split.inputs / split.total : null}
            tone="warning"
          />
          {ready && split && <Caption>{c.usage.splitTotal(formatSize(split.total, locale), formatTime(ready.readAt, locale))}</Caption>}
          <Caption>{c.usage.splitNote}</Caption>
        </Card>
        <Card title={c.usage.retention} className="min-w-[280px] flex-[1_1_480px]">
          {(['assets', 'outputs', 'inputs', 'models'] as const).map((k) => (
            <KeyValue key={k} label={c.usage.rules[k][0]} value={c.usage.rules[k][1]} />
          ))}
          <Caption>{c.usage.retentionNote}</Caption>
          <div>
            <Button icon={<IcShield size={14} />} aria-expanded={criteria} onClick={() => setCriteria((v) => !v)}>
              {criteria ? c.usage.hideCriteria : c.usage.criteria}
            </Button>
          </div>
          {criteria && (
            <ul className="flex list-disc flex-col gap-1 pl-5 text-[12px] leading-[18px] text-muted">
              {c.usage.criteriaList(days(GC_GRACE_MS), days(TMP_RETENTION_MS), days(MODEL_REVOKED_GRACE_MS)).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <Card title={c.usage.device}>
        <div className="flex flex-wrap items-center gap-5">
          <div className="flex min-w-0 flex-[1_1_480px] flex-col gap-1 text-[13px] leading-5">
            <span className="font-medium text-ink">{c.usage.deviceTitle}</span>
            <span className="text-muted">{c.usage.deviceBody}</span>
          </div>
          <Button icon={<IcStorageClearCache size={14} />} aria-expanded={review} onClick={() => setReview((v) => !v)}>
            {review ? c.usage.hideReview : c.usage.review}
          </Button>
        </div>
        {review && (
          <div className="flex flex-col gap-2">
            <p className="text-[13px] leading-5 text-ink">
              {recoverable.length > 0 ? c.usage.recoverable(recoverable.length) : c.usage.noRecoverable}
            </p>
            {recoverable.length > 0 && (
              <ul className="flex flex-col gap-1 text-[12px] leading-[18px] text-muted">
                {recoverable.map((r) => (
                  <li key={r.id} className="flex gap-2">
                    <span className="min-w-0 truncate text-ink">{r.name}</span>
                    <span>{r.size === null ? '' : formatSize(r.size, locale)}</span>
                  </li>
                ))}
              </ul>
            )}
            <Caption>{c.usage.reviewNote}</Caption>
          </div>
        )}
      </Card>
      <Notice title={c.usage.noticeTitle}>{c.usage.noticeBody}</Notice>
    </div>
  )
}

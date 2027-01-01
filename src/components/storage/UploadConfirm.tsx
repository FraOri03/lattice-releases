import { useId, useMemo, useState } from 'react'
import { useStore } from '@/store/useStore'
import { useLocale } from '@/lib/i18n'
import { useStorageCopy } from '@/lib/i18n/storageMessages'
import { useRemoteStatus } from '@/lib/storage/remote/remoteStatus'
import { useLocalPresence } from '@/lib/storage/remote/localPresence'
import { availabilityOf } from '@/lib/storage/remote/projectFiles'
import { uploadCopy } from '@/lib/storage/remote/transfers'
import { useStorageView } from '@/lib/storage/remote/storageView'
import { IcImage, IcUpload } from '@/components/Icons'
import { Button, Caption, Card, KeyValue, Notice, PageHeading } from './ui'
import { formatSize } from './format'

/**
 * Frame 09 — the confirmation before a copy of somebody's file exists on the
 * deployment: what, where, who can read it, how long, and an explicit yes.
 *
 * The consent is a checkbox the person ticks, never a default, and the upload
 * starts only on the button after it — the same shape 27.3.4 gave a job's
 * inputs. A project whose policy keeps its files out of the bucket says so
 * here, before anything is sent, rather than after the endpoint refuses.
 */
export function UploadConfirm({ assetId }: { assetId: string | null }) {
  const c = useStorageCopy()
  const locale = useLocale()
  const projectId = useStore((s) => s.activeProjectId)
  const project = useStore((s) => s.projects[s.activeProjectId])
  const assets = useStore((s) => s.assets)
  const local = useLocalPresence(projectId)
  const { status } = useRemoteStatus(projectId)
  const close = useStorageView((s) => s.closeUpload)
  const go = useStorageView((s) => s.go)
  const consentId = useId()

  // the files a copy can be made of: their bytes are here, and no copy exists
  const eligible = useMemo(
    () =>
      Object.values(assets)
        .filter((a) => a.projectId === projectId && !a.deletedAt && availabilityOf(a, local.get(a.id)) === 'local-only')
        .sort((a, b) => b.importedAt - a.importedAt),
    [assets, projectId, local],
  )
  const [chosen, setChosen] = useState<string | null>(assetId)
  const [consent, setConsent] = useState(false)
  const asset = (chosen && eligible.find((a) => a.id === chosen)) || eligible[0]
  const allowed = status.state === 'ready' && status.answer.storageAllowed

  const confirm = () => {
    if (!asset || !consent || !allowed) return
    void uploadCopy(asset.id)
    go('transfers')
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeading title={c.upload.title} intro={c.upload.intro} />
      {!asset ? (
        <Notice title={c.upload.title}>{c.upload.noneEligible}</Notice>
      ) : (
        <div className="flex flex-wrap items-start gap-10">
          <Card title={c.upload.selected} className="min-w-[280px] flex-[1_1_480px]">
            <span aria-hidden className="text-muted">
              <IcImage size={40} />
            </span>
            {eligible.length > 1 ? (
              <label className="flex flex-col gap-1">
                <span className="sr-only">{c.upload.choose}</span>
                <select
                  className="field text-[13px]"
                  value={asset.id}
                  onChange={(e) => {
                    setChosen(e.target.value)
                    setConsent(false)
                  }}
                >
                  {eligible.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <p className="truncate text-[26px] leading-[34px] font-semibold text-ink" title={asset.name}>
              {asset.name}
            </p>
            <KeyValue label={c.upload.size} value={formatSize(asset.size, locale)} />
            <KeyValue label={c.upload.type} value={(asset.ext || asset.kind).toUpperCase()} />
            <KeyValue label={c.upload.current} value={c.upload.vault} />
            <KeyValue label={c.upload.project} value={project?.name ?? ''} />
            <p className="text-[13px] leading-5 text-muted">{c.upload.afterConfirm}</p>
          </Card>
          <section
            aria-labelledby={`${consentId}-q`}
            className="flex min-w-[280px] flex-[1_1_420px] flex-col gap-4 rounded-xl border border-bord bg-panel p-6 lg:max-w-[620px]"
          >
            <h2 id={`${consentId}-q`} className="text-[26px] leading-[34px] font-semibold text-ink">
              {c.upload.question}
            </h2>
            <p className="text-[13px] leading-5 font-medium text-ink">
              {c.upload.fileLine(asset.name, formatSize(asset.size, locale))}
            </p>
            <p className="text-[13px] leading-5 text-muted">{c.upload.explain(project?.name ?? '')}</p>
            <KeyValue label={c.upload.destination} value={c.upload.destinationValue} />
            <KeyValue label={c.upload.access} value={c.upload.accessValue} />
            <KeyValue label={c.upload.retention} value={c.upload.retentionValue} />
            {!allowed && status.state === 'ready' ? (
              <Notice tone="warning" title={c.refusal['project-policy']}>
                {c.upload.policyOff}
              </Notice>
            ) : (
              <label htmlFor={consentId} className="flex cursor-pointer items-start gap-2 text-[13px] leading-5 text-ink">
                <input
                  id={consentId}
                  type="checkbox"
                  className="mt-0.5 size-4 flex-none accent-[var(--tool-active)]"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                />
                {c.upload.consent}
              </label>
            )}
            <Caption>{c.upload.dataNote}</Caption>
            <div className="flex flex-wrap justify-end gap-2">
              <Button onClick={close}>{c.upload.cancel}</Button>
              <Button
                variant={consent && allowed ? 'primary' : 'secondary'}
                icon={<IcUpload size={14} />}
                disabled={!consent || !allowed}
                onClick={confirm}
              >
                {c.upload.confirm}
              </Button>
            </div>
          </section>
        </div>
      )}
      {!asset && (
        <div>
          <Button onClick={close}>{c.upload.cancel}</Button>
        </div>
      )}
    </div>
  )
}
